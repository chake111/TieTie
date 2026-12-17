import type { schemaVersion } from "./crdt-schema.js";

export * from "./chunk-reassembler.js";
export * from "./crdt-schema.js";
export * from "./normalize.js";
export * from "./protocol.js";
export * from "./tokens.js";
export * from "./own-value.js";
export * from "./unicode.js";

export interface InstanceConfig {
  ephemeralStorage: boolean;
  roomIdleTtlDays: number;
  emptyRoomTtlHours: number;
  maxObjectsSoftCap: number;
  maxRoomStorageBytes: number;
  maxConnectionsPerRoom: number;
  schemaVersion: typeof schemaVersion;
}
