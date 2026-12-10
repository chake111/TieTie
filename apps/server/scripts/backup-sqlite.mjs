import { mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import Database from "better-sqlite3";

// Both paths are supplied by the host backup job.
const destination = process.argv[2];
if (!destination || !/^tietie-\d{8}\.db$/.test(basename(destination))) {
  throw new Error("Expected a destination ending in tietie-YYYYMMDD.db");
}
const directory = dirname(destination);
const temporary = await mkdtemp(join(directory, ".backup-"));
try {
  const db = new Database(join(process.env.DATA_DIR || "/data", "tietie.db"), {
    readonly: true,
    fileMustExist: true,
  });
  const snapshot = join(temporary, "snapshot.db");
  try {
    await db.backup(snapshot);
  } finally {
    db.close();
  }
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  await rename(snapshot, destination);
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const entries = await readdir(directory, { withFileTypes: true });
  const backups = entries
    .filter((entry) => entry.isFile() && /^tietie-\d{8}\.db$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  for (const name of backups.slice(0, -7)) {
    await rm(join(directory, name), { force: true });
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
