import { expect, it } from "vitest";
import { readConfig } from "./config.js";

it("loads the documented persistence and gateway defaults", () => {
  const config = readConfig({});
  expect(config).toMatchObject({
    nodeEnv: "production",
    port: 3000,
    siteAddress: ":80",
    publicOrigin: "http://localhost:8080",
    allowedOrigins: ["http://localhost:8080"],
    frameAncestors: [],
    trustedProxyCidrs: ["172.28.0.0/24", "127.0.0.1/32", "::1/128"],
    sweeperIntervalMs: 3_600_000,
    flushDebounceMs: 500,
    flushMaxWaitMs: 1500,
    roomMemoryIdleMs: 60_000,
    maxActiveRoomsInMemory: 200,
    maxActiveRoomsBytes: 16 * 1024 * 1024,
    maxTotalRooms: 5000,
    maxStorageBytes: 2048 * 1024 * 1024,
    walReserveBytes: 64 * 1024 * 1024,
    maxConnectionsPerIpPerRoom: 8,
    maxConnectionsPerIpGlobal: 32,
    createRoomRatePerMinute: 10,
    createRoomRatePerDay: 60,
    getRoomRatePerMinute: 60,
    wsHandshakeRatePerMinute: 30,
    awarenessRatePerSecond: 25,
    syncRatePerSecond: 40,
    maxWsBufferedBytes: 8_388_608,
    instance: {
      ephemeralStorage: false,
      roomIdleTtlDays: 30,
      emptyRoomTtlHours: 24,
      maxRoomStorageBytes: 4_194_304,
      maxConnectionsPerRoom: 40,
    },
  });
  expect(config.roomIdleTtlSeconds).toBeUndefined();
});

it("keeps frame ancestors, WebSocket origins and direct-peer mode independent", () => {
  expect(
    readConfig({
      PUBLIC_ORIGIN: "https://tietie.example.org",
      CSP_FRAME_ANCESTORS: "https://modelscope.cn, https://www.modelscope.cn",
      TRUSTED_PROXY_CIDRS: "none",
      EPHEMERAL_STORAGE: "1",
    }),
  ).toMatchObject({
    allowedOrigins: ["https://tietie.example.org"],
    frameAncestors: ["https://modelscope.cn", "https://www.modelscope.cn"],
    trustedProxyCidrs: [],
    instance: { ephemeralStorage: true },
  });
  expect(() => readConfig({ TRUSTED_PROXY_CIDRS: "" })).toThrow(
    /TRUSTED_PROXY_CIDRS/,
  );
  expect(() => readConfig({ EPHEMERAL_STORAGE: "2" })).toThrow(
    /EPHEMERAL_STORAGE/,
  );
});

it.each([
  "*",
  "http://modelscope.cn",
  "https://*.modelscope.cn",
  "https://modelscope.cn/",
  "https://modelscope.cn/a",
  "https://user@modelscope.cn",
  "https://modelscope.cn?a=1",
  "https://modelscope.cn#",
  "https://modelscope.cn;foo",
  "https://modelscope.cn\n,https://www.modelscope.cn",
  "https://modelscope.cn,",
])("rejects invalid CSP frame ancestor input %j", (value) => {
  expect(() => readConfig({ CSP_FRAME_ANCESTORS: value })).toThrow(
    /CSP_FRAME_ANCESTORS/,
  );
});

it("accepts a room budget up to four MiB, including the boundary", () => {
  expect(
    readConfig({ MAX_ROOM_STORAGE_BYTES: "4194304" }).instance
      .maxRoomStorageBytes,
  ).toBe(4_194_304);
  expect(() => readConfig({ MAX_ROOM_STORAGE_BYTES: "4194305" })).toThrow(
    /MAX_ROOM_STORAGE_BYTES/,
  );
});

it("bounds the write queue timing outside test mode", () => {
  expect(
    readConfig({ FLUSH_DEBOUNCE_MS: "1500", FLUSH_MAX_WAIT_MS: "1500" })
      .flushMaxWaitMs,
  ).toBe(1500);
  expect(() => readConfig({ FLUSH_MAX_WAIT_MS: "1501" })).toThrow(
    "FLUSH_MAX_WAIT_MS",
  );
  expect(() => readConfig({ FLUSH_DEBOUNCE_MS: "1501" })).toThrow(
    "FLUSH_DEBOUNCE_MS",
  );
  expect(
    readConfig({ NODE_ENV: "test", FLUSH_MAX_WAIT_MS: "20000" }).flushMaxWaitMs,
  ).toBe(20000);
});

it("only parses the short TTL override in test mode", () => {
  expect(
    readConfig({ NODE_ENV: "test", ROOM_IDLE_TTL_SECONDS: "3" })
      .roomIdleTtlSeconds,
  ).toBe(3);
  expect(
    readConfig({ NODE_ENV: "production", ROOM_IDLE_TTL_SECONDS: "3" })
      .roomIdleTtlSeconds,
  ).toBeUndefined();
  expect(
    readConfig({ NODE_ENV: "development", ROOM_IDLE_TTL_SECONDS: "x" })
      .roomIdleTtlSeconds,
  ).toBeUndefined();
  expect(() =>
    readConfig({ NODE_ENV: "test", ROOM_IDLE_TTL_SECONDS: "0" }),
  ).toThrow(/ROOM_IDLE_TTL_SECONDS/);
});

it("validates explicit ranges, origins and static proxy CIDRs", () => {
  expect(
    readConfig({
      PUBLIC_ORIGIN: "https://board.example.org",
      ALLOWED_ORIGINS: "https://board.example.org, http://localhost:8080",
      TRUSTED_PROXY_CIDRS: "10.1.0.0/24, ::1/128",
      WAL_RESERVE_MB: "0",
    }),
  ).toMatchObject({
    wsOrigin: "wss://board.example.org",
    allowedOrigins: ["https://board.example.org", "http://localhost:8080"],
    trustedProxyCidrs: ["10.1.0.0/24", "::1/128"],
    walReserveBytes: 0,
  });
  expect(() => readConfig({ NODE_ENV: "invalid" })).toThrow(/NODE_ENV/);
  expect(() => readConfig({ MAX_ACTIVE_ROOMS_BYTES_MB: "1.5" })).toThrow(
    /MAX_ACTIVE_ROOMS_BYTES_MB/,
  );
  expect(() => readConfig({ FLUSH_MAX_WAIT_MS: "2147483648" })).toThrow(
    /FLUSH_MAX_WAIT_MS/,
  );
  expect(() => readConfig({ WS_HANDSHAKE_RATE_PER_MIN: "0" })).toThrow(
    /WS_HANDSHAKE_RATE_PER_MIN/,
  );
  expect(() =>
    readConfig({ ALLOWED_ORIGINS: "https://example.org/a" }),
  ).toThrow(/ALLOWED_ORIGINS/);
  expect(() => readConfig({ TRUSTED_PROXY_CIDRS: "127.0.0.1/33" })).toThrow(
    /TRUSTED_PROXY_CIDRS/,
  );
});
