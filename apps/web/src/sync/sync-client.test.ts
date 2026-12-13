import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterEach, expect, it, vi } from "vitest";
import * as sync from "y-protocols/sync";
import * as Y from "yjs";
import {
  decodeFrame,
  encodeFrame,
  encodeSyncFrames,
  FrameType,
  getRoomRoots,
  type ProtocolFrame,
} from "@tietie/shared";
import { SyncClient, type SyncSocket } from "./sync-client";

class SocketStub implements SyncSocket {
  binaryType: BinaryType = "blob";
  extensions =
    "permessage-deflate; server_no_context_takeover; client_no_context_takeover";
  readyState: number = WebSocket.CONNECTING;
  onopen: SyncSocket["onopen"] = null;
  onmessage: SyncSocket["onmessage"] = null;
  onclose: SyncSocket["onclose"] = null;
  readonly sent: ProtocolFrame[] = [];
  onSend?: (frame: ProtocolFrame) => void;

  send(data: Uint8Array): void {
    const frame = decodeFrame(data);
    this.sent.push(frame);
    this.onSend?.(frame);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
  }

  open(): void {
    this.readyState = WebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  receive(frame: ProtocolFrame): void {
    this.receiveBytes(encodeFrame(frame));
  }

  receiveBytes(bytes: Uint8Array<ArrayBuffer>): void {
    this.onmessage?.(new MessageEvent("message", { data: bytes.buffer }));
  }

  serverClose(code: number, reason = ""): void {
    this.readyState = WebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }

  ready(schemaVersion = 1, isStorageFull = false, cursorFrames = false): void {
    this.receive({
      type: FrameType.CTRL,
      message: {
        type: "SESSION_READY",
        schemaVersion,
        isStorageFull,
        storageBytes: 160,
        maxRoomStorageBytes: 4_194_304,
        serverBuildId: "test",
        ...(cursorFrames && { cursorFrames: true }),
      },
    });
  }

  ack(ackedSeq: number): void {
    this.receive({ type: FrameType.SYNC_ACK, ackedSeq, serverTimeMs: 1000 });
  }

  requestDiff(server?: Y.Doc): void {
    const doc = server ?? new Y.Doc();
    const payload = encoding.encode((encoder) =>
      sync.writeSyncStep1(encoder, doc),
    );
    if (!server) doc.destroy();
    this.receive({ type: FrameType.SYNC, clientSeq: 0, payload });
  }
}

const clients: SyncClient[] = [];

function fixture() {
  vi.useFakeTimers();
  const sockets: SocketStub[] = [];
  const onRecovery = vi.fn();
  const onStatus = vi.fn();
  const client = new SyncClient({
    url: "ws://localhost/ws/test",
    createSocket: () => {
      const socket = new SocketStub();
      sockets.push(socket);
      return socket;
    },
    random: () => 0.5,
    onRecovery,
    onStatus,
  });
  clients.push(client);
  return {
    client,
    sockets,
    onRecovery,
    onStatus,
    socket: () => {
      const last = sockets.at(-1);
      if (!last) throw new Error("Expected constructed socket");
      return last;
    },
  };
}

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy();
  vi.useRealTimers();
});

function blockedUnload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function syncSequences(socket: SocketStub) {
  return socket.sent.flatMap((frame) =>
    frame.type === FrameType.SYNC || frame.type === FrameType.SYNC_CHUNK
      ? [frame.clientSeq]
      : [],
  );
}

function addNote(doc: Y.Doc, id: string, content = "") {
  getRoomRoots(doc).elements.set(
    id,
    new Y.Map<unknown>([
      ["type", "sticky"],
      ["text", new Y.Text(content)],
    ]),
  );
}

it("resumes sync when a reconnect no longer negotiates compression", () => {
  const { client, socket } = fixture();
  client.start();
  socket().open();
  socket().ready();
  socket().serverClose(1006);
  addNote(client.doc, "offline", "pending");
  vi.advanceTimersByTime(500);
  socket().extensions = "";
  socket().open();
  socket().ready();
  const server = new Y.Doc();
  addNote(server, "peer", "received");
  socket().requestDiff(server);
  expect(syncSequences(socket())).toEqual([0, 1]);
  for (const frame of socket().sent) {
    if (frame.type !== FrameType.SYNC) throw Error("Expected sync frame");
    const reply = encoding.createEncoder();
    sync.readSyncMessage(
      decoding.createDecoder(frame.payload),
      reply,
      server,
      null,
    );
    if (encoding.length(reply))
      socket().receive({
        type: FrameType.SYNC,
        clientSeq: 0,
        payload: encoding.toUint8Array(reply),
      });
  }
  expect(
    getRoomRoots(server).elements.get("offline")?.get("text")?.toString(),
  ).toBe("pending");
  expect(
    getRoomRoots(client.doc).elements.get("peer")?.get("text")?.toString(),
  ).toBe("received");
  expect(client.status.hasLoadedSnapshot).toBe(true);
  server.destroy();
  expect(client.status.hasUnsyncedChanges).toBe(true);
  socket().ack(1);
  expect(client.status).toMatchObject({
    state: "CONNECTED",
    hasUnsyncedChanges: false,
  });
});

