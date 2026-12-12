import { defineConfig } from "vitest/config";

// Database tests (ADR-0005): they need OMNIE_TEST_DATABASE_URL (scripts/dev-db.sh start) and fail
// without it rather than skipping. `bun run test:db:bun` runs the same file on Bun.
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.dbtest.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
