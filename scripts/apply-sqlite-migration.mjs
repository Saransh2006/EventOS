import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

// Offline-friendly local bootstrap for environments where Prisma's native
// schema engine cannot be downloaded. Production should use `prisma migrate
// deploy`; this script applies the checked-in SQL migration directly.
const databasePath = process.env.SQLITE_PATH ?? "dev.db";
const migrationPath = path.resolve(
  "prisma/migrations/20270101000000_init/migration.sql",
);
const db = new Database(databasePath);
db.pragma("foreign_keys = ON");
db.exec(fs.readFileSync(migrationPath, "utf8"));
db.close();
console.log(`Applied initial EventOS migration to ${databasePath}`);
