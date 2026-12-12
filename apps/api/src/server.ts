import { createApp } from "./app.ts";
import { demoFromEnvironment, demoWorkspace, organizationFromEnvironment } from "./demo.ts";
import { hostGuard, localHosts } from "./host.ts";
import { LiveConfigError, liveFromEnvironment } from "./live.ts";
import { InMemoryProjects, REFERENCE_PROJECT, REFERENCE_PROJECT_OFFLINE } from "./repository.ts";
import { withWeb } from "./static.ts";

// Runtime entry point, and the only file that touches Bun- or Node-specific APIs (ADR-0004).
// Run with `bun apps/api/src/server.ts` (default) or `node apps/api/src/server.ts` (Node 26 LTS).
//
// There is no sign-in or tenant isolation yet (ID-001, DB-001), so this serves only the synthetic
// reference projects and, with OMNIE_DEMO=1 or OMNIE_DEMO_WORKBOOKS=<folder>, the demo organization, or with
// OMNIE_ORGANIZATION=1 one real organization on this machine (its live e-conomic and its workbooks). It
// listens on localhost unless HOST says otherwise. OMNIE_WEB_DIST=<folder> also serves the built web app,
// with the API under /api on the same origin (plan §5.2).

function stop(msg: string): never {
  console.error(JSON.stringify({ level: "error", msg }));
  process.exit(1);
}
const configError = (err: unknown): never => {
  if (err instanceof LiveConfigError) stop(err.message);
  throw err;
};

// A real organization (OMNIE_ORGANIZATION=1, `bun run live`): its live e-conomic is required, it's named
// after its e-conomic company, and its pairings are its own. Otherwise the demo, with live e-conomic beside
// it if OMNIE_CONNECT_LIVE=1. Live configuration is kept outside the repository (apps/api/src/live.ts).
const organization = process.env.OMNIE_ORGANIZATION === "1";
let demo: Awaited<ReturnType<typeof demoFromEnvironment>>;
let live: Awaited<ReturnType<typeof liveFromEnvironment>>;
let organizationName: string | null = null;
if (organization) {
  live = await liveFromEnvironment({ ...process.env, OMNIE_CONNECT_LIVE: "1" }, "organization").catch(configError);
  if (!live) stop("An organization needs its live e-conomic connection");
  const connections = await live.source.client.listConnections();
  if (!connections.ok) stop(`Omnie Connect couldn't be read (${connections.error.code}); check ${live.url} and the token`);
  const name = connections.value.items[0]?.displayName ?? stop("Omnie Connect has no e-conomic connection for this organization");
  organizationName = name;
  demo = await organizationFromEnvironment(process.env, name);
} else {
  demo = await demoFromEnvironment(process.env);
  live = await liveFromEnvironment(process.env, demo?.kind ?? "none").catch(configError);
}
const workspace = demo
  ? await demoWorkspace(demo, live?.source, organization ? { organization: { now: () => new Date() } } : {})
  : undefined;
const api = createApp({
  projects: new InMemoryProjects([REFERENCE_PROJECT, REFERENCE_PROJECT_OFFLINE]),
  ...(workspace ? { workspace } : {}),
});
const webDist = process.env.OMNIE_WEB_DIST;
const site = webDist ? withWeb(api, webDist) : api;
const hostname = process.env.HOST ?? "127.0.0.1";
const port = portFrom(process.env.PORT);

// PORT must be a whole number from 1 to 65535; anything else (including an empty value, which would
// otherwise mean "any free port") stops the server with an error.
function portFrom(value: string | undefined): number {
  if (value === undefined) return 8080;
  const n = Number(value);
  if (!/^\d{1,5}$/.test(value) || n < 1 || n > 65535) {
    console.error(JSON.stringify({ level: "error", msg: "PORT must be a whole number from 1 to 65535", value }));
    process.exit(1);
  }
  return n;
}
// Only this machine's own names, or OMNIE_ALLOWED_HOSTS (comma-separated host:port) when it sits behind a proxy.
const allowedHosts =
  process.env.OMNIE_ALLOWED_HOSTS?.split(",")
    .map((h) => h.trim())
    .filter(Boolean) ?? localHosts(hostname, port);
const app = { fetch: hostGuard(allowedHosts, (request) => site.fetch(request)) };
const runtime = typeof Bun === "undefined" ? `node ${process.versions.node}` : `bun ${Bun.version}`;

function onShutdown(stop: () => Promise<unknown> | unknown): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, async () => {
      await stop();
      process.exit(0);
    });
  }
}

if (typeof Bun === "undefined") {
  const { serve } = await import("@hono/node-server");
  const server = serve({ fetch: app.fetch, hostname, port });
  onShutdown(() => new Promise<void>((resolve) => server.close(() => resolve())));
} else {
  const server = Bun.serve({ fetch: app.fetch, hostname, port });
  onShutdown(() => server.stop());
}

const demoInfo = demo
  ? {
      ...(organizationName ? { organization: organizationName } : { demo: demo.kind }),
      projects: demo.loaded.projects.length,
      files: demo.loaded.report.length,
      live: live ? live.url : false,
    }
  : {};
console.log(
  JSON.stringify({ level: "info", msg: "listening", url: `http://${hostname}:${port}`, runtime, web: Boolean(webDist), ...demoInfo }),
);