it("enables compact cursors only for a connection with a positive handshake", () => {
  const { client, socket } = fixture();
  const cursor = {
    type: FrameType.CURSOR,
    clientId: 44,
    baseClock: 1,
    clock: 2,
    cursor: { x: 0, y: 7 },
  } as const;
  client.start();
  socket().open();
  socket().ready(1, false, true);
  expect(client.sendCursor(cursor)).toBe(true);
  expect(socket().sent.at(-1)).toEqual(cursor);
  socket().serverClose(1006);
  vi.advanceTimersByTime(500);
  socket().open();
  socket().ready();
  expect(client.sendCursor(cursor)).toBe(false);
  expect(socket().sent.some((frame) => frame.type === FrameType.CURSOR)).toBe(
    false,
  );
});

it("sends offline edits with their missing acknowledged dependencies and keeps leave protection until ACK", () => {
  const { client, socket } = fixture();
  addNote(client.doc, "offline");
  expect(client.status.hasUnsyncedChanges).toBe(true);
  expect(blockedUnload()).toBe(true);
  client.start();
  expect(client.status.state).toBe("CONNECTING");
  const connection = socket();
  connection.open();
  expect(connection.binaryType).toBe("arraybuffer");
  expect(client.status.state).toBe("HANDSHAKING");
  expect(connection.sent).toHaveLength(0);

  connection.ready();
  expect(client.status.state).toBe("CONNECTED");
  expect(syncSequences(connection)).toEqual([0]);
  expect(blockedUnload()).toBe(true);
  connection.requestDiff();
  expect(syncSequences(connection)).toEqual([0, 1]);
  const first = connection.sent.at(0);
  if (first?.type !== FrameType.SYNC) throw new Error("Expected sync step");
  expect(decoding.readVarUint(decoding.createDecoder(first.payload))).toBe(
    sync.messageYjsSyncStep1,
  );
  expect(blockedUnload()).toBe(true);
  connection.ack(1);
  expect(client.status).toMatchObject({
    hasUnsyncedChanges: false,
    lastSentSeq: 1,
    lastAckedSeq: 1,
  });
  expect(blockedUnload()).toBe(false);

  addNote(client.doc, "first");
  addNote(client.doc, "second");
  connection.ack(2);
  expect(client.status.hasUnsyncedChanges).toBe(true);
  expect(blockedUnload()).toBe(true);
  connection.serverClose(1006);
  expect(client.status.state).toBe("OFFLINE");
  expect(blockedUnload()).toBe(true);
  const text = getRoomRoots(client.doc).elements.get("first")?.get("text");
  if (!(text instanceof Y.Text)) throw new Error("Expected note text");
  text.insert(0, "edited offline");
  vi.advanceTimersByTime(500);
  const replacement = socket();
  expect(replacement).not.toBe(connection);
  replacement.open();
  expect(replacement.sent).toHaveLength(0);
  expect(client.status.issue).toBe("NETWORK_INTERRUPTED");
  replacement.ready();
  expect(client.status.hasUnsyncedChanges).toBe(true);
  addNote(client.doc, "during-handshake");
  expect(syncSequences(replacement)).toEqual([0]);
  const restarted = new Y.Doc();
  try {
    replacement.requestDiff(restarted);
    expect(syncSequences(replacement)).toEqual([0, 1]);
    const frame = replacement.sent.at(-1);
    if (frame?.type !== FrameType.SYNC) throw new Error("Expected sync step");
    const decoder = decoding.createDecoder(frame.payload);
    expect(decoding.readVarUint(decoder)).toBe(sync.messageYjsSyncStep2);
    Y.applyUpdate(restarted, decoding.readVarUint8Array(decoder));
    expect(restarted.store.pendingStructs).toBeNull();
    expect(restarted.store.pendingDs).toBeNull();
    expect(getRoomRoots(restarted).elements.toJSON()).toEqual(
      getRoomRoots(client.doc).elements.toJSON(),
    );
  } finally {
    restarted.destroy();
  }
  connection.ack(3);
  expect(client.status.hasUnsyncedChanges).toBe(true);
  replacement.ack(1);
  expect(blockedUnload()).toBe(false);
});

