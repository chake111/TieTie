import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { systemClock } from "../clock.js";
import { readConfig } from "../config.js";
import { openStore } from "../storage.js";
import { SqliteRoomStore } from "../storage/sqlite-store.js";
import type { RoomManager } from "./room-manager.js";

const HOUR = 3_600_000;

it.each([
  ["production", "1", undefined, false],
  ["production", "0", "2", true],
  ["test", "0", "2", false],
] as const)(
  "runs the TTL sweeper for %s with idle days %s and test override %s",
  async (nodeEnv, idleDays, ttlSeconds, cleanupDisabled) => {
    vi.useFakeTimers({ now: HOUR + 100 });
    const directory = mkdtempSync(join(tmpdir(), "tietie-ttl-"));
    const db = openStore(directory);
    const store = new SqliteRoomStore(db, systemClock);
    const app = createApp(
      readConfig({
        NODE_ENV: nodeEnv,
        ROOM_IDLE_TTL_DAYS: idleDays,
        ROOM_IDLE_TTL_SECONDS: ttlSeconds,
        EMPTY_ROOM_TTL_HOURS: "1",
        SWEEPER_INTERVAL_MS: "1000",
        ROOM_MEMORY_IDLE_MS: String(2 * HOUR),
      }),
      db,
      pino({ enabled: false }),
      systemClock,
    );
    try {
      await app.ready();
      const rooms = app.getDecorator<RoomManager>("roomManager");
      const empty = store.createRoom();
      const populated = store.createRoom();
      const idle = store.createRoom();
      const live = store.createRoom();
      const socket = {};
      const cached = rooms.connect(idle.id, socket);
      if (!cached.ok) throw new Error("Expected the room to be resident");
      const destroyed = vi.fn();
      cached.room.doc.on("destroy", destroyed);
      rooms.disconnect(cached.room, socket);
      expect(rooms.connect(live.id, {}).ok).toBe(true);
      db.prepare(
        "UPDATE rooms SET has_connected = 1, object_count = 1 WHERE id = ?",
      ).run(populated.id);

      vi.setSystemTime(2 * HOUR + 100);
      await vi.advanceTimersByTimeAsync(1000);
      expect(Boolean(store.getRoomMetadata(empty.id))).toBe(cleanupDisabled);
      expect(Boolean(store.getRoomMetadata(idle.id))).toBe(cleanupDisabled);
      expect(Boolean(store.getRoomMetadata(populated.id))).toBe(
        nodeEnv !== "test",
      );
      expect(store.getRoomMetadata(live.id)?.lastActiveAt).toBe(
        cleanupDisabled ? HOUR + 100 : Date.now(),
      );
      expect(destroyed).toHaveBeenCalledTimes(cleanupDisabled ? 0 : 1);
      expect(rooms.activeRooms).toBe(cleanupDisabled ? 2 : 1);
    } finally {
      await app.close();
      vi.useRealTimers();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
