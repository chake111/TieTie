import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import * as Y from "yjs";
import { ErrorCode, getRoomRoots } from "@tietie/shared";
import { systemClock } from "../clock.js";
import { readConfig } from "../config.js";
import { openStore } from "../storage.js";
import { restoreRoomDoc, SqliteRoomStore } from "../storage/sqlite-store.js";
import { RoomManager } from "./room-manager.js";

function makeUpdate(doc: Y.Doc, edit: () => void) {
  const vector = Y.encodeStateVector(doc);
  edit();
  return Y.encodeStateAsUpdate(doc, vector);
}

function replicaOf(doc: Y.Doc) {
  const replica = new Y.Doc();
  Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
  return replica;
}

it("rejects missing structs and missing delete dependencies without changing the room or its existing queue", () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-reject-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db, systemClock);
  const manager = new RoomManager(store, readConfig({}), systemClock, vi.fn());
  try {
    const created = manager.createRoom();
    const connected = manager.connect(created.id, {});
    if (!connected.ok) throw new Error("Expected active room");
    const { room } = connected;
    const accepted = replicaOf(room.doc);
    try {
      const update = makeUpdate(accepted, () =>
        getRoomRoots(accepted).elements.set(
          "note",
          new Y.Map([["type", "sticky"]]),
        ),
      );
      expect(manager.applyUpdate(room, update)).toBeUndefined();
    } finally {
      accepted.destroy();
    }
    const before = Y.encodeStateAsUpdate(room.doc);
    expect(store.readRoom(created.id)?.updates).toHaveLength(0);

    const source = replicaOf(room.doc);
    try {
      const title = getRoomRoots(source).meta.get("title");
      if (!(title instanceof Y.Text)) throw new Error("Expected title");
      const first = makeUpdate(source, () => title.insert(0, "first"));
      const laterInsert = makeUpdate(source, () =>
        title.insert(title.length, "later"),
      );
      const laterDelete = makeUpdate(source, () => title.delete(0, 5));

      const probe = replicaOf(room.doc);
      try {
        Y.applyUpdate(probe, laterInsert);
        expect(probe.store.pendingStructs).not.toBeNull();
      } finally {
        probe.destroy();
      }
      const deleteProbe = replicaOf(room.doc);
      try {
        Y.applyUpdate(deleteProbe, laterDelete);
        expect(deleteProbe.store.pendingStructs).toBeNull();
        expect(deleteProbe.store.pendingDs).not.toBeNull();
      } finally {
        deleteProbe.destroy();
      }

      expect(manager.applyUpdate(room, laterInsert)).toBe(
        ErrorCode.PROTOCOL_ERROR,
      );
      expect(manager.applyUpdate(room, laterDelete)).toBe(
        ErrorCode.PROTOCOL_ERROR,
      );
      expect(Y.encodeStateAsUpdate(room.doc)).toEqual(before);
      expect(store.readRoom(created.id)?.updates).toHaveLength(0);

      manager.close();
      const saved = store.readRoom(created.id);
      if (!saved) throw new Error("Expected saved room");
      expect(saved.updates).toHaveLength(1);
      expect(saved.objectCount).toBe(1);
      const reloaded = restoreRoomDoc(saved);
      try {
        expect(Y.encodeStateAsUpdate(reloaded)).toEqual(before);
        Y.applyUpdate(reloaded, first);
        const reloadedTitle = getRoomRoots(reloaded).meta.get("title");
        expect(reloadedTitle?.toString()).toBe("first");
      } finally {
        reloaded.destroy();
      }
    } finally {
      source.destroy();
    }
  } finally {
    manager.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("reuses a live document and compacts after its last connection leaves", () => {
  vi.useFakeTimers({ now: 1000 });
  const directory = mkdtempSync(join(tmpdir(), "tietie-lifecycle-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db, systemClock);
  const manager = new RoomManager(
    store,
    readConfig({ ROOM_MEMORY_IDLE_MS: "100", MAX_ROOM_STORAGE_BYTES: "512" }),
    systemClock,
    vi.fn(),
  );
  try {
    const first = {};
    const second = {};
    const { id } = manager.createRoom();
    const connected = manager.connect(id, first);
    if (!connected.ok) throw new Error("Expected active room");
    const { room } = connected;
    expect(manager.connect(id, second)).toEqual({ ok: true, room });
    expect(room.connections.size).toBe(2);
    const replica = replicaOf(room.doc);
    try {
      const title = getRoomRoots(replica).meta.get("title");
      if (!(title instanceof Y.Text)) throw new Error("Expected title");
      const safe = makeUpdate(replica, () => {
        title.insert(0, "Room");
        getRoomRoots(replica).arrows.set(
          "dangling",
          new Y.Map([
            ["fromId", "note"],
            ["toId", "deleted"],
          ]),
        );
      });
      expect(manager.applyUpdate(room, safe)).toBeUndefined();
      const tooLarge = makeUpdate(replica, () =>
        title.insert(title.length, "A".repeat(1024)),
      );
      expect(manager.applyUpdate(room, tooLarge)).toBe(
        ErrorCode.ROOM_STORAGE_FULL,
      );
      expect(manager.describeRoom(id)?.title).toBe("Room");
    } finally {
      replica.destroy();
    }

    manager.disconnect(room, first);
    expect(room.connections.size).toBe(1);
    expect(getRoomRoots(room.doc).arrows.has("dangling")).toBe(true);
    expect(store.getRoomMetadata(id)?.title).not.toBe("Room");
    vi.advanceTimersByTime(10);
    manager.disconnect(room, second);
    expect(getRoomRoots(room.doc).arrows.has("dangling")).toBe(false);
    expect(store.readRoom(id)).toMatchObject({
      title: "Room",
      updates: [],
      lastActiveAt: 1010,
    });
    expect(manager.activeRooms).toBe(1);
    vi.advanceTimersByTime(100);
    expect(manager.activeRooms).toBe(0);
    const reloaded = manager.connect(id, {});
    if (!reloaded.ok) throw new Error("Expected persisted room");
    expect(reloaded.room.doc).not.toBe(room.doc);
    expect(getRoomRoots(reloaded.room.doc).arrows.has("dangling")).toBe(false);
    expect(manager.describeRoom(id)?.title).toBe("Room");
  } finally {
    manager.close();
    db.close();
    vi.useRealTimers();
    rmSync(directory, { recursive: true, force: true });
  }
});
