// The demo's transport (`vite build --mode demo`): the app, unchanged, answered from an invented company
// (../demo/portfolio.ts) instead of the Rust core. It reads no Budgetark and no e-conomic, and keeps nothing: what a
// person changes (budget edits, phases, the crew plan, commitments, a monthly close) lives in this page's memory until it
// is closed or reloaded. Nothing is sent anywhere. Saving an export works as in the web build (../web/save.ts), the
// workbook written by the web build's worker with the same Rust writer. What the demo can't do answers "not-in-web",
// a code the page already says in words.

import * as demo from "../demo/portfolio.ts";
import { demoView } from "../demo/sheet.ts";
import type {
  BudgetEdit,
  BudgetEdits,
  Close,
  Closes,
  Commitment,
  Commitments,
  CrewPlan,
  FingerprintKey,
  LineRef,
  NewClose,
  PairOutcome,
  Portfolio,
  ProjectId,
  Saved,
  Settings,
} from "../ipc.ts";
import type { Phase, PhaseChange, Phases } from "../phases.ts";
import type { WorkerRequest, WorkerResponse } from "../web/worker.ts";
import type { Capabilities } from "./capabilities.ts";

export type InvokeArgs = Record<string, unknown>;

export const capabilities: Capabilities = {
  folderPicker: false,
  addFiles: false,
  browserStorage: false,
  editing: true,
  export: true,
  update: false,
  ai: false,
  connect: false,
  // The page makes the closes' fingerprints with Web Crypto, under a key kept here in memory.
  backendFingerprints: false,
  demo: true,
};

// ---- The invented company, and what the person changes -------------------------------------------------------------

const opened = new Date();
const company = demo.company(opened);
const pairings = new Map<string, string | null>();
let edits: BudgetEdit[] = [];
let phases: Phases = demo.phases(opened);
let crew: CrewPlan = { ...demo.crew(opened), revision: "1" };
let commitments: Commitments = demo.commitments(opened);
const closes = new Map<string, Closes>();
let closesKey: FingerprintKey | null = null;
let retrievedAt = opened;

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const sameLine = (a: LineRef, b: LineRef) => a.number === b.number && a.name === b.name;
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function list(): Portfolio {
  return demo.portfolio(company, pairings, retrievedAt);
}

const settings = (): Settings => ({
  connectDir: "Omnie Connect (eksempel)",
  budgetFolder: demo.BUDGET_FOLDER,
  organizationName: demo.ORGANIZATION,
  liveProblem: null,
});

function pair(args: InvokeArgs): PairOutcome {
  const number = text(args.number);
  const source = text(args.sourceProjectId);
  const holder = list().projects.find((r) => r.plan !== null && r.number !== number && r.economic?.sourceProjectId === source);
  if (holder && text(args.replaces) !== holder.number) return { outcome: "taken", holder: holder.number };
  if (holder) pairings.set(holder.number, null);
  pairings.set(number, source);
  return { outcome: "paired" };
}

function editSet(args: InvokeArgs): BudgetEdits {
  const who = args.who as ProjectId;
  const line = args.line as LineRef;
  const edit: BudgetEdit = {
    project: who.project,
    projectName: who.projectName,
    file: who.file,
    line,
    amount: text(args.amount),
    note: text(args.note),
    sheet: typeof args.sheet === "string" ? args.sheet : null,
    at: typeof args.at === "string" ? args.at : nowIso(),
  };
  edits = [...edits.filter((e) => !(e.project === who.project && sameLine(e.line, line))), edit];
  return { edits };
}

function phaseSet(args: InvokeArgs): Phases {
  const id = phases.nextId ?? phases.changes.length + 1;
  const change: PhaseChange = {
    id,
    project: text(args.project),
    projectName: text(args.projectName),
    phase: text(args.phase) as Phase,
    from: text(args.from),
    at: nowIso(),
  };
  phases = { changes: [...phases.changes, change], nextId: id + 1 };
  return phases;
}

function commitmentsSave(args: InvokeArgs): Commitments {
  if (args.base !== commitments.revision) throw "commitments-changed";
  const project = text(args.project);
  const given = (args.commitments ?? []) as readonly Commitment[];
  const projects = { ...commitments.projects };
  if (given.length === 0) delete projects[project];
  else projects[project] = given;
  commitments = { revision: commitments.revision + 1, projects };
  return commitments;
}

function closesOf(period: string): Closes {
  return closes.get(period) ?? { revision: 0, closes: [] };
}

function closesSave(args: InvokeArgs): Closes {
  const close = args.close as NewClose;
  const kept = closesOf(close.period);
  if (args.base !== kept.revision) throw "closes-changed";
  const made: Close = { ...close, madeAt: nowIso() };
  const saved = { revision: kept.revision + 1, closes: [...kept.closes, made] };
  closes.set(close.period, saved);
  return saved;
}