it("preserves FIFO across a fragmented write and applies fragmented remote data without writing it back", () => {
  const { client, socket } = fixture();
  client.start();
  const connection = socket();
  connection.open();
  connection.ready();
  connection.onSend = (frame) => {
    if (frame.type === FrameType.SYNC_CHUNK && frame.chunkIndex === 0) {
      connection.onSend = undefined;
      addNote(client.doc, "queued-during-send");
    }
  };
  addNote(client.doc, "large", "字".repeat(50_000));
  expect(syncSequences(connection)).toEqual([0]);
  connection.requestDiff();
  expect(syncSequences(connection)).toEqual([0, 1, 1, 1, 2]);
  connection.ack(1);
  expect(client.status.hasUnsyncedChanges).toBe(true);
  connection.ack(2);
  expect(client.status.hasUnsyncedChanges).toBe(false);

  const before = connection.sent.length;
  const remote = new Y.Doc();
  try {
    addNote(remote, "other", "界".repeat(50_000));
    const update = encoding.encode((encoder) =>
      sync.writeSyncStep2(encoder, remote),
    );
    const chunks = encodeSyncFrames(update, 0, 999);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) connection.receiveBytes(chunk);
    expect(
      getRoomRoots(client.doc).elements.get("other")?.get("text")?.toString(),
    ).toBe("界".repeat(50_000));
    expect(client.status.hasLoadedSnapshot).toBe(true);
    expect(connection.sent).toHaveLength(before);
    expect(blockedUnload()).toBe(false);
  } finally {
    remote.destroy();
  }
});

it("sends a numbered Step2 for the server state vector and keeps an untouched document clean", () => {
  const { client, socket } = fixture();
  client.start();
  const connection = socket();
  connection.open();
  connection.ready();
  connection.requestDiff();
  expect(syncSequences(connection)).toEqual([0, 1]);
  const response = connection.sent.at(-1);
  if (response?.type !== FrameType.SYNC) throw new Error("Expected sync step");
  expect(decoding.readVarUint(decoding.createDecoder(response.payload))).toBe(
    sync.messageYjsSyncStep2,
  );
  expect(blockedUnload()).toBe(false);
});

it("rejects an incompatible schema before sending offline edits", () => {
  const { client, socket, sockets } = fixture();
  addNote(client.doc, "offline");
  client.start();
  const connection = socket();
  connection.open();
  connection.ready(2);
  expect(client.status).toMatchObject({
    state: "REJECTED",
    issue: "SCHEMA_UNSUPPORTED",
    hasUnsyncedChanges: true,
  });
  expect(connection.sent).toHaveLength(0);
  expect(blockedUnload()).toBe(true);
  vi.advanceTimersByTime(30_000);
  expect(sockets).toHaveLength(1);
});

it.each([
  [4404, "ROOM_NOT_FOUND"],
  [4409, "ROOM_FULL"],
  [4429, "IP_ROOM_CONN_LIMIT"],
  [4429, "IP_GLOBAL_CONN_LIMIT"],
  [1008, "PROTOCOL_ERROR"],
  [1009, "PAYLOAD_TOO_LARGE"],
  [4503, "SERVER_BUSY"],
])("handles server close %i without automatic retry", (code, issue) => {
  const { client, socket, sockets } = fixture();
  addNote(client.doc, "offline");
  client.start();
  const connection = socket();
  connection.open();
  connection.serverClose(code, issue);
  expect(client.status).toMatchObject({
    state: "REJECTED",
    issue,
    hasUnsyncedChanges: true,
  });
  vi.advanceTimersByTime(60_000);
  expect(sockets).toHaveLength(1);
  const original = client.doc;
  client.retry();
  if (code === 4503 || code === 4409 || code === 4429) {
    expect(client.doc).toBe(original);
    expect(sockets).toHaveLength(2);
    expect(blockedUnload()).toBe(true);
    socket().open();
    socket().ready();
    socket().requestDiff();
    expect(syncSequences(socket())).toEqual([0, 1]);
    socket().ack(1);
    expect(getRoomRoots(client.doc).elements.has("offline")).toBe(true);
    expect(blockedUnload()).toBe(false);
  } else {
    expect(sockets).toHaveLength(1);
  }
});

