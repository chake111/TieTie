import type Database from "better-sqlite3";

export function migrateDatabase(db: Database.Database): void {
  db.pragma("auto_vacuum = INCREMENTAL");
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = FULL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 1000");
  db.pragma("temp_store = MEMORY");
  db.pragma("wal_autocheckpoint = 1000");

  if (db.pragma("auto_vacuum", { simple: true }) !== 2) {
    db.exec("VACUUM");
    if (db.pragma("auto_vacuum", { simple: true }) !== 2) {
      throw new Error("SQLite incremental auto-vacuum could not be enabled");
    }
  }

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '未命名白板',
        snapshot BLOB NOT NULL,
        storage_bytes INTEGER NOT NULL,
        is_full INTEGER NOT NULL DEFAULT 0,
        has_connected INTEGER NOT NULL DEFAULT 0,
        object_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rooms_last_active ON rooms(last_active_at);

      CREATE TABLE IF NOT EXISTS room_updates (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        update_blob BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_room_updates_room_seq ON room_updates(room_id, seq);
    `);
  })();
}

export function checkpointDatabase(db: Database.Database): boolean {
  const [result] = db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
  return result?.busy === 0;
}
