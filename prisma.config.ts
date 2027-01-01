import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: process.env.PRISMA_SCHEMA ?? "prisma/schema.prisma",
  datasource: {
    url: process.env.DATABASE_URL ?? (process.env.PRISMA_SCHEMA?.includes("postgresql") ? "postgresql://localhost:5432/eventos" : "file:./dev.db"),
  },
  migrations: {
    path: process.env.PRISMA_MIGRATIONS_PATH ?? "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
});
