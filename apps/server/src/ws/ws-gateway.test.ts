import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import pino from "pino";
import { afterEach, expect, it, vi } from "vitest";
import WebSocket from "ws";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import {
  ChunkReassembler,
  CURSOR_QUERY,
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  encodeUuidSelection,
  FrameType,
  getRoomRoots,
  SYNC_CHUNK_BYTES,
  type ProtocolFrame,
  type SyncFrame,
} from "@tietie/shared";
import { createApp, shutdown } from "../app.js";
import { systemClock, type Clock } from "../clock.js";
import { readConfig } from "../config.js";
import type { RoomManager } from "../rooms/room-manager.js";
import { openStore } from "../storage.js";
import { restoreRoomDoc, SqliteRoomStore } from "../storage/sqlite-store.js";

const ORIGIN = "https://board.example.org";
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

async function fixture(clock: Clock = systemClock) {
  const directory = mkdtempSync(join(tmpdir(), "tietie-ws-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db, clock);
  const config = readConfig({ PUBLIC_ORIGIN: ORIGIN });
  let logs = "";
  const app = createApp(
    config,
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
    let transport: Socket | undefined;
    socket.once("upgrade", (response) => {
      transport = response.socket;
    });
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
    return {
      socket,
      frames,
      closed,
      receivedBytes: () => transport?.bytesRead ?? 0,
    };
  }
  async function roomId() {
    const response = await app.inject({ method: "POST", url: "/api/rooms" });
    expect(response.statusCode).toBe(201);
    return response.json<{ roomId: string }>().roomId;
  }
  return {
    app,
    config,
    db,
    directory,
    store,
    connect,
    roomId,
    logs: () => logs,
  };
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

function readSyncFrames(frames: ProtocolFrame[], offset = 0) {
  const resolved: SyncFrame[] = [];
  const chunks = new ChunkReassembler(systemClock, () => {});
  let chunkStart = 0;
  try {
    for (const [index, frame] of frames.entries()) {
      if (frame.type === FrameType.SYNC) {
        if (chunks.active) throw new Error("Interrupted sync transfer");
        if (index >= offset) resolved.push(frame);
      } else if (frame.type === FrameType.SYNC_CHUNK) {
        if (frame.chunkIndex === 0) chunkStart = index;
        const complete = chunks.add(frame);
        if (complete && chunkStart >= offset) resolved.push(complete);
      }
    }
    return resolved;
  } finally {
    chunks.clear();
  }
}

function applySyncFrame(doc: Y.Doc, frame: SyncFrame) {
  sync.readSyncMessage(
    decoding.createDecoder(frame.payload),
    encoding.createEncoder(),
    doc,
    null,
  );
}

it("reads transfers that started after the observation boundary", () => {
  const payload = new Uint8Array(SYNC_CHUNK_BYTES + 1);
  const previous = encodeSyncFrames(payload, 0, 30);
  payload[0] = 1;
  const current = encodeSyncFrames(payload, 0, 31);
  const frames = [...previous, ...current].map((bytes) => decodeFrame(bytes));
  expect(readSyncFrames(frames, 1).map((frame) => frame.payload[0])).toEqual([
    1,
  ]);
});

it.each([1, SYNC_CHUNK_BYTES + 1])(
  "rejects a %i-byte sync message interleaved with a chunk transfer",
  (size) => {
    const transfer = encodeSyncFrames(
      new Uint8Array(SYNC_CHUNK_BYTES + 1),
      0,
      30,
    );
    const next = encodeSyncFrames(new Uint8Array(size), 0, 31);
    const frames = [...transfer.slice(0, 1), ...next, ...transfer.slice(1)].map(
      (bytes) => decodeFrame(bytes),
    );
    expect(() => readSyncFrames(frames)).toThrow();
  },
);

it("rejects new rooms at the total room limit and keeps the existing room", async () => {
  const { app, config, connect, roomId, store } = await fixture();
  config.maxTotalRooms = 1;
  const id = await roomId();
  const denied = await app.inject({ method: "POST", url: "/api/rooms" });
  expect(denied.statusCode).toBe(503);
  expect(denied.json()).toEqual({ code: "STORAGE_CAPACITY_EXCEEDED" });
  expect(store.getRoomMetadata(id)).toBeDefined();
  await ready(connect(id));
});

it("returns 4503 until an idle document can be evicted for a new connection", async () => {
  const { app, config, connect, roomId, store } = await fixture();
  config.maxActiveRoomsInMemory = 1;
  const originalId = await roomId();
  const nextId = await roomId();
  const original = connect(originalId);
  await ready(original);
  expect(await connect(nextId).closed).toEqual({
    code: 4503,
    reason: "SERVER_BUSY",
  });
  expect((await app.inject("/readyz")).json()).toMatchObject({
    activeRooms: 1,
  });
  original.socket.close();
  await original.closed;
  await ready(connect(nextId));
  expect((await app.inject("/readyz")).json()).toMatchObject({
    activeRooms: 1,
  });
  expect(store.getRoomMetadata(originalId)?.hasConnected).toBe(true);
});

it("rejects a large write that cannot fit without blocking a smaller write in another room", async () => {
  const { app, config, connect, roomId, store } = await fixture();
  const first = await roomId();
  const second = await roomId();
  const writer = connect(first);
  const sameRoom = connect(first);
  const observer = connect(second);
  await Promise.all([ready(writer), ready(sameRoom), ready(observer)]);
  config.maxStorageBytes = store.diskBytes() + config.walReserveBytes + 1_024;

  const sendText = (peer: Peer, text: string) => {
    const doc = new Y.Doc();
    try {
      getRoomRoots(doc).elements.set(
        "note",
        new Y.Map<unknown>([
          ["type", "sticky"],
          ["text", new Y.Text(text)],
        ]),
      );
      sendSync(
        peer,
        encoding.encode((encoder) =>
          sync.writeUpdate(encoder, Y.encodeStateAsUpdate(doc)),
        ),
        1,
      );
    } finally {
      doc.destroy();
    }
  };
  const ack = expect.objectContaining({
    type: FrameType.SYNC_ACK,
    ackedSeq: 1,
  });
  const capacity = {
    type: FrameType.CTRL,
    message: { type: "STORAGE_CAPACITY_EXCEEDED" },
  };
  sendText(writer, "x".repeat(4096));
  expect(await writer.closed).toEqual({
    code: 4413,
    reason: "STORAGE_CAPACITY_EXCEEDED",
  });
  expect(writer.frames).toContainEqual(capacity);
  expect(writer.frames).not.toContainEqual(ack);

  const rooms = app.getDecorator<RoomManager>("roomManager");
  expect(rooms.describeRoom(second)?.isStorageFull).toBe(false);
  sendText(observer, "small write");
  await vi.waitFor(() => expect(observer.frames).toContainEqual(ack));
  expect(observer.frames).not.toContainEqual(capacity);
  expect(sameRoom.frames).not.toContainEqual(capacity);
  expect(store.readRoom(first)?.objectCount).toBe(0);
});

it.each([
  "reserve exhausted",
  "transaction rolled back",
  "checkpoint busy",
  "reclaimed",
])(
  "handles a site-limited deletion with %s",
  async (scenario) => {
    const { app, config, db, directory, connect, roomId, store } =
      await fixture();
    config.flushDebounceMs = 20_000;
    config.flushMaxWaitMs = 20_000;
    const id = await roomId();
    const initial = store.readRoom(id);
    if (!initial) throw new Error("Expected room metadata");
    const doc = restoreRoomDoc(initial);
    let reader: Database.Database | undefined;
    const elements = getRoomRoots(doc).elements;
    const put = (key: string, size: number) =>
      elements.set(
        key,
        new Y.Map<unknown>([
          ["type", "sticky"],
          ["text", new Y.Text("x".repeat(size))],
        ]),
      );
    const send = (peer: Peer, update: Uint8Array, seq: number) =>
      sendSync(
        peer,
        encoding.encode((encoder) => sync.writeUpdate(encoder, update)),
        seq,
      );
    const ack = (ackedSeq: number) =>
      expect.objectContaining({ type: FrameType.SYNC_ACK, ackedSeq });
    const full = {
      type: FrameType.CTRL,
      message: { type: "STORAGE_CAPACITY_EXCEEDED" },
    };
    try {
      put("big", 240_000);
      store.replaceSnapshot(
        id,
        Y.encodeStateAsUpdate(doc),
        { title: initial.title, objectCount: 1 },
        initial.lastActiveAt,
      );
      const writer = connect(id);
      const observer = connect(id);
      await Promise.all([ready(writer), ready(observer)]);
      let vector = Y.encodeStateVector(doc);
      put("pending", 128);
      send(writer, Y.encodeStateAsUpdate(doc, vector), 1);
      await vi.waitFor(() => expect(writer.frames).toContainEqual(ack(1)));
      await vi.waitFor(() =>
        expect(readSyncFrames(observer.frames)).toHaveLength(2),
      );
      db.pragma("busy_timeout = 0");
      expect(store.checkpoint()).toBe(true);
      const used = store.diskBytes();
      config.walReserveBytes = 1_048_576;
      config.maxStorageBytes =
        used +
        (scenario === "reserve exhausted" ? 8_192 : config.walReserveBytes);
      const denied = await app.inject({ method: "POST", url: "/api/rooms" });
      expect(denied.statusCode).toBe(503);
      expect(denied.json()).toEqual({ code: "STORAGE_CAPACITY_EXCEEDED" });

      const growth = new Y.Doc();
      try {
        growth.getMap("extra").set("value", "more data");
        send(writer, Y.encodeStateAsUpdate(growth), 2);
      } finally {
        growth.destroy();
      }
      expect(await writer.closed).toEqual({
        code: 4413,
        reason: "STORAGE_CAPACITY_EXCEEDED",
      });
      expect(writer.frames).toContainEqual(full);
      expect(writer.frames).not.toContainEqual(ack(2));
      expect(readSyncFrames(observer.frames)).toHaveLength(2);

      const deleting = connect(id);
      await ready(deleting);
      const previous = store.readRoom(id);
      if (scenario === "transaction rolled back") {
        db.exec(`
          CREATE TEMP TRIGGER reject_snapshot BEFORE UPDATE OF snapshot ON rooms
          BEGIN SELECT RAISE(ABORT, 'test transaction rollback'); END
        `);
      }
      if (scenario === "checkpoint busy") {
        reader = new Database(db.name, { readonly: true });
        reader.exec("BEGIN");
        expect(reader.prepare("SELECT count(*) FROM rooms").pluck().get()).toBe(
          1,
        );
      }
      vector = Y.encodeStateVector(doc);
      elements.delete("big");
      send(deleting, Y.encodeStateAsUpdate(doc, vector), 1);

      if (
        scenario === "reserve exhausted" ||
        scenario === "transaction rolled back"
      ) {
        expect((await deleting.closed)?.code).toBe(
          scenario === "reserve exhausted" ? 4413 : 1011,
        );
        expect(deleting.frames).not.toContainEqual(ack(1));
        expect(readSyncFrames(observer.frames)).toHaveLength(2);
        expect(store.readRoom(id)).toEqual(previous);
        const rooms = app.getDecorator<RoomManager>("roomManager");
        expect(rooms.describeRoom(id)?.isStorageFull).toBe(true);
        if (scenario === "transaction rolled back")
          db.exec("DROP TRIGGER reject_snapshot");
        await app.close();
        const reopenedDb = openStore(directory);
        try {
          const persisted = new SqliteRoomStore(reopenedDb).readRoom(id);
          if (!persisted) throw new Error("Expected retained room");
          const reloaded = restoreRoomDoc(persisted);
          try {
            expect([...getRoomRoots(reloaded).elements.keys()].sort()).toEqual([
              "big",
              "pending",
            ]);
          } finally {
            reloaded.destroy();
          }
        } finally {
          reopenedDb.close();
        }
        return;
      }

      await vi.waitFor(() => expect(deleting.frames).toContainEqual(ack(1)));
      await vi.waitFor(() =>
        expect(readSyncFrames(observer.frames)).toHaveLength(3),
      );
      expect(store.readRoom(id)).toMatchObject({ objectCount: 1, updates: [] });
      if (reader) {
        const reply = await app.inject({ method: "POST", url: "/api/rooms" });
        expect(reply.statusCode).toBe(503);
        const blocked = connect(id);
        await ready(blocked);
        expect(blocked.frames[0]).toMatchObject({
          message: { type: "SESSION_READY", isStorageFull: true },
        });
        reader.close();
        reader = undefined;
      }

      await vi.waitFor(
        () =>
          expect(observer.frames).toContainEqual({
            type: FrameType.CTRL,
            message: { type: "ROOM_WRITABLE" },
          }),
        { timeout: 5_000 },
      );
      expect(store.diskBytes() + config.walReserveBytes).toBeLessThan(
        config.maxStorageBytes,
      );
      vector = Y.encodeStateVector(doc);
      put("resumed", 16);
      send(deleting, Y.encodeStateAsUpdate(doc, vector), 2);
      await vi.waitFor(() => expect(deleting.frames).toContainEqual(ack(2)));
      await app.close();
      const reopenedDb = openStore(directory);
      try {
        const persisted = new SqliteRoomStore(reopenedDb).readRoom(id);
        if (!persisted) throw new Error("Expected retained room");
        const reloaded = restoreRoomDoc(persisted);
        try {
          expect(Y.encodeStateAsUpdate(reloaded)).toEqual(
            Y.encodeStateAsUpdate(doc),
          );
        } finally {
          reloaded.destroy();
        }
      } finally {
        reopenedDb.close();
      }
    } finally {
      reader?.close();
      doc.destroy();
    }
  },
  15_000,
);

it.each([128, 4_192_000])(
  "preserves the authoritative snapshot on overflow with %i existing content bytes",
  async (initialBytes) => {
    const { connect, roomId, store } = await fixture();
    const id = await roomId();
    const writer = connect(id);
    const observer = connect(id);
    await Promise.all([ready(writer), ready(observer)]);
    const authored = new Y.Doc();
    const before = new Y.Doc();
    const after = new Y.Doc();
    try {
      const elements = getRoomRoots(authored).elements;
      elements.set(
        "kept",
        new Y.Map<unknown>([
          ["type", "sticky"],
          ["text", new Y.Text("x".repeat(initialBytes))],
        ]),
      );
      const write = (peer: Peer, update: Uint8Array, seq: number) =>
        sendSync(
          peer,
          encoding.encode((encoder) => sync.writeUpdate(encoder, update)),
          seq,
        );
      const ack = (ackedSeq: number) =>
        expect.objectContaining({ type: FrameType.SYNC_ACK, ackedSeq });
      async function pull(peer: Peer, doc: Y.Doc) {
        const offset = peer.frames.length;
        sendStep1(peer, doc);
        await vi.waitFor(() => {
          const step = readSyncFrames(peer.frames, offset).find(
            (frame) => syncType(frame) === sync.messageYjsSyncStep2,
          );
          if (!step) throw new Error("Expected authoritative snapshot");
          applySyncFrame(doc, step);
        });
      }

      write(writer, Y.encodeStateAsUpdate(authored), 1);
      await vi.waitFor(() => expect(writer.frames).toContainEqual(ack(1)));
      await pull(observer, before);
      const previous = Y.encodeStateAsUpdate(before);
      const prior = Y.encodeStateVector(authored);
      elements.set(
        "overflow",
        new Y.Map<unknown>([
          ["type", "sticky"],
          ["text", new Y.Text("y".repeat(4_194_304 - initialBytes))],
        ]),
      );
      write(writer, Y.encodeStateAsUpdate(authored, prior), 2);
      expect(await writer.closed).toEqual({
        code: 4413,
        reason: "ROOM_STORAGE_FULL",
      });
      const full = expect.objectContaining({
        type: FrameType.CTRL,
        message: { type: "ROOM_STORAGE_FULL", storageBytes: previous.length },
      });
      expect(writer.frames).toContainEqual(full);
      expect(writer.frames).not.toContainEqual(ack(2));
      await vi.waitFor(() => expect(observer.frames).toContainEqual(full));
      expect(store.getRoomMetadata(id)?.isFull).toBe(true);

      const late = connect(id);
      await ready(late);
      expect(late.frames[0]).toMatchObject({
        message: { type: "SESSION_READY", isStorageFull: true },
      });
      await pull(late, after);
      expect(Y.encodeStateAsUpdate(after)).toEqual(previous);

      // An already-integrated write must still ACK when a client reconnects.
      write(late, previous, 1);
      await vi.waitFor(() => expect(late.frames).toContainEqual(ack(1)));

      const vector = Y.encodeStateVector(after);
      const target = getRoomRoots(after).elements;
      after.transact(() => {
        target.delete("kept");
        target.set("replacement", new Y.Map<unknown>([["type", "sticky"]]));
      });
      write(late, Y.encodeStateAsUpdate(after, vector), 2);
      expect(await late.closed).toEqual({
        code: 4413,
        reason: "ROOM_STORAGE_FULL",
      });
      expect(late.frames).not.toContainEqual(ack(2));
      expect(store.getRoomMetadata(id)?.isFull).toBe(true);

      const removeFrom = Y.encodeStateVector(before);
      getRoomRoots(before).elements.delete("kept");
      write(observer, Y.encodeStateAsUpdate(before, removeFrom), 1);
      await vi.waitFor(() => expect(observer.frames).toContainEqual(ack(1)));
      expect(observer.frames).toContainEqual({
        type: FrameType.CTRL,
        message: { type: "ROOM_WRITABLE" },
      });
      expect(store.readRoom(id)).toMatchObject({
        isFull: false,
        objectCount: 0,
        updates: [],
      });
    } finally {
      authored.destroy();
      before.destroy();
      after.destroy();
    }
  },
  15_000,
);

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
  const plainDoc = new Y.Doc();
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
    expect(late.socket.extensions).toContain("permessage-deflate");
    const beforeFirst = late.receivedBytes();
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
    // Compare the same requested content on the wire before applying it.
    const afterFirst = late.receivedBytes();
    expect(afterFirst - beforeFirst).toBeGreaterThan(0);
    expect(afterFirst - beforeFirst).toBeLessThan(snapshot.payload.length / 4);
    const offset = late.frames.length;
    sendStep1(late, lateDoc);
    await vi.waitFor(() =>
      expect(
        readSyncFrames(late.frames, offset).some(
          (frame) => syncType(frame) === sync.messageYjsSyncStep2,
        ),
      ).toBe(true),
    );
    expect(late.receivedBytes() - afterFirst).toBeGreaterThan(
      snapshot.payload.length,
    );
    expect(
      late.frames
        .slice(0, offset)
        .filter((frame) => frame.type === FrameType.SYNC_CHUNK).length,
    ).toBeGreaterThan(1);
    applySyncFrame(lateDoc, snapshot);
    expect(
      getRoomRoots(lateDoc).elements.get("note")?.get("text")?.toString(),
    ).toBe(body);

    // The same room can serve compressed and plain peers concurrently.
    const plain = connect(id, { origin: ORIGIN, perMessageDeflate: false });
    await ready(plain);
    expect(plain.socket.extensions).toBe("");
    const beforePlain = plain.receivedBytes();
    sendStep1(plain, plainDoc);
    const uncompressed = await vi.waitFor(() => {
      const reply = readSyncFrames(plain.frames).find(
        (frame) => syncType(frame) === sync.messageYjsSyncStep2,
      );
      if (!reply) throw new Error("Expected uncompressed snapshot");
      return reply;
    });
    expect(plain.receivedBytes() - beforePlain).toBeGreaterThan(
      snapshot.payload.length,
    );
    expect(
      plain.frames.filter((frame) => frame.type === FrameType.SYNC_CHUNK)
        .length,
    ).toBeGreaterThan(1);
    applySyncFrame(plainDoc, uncompressed);
    expect(
      getRoomRoots(plainDoc).elements.get("note")?.get("text")?.toString(),
    ).toBe(body);
  } finally {
    doc.destroy();
    observed.destroy();
    lateDoc.destroy();
    plainDoc.destroy();
  }
});

