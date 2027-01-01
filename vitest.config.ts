import path from "node:path";
import { defineConfig } from "vitest/config";

const databasePath = `/tmp/eventos-vitest-${process.pid}.db`;

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    pool: "forks",
    env: {
      DATABASE_URL: `file:${databasePath}`,
      NEXTAUTH_SECRET: "vitest-only-secret",
      NODE_ENV: "test",
    },
  },
});
