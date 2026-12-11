import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import Database from "better-sqlite3";
import pino from "pino";
import * as Y from "yjs";
import { getRoomRoots, UNTITLED_BOARD } from "@tietie/shared";
import { expect, it } from "vitest";
import { createApp, shutdown } from "./app.js";
import { systemClock } from "./clock.js";
import { readConfig } from "./config.js";
import type { RoomManager } from "./rooms/room-manager.js";
import { openStore } from "./storage.js";
import { restoreRoomDoc, SqliteRoomStore } from "./storage/sqlite-store.js";

it("checks live SQLite, keeps public config explicit and logs only a room hash", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-test-"));
  const db = openStore(directory);
  let logs = "";
  const app = createApp(
    readConfig({ ROOM_IDLE_TTL_DAYS: "0", DATA_DIR: directory }),
    db,
    pino(
      {},
      {
        write: (chunk) => {
          logs += chunk;
        },
      },
    ),
  );
  try {
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("auto_vacuum", { simple: true })).toBe(2);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('rooms', 'room_updates') ORDER BY name",
        )
        .pluck()
        .all(),
    ).toEqual(["room_updates", "rooms"]);
    expect((await app.inject("/readyz")).json()).toEqual({
      status: "ready",
      activeRooms: 0,
    });
    const config = await app.inject("/api/config");
    expect(config.json()).toEqual({
      ephemeralStorage: false,
      roomIdleTtlDays: 0,
      emptyRoomTtlHours: 24,
      maxObjectsSoftCap: 500,
      maxRoomStorageBytes: 4194304,
      maxConnectionsPerRoom: 40,
      schemaVersion: 1,
    });
    expect(config.headers["cache-control"]).toBe("no-store");
    expect(config.headers["content-security-policy"]).toContain(
      "style-src-attr 'none'",
    );
    const id = "testRoomIdentifier0001";
    expect((await app.inject(`/api/rooms/${id}`)).statusCode).toBe(404);
    expect(logs).toMatch(/"roomHash":"[0-9a-f]{10}"/);
    expect(logs).not.toContain(id);
    db.close();
    expect((await app.inject("/readyz")).statusCode).toBe(503);
    expect((await app.inject("/healthz")).json()).toEqual({ status: "ok" });
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("rejects invalid public settings before listening", () => {
  expect(() => readConfig({ PUBLIC_ORIGIN: "https://host/path" })).toThrow();
  expect(() => readConfig({ PORT: "65536" })).toThrow();
  expect(() => readConfig({ MAX_ROOM_STORAGE_BYTES: "-1" })).toThrow();
  expect(
    readConfig({ PUBLIC_ORIGIN: "https://board.example.org" }).wsOrigin,
  ).toBe("wss://board.example.org");
});

it("keeps Compose databases inside the persistent volume", () => {
  const volume = join(tmpdir(), "tietie-volume");
  const env = { TIETIE_DATA_VOLUME: volume };
  const subdir = join(volume, "boards");
  expect(readConfig({ ...env, DATA_DIR: subdir }).dataDir).toBe(subdir);
  expect(readConfig({ ...env, DATA_DIR: volume }).dataDir).toBe(volume);
  expect(() => readConfig({ ...env, DATA_DIR: volume + "-temp" })).toThrow(
    /volume/,
  );
});