it("delivers the first snapshot above a small socket buffer limit", async () => {
  const { config, store, connect, roomId, logs } = await fixture();
  config.maxWsBufferedBytes = 131072;
  const id = await roomId();
  const initial = store.readRoom(id)!;
  const doc = restoreRoomDoc(initial);
  const copy = new Y.Doc();
  try {
    const body = "t".repeat(250000);
    getRoomRoots(doc).elements.set(
      "note",
      new Y.Map<unknown>([
        ["type", "sticky"],
        ["text", new Y.Text(body)],
      ]),
    );
    store.replaceSnapshot(
      id,
      Y.encodeStateAsUpdate(doc),
      { title: initial.title, objectCount: 1 },
      initial.lastActiveAt,
    );
    const peer = connect(id);
    await ready(peer);
    expect(peer.socket.extensions).toContain("permessage-deflate");
    sendStep1(peer, copy);
    const reply = await vi.waitFor(() => {
      const frame = readSyncFrames(peer.frames).find(
        (f) => syncType(f) === sync.messageYjsSyncStep2,
      );
      if (!frame) throw Error("Missing initial snapshot");
      return frame;
    });
    expect(reply.payload.length).toBeGreaterThan(config.maxWsBufferedBytes);
    applySyncFrame(copy, reply);
    expect(
      getRoomRoots(copy).elements.get("note")?.get("text")?.toString() === body,
    ).toBe(true);
    expect(logs().includes("ws_backpressure")).toBe(false);
  } finally {
    doc.destroy();
    copy.destroy();
  }
});

