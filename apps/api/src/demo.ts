import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openWorkbook, SYNTHETIC_THROUGH } from "@omnie/budgetark";
import { createDemo, type Demo, loadWorkbooks, syntheticDemo } from "@omnie/demo";
import { monthsBetween } from "./workspace/compute.ts";
import { type LiveSource, pairByNumber } from "./workspace/live.ts";
import type { WorkspaceDeps } from "./workspace/routes.ts";

// The demo organization for the workspace API: synthetic sheets, or the organization's own Budgetark
// workbooks from a folder (OMNIE_DEMO_WORKBOOKS). Workbooks are read into memory at start-up and never
// written anywhere; the folder stays outside the repository.

const MAX_FILES = 500;

async function readWorkbooks(folder: string) {
  const names = (await readdir(folder)).filter((f) => /\.xlsx$/i.test(f) && !f.startsWith("~$")).sort();
  if (names.length > MAX_FILES) throw new Error(`More than ${MAX_FILES} workbooks in the folder`);
  const files = await Promise.all(names.map(async (file) => ({ file, bytes: new Uint8Array(await readFile(join(folder, file))) })));
  return loadWorkbooks(files, openWorkbook);
}

export async function demoFromEnvironment(env: Record<string, string | undefined>): Promise<Demo | null> {
  const folder = env.OMNIE_DEMO_WORKBOOKS;
  if (folder)
    return createDemo({ kind: "workbooks", loaded: await readWorkbooks(folder), name: env.OMNIE_DEMO_NAME ?? "Demo (egne Budgetark)" });
  if (env.OMNIE_DEMO === "1") return syntheticDemo();
  return null;
}

// A real organization (OMNIE_ORGANIZATION=1): its e-conomic is live and its projects are its own. Its
// Budgetark workbooks come from a folder if one is given (OMNIE_DEMO_WORKBOOKS) and from Import; without
// either, it starts with none, and its e-conomic projects show without a Budgetark.
export async function organizationFromEnvironment(env: Record<string, string | undefined>, name: string): Promise<Demo> {
  const folder = env.OMNIE_DEMO_WORKBOOKS;
  const loaded = folder ? await readWorkbooks(folder) : { projects: [], report: [] };
  return createDemo({ kind: "workbooks", loaded, name });
}

// The months the demo can show, and the one it opens on: the month with the most projects under way. An
// organization's run (`through`: the current month) runs to today and opens on it.
export async function demoPeriods(demo: Demo, through?: string): Promise<{ list: string[]; default: string }> {
  const projects = await demo.store.list();
  const firsts = projects.map((p) => p.activity.first).filter((m): m is string => m !== null);
  const lasts = projects.map((p) => p.activity.last).filter((m): m is string => m !== null);
  // An organization's months always include today, also if every workbook starts later.
  const start = [...firsts, ...(through ? [through] : [])].sort()[0] ?? SYNTHETIC_THROUGH;
  const end = [...lasts, ...(demo.kind === "synthetic" ? [SYNTHETIC_THROUGH] : []), ...(through ? [through] : [])].sort().at(-1) ?? start;
  const list = monthsBetween(start, end);
  if (through) return { list, default: through };
  let best = end;
  let most = -1;
  for (const m of list) {
    const active = projects.filter((p) => p.activity.first !== null && p.activity.first <= m && (p.activity.last ?? m) >= m).length;
    if (active >= most) {
      most = active;
      best = m;
    }
  }
  return { list, default: best };
}

// The month, YYYY-MM, in Copenhagen.
export function copenhagenMonth(at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}`;
}

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// `live`: the organization's live e-conomic, shown beside the workbooks (apps/api/src/live.ts).
// `organization`: a real organization rather than the demo: no demo controls, the months run to today,
// booked figures are labelled as the Budgetarks' own, and workbooks pair with e-conomic projects by number.
export async function demoWorkspace(
  demo: Demo,
  live?: LiveSource,
  options: { readonly organization?: { readonly now: () => Date } } = {},
): Promise<WorkspaceDeps> {
  const org = options.organization;
  // Today's month where the organization is: Copenhagen, not UTC, which is still last month for an hour or two.
  const through = () => (org ? copenhagenMonth(org.now()) : undefined);
  // The months follow the projects, so an import can add some; the month the app opens on stays put while
  // it is still one of them, so the screen doesn't jump under someone working.
  const startup = await demoPeriods(demo, through());
  let periods = startup;
  // Pairing by number never fails anything else: it's logged and tried again at the next import, start, or
  // opening of the live list (at most every 5 minutes). It reads e-conomic only on such user activity, and only
  // while something is left to pair: never on a timer (ADR-0002).
  const pair = async () => {
    if (!org || !live) return;
    try {
      const n = await pairByNumber(demo.store, live);
      if (n > 0) console.log(JSON.stringify({ level: "info", msg: "paired by number", pairings: n }));
    } catch (err) {
      console.error(
        JSON.stringify({ level: "error", msg: "pairing by number failed", error: err instanceof Error ? err.message : "unknown" }),
      );
    }
  };
  await pair();
  const refreshPeriods = async () => {
    const next = await demoPeriods(demo, through());
    periods = { list: next.list, default: next.list.includes(periods.default) ? periods.default : next.default };
  };
  const afterImport = async () => {
    await refreshPeriods();
    // After the import has answered: it waits for no e-conomic read.
    void pair();
  };
  const clock = () => (org ? org.now().getTime() : Date.now());
  let lastTry = clock();
  const onLiveRead = () => {
    if (clock() - lastTry < 5 * 60 * 1000) return;
    lastTry = clock();
    void pair();
  };
  if (org) {
    // A new month without a restart. Only the months: nothing is read from e-conomic on a timer.
    const hourly = setInterval(
      () => {
        void refreshPeriods().catch(() => undefined);
      },
      60 * 60 * 1000,
    );
    (hourly as { unref?: () => void }).unref?.();
  }
  const controls: Pick<WorkspaceDeps, "demo"> = org
    ? {}
    : {
        demo: {
          sourceOnline: () => demo.connect.online,
          setSourceOnline: (online) => {
            demo.connect.online = online;
          },
          reset: () => {
            demo.store.reset();
            demo.connect.reset();
            demo.imports.reset();
            demo.connect.online = true;
            periods = startup;
          },
        },
      };
  return {
    store: demo.store,
    client: demo.client,
    source: { kind: demo.kind, files: demo.loaded.report.length },
    periods: () => periods,
    imports: () => demo.loaded.report,
    importer: {
      maxBytes: MAX_UPLOAD_BYTES,
      preview: (file, bytes) => demo.imports.preview(file, bytes),
      view: (id) => demo.imports.view(id),
      commit: (id, expected, actor) => demo.imports.commit(id, expected, actor),
      discard: (id) => demo.imports.discard(id),
      list: () => demo.imports.list(),
      sourceOf: (n) => demo.imports.sourceOf(n),
    },
    onImported: afterImport,
    ...(org && live ? { onLiveRead } : {}),
    ...(live ? { live } : {}),
    // Until sign-in exists (ID-001): the demo's user, or simply the person at this machine.
    actor: org ? "user" : "demo-user",
    ...(org ? { actuals: "workbooks" as const } : {}),
    ...controls,
  };
}