it("uses capped exponential backoff and restarts the delay after a healthy handshake", () => {
  const { client, socket, sockets } = fixture();
  client.start();
  for (const [index, delay] of [500, 1000, 2000, 4000, 8000, 8000].entries()) {
    socket().open();
    socket().serverClose(1001);
    vi.advanceTimersByTime(delay - 1);
    expect(sockets).toHaveLength(index + 1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(index + 2);
  }
  socket().open();
  socket().ready();
  socket().serverClose(1006);
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(8);
});

it("rebuilds from a fresh client ID after a room capacity rejection", () => {
  const { client, socket, sockets, onRecovery } = fixture();
  const dirty = client.doc;
  const destroyed = vi.fn();
  dirty.on("destroy", destroyed);
  client.start();
  socket().open();
  socket().ready();
  addNote(dirty, "unsaved");
  socket().requestDiff();
  expect(blockedUnload()).toBe(true);

  socket().receive({
    type: FrameType.CTRL,
    message: { type: "ROOM_STORAGE_FULL", storageBytes: 4_194_304 },
  });
  socket().serverClose(4413, "ROOM_STORAGE_FULL");
  expect(sockets).toHaveLength(2);
  expect(client.doc).not.toBe(dirty);
  expect(client.doc.clientID).not.toBe(dirty.clientID);
  expect(destroyed).toHaveBeenCalledOnce();
  expect(onRecovery).toHaveBeenCalledWith("ROOM_STORAGE_FULL", client.doc);
  expect(getRoomRoots(client.doc).elements.has("unsaved")).toBe(false);
  expect(blockedUnload()).toBe(false);
  socket().open();
  socket().ready(1, true);
  expect(syncSequences(socket())).toEqual([0]);
  expect(client.status.isStorageFull).toBe(true);
});

it("returns to the authoritative document if a queued offline batch exceeds the protocol limit", () => {
  const { client, socket, sockets, onRecovery } = fixture();
  const dirty = client.doc;
  addNote(dirty, "unsaved", "界".repeat(1_430_000));
  client.start();
  socket().open();
  socket().ready();
  socket().requestDiff();
  expect(sockets).toHaveLength(2);
  expect(onRecovery).toHaveBeenCalledWith(
    "LOCAL_PAYLOAD_TOO_LARGE",
    client.doc,
  );
  expect(client.doc.clientID).not.toBe(dirty.clientID);
  expect(blockedUnload()).toBe(false);
  expect(getRoomRoots(client.doc).elements.size).toBe(0);
});

it("syncs a small remaining difference after many offline replacements", () => {
  const { client, socket, onRecovery } = fixture();
  const text = new Y.Text();
  getRoomRoots(client.doc).elements.set(
    "note",
    new Y.Map<unknown>([
      ["type", "sticky"],
      ["text", text],
    ]),
  );
  const first = "😀".repeat(2_000);
  const last = "🐙".repeat(2_000);
  for (let index = 0; index < 550; index++) {
    client.doc.transact(() => {
      text.delete(0, text.length);
      text.insert(0, index % 2 === 0 ? first : last);
    });
  }
  client.start();
  const connection = socket();
  connection.open();
  connection.ready();
  connection.requestDiff();
  expect(syncSequences(connection)).toEqual([0, 1]);
  expect(onRecovery).not.toHaveBeenCalled();
  const response = connection.sent.at(-1);
  if (response?.type !== FrameType.SYNC) throw new Error("Expected sync step");
  const remote = new Y.Doc();
  try {
    sync.readSyncMessage(
      decoding.createDecoder(response.payload),
      encoding.createEncoder(),
      remote,
      null,
    );
    expect(
      getRoomRoots(remote).elements.get("note")?.get("text")?.toString(),
    ).toBe(last);
    expect(blockedUnload()).toBe(true);
    connection.ack(1);
    expect(blockedUnload()).toBe(false);
  } finally {
    remote.destroy();
  }
});

it("recovers from site storage pressure and exits protection on ROOM_WRITABLE", () => {
  const { client, socket, sockets, onRecovery } = fixture();
  client.start();
  socket().open();
  socket().ready();
  addNote(client.doc, "unsaved");
  socket().requestDiff();
  socket().receive({
    type: FrameType.CTRL,
    message: { type: "STORAGE_CAPACITY_EXCEEDED" },
  });
  expect(client.status.isStorageFull).toBe(true);
  socket().serverClose(4413, "STORAGE_CAPACITY_EXCEEDED");
  expect(sockets).toHaveLength(2);
  expect(onRecovery).toHaveBeenCalledWith(
    "STORAGE_CAPACITY_EXCEEDED",
    client.doc,
  );
  expect(getRoomRoots(client.doc).elements.has("unsaved")).toBe(false);
  expect(blockedUnload()).toBe(false);

  socket().open();
  socket().ready(1, true);
  socket().receive({
    type: FrameType.CTRL,
    message: { type: "STORAGE_CAPACITY_EXCEEDED" },
  });
  client.recheckStorage();
  expect(syncSequences(socket())).toEqual([0, 0]);
  socket().receive({
    type: FrameType.CTRL,
    message: { type: "ROOM_WRITABLE" },
  });
  expect(client.status).toMatchObject({
    issue: undefined,
    isStorageFull: false,
  });
});