it("keeps the inbound frame limit without WebSocket compression", async () => {
  const { connect, roomId } = await fixture();
  const peer = connect(await roomId(), {
    origin: ORIGIN,
    perMessageDeflate: false,
  });
  await ready(peer);
  peer.socket.send(new Uint8Array(65_537));
  expect((await peer.closed)?.code).toBe(1009);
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

it("negotiates cursor frames per socket and replays the latest full selection to late peers", async () => {
  const { connect, roomId } = await fixture();
  const id = await roomId();
  const url = id + "?" + CURSOR_QUERY;
  const sender = connect(url);
  const modern = connect(url);
  const legacy = connect(id);
  await Promise.all([sender, modern, legacy].map(ready));
  expect(modern.frames[0]).toMatchObject({ message: { cursorFrames: true } });
  expect(legacy.frames[0]).not.toMatchObject({
    message: { cursorFrames: true },
  });
  const state = {
    nickname: "松果",
    color: "orange",
    cursor: { x: 1, y: 2 },
    selection: encodeUuidSelection(
      Array.from(
        { length: 500 },
        (_, index) =>
          "00000000-0000-4000-8000-" + String(index).padStart(12, "0"),
      ),
    ),
  };
  const delta = {
    type: FrameType.CURSOR,
    clientId: 123,
    baseClock: 1,
    clock: 3,
    cursor: { x: -4.2, y: 200 },
  } as const;
  const full = awarenessState(123, 1, state);
  const moved = awarenessState(123, 3, { ...state, cursor: delta.cursor });
  const compact = encodeFrame(delta);
  expect(compact.byteLength).toBeLessThan(20);
  expect(moved.byteLength).toBeGreaterThan(10_000);
  sender.socket.send(compact); // no base
  sender.socket.send(full);
  await vi.waitFor(() =>
    expect(modern.frames).toContainEqual(decodeFrame(full)),
  );
  modern.socket.send(compact); // another connection's identity
  sender.socket.send(encodeFrame({ ...delta, baseClock: 2 })); // missed selection update
  sender.socket.send(encodeFrame({ ...delta, clientId: 124 }));
  sender.socket.send(compact);
  sender.socket.send(compact);
  sender.socket.send(encodeFrame({ ...delta, clock: 2 }));
  await vi.waitFor(() =>
    expect(legacy.frames).toContainEqual(decodeFrame(moved)),
  );
  const late = connect(url);
  await ready(late);
  await vi.waitFor(() =>
    expect(late.frames).toContainEqual(decodeFrame(moved)),
  );
  const cleared = awarenessState(123, 4, { ...state, selection: "" });
  sender.socket.send(cleared);
  sender.socket.send(encodeFrame({ ...delta, clock: 5 }));
  const next = { ...delta, baseClock: 4, clock: 6 };
  sender.socket.send(encodeFrame(next));
  sender.socket.close();
  await sender.closed;
  const removal = decodeFrame(awarenessState(123, 6, null));
  await vi.waitFor(() => expect(modern.frames).toContainEqual(removal));
  expect(modern.frames.filter((f) => f.type === FrameType.CURSOR)).toEqual([
    delta,
    next,
  ]);
  expect(legacy.frames.some((f) => f.type === FrameType.CURSOR)).toBe(false);
  await vi.waitFor(() => expect(late.frames).toContainEqual(removal));
  expect(late.frames.filter((f) => f.type === FrameType.CURSOR)).toEqual([
    next,
  ]);
  expect(legacy.frames).toContainEqual(
    decodeFrame(
      awarenessState(123, 6, { ...state, cursor: delta.cursor, selection: "" }),
    ),
  );
});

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

it("withholds further ACKs after a timed write failure and accepts a retry after recovery", async () => {
  const { clock, advance } = manualClock();
  const { connect, db, roomId, store, logs } = await fixture(clock);
  const id = await roomId();
  const saved = store.readRoom(id);
  if (!saved) throw new Error("Expected a room");
  const first = restoreRoomDoc(saved);
  const second = new Y.Doc();
  const send = (peer: Peer, update: Uint8Array, seq: number) =>
    sendSync(
      peer,
      encoding.encode((encoder) => sync.writeUpdate(encoder, update)),
      seq,
    );
  const ack = (ackedSeq: number) =>
    expect.objectContaining({ type: FrameType.SYNC_ACK, ackedSeq });
  try {
    const writer = connect(id);
    const observer = connect(id);
    await Promise.all([ready(writer), ready(observer)]);
    const vector = Y.encodeStateVector(first);
    getRoomRoots(first).elements.set("first", new Y.Map([["type", "sticky"]]));
    send(writer, Y.encodeStateAsUpdate(first, vector), 1);
    await vi.waitFor(() => expect(writer.frames).toContainEqual(ack(1)));
    await vi.waitFor(() =>
      expect(readSyncFrames(observer.frames)).toHaveLength(2),
    );
    db.exec(
      "CREATE TEMP TRIGGER reject_update BEFORE INSERT ON room_updates BEGIN SELECT RAISE(ABORT, 'test flush failure'); END",
    );
    advance(500);
    expect(logs()).toContain('"event":"room_storage_failed"');
    expect(store.readRoom(id)?.updates).toHaveLength(0);

    Y.applyUpdate(second, Y.encodeStateAsUpdate(first));
    const basis = Y.encodeStateVector(second);
    getRoomRoots(second).elements.set(
      "second",
      new Y.Map([["type", "sticky"]]),
    );
    const update = Y.encodeStateAsUpdate(second, basis);
    send(writer, update, 2);
    await vi.waitFor(() => {
      expect(writer.frames).not.toContainEqual(ack(2));
      expect(writer.socket.readyState).toBe(WebSocket.CLOSED);
    });
    expect((await writer.closed)?.code).toBe(4503);
    expect(readSyncFrames(observer.frames)).toHaveLength(2);

    db.exec("DROP TRIGGER reject_update");
    advance(500);
    expect(store.readRoom(id)?.objectCount).toBe(1);
    const retry = connect(id);
    await ready(retry);
    send(retry, update, 1);
    await vi.waitFor(() => expect(retry.frames).toContainEqual(ack(1)));
    advance(500);
    expect(store.readRoom(id)?.objectCount).toBe(2);
  } finally {
    db.exec("DROP TRIGGER IF EXISTS reject_update");
    first.destroy();
    second.destroy();
  }
});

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

function viaProxy(address: string): WebSocket.ClientOptions {
  return { origin: ORIGIN, headers: { "X-Real-IP": address } };
}

function rejectedUpgrade(peer: Peer): Promise<number | undefined> {
  return new Promise((resolve) => {
    peer.socket.once("unexpected-response", (_request, response) => {
      response.resume();
      peer.socket.terminate();
      resolve(response.statusCode);
    });
  });
}

it("enforces independent minute and day creation limits and refills the lookup bucket", async () => {
  const { clock, advance } = manualClock();
  const { app, roomId } = await fixture(clock);
  const make = () =>
    app.inject({
      method: "POST",
      url: "/api/rooms",
      remoteAddress: "192.0.2.20",
    });
  let lastRoom = "";
  for (let minute = 0; minute < 6; minute++) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const reply = await make();
      expect(reply.statusCode).toBe(201);
      lastRoom = reply.json<{ roomId: string }>().roomId;
    }
    if (minute === 0) {
      const denied = await make();
      expect(denied.statusCode).toBe(429);
      expect(denied.headers["retry-after"]).toBe("60");
      expect(denied.json()).toEqual({
        code: "RATE_LIMITED",
        retryAfterSec: 60,
      });
    }
    advance(60_000);
  }
  const daily = await make();
  expect(daily.statusCode).toBe(429);
  expect(daily.headers["retry-after"]).toBe(String(86_400 - 6 * 60));
  await roomId();
  const lookup = () =>
    app.inject({ url: "/api/rooms/" + lastRoom, remoteAddress: "192.0.2.20" });
  for (let attempt = 0; attempt < 20; attempt++) {
    expect((await lookup()).statusCode).toBe(200);
  }
  expect((await lookup()).statusCode).toBe(429);
  advance(1_000);
  expect((await lookup()).statusCode).toBe(200);
});

