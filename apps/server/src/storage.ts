import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { migrateDatabase } from "./storage/migrations.js";

export function openStore(directory: string) {
  // DATA_DIR comes from the process owner.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  mkdirSync(directory, { recursive: true });
  const db = new Database(join(directory, "tietie.db"));
  try {
    migrateDatabase(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
