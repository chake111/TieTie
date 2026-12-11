import * as Y from "yjs";
import { countRoomObjects, getRoomRoots, normalizeRoom } from "@tietie/shared";
import type { Clock } from "../clock.js";
import type {
  RoomSummary,
  SqliteRoomStore,
  StoredRoom,
} from "../storage/sqlite-store.js";

const COMPACT_UPDATE_COUNT = 50;
const COMPACT_UPDATE_BYTES = 256 * 1024;
const COMPACT_ROOM_BYTES = Math.floor(3.9 * 1024 * 1024);

interface PersistenceOptions {
  clock: Clock;
  flushDebounceMs: number;
  flushMaxWaitMs: number;
  onFlushError(): void;
}

export class RoomPersistence {
  readonly #id: string;
  readonly #store: SqliteRoomStore;
  readonly #doc: Y.Doc;
  readonly #options: PersistenceOptions;
  readonly #pending: Uint8Array[] = [];
  #pendingBytes = 0;
  #cancelDebounce: (() => void) | undefined;
  #cancelDeadline: (() => void) | undefined;
  #snapshotBytes: number;
  #updateBytes: number;
  #updateCount: number;
  #lastActiveAt: number;
  #closed = false;
  #flushFailed = false;

  constructor(
    store: SqliteRoomStore,
    room: StoredRoom,
    doc: Y.Doc,
    options: PersistenceOptions,
  ) {
    this.#id = room.id;
    this.#store = store;
    this.#doc = doc;
    this.#options = options;
    this.#snapshotBytes = room.snapshot.byteLength;
    this.#updateBytes = room.storageBytes - this.#snapshotBytes;
    this.#updateCount = room.updates.length;
    this.#lastActiveAt = room.lastActiveAt;
  }

  get estimatedBytes(): number {
    return this.storedBytes + this.pendingBytes;
  }

  get storedBytes(): number {
    return this.#snapshotBytes + this.#updateBytes;
  }

  get pendingBytes(): number {
    return this.#pendingBytes;
  }

  get flushFailed(): boolean {
    return this.#flushFailed;
  }

  enqueue(update: Uint8Array): void {
    if (this.#closed) throw new Error("Room persistence is closed");
    const { clock, flushDebounceMs, flushMaxWaitMs } = this.#options;
    this.#pending.push(new Uint8Array(update));
    this.#pendingBytes += update.byteLength;
    this.touch();
    this.#cancelDeadline ??= clock.setTimeout(
      this.#flushFromTimer,
      flushMaxWaitMs,
    );
    this.#cancelDebounce?.();
    this.#cancelDebounce = clock.setTimeout(
      this.#flushFromTimer,
      flushDebounceMs,
    );
  }

  touch(): void {
    this.#lastActiveAt = Math.max(
      this.#lastActiveAt,
      this.#options.clock.now(),
    );
  }

  flush(): void {
    const [first] = this.#pending;
    if (!first) return;
    const update =
      this.#pending.length === 1 ? first : Y.mergeUpdates(this.#pending);
    const updateBytes = this.#updateBytes + update.byteLength;
    const updateCount = this.#updateCount + 1;
    if (
      updateCount >= COMPACT_UPDATE_COUNT ||
      updateBytes >= COMPACT_UPDATE_BYTES ||
      this.#snapshotBytes + updateBytes >= COMPACT_ROOM_BYTES
    ) {
      this.compact();
      return;
    }

    this.#store.appendUpdate(
      this.#id,
      update,
      this.#summary(),
      this.#lastActiveAt,
    );
    this.#updateCount = updateCount;
    this.#updateBytes = updateBytes;
    this.#finishBatch();
  }

  compact(
    doc = this.#doc,
    snapshot = Y.encodeStateAsUpdate(doc),
    isFull?: boolean,
  ): void {
    if (this.#closed) throw new Error("Room persistence is closed");
    this.#store.replaceSnapshot(
      this.#id,
      snapshot,
      this.#summary(doc),
      this.#lastActiveAt,
      isFull,
    );
    this.#snapshotBytes = snapshot.byteLength;
    this.#updateCount = 0;
    this.#updateBytes = 0;
    this.#finishBatch();
  }

  close(): void {
    this.flush();
    this.#closed = true;
  }

  pause(): () => void {
    this.#cancelTimers();
    return () => {
      if (this.#pending.length === 0 || this.#closed) return;
      const { clock, flushDebounceMs, flushMaxWaitMs } = this.#options;
      this.#cancelDeadline = clock.setTimeout(
        this.#flushFromTimer,
        Math.min(flushDebounceMs, flushMaxWaitMs),
      );
    };
  }

  discard(): void {
    this.#finishBatch();
    this.#closed = true;
  }

  #summary(doc = this.#doc): RoomSummary {
    const view = normalizeRoom(getRoomRoots(doc));
    return { title: view.title, objectCount: countRoomObjects(view) };
  }

  #cancelTimers(): void {
    this.#cancelDebounce?.();
    this.#cancelDeadline?.();
    this.#cancelDebounce = undefined;
    this.#cancelDeadline = undefined;
  }

  #finishBatch(): void {
    this.#flushFailed = false;
    this.#cancelTimers();
    this.#pending.length = 0;
    this.#pendingBytes = 0;
  }

  #flushFromTimer = () => {
    try {
      this.flush();
    } catch {
      this.#flushFailed = true;
      this.#cancelTimers();
      const { clock, flushDebounceMs, flushMaxWaitMs, onFlushError } =
        this.#options;
      this.#cancelDeadline = clock.setTimeout(
        this.#flushFromTimer,
        Math.min(flushDebounceMs, flushMaxWaitMs),
      );
      onFlushError();
    }
  };
}