it("rejects extra upgrades before opening a websocket and checks Origin first", async () => {
  const { clock, advance } = manualClock();
  const { connect, roomId } = await fixture(clock);
  const id = await roomId();
  const options = viaProxy("192.0.2.25");
  const peers = Array.from({ length: 10 }, () =>
    connect("nonexistent-id", options),
  );
  const missing = await Promise.all(peers.map(({ closed }) => closed));
  expect(missing).toEqual(
    Array.from({ length: 10 }, () => ({
      code: 4404,
      reason: "ROOM_NOT_FOUND",
    })),
  );
  expect(await rejectedUpgrade(connect(id, options))).toBe(429);
  expect(
    await rejectedUpgrade(
      connect(id, { ...options, origin: "https://other.example.org" }),
    ),
  ).toBe(403);
  advance(2_000);
  await ready(connect(id, options));
});

it("enforces the per-room IP limit and releases a slot when the connection closes", async () => {
  const { connect, roomId } = await fixture();
  const id = await roomId();
  const options = viaProxy("2001:db8:22:1::1");
  const peers = Array.from({ length: 8 }, () => connect(id, options));
  await Promise.all(peers.map(ready));
  const denied = connect(id, viaProxy("2001:db8:22:1::2"));
  expect(await denied.closed).toEqual({
    code: 4429,
    reason: "IP_ROOM_CONN_LIMIT",
  });
  peers[0]!.socket.close();
  await peers[0]!.closed;
  await ready(connect(id, options));
});

