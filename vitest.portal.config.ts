import { defineConfig } from "vitest/config";

// The portal's tests (ADR-0009 W3), `bun run portal:test`: plain Vitest on Node, with the Worker called in-process and a real D1 from
// wrangler's local mode (getPlatformProxy, which runs workerd/miniflare). They are *.ptest.ts, which the root `vitest run` and
// `bun test` don't pick up, so `bun run check` is unchanged. Everything stays on this machine: no network beyond localhost.
export default defineConfig({
  // The Workers runtime's module, which Node can't load: a stand-in, so the Worker's entry can be imported (test/cloudflare-workers.ts).
  resolve: { alias: { "cloudflare:workers": new URL("./apps/portal/test/cloudflare-workers.ts", import.meta.url).pathname } },
  test: {
    include: ["apps/portal/test/**/*.ptest.ts"],
    globalSetup: ["apps/portal/test/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
