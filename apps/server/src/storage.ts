import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";

export function openStore(directory: string) {
  // DATA_DIR comes from the process owner.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  mkdirSync(directory, { recursive: true });
  const db = new Database(join(directory, "tietie.db"));
  try {
    db.pragma("auto_vacuum = INCREMENTAL");
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = FULL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
