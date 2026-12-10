export const schemaVersion = 1;

export interface InstanceConfig {
  roomIdleTtlDays: number;
  emptyRoomTtlHours: number;
  maxObjectsSoftCap: number;
  maxRoomStorageBytes: number;
  maxConnectionsPerRoom: number;
  schemaVersion: typeof schemaVersion;
}
