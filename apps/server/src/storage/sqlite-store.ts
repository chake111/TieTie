import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import type Database from "better-sqlite3";
import * as Y from "yjs";
import { getRoomRoots, initRoomDoc, UNTITLED_BOARD } from "@tietie/shared";
import { systemClock, type Clock } from "../clock.js";
import { checkpointDatabase } from "./migrations.js";

export interface RoomSummary {
  readonly title: string;
  readonly objectCount: number;
}

export interface RoomMetadata extends RoomSummary {
  readonly id: string;
  readonly storageBytes: number;
  readonly isFull: boolean;
  readonly hasConnected: boolean;
  readonly createdAt: number;
  readonly lastActiveAt: number;
}

export interface StoredRoom extends RoomMetadata {
  readonly snapshot: Uint8Array;
  readonly updates: readonly Uint8Array[];
}

type RoomRow = Omit<RoomMetadata, "isFull" | "hasConnected"> & {
  isFull: number;
  hasConnected: number;
};
type SnapshotRow = RoomRow & { snapshot: Buffer };
type NewRoomRow = {
  id: string;
  title: string;
  snapshot: Uint8Array;
  storageBytes: number;
  now: number;
};
type MetadataUpdate = RoomSummary & {
  id: string;
  storageBytes: number;
  lastActiveAt: number;
};

const ROOM_COLUMNS = `
  id, title, storage_bytes AS storageBytes, is_full AS isFull,
  has_connected AS hasConnected, object_count AS objectCount,
  created_at AS createdAt, last_active_at AS lastActiveAt
`;

function roomMetadata(row: RoomRow): RoomMetadata {
  return {
    ...row,
    isFull: row.isFull === 1,
    hasConnected: row.hasConnected === 1,
  };
}

