import { isIP } from "node:net";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  MAX_OBJECTS_SOFT_CAP,
  schemaVersion,
  type InstanceConfig,
} from "@tietie/shared";

const MEBIBYTE = 1024 * 1024;
const MAX_ROOM_BYTES = 4 * MEBIBYTE;
const MAX_TIMER_MS = 2_147_483_647;
const MAX_FLUSH_DELAY_MS = 1500;
const MAX_DURATION = Number.MAX_SAFE_INTEGER;
const DEFAULT_PROXY_CIDRS = "172.28.0.0/24,127.0.0.1/32,::1/128";

function parseInteger(
  value: string,
  name: string,
  min: number,
  max: number,
): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`Invalid numeric configuration: ${name}`);
  }
  return n;
}

function parseOrigin(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must contain HTTP(S) origins`);
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.href !== url.origin + "/"
  ) {
    throw new Error(`${name} must contain HTTP(S) origins`);
  }
  return url.origin;
}

function parseProxyCidrs(value: string): string[] {
  if (value === "none") return [];
  return [
    ...new Set(
      value.split(",").map((input) => {
        const cidr = input.trim();
        const [address, prefix, extra] = cidr.split("/");
        const family = isIP(address ?? "");
        if (!family || prefix === undefined || extra !== undefined) {
          throw new Error(
            "TRUSTED_PROXY_CIDRS must contain IP networks in CIDR notation",
          );
        }
        parseInteger(prefix, "TRUSTED_PROXY_CIDRS", 0, family === 4 ? 32 : 128);
        return cidr;
      }),
    ),
  ];
}

function parseFrameAncestors(value: string | undefined): string[] {
  if (!value) return [];
  const name = "CSP_FRAME_ANCESTORS";
  if (/[\r\n]/u.test(value)) throw new Error(`${name} requires HTTPS origins`);
  const origins = value.split(",").map((input) => {
    const origin = input.replace(/^ +| +$/gu, "");
    if (
      /[\s;*'"]/u.test(origin) ||
      !origin.startsWith("https://") ||
      parseOrigin(origin, name) !== origin
    ) {
      throw new Error(`${name} requires exact HTTPS origins`);
    }
    return origin;
  });
  return [...new Set(origins)];
}

export function readConfig(env: NodeJS.ProcessEnv) {
  function integer(
    name: string,
    fallback: number,
    min = 1,
    max = MAX_DURATION,
  ) {
    // eslint-disable-next-line security/detect-object-injection -- names are static configuration keys.
    const value = env[name];
    return value === undefined || value === ""
      ? fallback
      : parseInteger(value, name, min, max);
  }

  function mebibytes(name: string, fallback: number, min = 1) {
    return (
      MEBIBYTE *
      integer(name, fallback, min, Math.floor(MAX_DURATION / MEBIBYTE))
    );
  }

  const nodeEnv = env.NODE_ENV ?? "production";
  if (
    nodeEnv !== "development" &&
    nodeEnv !== "test" &&
    nodeEnv !== "production"
  ) {
    throw new Error("Invalid NODE_ENV");
  }

  const maxFlushDelayMs =
    nodeEnv === "test" ? MAX_TIMER_MS : MAX_FLUSH_DELAY_MS;
  const dataDir = resolve(env.DATA_DIR || "/data");
  if (env.TIETIE_DATA_VOLUME) {
    const pathInVolume = relative(env.TIETIE_DATA_VOLUME, dataDir);
    if (
      isAbsolute(pathInVolume) ||
      pathInVolume === ".." ||
      pathInVolume.startsWith(".." + sep)
    ) {
      throw new Error("DATA_DIR must be inside the mounted data volume");
    }
  }
  const siteAddress = env.SITE_ADDRESS?.trim() || ":80";
  if (/[\s/?#,]/u.test(siteAddress)) throw new Error("Invalid SITE_ADDRESS");
  const publicOrigin = parseOrigin(
    env.PUBLIC_ORIGIN ?? "http://localhost:8080",
    "PUBLIC_ORIGIN",
  );
  const allowedOrigins = env.ALLOWED_ORIGINS?.trim()
    ? [
        ...new Set(
          env.ALLOWED_ORIGINS.split(",").map((origin) =>
            parseOrigin(origin.trim(), "ALLOWED_ORIGINS"),
          ),
        ),
      ]
    : [publicOrigin];
  const trustedProxyCidrs = parseProxyCidrs(
    env.TRUSTED_PROXY_CIDRS ?? DEFAULT_PROXY_CIDRS,
  );

  const instance: InstanceConfig = {
    ephemeralStorage: integer("EPHEMERAL_STORAGE", 0, 0, 1) === 1,
    roomIdleTtlDays: integer(
      "ROOM_IDLE_TTL_DAYS",
      30,
      0,
      Math.floor(MAX_DURATION / 86_400_000),
    ),
    emptyRoomTtlHours: integer(
      "EMPTY_ROOM_TTL_HOURS",
      24,
      1,
      Math.floor(MAX_DURATION / 3_600_000),
    ),
    maxObjectsSoftCap: MAX_OBJECTS_SOFT_CAP,
    maxRoomStorageBytes: integer(
      "MAX_ROOM_STORAGE_BYTES",
      MAX_ROOM_BYTES,
      1,
      MAX_ROOM_BYTES,
    ),
    maxConnectionsPerRoom: integer("MAX_CONNS_PER_ROOM", 40),
    schemaVersion,
  };

  const roomIdleTtlSeconds =
    nodeEnv === "test" && env.ROOM_IDLE_TTL_SECONDS
      ? parseInteger(
          env.ROOM_IDLE_TTL_SECONDS,
          "ROOM_IDLE_TTL_SECONDS",
          1,
          Math.floor(MAX_DURATION / 1000),
        )
      : undefined;

  return {
    nodeEnv,
    port: integer("PORT", 3000, 1, 65535),
    dataDir,
    siteAddress,
    publicOrigin,
    allowedOrigins,
    frameAncestors: parseFrameAncestors(env.CSP_FRAME_ANCESTORS),
    trustedProxyCidrs,
    wsOrigin: publicOrigin.replace(/^http/, "ws"),
    instance,
    roomIdleTtlSeconds,
    sweeperIntervalMs: integer(
      "SWEEPER_INTERVAL_MS",
      3_600_000,
      1,
      MAX_TIMER_MS,
    ),
    flushDebounceMs: integer("FLUSH_DEBOUNCE_MS", 500, 1, maxFlushDelayMs),
    flushMaxWaitMs: integer("FLUSH_MAX_WAIT_MS", 1500, 1, maxFlushDelayMs),
    roomMemoryIdleMs: integer("ROOM_MEMORY_IDLE_MS", 60_000, 1, MAX_TIMER_MS),
    maxActiveRoomsInMemory: integer("MAX_ACTIVE_ROOMS_IN_MEMORY", 200),
    maxActiveRoomsBytes: mebibytes("MAX_ACTIVE_ROOMS_BYTES_MB", 16),
    maxTotalRooms: integer("MAX_TOTAL_ROOMS", 5000),
    maxStorageBytes: mebibytes("MAX_STORAGE_MB", 2048),
    walReserveBytes: mebibytes("WAL_RESERVE_MB", 64, 0),
    maxConnectionsPerIpPerRoom: integer("MAX_CONNS_PER_IP_PER_ROOM", 8),
    maxConnectionsPerIpGlobal: integer("MAX_CONNS_PER_IP_GLOBAL", 32),
    createRoomRatePerMinute: integer("CREATE_ROOM_RATE_PER_MIN", 10),
    createRoomRatePerDay: integer("CREATE_ROOM_RATE_PER_DAY", 60),
    getRoomRatePerMinute: integer("GET_ROOM_RATE_PER_MIN", 60),
    wsHandshakeRatePerMinute: integer("WS_HANDSHAKE_RATE_PER_MIN", 30),
    awarenessRatePerSecond: integer("AWARENESS_RATE_PER_SEC", 25),
    syncRatePerSecond: integer("SYNC_RATE_PER_SEC", 40),
    maxWsBufferedBytes: integer("MAX_WS_BUFFERED_BYTES", 8_388_608),
  };
}
