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

it("evicts the oldest idle document for room count and keeps all online rooms", () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-lru-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db);
  const manager = new RoomManager(
    store,
    readConfig({ MAX_ACTIVE_ROOMS_IN_MEMORY: "2" }),
    systemClock,
    vi.fn(),
  );
  try {
    const [a, b, c, d] = Array.from({ length: 4 }, () => store.createRoom());
    const aSocket = {};
    const bSocket = {};
    const first = manager.connect(a!.id, aSocket);
    const second = manager.connect(b!.id, bSocket);
    if (!first.ok || !second.ok) throw new Error("Expected two online rooms");
    expect(manager.connect(c!.id, {})).toEqual({
      ok: false,
      code: ErrorCode.SERVER_BUSY,
    });
    const droppedFirst = vi.fn();
    const droppedSecond = vi.fn();
    first.room.doc.on("destroy", droppedFirst);
    second.room.doc.on("destroy", droppedSecond);
    manager.disconnect(first.room, aSocket);
    manager.disconnect(second.room, bSocket);
    const third = manager.connect(c!.id, {});
    expect(third.ok).toBe(true);
    expect(droppedFirst).toHaveBeenCalledOnce();
    expect(droppedSecond).not.toHaveBeenCalled();
    expect(manager.connect(b!.id, bSocket)).toEqual({
      ok: true,
      room: second.room,
    });
    expect(manager.connect(d!.id, {})).toEqual({
      ok: false,
      code: ErrorCode.SERVER_BUSY,
    });
    expect(store.getRoomMetadata(a!.id)).toBeDefined();
    expect(manager.activeRooms).toBe(2);
  } finally {
    manager.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("reserves the largest room's shadow bytes when growing a different room", () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-memory-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db);
  const manager = new RoomManager(
    store,
    readConfig({ MAX_ACTIVE_ROOMS_BYTES_MB: "1" }),
    systemClock,
    vi.fn(),
  );
  try {
    const a = store.createRoom();
    const b = store.createRoom();
    const aSocket = {};
    const first = manager.connect(a.id, aSocket);
    const second = manager.connect(b.id, {});
    if (!first.ok || !second.ok) throw new Error("Expected two online rooms");
    function add(doc: Y.Doc, id: string, size: number): Uint8Array {
      const draft = replicaOf(doc);
      try {
        return makeUpdate(draft, () =>
          getRoomRoots(draft).elements.set(
            id,
            new Y.Map<unknown>([
              ["type", "sticky"],
              ["text", new Y.Text("a".repeat(size))],
            ]),
          ),
        );
      } finally {
        draft.destroy();
      }
    }
    expect(
      manager.applyUpdate(first.room, add(first.room.doc, "first", 400_000)),
    ).toBeUndefined();
    expect(
      manager.applyUpdate(second.room, add(second.room.doc, "second", 200_000)),
    ).toBeUndefined();

    const growth = add(second.room.doc, "growth", 82_000);
    const before = Y.encodeStateAsUpdate(second.room.doc);
    expect(manager.applyUpdate(second.room, growth)).toBe(
      ErrorCode.SERVER_BUSY,
    );
    expect(Y.encodeStateAsUpdate(second.room.doc)).toEqual(before);

    const dropped = vi.fn();
    first.room.doc.on("destroy", dropped);
    manager.disconnect(first.room, aSocket);
    expect(manager.applyUpdate(second.room, growth)).toBeUndefined();
    expect(dropped).toHaveBeenCalledOnce();
    expect(getRoomRoots(second.room.doc).elements.has("growth")).toBe(true);
  } finally {
    manager.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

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
      // A duplicate may reuse the shadow, but must not enqueue a second
      // write or mask the missing dependencies checked below.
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

it("validates consecutive writes against the latest accepted state of the right room", () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-validation-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db);
  const manager = new RoomManager(store, readConfig({}), systemClock, vi.fn());
  try {
    const socket = {};
    const a = manager.connect(manager.createRoom().id, socket);
    const b = manager.connect(manager.createRoom().id, {});
    if (!a.ok || !b.ok) throw new Error("Expected two online rooms");
    const source = replicaOf(a.room.doc);
    try {
      const title = getRoomRoots(source).meta.get("title");
      if (!(title instanceof Y.Text)) throw new Error("Expected title");
      const append = (value: string) =>
        makeUpdate(source, () => title.insert(title.length, value));
      const first = append("A");
      const second = append("B");
      const third = append("C");
      expect(manager.applyUpdate(a.room, first)).toBeUndefined();
      expect(manager.applyUpdate(a.room, third)).toBe(ErrorCode.PROTOCOL_ERROR);
      expect(manager.applyUpdate(a.room, second)).toBeUndefined();
      expect(manager.applyUpdate(b.room, third)).toBe(ErrorCode.PROTOCOL_ERROR);
      expect(manager.applyUpdate(a.room, third)).toBeUndefined();
      expect(manager.applyUpdate(a.room, third)).toBeUndefined();
      expect(manager.describeRoom(a.room.id)?.title).toBe("ABC");

      // An edit outside applyUpdate must invalidate the cached base even
      // when the next batch depends on a newly created nested type.
      getRoomRoots(a.room.doc).meta.set("title", new Y.Text("new"));
      Y.applyUpdate(source, Y.encodeStateAsUpdate(a.room.doc));
      const replaced = getRoomRoots(source).meta.get("title");
      if (!(replaced instanceof Y.Text)) throw new Error("Expected title");
      const next = makeUpdate(source, () => replaced.insert(3, "!"));
      expect(manager.applyUpdate(a.room, next)).toBeUndefined();
      manager.disconnect(a.room, socket);
      expect(store.getRoomMetadata(a.room.id)?.title).toBe("new!");
    } finally {
      source.destroy();
    }
  } finally {
    manager.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("releases the shared validation shadow on an idle gap or a room switch", () => {
  vi.useFakeTimers({ now: 1000 });
  const directory = mkdtempSync(join(tmpdir(), "tietie-shadow-"));
  const db = openStore(directory);
  const manager = new RoomManager(
    new SqliteRoomStore(db),
    readConfig({}),
    systemClock,
    vi.fn(),
  );
  const source = new Y.Doc();
  const text = source.getText("content");
  const append = () => makeUpdate(source, () => text.insert(text.length, "a"));
  const destroy = vi.spyOn(Y.Doc.prototype, "destroy");
  try {
    const a = manager.connect(manager.createRoom().id, {});
    const b = manager.connect(manager.createRoom().id, {});
    if (!a.ok || !b.ok) throw new Error("Expected two online rooms");
    destroy.mockClear();
    const first = append();
    expect(manager.applyUpdate(a.room, first)).toBeUndefined();
    vi.advanceTimersByTime(300);
    // A fresh peer's SyncStep2 contains no updates for the server.
    const empty = Y.encodeStateAsUpdate(source, Y.encodeStateVector(source));
    expect(manager.applyUpdate(a.room, empty)).toBeUndefined();
    expect(destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(destroy).not.toHaveBeenCalled();
    expect(manager.applyUpdate(a.room, append())).toBeUndefined();
    vi.advanceTimersByTime(300);
    expect(destroy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(manager.applyUpdate(a.room, append())).toBeUndefined();
    expect(manager.applyUpdate(b.room, first)).toBeUndefined();
    expect(destroy).toHaveBeenCalledTimes(2);
    expect(a.room.doc.getText("content").toString()).toBe("aaa");
    expect(b.room.doc.getText("content").toString()).toBe("a");
  } finally {
    destroy.mockRestore();
    source.destroy();
    manager.close();
    db.close();
    rmSync(directory, { recursive: true, force: true });
    vi.useRealTimers();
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
