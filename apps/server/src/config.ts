import { schemaVersion, type InstanceConfig } from "@tietie/shared";

function integer(
  value: string | undefined,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
) {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error("Invalid numeric configuration");
  }
  return n;
}

export function readConfig(env: NodeJS.ProcessEnv) {
  const origin = new URL(env.PUBLIC_ORIGIN ?? "http://localhost:8080");
  if (
    !["https:", "http:"].includes(origin.protocol) ||
    origin.href !== origin.origin + "/"
  ) {
    throw new Error("PUBLIC_ORIGIN must be an HTTP(S) origin");
  }
  const instance: InstanceConfig = {
    roomIdleTtlDays: integer(env.ROOM_IDLE_TTL_DAYS, 30, 0),
    emptyRoomTtlHours: integer(env.EMPTY_ROOM_TTL_HOURS, 24),
    maxObjectsSoftCap: 500,
    maxRoomStorageBytes: integer(env.MAX_ROOM_STORAGE_BYTES, 4194304),
    maxConnectionsPerRoom: integer(env.MAX_CONNS_PER_ROOM, 40),
    schemaVersion,
  };
  return {
    port: integer(env.PORT, 3000, 1, 65535),
    dataDir: env.DATA_DIR || "/data",
    wsOrigin: origin.origin.replace(/^http/, "ws"),
    instance,
  };
}