function answer(command: string, args: InvokeArgs): unknown {
  switch (command) {
    case "portfolio":
      retrievedAt = new Date();
      return list();
    case "settings":
      return settings();
    case "pair":
      return pair(args);
    case "unpair":
      pairings.set(text(args.number), null);
      return null;
    case "economic_project": {
      const row = list().projects.find((r) => r.key === text(args.key));
      if (!row?.economic) throw "not-paired";
      return demo.economicProject(row, text(args.to), new Date(), args.invoices === true);
    }
    case "budget_files":
      return demo.budgetFiles(company, new Date());
    case "view_workbook": {
      const made = company.made.find((m) => m.plan.file === text(args.file));
      if (!made) throw "not-in-folder";
      const sheet = typeof args.sheet === "number" ? args.sheet : null;
      return demoView(made.plan, sheet);
    }
    case "budget_edits":
      return { edits };
    case "budget_edit_set":
      return editSet(args);
    case "budget_edit_remove":
      edits = edits.filter((e) => !(e.project === text(args.project) && sameLine(e.line, args.line as LineRef)));
      return { edits };
    case "phases":
      return phases;
    case "phase_set":
      return phaseSet(args);
    case "phase_remove":
      phases = { ...phases, changes: phases.changes.filter((c) => !(c.project === text(args.project) && c.id === args.id)) };
      return phases;
    case "crew":
      return crew;
    case "crew_save": {
      if (args.base !== crew.revision) throw "crew-changed";
      const plan = args.plan as CrewPlan;
      crew = { people: plan.people, assignments: plan.assignments, revision: String(Number(crew.revision) + 1) };
      return crew;
    }
    case "commitments":
      return commitments;
    case "commitments_save":
      return commitmentsSave(args);
    case "closes":
      return closesOf(text(args.period));
    case "closes_save":
      return closesSave(args);
    case "closes_key":
      if (closesKey === null) throw "closes-key-missing";
      return closesKey;
    case "closes_key_create":
      closesKey ??= args.offered as FingerprintKey;
      return closesKey;
    default:
      throw "not-in-web";
  }
}

// ---- Exports: as the web build saves them -------------------------------------------------------------------------

let worker: Worker | null = null;
let next = 0;

/** An answer from the web build's worker: only its `write_workbook` and `view_workbook_bytes`, which read and keep nothing
 * of anyone's. */
function fromWorker<T>(command: "write_workbook" | "write_document" | "view_workbook_bytes", args: InvokeArgs): Promise<T> {
  worker ??= new Worker(new URL("../web/worker.ts", import.meta.url), { type: "module" });
  const made = worker;
  next += 1;
  const id = next;
  return new Promise((resolve, reject) => {
    const hear = (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      if ("event" in message || message.id !== id) return;
      made.removeEventListener("message", hear);
      if (message.ok) resolve(message.value as T);
      else reject(message.code);
    };
    made.addEventListener("message", hear);
    const request: WorkerRequest = { id, command, args };
    made.postMessage(request);
  });
}
const writeWorkbook = (book: unknown): Promise<Uint8Array> => fromWorker("write_workbook", { book });

type SaveCommand = "save_export" | "save_workbook" | "save_document";
const SAVE_KINDS = { save_export: "csv", save_workbook: "xlsx", save_document: "pdf" } as const;
const isSave = (command: string): command is SaveCommand => Object.hasOwn(SAVE_KINDS, command);

async function saveExport(command: SaveCommand, args: InvokeArgs): Promise<Saved> {
  const { csvBytes, saveBytes, validName } = await import("../web/save.ts");
  const kind = SAVE_KINDS[command];
  const name = args.name;
  if (typeof name !== "string" || !validName(name, kind)) return Promise.reject("invalid-request");
  if (kind === "csv") {
    if (typeof args.content !== "string") return Promise.reject("invalid-request");
    return saveBytes(name, kind, csvBytes(args.content));
  }
  if (kind === "pdf") return saveBytes(name, kind, await fromWorker<Uint8Array>("write_document", { document: args.document }));
  return saveBytes(name, kind, await writeWorkbook(args.book));
}

/** Answers a command as the backend would, a moment later, or rejects with a code. Answers are copies: the page never
 * holds the demo's own state. */
export function invoke<T>(command: string, args: InvokeArgs = {}): Promise<T> {
  if (isSave(command)) return saveExport(command, args) as Promise<T>;
  // A file the person picked to import: read in the worker, as the web build reads it.
  if (command === "view_workbook_bytes" || command === "write_workbook") return fromWorker<T>(command, args);
  return new Promise<T>((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(structuredClone(answer(command, args)) as T);
      } catch (code) {
        reject(typeof code === "string" ? code : "unexpected");
      }
    }, 0);
  });
}

/** One page, one copy of the demo: no other tab changes it. */
export function onExternalChange(_listener: (file: string) => void): () => void {
  return () => {};
}

export class Channel<T> {
  onmessage: (message: T) => void = () => {};
}
