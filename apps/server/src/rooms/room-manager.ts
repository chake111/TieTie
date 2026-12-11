import * as Y from "yjs";
import {
  ErrorCode,
  getRoomRoots,
  isRoomId,
  normalizeTitle,
} from "@tietie/shared";
import type { Clock } from "../clock.js";
import type { readConfig } from "../config.js";
import {
  restoreRoomDoc,
  type RoomMetadata,
  type SqliteRoomStore,
  type StoredRoom,
} from "../storage/sqlite-store.js";
import { collectDanglingObjects } from "./dangling-gc.js";
import { RoomPersistence } from "./room-persistence.js";

export interface ActiveRoom {
  readonly id: string;
  readonly doc: Y.Doc;
  readonly connections: ReadonlySet<object>;
  readonly fullStorageBytes: number | undefined;
}

interface ManagedRoom extends ActiveRoom {
  readonly connections: Set<object>;
  readonly persistence: RoomPersistence;
  fullStorageBytes: number | undefined;
  cancelIdle: (() => void) | undefined;
  compactionPending: boolean;
}

type ConnectResult =
  | { ok: true; room: ActiveRoom }
  | {
      ok: false;
      code:
        | typeof ErrorCode.ROOM_NOT_FOUND
        | typeof ErrorCode.ROOM_FULL
        | typeof ErrorCode.IP_ROOM_CONN_LIMIT
        | typeof ErrorCode.IP_GLOBAL_CONN_LIMIT
        | typeof ErrorCode.SERVER_SHUTDOWN;
    };

type WriteError =
  | typeof ErrorCode.ROOM_NOT_FOUND
  | typeof ErrorCode.SERVER_SHUTDOWN
  | typeof ErrorCode.PROTOCOL_ERROR
  | typeof ErrorCode.ROOM_STORAGE_FULL;

export interface RoomDescription {
  roomId: string;
  title: string;
  createdAt: number;
  activeConnections: number;
  storageBytes: number;
  isStorageFull: boolean;
}

export class RoomManager {
  readonly #rooms = new Map<string, ManagedRoom>();
  readonly #connectionIps = new WeakMap<object, string>();
  readonly #ipConnections = new Map<string, number>();
  readonly #store: SqliteRoomStore;
  readonly #config: ReturnType<typeof readConfig>;
  readonly #clock: Clock;
  readonly #onStorageError: (roomId: string) => void;
  #stopping = false;

  constructor(
    store: SqliteRoomStore,
    config: ReturnType<typeof readConfig>,
    clock: Clock,
    onStorageError: (roomId: string) => void,
  ) {
    this.#store = store;
    this.#config = config;
    this.#clock = clock;
    this.#onStorageError = onStorageError;
  }

  get activeRooms(): number {
    return this.#rooms.size;
  }

  get stopping(): boolean {
    return this.#stopping;
  }