it("enforces the global IP limit across rooms and restores a slot on close", async () => {
  const { clock, advance } = manualClock();
  const { connect, roomId } = await fixture(clock);
  const rooms = await Promise.all(Array.from({ length: 5 }, roomId));
  const options = viaProxy("192.0.2.30");
  const opened: Peer[] = [];
  for (const id of rooms.slice(0, 4)) {
    for (let index = 0; index < 8; index++) {
      const peer = connect(id, options);
      await ready(peer);
      opened.push(peer);
      // The default handshake bucket replenishes one token every two seconds.
      advance(2_000);
    }
  }
  expect(await connect(rooms[4]!, options).closed).toEqual({
    code: 4429,
    reason: "IP_GLOBAL_CONN_LIMIT",
  });
  opened[0]!.socket.close();
  await opened[0]!.closed;
  await ready(connect(rooms[4]!, options));
});

it("enforces the room limit after all five addresses have eight connections", async () => {
  const { connect, roomId } = await fixture();
  const id = await roomId();
  const peers = Array.from({ length: 40 }, (_, index) =>
    connect(id, viaProxy("192.0.2." + (40 + Math.floor(index / 8)))),
  );
  await Promise.all(peers.map(ready));
  expect(await connect(id, viaProxy("192.0.2.45")).closed).toEqual({
    code: 4409,
    reason: "ROOM_FULL",
  });
  peers[0]!.socket.close();
  await peers[0]!.closed;
  await ready(connect(id, viaProxy("192.0.2.45")));
});

