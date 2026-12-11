import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as Y from "yjs";
import { getRoomRoots, isRoomId, UNTITLED_BOARD } from "@tietie/shared";
import { openStore } from "../storage.js";
import { SqliteRoomStore, restoreRoomDoc } from "./sqlite-store.js";

let directory: string;
let db: Database.Database;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "tietie-sqlite-"));
  db = openStore(directory);
});

afterEach(() => {
  if (db.open) db.close();
  rmSync(directory, { recursive: true, force: true });
});

it("initializes SQLite pragmas and migrates an existing non-incremental database", () => {
  for (const [pragma, expected] of [
    ["auto_vacuum", 2],
    ["journal_mode", "wal"],
    ["synchronous", 2],
    ["foreign_keys", 1],
    ["busy_timeout", 1000],
    ["temp_store", 2],
    ["wal_autocheckpoint", 1000],
  ] as const) {
    expect(db.pragma(pragma, { simple: true })).toBe(expected);
  }
  expect(
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
      )
      .pluck()
      .all(),
  ).toEqual(["room_updates", "rooms", "sqlite_sequence"]);

  db.close();
  const file = join(directory, "tietie.db");
  const legacyFile = new Database(file);
  legacyFile.pragma("auto_vacuum = NONE");
  legacyFile.exec("VACUUM");
  legacyFile.exec(
    "CREATE TABLE legacy_probe (value TEXT); INSERT INTO legacy_probe VALUES ('keep')",
  );
  legacyFile.close();
  db = openStore(directory);
  expect(db.pragma("auto_vacuum", { simple: true })).toBe(2);
  expect(db.prepare("SELECT value FROM legacy_probe").pluck().get()).toBe(
    "keep",
  );
});

it("creates independent 22-character room IDs and preinitializes a shared title", () => {
  const store = new SqliteRoomStore(db, { now: () => 1000 });
  const first = store.createRoom();
  const second = store.createRoom();
  expect(first.id).not.toBe(second.id);
  expect(first.id).toHaveLength(22);
  expect(isRoomId(first.id)).toBe(true);
  expect(Buffer.from(first.id, "base64url")).toHaveLength(16);
  expect(first).toMatchObject({
    title: UNTITLED_BOARD,
    objectCount: 0,
    isFull: false,
    hasConnected: false,
    createdAt: 1000,
    lastActiveAt: 1000,
  });
  const persisted = store.readRoom(first.id);
  if (!persisted) throw new Error("Expected room");
  expect(persisted.storageBytes).toBe(persisted.snapshot.byteLength);
  expect(persisted.updates).toEqual([]);

  const left = restoreRoomDoc(persisted);
  const right = restoreRoomDoc(persisted);
  const leftMeta = getRoomRoots(left).meta;
  const rightMeta = getRoomRoots(right).meta;
  expect(leftMeta.get("schemaVersion")).toBe(1);
  const leftTitle = leftMeta.get("title");
  const rightTitle = rightMeta.get("title");
  if (!(leftTitle instanceof Y.Text) || !(rightTitle instanceof Y.Text)) {
    throw new Error("Expected Y.Text title");
  }
  const vector = Y.encodeStateVector(left);
  leftTitle.insert(0, "甲");
  rightTitle.insert(0, "乙");
  const leftUpdate = Y.encodeStateAsUpdate(left, vector);
  const rightUpdate = Y.encodeStateAsUpdate(right, vector);
  Y.applyUpdate(left, rightUpdate);
  Y.applyUpdate(right, leftUpdate);
  expect(leftTitle.toString()).toBe(rightTitle.toString());
  expect([...leftTitle.toString()].sort()).toEqual(["乙", "甲"]);
  left.destroy();
  right.destroy();
});

it("keeps metadata, snapshot and update rows atomic on failed writes", () => {
  const store = new SqliteRoomStore(db, { now: () => 200 });
  const room = store.createRoom();
  const previous = store.readRoom(room.id);
  if (!previous) throw new Error("Expected room");
  const doc = restoreRoomDoc(previous);
  const vector = Y.encodeStateVector(doc);
  getRoomRoots(doc).elements.set("note", new Y.Map([["type", "sticky"]]));
  const update = Y.encodeStateAsUpdate(doc, vector);
  const summary = { title: "Updated", objectCount: 1 };
  db.exec(
    "CREATE TRIGGER fail_insert BEFORE INSERT ON room_updates BEGIN SELECT RAISE(ABORT, 'test insert failure'); END",
  );
  expect(() => store.appendUpdate(room.id, update, summary, 300)).toThrow();
  expect(store.readRoom(room.id)).toEqual(previous);
  db.exec("DROP TRIGGER fail_insert");

  store.appendUpdate(room.id, update, summary, 300);
  const appended = store.readRoom(room.id);
  expect(appended).toMatchObject({
    title: "Updated",
    objectCount: 1,
    lastActiveAt: 300,
    storageBytes: previous.snapshot.byteLength + update.byteLength,
  });
  db.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON room_updates BEGIN SELECT RAISE(ABORT, 'test delete failure'); END",
  );
  expect(() =>
    store.replaceSnapshot(room.id, Y.encodeStateAsUpdate(doc), summary, 400),
  ).toThrow();
  expect(store.readRoom(room.id)).toEqual(appended);
  db.exec("DROP TRIGGER fail_delete");

  const snapshot = Y.encodeStateAsUpdate(doc);
  store.replaceSnapshot(room.id, snapshot, summary, 400);
  expect(store.readRoom(room.id)).toMatchObject({
    title: "Updated",
    updates: [],
    storageBytes: snapshot.byteLength,
  });
  const bytesWithWal = store.diskBytes();
  expect(store.checkpoint()).toBe(true);
  expect(store.diskBytes()).toBeGreaterThan(0);
  expect(store.diskBytes()).toBeLessThan(bytesWithWal);
  doc.destroy();
});
