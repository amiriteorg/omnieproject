import { defineConfig } from "vitest/config";

// Vitest is the default test runner, on Node (ADR-0004). `bun test` runs the same files on Bun.
export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