  createRoom(): RoomMetadata {
    if (this.#stopping) throw new Error("Room manager is stopping");
    return this.#store.createRoom();
  }

  describeRoom(id: string): RoomDescription | undefined {
    const room = this.#rooms.get(id);
    const metadata = this.#availableMetadata(id, room);
    if (!metadata) return undefined;

    const liveTitle = room && getRoomRoots(room.doc).meta.get("title");
    return {
      roomId: metadata.id,
      title: normalizeTitle(
        liveTitle instanceof Y.Text ? liveTitle.toString() : metadata.title,
      ),
      createdAt: metadata.createdAt,
      activeConnections: room?.connections.size ?? 0,
      storageBytes: room?.fullStorageBytes ?? metadata.storageBytes,
      isStorageFull: metadata.isFull,
    };
  }

  connect(id: string, connection: object, ipKey = "unknown"): ConnectResult {
    if (this.#stopping) return { ok: false, code: ErrorCode.SERVER_SHUTDOWN };
    const current = this.#rooms.get(id);
    if (!this.#availableMetadata(id, current)) {
      return { ok: false, code: ErrorCode.ROOM_NOT_FOUND };
    }
    if (current?.connections.has(connection))
      return { ok: true, room: current };
    if (
      (this.#ipConnections.get(ipKey) ?? 0) >=
      this.#config.maxConnectionsPerIpGlobal
    ) {
      return { ok: false, code: ErrorCode.IP_GLOBAL_CONN_LIMIT };
    }
    let inRoom = 0;
    for (const peer of current?.connections ?? []) {
      if (this.#connectionIps.get(peer) === ipKey) inRoom++;
    }
    if (inRoom >= this.#config.maxConnectionsPerIpPerRoom) {
      return { ok: false, code: ErrorCode.IP_ROOM_CONN_LIMIT };
    }
    if (
      current &&
      current.connections.size >= this.#config.instance.maxConnectionsPerRoom
    ) {
      return { ok: false, code: ErrorCode.ROOM_FULL };
    }

    if (current) {
      this.#store.markConnected(id, this.#clock.now());
      current.cancelIdle?.();
      current.cancelIdle = undefined;
      this.#addConnection(current, connection, ipKey);
      return { ok: true, room: current };
    }

    const saved = this.#store.readRoom(id);
    if (!saved) return { ok: false, code: ErrorCode.ROOM_NOT_FOUND };
    const room = this.#load(saved);
    try {
      this.#store.markConnected(id, this.#clock.now());
      this.#collectGarbage(room);
    } catch (error) {
      room.doc.destroy();
      throw error;
    }
    this.#addConnection(room, connection, ipKey);
    this.#rooms.set(id, room);
    return { ok: true, room };
  }

  #addConnection(room: ManagedRoom, connection: object, ipKey: string): void {
    room.connections.add(connection);
    this.#connectionIps.set(connection, ipKey);
    this.#ipConnections.set(ipKey, (this.#ipConnections.get(ipKey) ?? 0) + 1);
  }

  disconnect(room: ActiveRoom, connection: object): void {
    const current = this.#rooms.get(room.id);
    if (current !== room || !current.connections.delete(connection)) return;
    const ipKey = this.#connectionIps.get(connection);
    if (ipKey) {
      const count = this.#ipConnections.get(ipKey) ?? 0;
      if (count <= 1) this.#ipConnections.delete(ipKey);
      else this.#ipConnections.set(ipKey, count - 1);
      this.#connectionIps.delete(connection);
    }
    if (this.#stopping || current.connections.size > 0) return;

    current.persistence.touch();
    this.#collectGarbage(current);
    try {
      this.#compact(current);
    } catch {
      this.#onStorageError(current.id);
    }
    this.#scheduleIdle(current);
  }

  applyUpdate(room: ActiveRoom, update: Uint8Array): WriteError | undefined {
    if (this.#stopping) return ErrorCode.SERVER_SHUTDOWN;
    const current = this.#rooms.get(room.id);
    if (current !== room || current.connections.size === 0)
      return ErrorCode.ROOM_NOT_FOUND;

    const candidate = new Y.Doc({ gc: true });
    const before = Y.encodeStateAsUpdate(current.doc);
    try {
      getRoomRoots(candidate);
      try {
        Y.applyUpdate(candidate, before);
        Y.applyUpdate(candidate, update);
        if (
          candidate.store.pendingStructs !== null ||
          candidate.store.pendingDs !== null
        ) {
          return ErrorCode.PROTOCOL_ERROR;
        }
      } catch {
        return ErrorCode.PROTOCOL_ERROR;
      }
      const snapshot = Y.encodeStateAsUpdate(candidate);
      if (Buffer.from(before).equals(snapshot)) return undefined;

      const full = current.fullStorageBytes !== undefined;
      const limit = this.#config.instance.maxRoomStorageBytes;
      const compactAt = Math.floor(limit * (3.9 / 4));
      const deletion =
        snapshot.byteLength < before.byteLength &&
        Buffer.from(Y.encodeStateVector(current.doc)).equals(
          Y.encodeStateVector(candidate),
        );
      if (full ? !deletion : snapshot.byteLength > limit) {
        if (!full) {
          this.#store.markFull(current.id);
          current.fullStorageBytes = before.byteLength;
        }
        return ErrorCode.ROOM_STORAGE_FULL;
      }

      if (
        full ||
        current.persistence.estimatedBytes + update.byteLength >= compactAt
      ) {
        const stillFull = full && snapshot.byteLength >= this.#writableBytes;
        current.persistence.touch();
        current.persistence.compact(candidate, snapshot, stillFull);
        current.fullStorageBytes = stillFull ? snapshot.byteLength : undefined;
        Y.applyUpdate(current.doc, update);
      } else {
        Y.applyUpdate(current.doc, update);
        current.persistence.enqueue(update);
      }
      return undefined;
    } finally {
      candidate.destroy();
    }
  }

  recheckStorage(room: ActiveRoom): void {
    const current = this.#rooms.get(room.id);
    if (current !== room || current.fullStorageBytes === undefined) return;
    const snapshot = Y.encodeStateAsUpdate(current.doc);
    if (snapshot.byteLength < this.#writableBytes) {
      current.persistence.compact(current.doc, snapshot, false);
      current.fullStorageBytes = undefined;
    } else {
      current.fullStorageBytes = snapshot.byteLength;
    }
  }

  get #writableBytes(): number {
    return Math.floor(this.#config.instance.maxRoomStorageBytes * (3.8 / 4));
  }

  beginShutdown(): void {
    if (this.#stopping) return;
    this.#stopping = true;
    for (const room of this.#rooms.values()) {
      room.cancelIdle?.();
      room.cancelIdle = undefined;
    }
  }

  close(): void {
    this.beginShutdown();
    const failures: unknown[] = [];
    for (const room of this.#rooms.values()) {
      try {
        this.#retire(room);
      } catch (error) {
        failures.push(error);
        this.#onStorageError(room.id);
      }
    }
    if (failures.length)
      throw new AggregateError(failures, "Could not flush rooms");
  }

  #availableMetadata(
    id: string,
    room: ManagedRoom | undefined,
  ): RoomMetadata | undefined {
    if (!isRoomId(id)) return undefined;
    const metadata = this.#store.getRoomMetadata(id);
    if (!metadata) return undefined;
    if (room && room.connections.size > 0) return metadata;

    const { instance, roomIdleTtlSeconds } = this.#config;
    const idleTtlMs =
      roomIdleTtlSeconds === undefined
        ? instance.roomIdleTtlDays * 86_400_000
        : roomIdleTtlSeconds * 1000;
    if (idleTtlMs === 0) return metadata;
    const ttlMs =
      !metadata.hasConnected || metadata.objectCount === 0
        ? Math.min(idleTtlMs, instance.emptyRoomTtlHours * 3_600_000)
        : idleTtlMs;
    return metadata.lastActiveAt < this.#clock.now() - ttlMs
      ? undefined
      : metadata;
  }

  #load(saved: StoredRoom): ManagedRoom {
    const doc = restoreRoomDoc(saved);
    if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) {
      doc.destroy();
      throw new Error("Persisted room has incomplete state");
    }
    return {
      id: saved.id,
      doc,
      connections: new Set(),
      fullStorageBytes: saved.isFull
        ? Y.encodeStateAsUpdate(doc).byteLength
        : undefined,
      persistence: new RoomPersistence(this.#store, saved, doc, {
        clock: this.#clock,
        flushDebounceMs: this.#config.flushDebounceMs,
        flushMaxWaitMs: this.#config.flushMaxWaitMs,
        onFlushError: () => this.#onStorageError(saved.id),
      }),
      cancelIdle: undefined,
      compactionPending: false,
    };
  }

  #collectGarbage(room: ManagedRoom): void {
    const vector = Y.encodeStateVector(room.doc);
    const { arrowsRemoved, reactionsRemoved } = collectDanglingObjects(
      room.doc,
    );
    if (arrowsRemoved || reactionsRemoved) {
      room.persistence.enqueue(Y.encodeStateAsUpdate(room.doc, vector));
    }
  }

  #compact(room: ManagedRoom): void {
    room.compactionPending = true;
    room.persistence.compact();
    room.compactionPending = false;
  }

  #scheduleIdle(room: ManagedRoom): void {
    room.cancelIdle = this.#clock.setTimeout(() => {
      room.cancelIdle = undefined;
      if (
        this.#stopping ||
        room.connections.size !== 0 ||
        this.#rooms.get(room.id) !== room
      )
        return;
      try {
        this.#retire(room);
      } catch {
        this.#onStorageError(room.id);
        this.#scheduleIdle(room);
      }
    }, this.#config.roomMemoryIdleMs);
  }

  #retire(room: ManagedRoom): void {
    if (room.compactionPending) this.#compact(room);
    room.persistence.close();
    room.connections.clear();
    room.doc.destroy();
    this.#rooms.delete(room.id);
  }
}
