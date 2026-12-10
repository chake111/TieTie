import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { expect, it } from "vitest";
import { createApp } from "./app.js";
import { readConfig } from "./config.js";
import { openStore } from "./storage.js";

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
