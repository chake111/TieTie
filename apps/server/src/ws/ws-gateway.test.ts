import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import pino from "pino";
import { afterEach, expect, it, vi } from "vitest";
import WebSocket from "ws";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import {
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  FrameType,
  getRoomRoots,
  reassembleSyncChunks,
  type ProtocolFrame,
  type SyncFrame,
} from "@tietie/shared";
import { createApp, shutdown } from "../app.js";
import { systemClock, type Clock } from "../clock.js";
import { readConfig } from "../config.js";
import type { RoomManager } from "../rooms/room-manager.js";
import { openStore } from "../storage.js";
import { SqliteRoomStore } from "../storage/sqlite-store.js";

const ORIGIN = "https://board.example.org";
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

async function fixture(clock: Clock = systemClock) {
  const directory = mkdtempSync(join(tmpdir(), "tietie-ws-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db, clock);
  let logs = "";
  const app = createApp(
    readConfig({ PUBLIC_ORIGIN: ORIGIN }),
    db,
    pino(
      {},
      {
        write: (message) => {
          logs += message;
        },
      },
    ),
    clock,
  );
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const base = origin.replace("http:", "ws:");
  const sockets: WebSocket[] = [];
  cleanups.push(async () => {
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
    }
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function connect(
    id: string,
    options: WebSocket.ClientOptions = { origin: ORIGIN },
  ) {
    const socket = new WebSocket(`${base}/ws/${id}`, options);
    sockets.push(socket);
    socket.on("error", () => {});
    const frames: ProtocolFrame[] = [];
    socket.on("message", (message) => {
      if (!(message instanceof Uint8Array))
        throw new Error("Expected binary message");
      frames.push(decodeFrame(message));
    });
    const closed = once(socket, "close").then(
      ([code, reason]) => ({
        code: Number(code),
        reason: String(reason),
      }),
      () => undefined,
    );
    return { socket, frames, closed };
  }
  async function roomId() {
    const response = await app.inject({ method: "POST", url: "/api/rooms" });
    expect(response.statusCode).toBe(201);
    return response.json<{ roomId: string }>().roomId;
  }
  return { app, db, store, connect, roomId, logs: () => logs };
}

type Peer = ReturnType<Awaited<ReturnType<typeof fixture>>["connect"]>;

async function ready(peer: Peer) {
  await vi.waitFor(() => expect(peer.frames.length).toBeGreaterThanOrEqual(2));
  expect(peer.frames.at(0)).toMatchObject({
    type: FrameType.CTRL,
    message: { type: "SESSION_READY", schemaVersion: 1 },
  });
  expect(peer.frames.at(1)).toMatchObject({
    type: FrameType.SYNC,
    clientSeq: 0,
  });
}

function sendSync(peer: Peer, payload: Uint8Array, sequence: number) {
  for (const frame of encodeSyncFrames(payload, sequence, sequence))
    peer.socket.send(frame);
}

function sendStep1(peer: Peer, doc: Y.Doc) {
  sendSync(
    peer,
    encoding.encode((encoder) => sync.writeSyncStep1(encoder, doc)),
    0,
  );
}

function syncType(frame: SyncFrame) {
  return decoding.readVarUint(decoding.createDecoder(frame.payload));
}

function readSyncFrames(frames: ProtocolFrame[]) {
  const plain: SyncFrame[] = [];
  let chunks: Extract<ProtocolFrame, { type: 3 }>[] = [];
  for (const frame of frames) {
    if (frame.type === FrameType.SYNC) plain.push(frame);
    if (frame.type === FrameType.SYNC_CHUNK) {
      chunks.push(frame);
      if (chunks.length === frame.totalChunks) {
        plain.push(reassembleSyncChunks(chunks));
        chunks = [];
      }
    }
  }
  return plain;
}

function applySyncFrame(doc: Y.Doc, frame: SyncFrame) {
  sync.readSyncMessage(
    decoding.createDecoder(frame.payload),
    encoding.createEncoder(),
    doc,
    null,
  );
}

it("separates Origin rejection from upgraded room errors and closes live sockets on shutdown", async () => {
  const { app, db, connect, roomId, logs } = await fixture();
  const id = await roomId();
  const denied = connect(id, { origin: "https://other.example.org" });
  const deniedStatus = await new Promise<number | undefined>((resolve) => {
    denied.socket.once("unexpected-response", (_request, response) => {
      response.resume();
      denied.socket.terminate();
      resolve(response.statusCode);
    });
  });
  expect(deniedStatus).toBe(403);
  for (const missing of ["nonexistent-id", "UnknownRoomIdentifier01"]) {
    expect(await connect(missing).closed).toEqual({
      code: 4404,
      reason: "ROOM_NOT_FOUND",
    });
    expect(logs()).not.toContain(missing);
  }
  expect(db.prepare("SELECT count(*) FROM rooms").pluck().get()).toBe(1);
  const peer = connect(id);
  await ready(peer);
  const stopped = shutdown(app);
  expect(await peer.closed).toEqual({ code: 1001, reason: "SERVER_SHUTDOWN" });
  await stopped;
  expect(logs()).not.toContain(id);
});

it("reassembles a large client update, broadcasts it and serves the large snapshot to a late joiner", async () => {
  const { connect, roomId, store } = await fixture();
  const id = await roomId();
  const writer = connect(id);
  const observer = connect(id);
  await Promise.all([ready(writer), ready(observer)]);
  expect(store.getRoomMetadata(id)?.hasConnected).toBe(true);
  const doc = new Y.Doc();
  const observed = new Y.Doc();
  const lateDoc = new Y.Doc();
  try {
    sendStep1(writer, doc);
    await vi.waitFor(() =>
      expect(
        readSyncFrames(writer.frames).some(
          (frame) => syncType(frame) === sync.messageYjsSyncStep2,
        ),
      ).toBe(true),
    );
    const initial = readSyncFrames(writer.frames).find(
      (frame) => syncType(frame) === sync.messageYjsSyncStep2,
    );
    if (!initial) throw new Error("Expected initial snapshot");
    applySyncFrame(doc, initial);
    applySyncFrame(observed, initial);

    const vector = Y.encodeStateVector(doc);
    const body = "字".repeat(50_000);
    getRoomRoots(doc).elements.set(
      "note",
      new Y.Map<unknown>([
        ["type", "sticky"],
        ["text", new Y.Text(body)],
      ]),
    );
    const update = Y.encodeStateAsUpdate(doc, vector);
    expect(update.byteLength).toBeGreaterThan(128 * 1024);
    sendSync(
      writer,
      encoding.encode((encoder) => sync.writeUpdate(encoder, update)),
      1,
    );
    await vi.waitFor(() =>
      expect(writer.frames).toContainEqual(
        expect.objectContaining({ type: FrameType.SYNC_ACK, ackedSeq: 1 }),
      ),
    );
    await vi.waitFor(() =>
      expect(
        readSyncFrames(observer.frames).some(
          (frame) => syncType(frame) === sync.messageYjsUpdate,
        ),
      ).toBe(true),
    );
    const broadcast = readSyncFrames(observer.frames).find(
      (frame) => syncType(frame) === sync.messageYjsUpdate,
    );
    if (!broadcast) throw new Error("Expected broadcast");
    applySyncFrame(observed, broadcast);
    expect(
      getRoomRoots(observed).elements.get("note")?.get("text")?.toString(),
    ).toBe(body);

    const late = connect(id);
    await ready(late);
    sendStep1(late, lateDoc);
    await vi.waitFor(() =>
      expect(
        readSyncFrames(late.frames).some(
          (frame) => syncType(frame) === sync.messageYjsSyncStep2,
        ),
      ).toBe(true),
    );
    const snapshot = readSyncFrames(late.frames).find(
      (frame) => syncType(frame) === sync.messageYjsSyncStep2,
    );
    if (!snapshot) throw new Error("Expected late snapshot");
    expect(
      late.frames.filter((frame) => frame.type === FrameType.SYNC_CHUNK).length,
    ).toBeGreaterThan(1);
    applySyncFrame(lateDoc, snapshot);
    expect(
      getRoomRoots(lateDoc).elements.get("note")?.get("text")?.toString(),
    ).toBe(body);
  } finally {
    doc.destroy();
    observed.destroy();
    lateDoc.destroy();
  }
});

it("closes oversized messages, out-of-order fragments and rejected writes without ACK", async () => {
  const { connect, roomId } = await fixture();
  const id = await roomId();
  const observer = connect(id);
  await ready(observer);

  const large = connect(id);
  await ready(large);
  large.socket.send(new Uint8Array(65_537));
  expect((await large.closed)?.code).toBe(1009);

  const unordered = connect(id);
  await ready(unordered);
  const frames = encodeSyncFrames(new Uint8Array(60_001), 1, 20);
  const second = frames.at(1);
  if (!second) throw new Error("Expected second fragment");
  unordered.socket.send(second);
  expect(await unordered.closed).toEqual({
    code: 1008,
    reason: "PROTOCOL_ERROR",
  });

  const interleaved = connect(id);
  await ready(interleaved);
  const first = frames.at(0);
  const another = encodeSyncFrames(new Uint8Array(60_001), 2, 21).at(0);
  if (!first || !another) throw new Error("Expected initial fragments");
  interleaved.socket.send(first);
  interleaved.socket.send(another);
  expect(await interleaved.closed).toEqual({
    code: 1008,
    reason: "PROTOCOL_ERROR",
  });

  const tooMany = connect(id);
  await ready(tooMany);
  tooMany.socket.send(
    encoding.encode((encoder) => {
      encoding.writeUint8(encoder, FrameType.SYNC_CHUNK);
      for (const value of [1, 20, 0, 73, 60_001])
        encoding.writeVarUint(encoder, value);
      encoding.writeUint8(encoder, 0);
    }),
  );
  expect(await tooMany.closed).toEqual({
    code: 1008,
    reason: "PROTOCOL_ERROR",
  });

  const rejected = connect(id);
  await ready(rejected);
  const empty = new Y.Doc();
  try {
    empty.getMap("extra").set("ordinary", "offline");
    sendSync(
      rejected,
      encoding.encode((encoder) =>
        sync.writeUpdate(encoder, Y.encodeStateAsUpdate(empty)),
      ),
      0,
    );
    expect(await rejected.closed).toEqual({
      code: 1008,
      reason: "PROTOCOL_ERROR",
    });
    expect(
      rejected.frames.some((frame) => frame.type === FrameType.SYNC_ACK),
    ).toBe(false);
    expect(readSyncFrames(observer.frames).map(syncType)).toEqual([
      sync.messageYjsSyncStep1,
    ]);
  } finally {
    empty.destroy();
  }
});

function awarenessState(id: number, clock: number, state: unknown) {
  return encodeFrame({
    type: FrameType.AWARENESS,
    payload: encoding.encode((encoder) => {
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint(encoder, id);
      encoding.writeVarUint(encoder, clock);
      encoding.writeVarString(encoder, JSON.stringify(state));
    }),
  });
}

it("replays Awareness per connection, enforces ownership and broadcasts a removal on close", async () => {
  const { connect, roomId } = await fixture();
  const id = await roomId();
  const left = connect(id);
  const right = connect(id);
  await Promise.all([ready(left), ready(right)]);
  const first = awarenessState(100, 1, { nickname: "left" });
  const second = awarenessState(200, 1, { nickname: "right" });
  left.socket.send(first);
  right.socket.send(second);
  await vi.waitFor(() =>
    expect(right.frames).toContainEqual(decodeFrame(first)),
  );
  await vi.waitFor(() =>
    expect(left.frames).toContainEqual(decodeFrame(second)),
  );

  const late = connect(id);
  await ready(late);
  await vi.waitFor(() =>
    expect(late.frames).toEqual(
      expect.arrayContaining([decodeFrame(first), decodeFrame(second)]),
    ),
  );

  const disputed = awarenessState(100, 2, { nickname: "late" });
  late.socket.send(disputed);
  const latePresence = awarenessState(300, 1, { nickname: "late" });
  late.socket.send(latePresence);
  await vi.waitFor(() =>
    expect(right.frames).toContainEqual(decodeFrame(latePresence)),
  );
  expect(right.frames).not.toContainEqual(decodeFrame(disputed));

  const attempted = awarenessState(100, 2, null);
  right.socket.send(attempted);
  const changed = awarenessState(200, 2, { nickname: "right moved" });
  right.socket.send(changed);
  await vi.waitFor(() =>
    expect(late.frames).toContainEqual(decodeFrame(changed)),
  );
  expect(late.frames).not.toContainEqual(decodeFrame(attempted));

  left.socket.close();
  await left.closed;
  await vi.waitFor(() =>
    expect(late.frames).toContainEqual(
      decodeFrame(awarenessState(100, 1, null)),
    ),
  );
});

function manualClock() {
  let now = 1000;
  const tasks = new Set<{ due: number; fire: () => void }>();
  const clock: Clock = {
    now: () => now,
    setTimeout(fire, delay) {
      const task = { due: now + delay, fire };
      tasks.add(task);
      return () => {
        tasks.delete(task);
      };
    },
  };
  return {
    clock,
    hasDeadline(delay: number): boolean {
      return [...tasks].some((task) => task.due === now + delay);
    },
    advance(delay: number) {
      const end = now + delay;
      for (;;) {
        const next = [...tasks]
          .filter((task) => task.due <= end)
          .sort((a, b) => a.due - b.due)
          .at(0);
        if (!next) break;
        now = next.due;
        tasks.delete(next);
        next.fire();
      }
      now = end;
    },
  };
}

it("drops unfinished transfers at 10 seconds and silent peers at 12 seconds", async () => {
  const { clock, advance, hasDeadline } = manualClock();
  const { connect, roomId, store } = await fixture(clock);
  const id = await roomId();
  const fragment = connect(id, { origin: ORIGIN, autoPong: false });
  const silent = connect(id, { origin: ORIGIN, autoPong: false });
  const healthy = connect(id);
  await Promise.all([ready(fragment), ready(silent), ready(healthy)]);
  const presence = awarenessState(123, 1, { nickname: "silent" });
  silent.socket.send(presence);
  await vi.waitFor(() =>
    expect(healthy.frames).toContainEqual(decodeFrame(presence)),
  );
  const part = encodeSyncFrames(new Uint8Array(60_001), 1, 9).at(0);
  if (!part) throw new Error("Expected first fragment");
  fragment.socket.send(part);
  const marker = awarenessState(321, 1, { nickname: "fragment" });
  fragment.socket.send(marker);
  await vi.waitFor(() =>
    expect(healthy.frames).toContainEqual(decodeFrame(marker)),
  );

  const healthyPong = once(healthy.socket, "ping");
  advance(5000);
  await healthyPong;
  await vi.waitFor(() => expect(hasDeadline(12_000)).toBe(true));
  advance(5000);
  expect((await fragment.closed)?.code).toBe(1008);
  advance(2000);
  expect((await silent.closed)?.code).toBe(1006);
  await vi.waitFor(() =>
    expect(healthy.frames).toContainEqual(
      decodeFrame(awarenessState(123, 1, null)),
    ),
  );
  expect(store.getRoomMetadata(id)?.hasConnected).toBe(true);
});

it("drops a peer over the outbound buffer limit and persists activity in order", async () => {
  const { clock, advance } = manualClock();
  const { app, connect, roomId, store, logs } = await fixture(clock);
  const id = await roomId();
  advance(100);
  const peer = connect(id);
  await ready(peer);
  expect(store.getRoomMetadata(id)).toMatchObject({
    hasConnected: true,
    lastActiveAt: 1100,
  });

  const manager = app.getDecorator<RoomManager>("roomManager");
  const marker = {};
  const lookup = manager.connect(id, marker);
  if (!lookup.ok) throw new Error("Expected active room");
  manager.disconnect(lookup.room, marker);
  const transport = [...lookup.room.connections].find(
    (connection) => connection instanceof WebSocket,
  );
  if (!transport) throw new Error("Expected real transport");

  const doc = new Y.Doc();
  try {
    advance(50);
    getRoomRoots(doc).elements.set("note", new Y.Map([["type", "sticky"]]));
    sendSync(
      peer,
      encoding.encode((encoder) =>
        sync.writeUpdate(encoder, Y.encodeStateAsUpdate(doc)),
      ),
      1,
    );
    await vi.waitFor(() =>
      expect(peer.frames).toContainEqual(
        expect.objectContaining({
          type: FrameType.SYNC_ACK,
          ackedSeq: 1,
          serverTimeMs: 1150,
        }),
      ),
    );
    expect(store.getRoomMetadata(id)?.lastActiveAt).toBe(1100);
    advance(500);
    expect(store.getRoomMetadata(id)).toMatchObject({
      lastActiveAt: 1150,
      objectCount: 1,
    });

    advance(50);
    Object.defineProperty(transport, "bufferedAmount", { value: 8_388_609 });
    sendStep1(peer, doc);
    expect((await peer.closed)?.code).toBe(1006);
    await vi.waitFor(() =>
      expect(store.getRoomMetadata(id)?.lastActiveAt).toBe(1700),
    );
    expect(logs()).toContain('"event":"ws_backpressure"');
    expect(logs()).not.toContain(id);
  } finally {
    doc.destroy();
  }
});