export function restoreRoomDoc(room: StoredRoom): Y.Doc {
  const doc = new Y.Doc({ gc: true });
  try {
    getRoomRoots(doc);
    Y.applyUpdate(doc, room.snapshot);
    for (const update of room.updates) Y.applyUpdate(doc, update);
    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

export class SqliteRoomStore {
  readonly #db: Database.Database;
  readonly #clock: Pick<Clock, "now">;
  readonly #insertRoom;
  readonly #findMetadata;
  readonly #markConnected;
  readonly #setFull;
  readonly #countRooms;
  readonly #refreshActive;
  readonly #expiredIds;
  readonly #deleteRooms;
  readonly #readRoom;
  readonly #appendUpdate;
  readonly #replaceSnapshot;

  constructor(db: Database.Database, clock: Pick<Clock, "now"> = systemClock) {
    this.#db = db;
    this.#clock = clock;
    this.#insertRoom = db.prepare<NewRoomRow, RoomRow>(`
      INSERT INTO rooms (id, title, snapshot, storage_bytes, created_at, last_active_at)
      VALUES (@id, @title, @snapshot, @storageBytes, @now, @now)
      ON CONFLICT (id) DO NOTHING
      RETURNING ${ROOM_COLUMNS}
    `);
    this.#findMetadata = db.prepare<[string], RoomRow>(
      `SELECT ${ROOM_COLUMNS} FROM rooms WHERE id = ?`,
    );
    this.#markConnected = db.prepare<[number, string]>(`
      UPDATE rooms SET has_connected = 1, last_active_at = MAX(last_active_at, ?)
      WHERE id = ?
    `);
    this.#setFull = db.prepare<[number, string]>(
      "UPDATE rooms SET is_full = ? WHERE id = ?",
    );
    this.#countRooms = db
      .prepare<[], number>("SELECT count(*) FROM rooms")
      .pluck();
    const touch = db.prepare<[number, string]>(
      "UPDATE rooms SET last_active_at = MAX(last_active_at, ?) WHERE id = ?",
    );
    this.#refreshActive = db.transaction((ids: string[], now: number) => {
      for (const id of ids) touch.run(now, id);
    });
    this.#expiredIds = db
      .prepare<[number, number], string>(
        `
      SELECT id FROM rooms WHERE last_active_at < ?
        OR (last_active_at < ? AND (has_connected = 0 OR object_count = 0))
    `,
      )
      .pluck();
    const deleteRoom = db.prepare<[string]>("DELETE FROM rooms WHERE id = ?");
    this.#deleteRooms = db.transaction((ids: string[]) => {
      let removed = 0;
      for (const id of ids) removed += deleteRoom.run(id).changes;
      return removed;
    });
    const findSnapshot = db.prepare<[string], SnapshotRow>(
      `SELECT ${ROOM_COLUMNS}, snapshot FROM rooms WHERE id = ?`,
    );
    const listUpdates = db
      .prepare<[string], Buffer>(
        "SELECT update_blob FROM room_updates WHERE room_id = ? ORDER BY seq",
      )
      .pluck();
    this.#readRoom = db.transaction((id: string): StoredRoom | undefined => {
      const row = findSnapshot.get(id);
      if (!row) return undefined;
      const { snapshot, ...metadata } = row;
      return {
        ...roomMetadata(metadata),
        snapshot,
        updates: listUpdates.all(id),
      };
    });

    const insertUpdate = db.prepare<[string, Uint8Array, number]>(`
      INSERT INTO room_updates (room_id, update_blob, created_at) VALUES (?, ?, ?)
    `);
    const updateMetadata = db.prepare<MetadataUpdate>(`
      UPDATE rooms
      SET title = @title, object_count = @objectCount,
          storage_bytes = storage_bytes + @storageBytes,
          last_active_at = MAX(last_active_at, @lastActiveAt)
      WHERE id = @id
    `);
    const updateSnapshot = db.prepare<
      MetadataUpdate & { snapshot: Uint8Array; isFull: number | null }
    >(`
      UPDATE rooms
      SET title = @title, snapshot = @snapshot, object_count = @objectCount,
          storage_bytes = @storageBytes, is_full = COALESCE(@isFull, is_full),
          last_active_at = MAX(last_active_at, @lastActiveAt)
      WHERE id = @id
    `);
    const deleteUpdates = db.prepare<[string]>(
      "DELETE FROM room_updates WHERE room_id = ?",
    );

    this.#appendUpdate = db.transaction(
      (metadata: MetadataUpdate, update: Uint8Array) => {
        if (updateMetadata.run(metadata).changes !== 1)
          throw new Error("Room is missing");
        insertUpdate.run(metadata.id, update, this.#clock.now());
      },
    );
    this.#replaceSnapshot = db.transaction(
      (
        metadata: MetadataUpdate,
        snapshot: Uint8Array,
        isFull: number | null,
      ) => {
        if (
          updateSnapshot.run({ ...metadata, snapshot, isFull }).changes !== 1
        ) {
          throw new Error("Room is missing");
        }
        deleteUpdates.run(metadata.id);
      },
    );
  }

  createRoom(): RoomMetadata {
    const doc = initRoomDoc();
    let snapshot: Uint8Array;
    try {
      snapshot = Y.encodeStateAsUpdate(doc);
    } finally {
      doc.destroy();
    }
    const now = this.#clock.now();
    for (;;) {
      const created = this.#insertRoom.get({
        id: randomBytes(16).toString("base64url"),
        title: UNTITLED_BOARD,
        snapshot,
        storageBytes: snapshot.byteLength,
        now,
      });
      if (created) return roomMetadata(created);
    }
  }

  getRoomMetadata(id: string): RoomMetadata | undefined {
    const row = this.#findMetadata.get(id);
    return row && roomMetadata(row);
  }

  markConnected(id: string, now: number): void {
    if (this.#markConnected.run(now, id).changes !== 1)
      throw new Error("Room is missing");
  }

  readRoom(id: string): StoredRoom | undefined {
    return this.#readRoom(id);
  }

  setFull(id: string, isFull: boolean): void {
    if (this.#setFull.run(Number(isFull), id).changes !== 1)
      throw new Error("Room is missing");
  }

  countRooms(): number {
    return this.#countRooms.get() ?? 0;
  }

  refreshActive(ids: string[], now: number): void {
    this.#refreshActive(ids, now);
  }

  expiredIds(idleBefore: number, emptyBefore: number): string[] {
    return this.#expiredIds.all(idleBefore, emptyBefore);
  }

  deleteRooms(ids: string[]): number {
    return this.#deleteRooms(ids);
  }

  appendUpdate(
    id: string,
    update: Uint8Array,
    summary: RoomSummary,
    lastActiveAt: number,
  ): void {
    this.#appendUpdate(
      { ...summary, id, storageBytes: update.byteLength, lastActiveAt },
      update,
    );
  }

  replaceSnapshot(
    id: string,
    snapshot: Uint8Array,
    summary: RoomSummary,
    lastActiveAt: number,
    isFull?: boolean,
  ): void {
    this.#replaceSnapshot(
      { ...summary, id, storageBytes: snapshot.byteLength, lastActiveAt },
      snapshot,
      isFull === undefined ? null : Number(isFull),
    );
  }

  checkpoint(): boolean {
    return checkpointDatabase(this.#db);
  }

  snapshotRewriteBytes(previousBytes: number, snapshotBytes: number): number {
    const pageSize = Number(this.#db.pragma("page_size", { simple: true }));
    const oldPages = Math.ceil(previousBytes / (pageSize - 32));
    const newPages = Math.ceil(snapshotBytes / (pageSize - 32));
    // Budget for dirty old/new overflow pages, table/index metadata, and both files.
    return (oldPages + newPages + 16) * (2 * pageSize + 24);
  }

  reclaim(maxDiskBytes: number): boolean {
    const busyTimeout = Number(
      this.#db.pragma("busy_timeout", { simple: true }),
    );
    this.#db.pragma("busy_timeout = 0");
    try {
      if (!this.checkpoint()) return false;
      if (!this.hasFreePages) return true;
      const pageSize = Number(this.#db.pragma("page_size", { simple: true }));
      const available = maxDiskBytes - this.diskBytes();
      // Moving a page can also dirty its parent, pointer map and freelist pages.
      const pages = Math.min(
        256,
        Math.floor(available / (6 * (pageSize + 24))),
      );
      if (pages <= 0) return false;
      this.#db.pragma(`incremental_vacuum(${pages})`);
      return this.checkpoint();
    } finally {
      this.#db.pragma(`busy_timeout = ${busyTimeout}`);
    }
  }

  get hasFreePages(): boolean {
    return Number(this.#db.pragma("freelist_count", { simple: true })) > 0;
  }

  diskBytes(): number {
    if (this.#db.memory) return 0;
    const base = this.#db.name;
    let total = 0;
    for (const path of [base, `${base}-wal`, `${base}-shm`]) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- SQLite's files share the owner-configured database path.
      total += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    }
    return total;
  }
}