it("creates rooms via POST and checks TTL without extending it or creating from GET", async () => {
  let now = 1_000;
  const clock = { ...systemClock, now: () => now };
  const directory = mkdtempSync(join(tmpdir(), "tietie-rest-"));
  const db = openStore(directory);
  const store = new SqliteRoomStore(db, clock);
  let logs = "";
  const logger = pino(
    {},
    {
      write: (chunk) => {
        logs += chunk;
      },
    },
  );
  const app = createApp(
    readConfig({ NODE_ENV: "test", ROOM_IDLE_TTL_SECONDS: "2" }),
    db,
    logger,
    clock,
  );
  const manager = app.getDecorator<RoomManager>("roomManager");
  try {
    const bodyMarker = "request-body-marker";
    const response = await app.inject({
      method: "POST",
      url: "/api/rooms",
      payload: { fixture: bodyMarker },
    });
    expect(response.statusCode).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.json<{
      roomId: string;
      title: string;
      createdAt: number;
    }>();
    const { roomId } = body;
    expect(roomId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(body).toEqual({ roomId, title: UNTITLED_BOARD, createdAt: 1000 });
    expect(manager.activeRooms).toBe(0);

    const first = await app.inject(`/api/rooms/${roomId}`);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({
      roomId,
      title: UNTITLED_BOARD,
      createdAt: 1000,
      activeConnections: 0,
      storageBytes: store.getRoomMetadata(roomId)?.storageBytes,
      isStorageFull: false,
    });
    now = 2_900;
    expect((await app.inject(`/api/rooms/${roomId}`)).statusCode).toBe(200);
    expect(store.getRoomMetadata(roomId)?.lastActiveAt).toBe(1000);
    now = 3_100;
    const expired = await app.inject(`/api/rooms/${roomId}`);
    expect(expired.statusCode).toBe(404);
    expect(expired.json()).toEqual({ code: "ROOM_NOT_FOUND" });
    expect(manager.connect(roomId, {})).toEqual({
      ok: false,
      code: "ROOM_NOT_FOUND",
    });

    const live = manager.createRoom();
    const connection = {};
    const joined = manager.connect(live.id, connection);
    if (!joined.ok) throw new Error("Expected live room");
    now = 7_100;
    const liveResponse = await app.inject(`/api/rooms/${live.id}`);
    expect(liveResponse.statusCode).toBe(200);
    expect(liveResponse.json()).toMatchObject({
      roomId: live.id,
      activeConnections: 1,
    });
    expect(store.getRoomMetadata(live.id)).toMatchObject({
      lastActiveAt: 3100,
      hasConnected: true,
    });
    expect((await app.inject("/readyz")).json()).toEqual({
      status: "ready",
      activeRooms: 1,
    });

    const unknownId = "UnknownRoomIdentifier01";
    const refererMarker = "referer-marker";
    for (const id of ["nonexistent-id", unknownId, "a".repeat(128)]) {
      const missing = await app.inject({
        url: `/api/rooms/${id}`,
        headers: { referer: `https://board.example/${refererMarker}` },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ code: "ROOM_NOT_FOUND" });
    }
    expect(db.prepare("SELECT count(*) FROM rooms").pluck().get()).toBe(2);
    expect(logs).toMatch(/"roomHash":"[0-9a-f]{10}"/);
    for (const value of [
      roomId,
      live.id,
      unknownId,
      refererMarker,
      bodyMarker,
      "/api/rooms/",
    ]) {
      expect(logs).not.toContain(value);
    }
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.each([false, true])(
  "restores dirty rooms after shutdown with a WAL reader active: %s",
  async (holdReader) => {
    const directory = mkdtempSync(join(tmpdir(), "tietie-stop-"));
    const db = openStore(directory);
    const config = readConfig({
      NODE_ENV: "test",
      FLUSH_DEBOUNCE_MS: "20000",
      FLUSH_MAX_WAIT_MS: "20000",
    });
    const app = createApp(config, db, pino({ enabled: false }));
    const manager = app.getDecorator<RoomManager>("roomManager");
    let reader: Database.Database | undefined;
    try {
      const ids = [manager.createRoom().id, manager.createRoom().id];
      for (const id of ids) {
        const connection = manager.connect(id, {});
        if (!connection.ok) throw new Error("Expected live room");
        const source = new Y.Doc();
        try {
          Y.applyUpdate(source, Y.encodeStateAsUpdate(connection.room.doc));
          const state = Y.encodeStateVector(source);
          getRoomRoots(source).elements.set(
            "note",
            new Y.Map([["type", "sticky"]]),
          );
          expect(
            manager.applyUpdate(
              connection.room,
              Y.encodeStateAsUpdate(source, state),
            ),
          ).toBeUndefined();
        } finally {
          source.destroy();
        }
      }
      expect(
        db.prepare("SELECT count(*) FROM room_updates").pluck().get(),
      ).toBe(0);
      manager.beginShutdown();
      expect((await app.inject("/readyz")).statusCode).toBe(503);
      expect(
        (await app.inject({ method: "POST", url: "/api/rooms" })).statusCode,
      ).toBe(503);
      expect(db.prepare("SELECT count(*) FROM rooms").pluck().get()).toBe(2);
      if (holdReader) {
        reader = new Database(db.name, { readonly: true });
        reader.exec("BEGIN");
        expect(
          reader.prepare("SELECT count(*) FROM room_updates").pluck().get(),
        ).toBe(0);
      }
      const started = performance.now();
      await shutdown(app);
      expect(performance.now() - started).toBeLessThan(5000);
      expect(db.open).toBe(false);
      expect(manager.activeRooms).toBe(0);
      expect(manager.connect(ids[0] ?? "", {})).toEqual({
        ok: false,
        code: "SERVER_SHUTDOWN",
      });

      reader?.close();
      reader = undefined;
      const reopened = openStore(directory);
      try {
        const store = new SqliteRoomStore(reopened);
        for (const id of ids) {
          const saved = store.readRoom(id);
          if (!saved) throw new Error("Expected room on disk");
          expect(saved.objectCount).toBe(1);
          expect(saved.updates).toHaveLength(1);
          expect(saved.storageBytes).toBe(
            saved.snapshot.byteLength +
              saved.updates.reduce((sum, update) => sum + update.byteLength, 0),
          );
          const doc = restoreRoomDoc(saved);
          expect(getRoomRoots(doc).elements.has("note")).toBe(true);
          doc.destroy();
        }
      } finally {
        reopened.close();
      }
    } finally {
      reader?.close();
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

it("reports shutdown failure and releases the database and pending timers", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tietie-failed-stop-"));
  const db = openStore(directory);
  const pending = new Set<() => void>();
  const clock = {
    now: systemClock.now,
    setTimeout(callback: () => void) {
      pending.add(callback);
      return () => {
        pending.delete(callback);
      };
    },
  };
  const app = createApp(readConfig({}), db, pino({ enabled: false }), clock);
  const manager = app.getDecorator<RoomManager>("roomManager");
  const source = new Y.Doc();
  try {
    const connection = manager.connect(manager.createRoom().id, {});
    if (!connection.ok) throw new Error("Expected live room");
    getRoomRoots(source).elements.set("note", new Y.Map([["type", "sticky"]]));
    expect(
      manager.applyUpdate(connection.room, Y.encodeStateAsUpdate(source)),
    ).toBeUndefined();
    expect(pending.size).toBeGreaterThan(0);
    db.exec(
      "CREATE TEMP TRIGGER reject_update BEFORE INSERT ON room_updates BEGIN SELECT RAISE(ABORT, 'test shutdown failure'); END",
    );

    await expect(shutdown(app)).rejects.toThrow("Could not flush rooms");
    expect(db.open).toBe(false);
    expect(pending.size).toBe(0);
    expect(manager.activeRooms).toBe(0);
  } finally {
    source.destroy();
    if (db.open) db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