it("silently discards excess awareness but closes excess sync from the same connection", async () => {
  const { clock, advance } = manualClock();
  const { connect, roomId } = await fixture(clock);
  const id = await roomId();
  const sender = connect(id);
  const observer = connect(id);
  await Promise.all([ready(sender), ready(observer)]);
  for (let index = 1; index <= 41; index++) {
    sender.socket.send(awarenessState(100, index, { nickname: String(index) }));
  }
  const doc = new Y.Doc();
  try {
    sendStep1(sender, doc);
    await vi.waitFor(() => expect(sender.frames).toHaveLength(3));
    await vi.waitFor(() =>
      expect(
        observer.frames.filter(({ type }) => type === FrameType.AWARENESS),
      ).toHaveLength(40),
    );
    expect(sender.socket.readyState).toBe(WebSocket.OPEN);
    advance(40);
    sender.socket.send(awarenessState(100, 42, { nickname: "refill" }));
    await vi.waitFor(() =>
      expect(
        observer.frames.filter(({ type }) => type === FrameType.AWARENESS),
      ).toHaveLength(41),
    );
    for (let index = 0; index < 101; index++) sendStep1(sender, doc);
    expect(await sender.closed).toEqual({ code: 1008, reason: "RATE_LIMITED" });
  } finally {
    doc.destroy();
  }
});

