import fs from "node:fs";
import path from "node:path";

// Keep the production schema and SQL derived from the reviewed SQLite source.
// The only schema difference is the datasource provider; Prisma's client-side
// UUID and @updatedAt behavior is shared by both databases.
const check = process.argv.includes("--check");
const sqliteSchemaPath = "prisma/schema.prisma";
const postgresSchemaPath = "prisma/schema.postgresql.prisma";
const sqliteMigrationPath = "prisma/migrations/20270101000000_init/migration.sql";
const postgresMigrationPath = "prisma/migrations-postgresql/20270101000000_init/migration.sql";
const postgresSchema = fs.readFileSync(sqliteSchemaPath, "utf8").replace('provider = "sqlite"', 'provider = "postgresql"');
const postgresMigration = fs.readFileSync(sqliteMigrationPath, "utf8")
  .replaceAll("DATETIME", "TIMESTAMP(3)")
  .replaceAll(" ON UPDATE CASCADE", "");

if (check) {
  const failures = [];
  if (fs.readFileSync(postgresSchemaPath, "utf8") !== postgresSchema) failures.push("prisma/schema.postgresql.prisma is out of sync");
  if (fs.readFileSync(postgresMigrationPath, "utf8") !== postgresMigration) failures.push("PostgreSQL initial migration is out of sync");
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exit(1);
  }
  console.log("PostgreSQL schema and migration are in sync.");
} else {
  fs.writeFileSync(postgresSchemaPath, postgresSchema);
  fs.mkdirSync(path.dirname(postgresMigrationPath), { recursive: true });
  fs.writeFileSync(postgresMigrationPath, postgresMigration);
  fs.writeFileSync("prisma/migrations-postgresql/migration_lock.toml", '# PostgreSQL production migrations\nprovider = "postgresql"\n');
  console.log("PostgreSQL schema and initial migration synchronized.");
}
