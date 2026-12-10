import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { getRoomRoots, normalizeTitle } from "@tietie/shared";
import { systemClock } from "../clock.js";
import { openStore } from "../storage.js";
import { restoreRoomDoc, SqliteRoomStore } from "../storage/sqlite-store.js";
import { RoomPersistence } from "./room-persistence.js";

let directory: string;
let db: ReturnType<typeof openStore>;
let store: SqliteRoomStore;

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  directory = mkdtempSync(join(tmpdir(), "tietie-persistence-"));
  db = openStore(directory);
  store = new SqliteRoomStore(db, systemClock);
});

afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

function startRoom() {
  const room = store.createRoom();
  const read = () => {
    const saved = store.readRoom(room.id);
    if (!saved) throw new Error("Expected room");
    return saved;
  };
  const saved = read();
  const doc = restoreRoomDoc(saved);
  const onFlushError = vi.fn();
  const persistence = new RoomPersistence(store, saved, doc, {
    clock: systemClock,
    flushDebounceMs: 500,
    flushMaxWaitMs: 1500,
    onFlushError,
  });
  const write = (change: () => void) => {
    const vector = Y.encodeStateVector(doc);
    change();
    persistence.enqueue(Y.encodeStateAsUpdate(doc, vector));
  };
  return { doc, id: room.id, read, write, persistence, onFlushError };
}

it("flushes sustained 200 ms writes at 1500 ms, then flushes new batches after 500 ms of quiet", () => {
  const { doc, read, write } = startRoom();
  const initialSize = read().snapshot.byteLength;
  const { meta, elements } = getRoomRoots(doc);
  const title = meta.get("title");
  if (!(title instanceof Y.Text)) throw new Error("Expected title");
  write(() => {
    title.insert(0, "甲\u202e" + "🙂".repeat(103));
    elements.set("note", new Y.Map([["type", "sticky"]]));
  });
  for (let index = 1; index <= 7; index++) {
    vi.advanceTimersByTime(200);
    write(() => title.insert(title.length, "乙"));
    expect(read().updates).toHaveLength(0);
  }
  vi.advanceTimersByTime(99);
  expect(read().updates).toHaveLength(0);
  vi.advanceTimersByTime(1);
  const first = read();
  expect(first.updates).toHaveLength(1);
  expect(first.objectCount).toBe(1);
  expect(first.storageBytes).toBe(
    initialSize +
      first.updates.reduce((sum, update) => sum + update.byteLength, 0),
  );
  expect(first.title).toBe(normalizeTitle(title.toString()));
  expect(first.lastActiveAt).toBe(1400);

  write(() => elements.delete("note"));
  vi.advanceTimersByTime(499);
  expect(read().objectCount).toBe(1);
  vi.advanceTimersByTime(1);
  expect(read().updates).toHaveLength(2);
  expect(read().objectCount).toBe(0);
  doc.destroy();
});

it("retries a failed timed write and flushes queued data during close", () => {
  const { doc, persistence, onFlushError, read, write } = startRoom();
  db.exec(
    "CREATE TRIGGER fail_write BEFORE INSERT ON room_updates BEGIN SELECT RAISE(ABORT, 'test write failure'); END",
  );
  write(() =>
    getRoomRoots(doc).elements.set("note", new Y.Map([["type", "sticky"]])),
  );
  vi.advanceTimersByTime(500);
  expect(onFlushError).toHaveBeenCalledOnce();
  expect(read().updates).toHaveLength(0);
  db.exec("DROP TRIGGER fail_write");
  vi.advanceTimersByTime(500);
  expect(read().updates).toHaveLength(1);
  expect(read().objectCount).toBe(1);

  write(() => getRoomRoots(doc).elements.delete("note"));
  persistence.close();
  expect(read().updates).toHaveLength(2);
  expect(read().objectCount).toBe(0);
  vi.advanceTimersByTime(2000);
  expect(read().updates).toHaveLength(2);
  doc.destroy();
});

it("compacts at 50 persisted batches and merges updates from an older offline replica", () => {
  const { doc, read, write, persistence } = startRoom();
  const offline = restoreRoomDoc(read());
  const base = Y.encodeStateVector(offline);
  const offlineTitle = getRoomRoots(offline).meta.get("title");
  const title = getRoomRoots(doc).meta.get("title");
  if (!(offlineTitle instanceof Y.Text) || !(title instanceof Y.Text))
    throw new Error("Expected title");
  offlineTitle.insert(0, "离线");

  for (let index = 0; index < 49; index++) {
    write(() => title.insert(title.length, "甲"));
    persistence.flush();
  }
  expect(read().updates).toHaveLength(49);
  write(() => title.insert(title.length, "乙"));
  persistence.flush();
  const compacted = read();
  expect(compacted.updates).toEqual([]);
  expect(compacted.storageBytes).toBe(compacted.snapshot.byteLength);
  const reloaded = restoreRoomDoc(compacted);
  expect(Y.encodeStateVector(reloaded)).toEqual(Y.encodeStateVector(doc));
  const offlineUpdate = Y.encodeStateAsUpdate(offline, base);
  Y.applyUpdate(reloaded, offlineUpdate);
  Y.applyUpdate(doc, offlineUpdate);
  const mergedTitle = getRoomRoots(reloaded).meta.get("title");
  if (!(mergedTitle instanceof Y.Text))
    throw new Error("Expected merged title");
  expect(mergedTitle.toString()).toBe(title.toString());
  expect(mergedTitle.toString()).toContain("离线");
  offline.destroy();
  reloaded.destroy();
  doc.destroy();
});

it("compacts a batch at the 256 KiB byte threshold", () => {
  const { doc, read, write, persistence } = startRoom();
  const initialSize = read().snapshot.byteLength;
  write(() =>
    getRoomRoots(doc).elements.set(
      "large",
      new Y.Map<unknown>([
        ["type", "sticky"],
        ["text", new Y.Text("字".repeat(100_000))],
      ]),
    ),
  );
  persistence.flush();
  const snapshot = read();
  expect(snapshot.updates).toHaveLength(0);
  expect(snapshot.snapshot.byteLength).toBeGreaterThan(
    initialSize + 256 * 1024,
  );
  expect(snapshot.objectCount).toBe(1);
  doc.destroy();
});
