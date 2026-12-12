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
import { roomTtls } from "./ttl-sweeper.js";

// Large, fragmented documents can have a much larger heap footprint than
// their encoding. Release those shadows immediately after validation.
const MAX_WARM_SHADOW_BYTES = 1024 * 1024;
const WARM_SHADOW_IDLE_MS = 500;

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
  encodedBytes: number;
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
        | typeof ErrorCode.SERVER_BUSY
        | typeof ErrorCode.SERVER_SHUTDOWN;
    };

type WriteError =
  | typeof ErrorCode.ROOM_NOT_FOUND
  | typeof ErrorCode.SERVER_SHUTDOWN
  | typeof ErrorCode.SERVER_BUSY
  | typeof ErrorCode.PROTOCOL_ERROR
  | typeof ErrorCode.ROOM_STORAGE_FULL
  | typeof ErrorCode.STORAGE_CAPACITY_EXCEEDED;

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
  readonly #idleRooms = new Set<ManagedRoom>();
  readonly #connectionIps = new WeakMap<object, string>();
  readonly #ipConnections = new Map<string, number>();
  readonly #store: SqliteRoomStore;
  readonly #config: ReturnType<typeof readConfig>;
  readonly #clock: Clock;
  readonly #onStorageError: (roomId: string) => void;
  // The memory budget reserves one shadow across all rooms. Only an
  // accepted batch can return its isolated document to this slot.
  #validationBase:
    | { doc: Y.Doc; shadow: Y.Doc; snapshot: Uint8Array; cancel(): void }
    | undefined;
  #cancelReclaim: (() => void) | undefined;
  #siteBlocked = false;
  #stopping = false;

  constructor(
    store: SqliteRoomStore,
    config: ReturnType<typeof readConfig>,
    clock: Clock,
    onStorageError: (roomId: string) => void,
    private readonly onSiteStorageChange = () => {},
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

  get siteStorageFull(): boolean {
    return (
      this.#siteBlocked || this.#usedDiskBytes() >= this.#config.maxStorageBytes
    );
  }

  canCreateRoom(): boolean {
    return (
      !this.#cancelReclaim &&
      this.#store.countRooms() < this.#config.maxTotalRooms &&
      !this.siteStorageFull
    );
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
      isStorageFull: metadata.isFull || this.siteStorageFull,
    };
  }

  connect(id: string, connection: object, ipKey = "unknown"): ConnectResult {
    if (this.#stopping) return { ok: false, code: ErrorCode.SERVER_SHUTDOWN };
    const current = this.#rooms.get(id);
    const metadata = this.#availableMetadata(id, current);
    if (!metadata) {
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
      this.#idleRooms.delete(current);
      this.#addConnection(current, connection, ipKey);
      return { ok: true, room: current };
    }

    if (!this.#fitMemory(undefined, metadata.storageBytes))
      return { ok: false, code: ErrorCode.SERVER_BUSY };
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

    this.#invalidateBase(current.doc);
    current.persistence.touch();
    this.#collectGarbage(current);
    try {
      if (!this.siteStorageFull || current.persistence.pendingBytes > 0)
        this.#compact(current);
    } catch {
      this.#onStorageError(current.id);
    }
    this.#idleRooms.add(current);
    this.#scheduleIdle(current);
  }

  applyUpdate(room: ActiveRoom, update: Uint8Array): WriteError | undefined {
    if (this.#stopping) return ErrorCode.SERVER_SHUTDOWN;
    const current = this.#rooms.get(room.id);
    if (current !== room || current.connections.size === 0)
      return ErrorCode.ROOM_NOT_FOUND;
    if (current.persistence.flushFailed) return ErrorCode.SERVER_BUSY;
    if (
      !this.#fitMemory(
        current,
        current.encodedBytes,
        current.encodedBytes + update.byteLength,
      )
    ) {
      return ErrorCode.SERVER_BUSY;
    }

    const base = this.#takeBase(current.doc);
    const before = base?.snapshot ?? Y.encodeStateAsUpdate(current.doc);
    const candidate = base?.shadow ?? new Y.Doc({ gc: true });
    try {
      try {
        if (!base) {
          getRoomRoots(candidate);
          Y.applyUpdate(candidate, before);
        }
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
      if (Buffer.compare(before, snapshot) === 0) {
        // Fresh peers send an empty SyncStep2. Keep the validated shadow
        // for the next join without touching the live doc or the write queue.
        this.#retainBase(current.doc, candidate, snapshot);
        return undefined;
      }

      const full = current.fullStorageBytes !== undefined;
      const limit = this.#config.instance.maxRoomStorageBytes;
      const compactAt = Math.floor(limit * (3.9 / 4));
      const deletion =
        snapshot.byteLength < before.byteLength &&
        Buffer.from(Y.encodeStateVector(current.doc)).equals(
          Y.encodeStateVector(candidate),
        );
      const diskBytes = this.#store.diskBytes();
      const pendingBytes = this.#pendingBytes();
      const usedBytes = diskBytes + pendingBytes + this.#config.walReserveBytes;
      const siteFull =
        this.#siteBlocked || usedBytes >= this.#config.maxStorageBytes;
      const siteLimited =
        siteFull ||
        usedBytes + update.byteLength >= this.#config.maxStorageBytes;
      const compact =
        siteLimited ||
        full ||
        current.persistence.estimatedBytes + update.byteLength >= compactAt;
      if (
        (siteLimited && !deletion) ||
        (compact &&
          diskBytes +
            pendingBytes -
            current.persistence.pendingBytes +
            this.#store.snapshotRewriteBytes(
              current.persistence.storedBytes,
              snapshot.byteLength,
            ) >
            this.#config.maxStorageBytes)
      ) {
        if (siteFull) this.#siteBlocked = true;
        return ErrorCode.STORAGE_CAPACITY_EXCEEDED;
      }
      if (full ? !deletion : snapshot.byteLength > limit) {
        if (!full) {
          this.#store.setFull(current.id, true);
          current.fullStorageBytes = before.byteLength;
        }
        return ErrorCode.ROOM_STORAGE_FULL;
      }
      if (!this.#fitMemory(current, snapshot.byteLength))
        return ErrorCode.SERVER_BUSY;

      if (compact) {
        const stillFull =
          full && (siteLimited || snapshot.byteLength >= this.#writableBytes);
        current.persistence.touch();
        current.persistence.compact(candidate, snapshot, stillFull);
        current.fullStorageBytes = stillFull ? snapshot.byteLength : undefined;
        Y.applyUpdate(current.doc, update);
      } else {
        Y.applyUpdate(current.doc, update);
        current.persistence.enqueue(update);
      }
      current.encodedBytes = snapshot.byteLength;
      if (siteLimited) {
        if (siteFull || this.siteStorageFull) this.#siteBlocked = true;
        this.#scheduleReclaim(current.id, 0);
      }
      this.#retainBase(current.doc, candidate, snapshot);
      return undefined;
    } finally {
      if (this.#validationBase?.shadow !== candidate) candidate.destroy();
    }
  }

  recheckStorage(room: ActiveRoom): void {
    const current = this.#rooms.get(room.id);
    if (current !== room) return;
    if (
      this.#siteBlocked &&
      !this.#cancelReclaim &&
      this.#usedDiskBytes() < this.#config.maxStorageBytes
    ) {
      this.#siteBlocked = false;
      this.onSiteStorageChange();
    }
    if (current.fullStorageBytes === undefined || this.siteStorageFull) return;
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

  #pendingBytes(): number {
    let bytes = 0;
    for (const room of this.#rooms.values())
      bytes += room.persistence.pendingBytes;
    return bytes;
  }

  #usedDiskBytes(): number {
    return (
      this.#store.diskBytes() +
      this.#pendingBytes() +
      this.#config.walReserveBytes
    );
  }

  #scheduleReclaim(roomId: string, delayMs: number): void {
    if (this.#stopping || this.#cancelReclaim) return;
    this.#cancelReclaim = this.#clock.setTimeout(() => {
      this.#cancelReclaim = undefined;
      try {
        if (
          !this.#store.reclaim(
            this.#config.maxStorageBytes - this.#pendingBytes(),
          ) ||
          (this.#usedDiskBytes() >= this.#config.maxStorageBytes &&
            this.#store.hasFreePages)
        ) {
          this.#scheduleReclaim(roomId, 1000);
          return;
        }
        if (this.#usedDiskBytes() >= this.#config.maxStorageBytes) return;
        for (const room of this.#rooms.values()) {
          if (
            room.fullStorageBytes !== undefined &&
            room.fullStorageBytes < this.#writableBytes
          ) {
            this.#store.setFull(room.id, false);
            room.fullStorageBytes = undefined;
          }
        }
        this.#siteBlocked = false;
        this.onSiteStorageChange();
      } catch {
        this.#onStorageError(roomId);
        this.#scheduleReclaim(roomId, 1000);
      }
    }, delayMs);
  }

  sweepExpiredRooms(): number {
    const ttl = roomTtls(this.#config);
    if (this.#stopping || ttl.idle === 0) return 0;
    const now = this.#clock.now();
    const online = new Set<string>();
    for (const room of this.#rooms.values()) {
      if (room.connections.size > 0) online.add(room.id);
    }
    if (online.size > 0) this.#store.refreshActive([...online], now);
    const expired = this.#store
      .expiredIds(now - ttl.idle, now - ttl.empty)
      .filter((id) => !online.has(id));
    if (expired.length === 0) return 0;

    const paused = new Map<ManagedRoom, () => void>();
    for (const id of expired) {
      const room = this.#rooms.get(id);
      if (!room) continue;
      room.cancelIdle?.();
      room.cancelIdle = undefined;
      paused.set(room, room.persistence.pause());
      this.#rooms.delete(id);
      this.#idleRooms.delete(room);
    }
    let removed: number;
    try {
      removed = this.#store.deleteRooms(expired);
    } catch (error) {
      for (const [room, resume] of paused) {
        this.#rooms.set(room.id, room);
        this.#idleRooms.add(room);
        resume();
        this.#scheduleIdle(room);
      }
      throw error;
    }
    for (const room of paused.keys()) {
      room.persistence.discard();
      room.doc.destroy();
    }

    const first = expired[0];
    if (removed && first) {
      if (this.siteStorageFull) this.#scheduleReclaim(first, 0);
      else {
        try {
          this.#store.reclaim(
            this.#config.maxStorageBytes - this.#pendingBytes(),
          );
        } catch {
          this.#onStorageError(first);
        }
        this.onSiteStorageChange();
      }
    }
    return removed;
  }

  #fitMemory(
    room: ManagedRoom | undefined,
    bytes: number,
    shadowBytes = 0,
  ): boolean {
    if (this.#withinMemory(room, bytes, shadowBytes)) return true;
    for (const idle of this.#idleRooms) {
      try {
        idle.cancelIdle?.();
        idle.cancelIdle = undefined;
        this.#retire(idle);
      } catch {
        this.#onStorageError(idle.id);
        this.#scheduleIdle(idle);
      }
      if (this.#withinMemory(room, bytes, shadowBytes)) return true;
    }
    return false;
  }

  #withinMemory(
    room: ManagedRoom | undefined,
    bytes: number,
    shadowBytes: number,
  ): boolean {
    const count = this.#rooms.size + (room ? 0 : 1);
    if (count > this.#config.maxActiveRoomsInMemory) return false;
    let residentBytes = bytes;
    let largest = Math.max(bytes, shadowBytes);
    for (const other of this.#rooms.values()) {
      if (other === room) continue;
      residentBytes += other.encodedBytes;
      largest = Math.max(largest, other.encodedBytes);
    }
    return residentBytes + largest <= this.#config.maxActiveRoomsBytes;
  }

  beginShutdown(): void {
    if (this.#stopping) return;
    this.#stopping = true;
    this.#cancelReclaim?.();
    this.#cancelReclaim = undefined;
    for (const room of this.#rooms.values()) {
      room.cancelIdle?.();
      room.cancelIdle = undefined;
      room.persistence.pause();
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
        room.persistence.discard();
        this.#dispose(room);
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

    const ttl = roomTtls(this.#config);
    if (ttl.idle === 0) return metadata;
    const ttlMs =
      !metadata.hasConnected || metadata.objectCount === 0
        ? ttl.empty
        : ttl.idle;
    return metadata.lastActiveAt < this.#clock.now() - ttlMs
      ? undefined
      : metadata;
  }

  #retainBase(doc: Y.Doc, shadow: Y.Doc, snapshot: Uint8Array): void {
    if (snapshot.byteLength > MAX_WARM_SHADOW_BYTES) return;
    this.#validationBase = {
      doc,
      shadow,
      snapshot,
      cancel: this.#clock.setTimeout(
        () => this.#invalidateBase(doc),
        WARM_SHADOW_IDLE_MS,
      ),
    };
  }

  #takeBase(doc: Y.Doc) {
    const base = this.#validationBase;
    if (!base) return;
    this.#validationBase = undefined;
    base.cancel();
    if (base.doc === doc) return base;
    base.shadow.destroy();
  }

  #invalidateBase = (doc: Y.Doc): void => {
    if (this.#validationBase?.doc === doc)
      this.#takeBase(doc)?.shadow.destroy();
  };

  #load(saved: StoredRoom): ManagedRoom {
    const doc = restoreRoomDoc(saved);
    if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null) {
      doc.destroy();
      throw new Error("Persisted room has incomplete state");
    }
    const encodedBytes = Y.encodeStateAsUpdate(doc).byteLength;
    doc.on("beforeAllTransactions", this.#invalidateBase);
    doc.on("destroy", this.#invalidateBase);
    return {
      id: saved.id,
      doc,
      connections: new Set(),
      fullStorageBytes: saved.isFull ? encodedBytes : undefined,
      encodedBytes,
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
      room.encodedBytes = Y.encodeStateAsUpdate(room.doc).byteLength;
      if (room.fullStorageBytes !== undefined)
        room.fullStorageBytes = room.encodedBytes;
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
    this.#dispose(room);
  }

  #dispose(room: ManagedRoom): void {
    room.connections.clear();
    room.doc.destroy();
    this.#rooms.delete(room.id);
    this.#idleRooms.delete(room);
  }
}
