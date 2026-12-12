import { syntheticSheets } from "@omnie/budgetark";
import { ConnectClient } from "@omnie/connect-client";
import { createDemoConnect, type DemoConnect } from "./connect.ts";
import { DemoImports } from "./imports.ts";
import { type Loaded, loadSheets } from "./source.ts";
import { DemoWorkspace } from "./store.ts";

export { createDemoConnect, DEMO_CONNECTION_ID, type DemoConnect, type DemoConnectOptions } from "./connect.ts";
export {
  DemoImports,
  ImportBusyError,
  type ImportCandidate,
  type ImportStatus,
  type ImportView,
  type SessionImport,
  sameFigures,
} from "./imports.ts";
export { type Loaded, type LoadedProject, loadSheets, loadWorkbooks, type ReportedFile, type SourceSheet } from "./source.ts";
export { buildProject, DemoWorkspace, type ReplaceBlocker } from "./store.ts";

// Everything the demo runs on, wired as production will be: the workspace store, and source figures that
// arrive only through the Connect client.
export interface Demo {
  readonly kind: "synthetic" | "workbooks";
  readonly store: DemoWorkspace;
  readonly connect: DemoConnect;
  readonly client: ConnectClient;
  readonly loaded: Loaded;
  // Sheets imported while the demo runs, previewed first (imports.ts).
  readonly imports: DemoImports;
}

export const DEMO_ORGANIZATION_ID = "0d3e0000-0000-4000-8000-000000000001";
const DEMO_TOKEN = "demo-service-token";

export function createDemo(options: {
  readonly kind: Demo["kind"];
  readonly loaded: Loaded;
  readonly name: string;
  readonly now?: () => Date;
}): Demo {
  const now = options.now ?? (() => new Date());
  const connect = createDemoConnect(options.loaded.projects, {
    organizationId: DEMO_ORGANIZATION_ID,
    token: DEMO_TOKEN,
    displayName: options.name,
    now,
    connectedAt: now().toISOString(),
  });
  const client = new ConnectClient({
    baseUrl: "https://connect.demo.invalid",
    token: DEMO_TOKEN,
    organizationId: DEMO_ORGANIZATION_ID,
    fetch: connect.fetch,
    now,
  });
  const store = new DemoWorkspace({ id: DEMO_ORGANIZATION_ID, name: options.name, currency: "DKK" }, options.loaded.projects, now);
  const imports = new DemoImports(store, connect, options.loaded, now);
  return { kind: options.kind, store, connect, client, loaded: options.loaded, imports };
}

// The demo on invented data (packages/budgetark synthetic sheets).
export function syntheticDemo(now?: () => Date): Demo {
  const loaded = loadSheets(syntheticSheets().map((sheet, i) => ({ file: `syntetisk-${String(i + 1).padStart(2, "0")}.xlsx`, sheet })));
  return createDemo({ kind: "synthetic", loaded, name: "Demo Altan ApS", ...(now ? { now } : {}) });
}
