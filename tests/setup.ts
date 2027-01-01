import fs from "node:fs";
import Database from "better-sqlite3";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/db";

const databasePath = process.env.DATABASE_URL?.replace(/^file:/, "") ?? "/tmp/eventos-vitest.db";
const migration = fs.readFileSync("prisma/migrations/20270101000000_init/migration.sql", "utf8");

beforeAll(() => {
  const db = new Database(databasePath);
  db.pragma("foreign_keys = ON");
  db.exec(migration);
  db.close();
});

beforeEach(() => {
  const db = new Database(databasePath);
  db.pragma("foreign_keys = OFF");
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>;
  for (const table of tables) db.prepare(`DELETE FROM "${table.name}"`).run();
  db.pragma("foreign_keys = ON");
  db.close();
});

afterAll(async () => {
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-shm", "-wal"]) {
    try { fs.rmSync(`${databasePath}${suffix}`, { force: true }); } catch { /* best effort */ }
  }
});