it("shares the awareness allowance with cursors and requires negotiation", async () => {
  const { clock, advance } = manualClock();
  const { connect, roomId } = await fixture(clock);
  const id = await roomId();
  const url = id + "?" + CURSOR_QUERY;
  const sender = connect(url);
  const observer = connect(url);
  const legacy = connect(id);
  await Promise.all([sender, observer, legacy].map(ready));
  const move = (clock: number) =>
    encodeFrame({
      type: FrameType.CURSOR,
      clientId: 111,
      baseClock: 1,
      clock,
      cursor: { x: clock, y: 5 },
    });
  legacy.socket.send(move(2));
  expect(await legacy.closed).toEqual({ code: 1008, reason: "PROTOCOL_ERROR" });
  sender.socket.send(
    awarenessState(111, 1, { nickname: "A", color: "orange", selection: "" }),
  );
  for (let seq = 2; seq <= 41; seq++) sender.socket.send(move(seq));
  // A sync reply establishes that the gateway processed the entire burst.
  const doc = new Y.Doc();
  try {
    sendStep1(sender, doc);
    await vi.waitFor(() => expect(sender.frames).toHaveLength(3));
  } finally {
    doc.destroy();
  }
  advance(40);
  sender.socket.send(move(42));
  await vi.waitFor(() =>
    expect(observer.frames.at(-1)).toEqual(decodeFrame(move(42))),
  );
  expect(
    observer.frames.filter((f) => f.type === FrameType.CURSOR),
  ).toHaveLength(40);
  expect(observer.frames).not.toContainEqual(decodeFrame(move(41)));
});
