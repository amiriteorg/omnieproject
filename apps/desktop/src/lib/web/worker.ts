// The web build's worker (ADR-0009 decision 2): a module Worker, built by Vite as a file (never a blob), that owns the
// WebAssembly core and all storage. The page talks to it by messages (transport/web.ts); a large workbook never blocks
// the page, and OPFS's synchronous file handles, which only workers have, are here.
//
// What it keeps, all under the person's `/<organization>/<user>/` (layout.ts):
//   settings.json         the settings, written whole or not at all (atomic.ts)
//   budget-edits.json, phases.json, crew.json, commitments.json, closes-<year>.json, closes.key
//                         the person's own records, with the desktop's names and rules (local.ts)
//   budgetark/<file>      Budgetarks the person added, copied in (where the source is "files")
//   pairings.<organization>.json
//                         the person's pairings of Budgetarks to e-conomic's projects, where the portal serves the page
//                         (economic.ts); an unreadable one is kept beside it as pairings.<organization>.unreadable-*.json
// and, in IndexedDB under the same key, the folder handle (handles.ts; where the source is "folder").
// e-conomic's figures are never written: read through the portal, they stay in memory (economic.ts).

import type { AddedFiles, BudgetFileAt, Plan, Portfolio, RefusedCode, Settings, WebSource, WebStorage, WorkbookView } from "../ipc.ts";
import { AtomicFiles, type Dir } from "./atomic.ts";
import {
  changePairing,
  type EconomicDeps,
  type Paired,
  type PairingsStore,
  type PortalState,
  pairedRows,
  pairingChangeOf,
  pairingsFile,
  portalState,
  readLive,
  readProject,
  resetPairings,
} from "./economic.ts";
import { forgetFolderHandle, loadFolderHandle, saveFolderHandle } from "./handles.ts";
import {
  BUDGETARK_DIR,
  CLOSES_KEY_FILE,
  COMMITMENTS_FILE,
  CREW_FILE,
  channelName,
  copiedName,
  EDITS_FILE,
  FILE_BYTES,
  isBudgetFile,
  isClosesFile,
  lockName,
  MAX_FILES,
  PHASES_FILE,
  type Scope,
  SETTINGS_FILE,
  startupLock,
} from "./layout.ts";
import { isJson, isRecordsCommand, LocalRecords } from "./local.ts";
import { opfsDir, removeScopeDir, scopeDir } from "./opfs.ts";
import { type Entry, type FileProblem, type PlanCache, readPlans } from "./plans.ts";
import { WasmReader } from "./reader.ts";
import { Binder } from "./scope.ts";
import { DEFAULT_SETTINGS, isWholeSettings, parseSettings, type Source, serializeSettings, type WebSettings } from "./settings.ts";
import { type Exports, loadWasm } from "./wasm.ts";

/** What the page sends: a command and its arguments by name, as Tauri's `invoke` takes them. */
export interface WorkerRequest {
  readonly id: number;
  readonly command: string;
  readonly args: Record<string, unknown>;
}
/** What the worker sends back: the answer or a code, or (no `id`) that a file changed in another tab. */
export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly id: number; readonly ok: false; readonly code: string }
  | { readonly event: "changed"; readonly file: string };

interface Backend {
  /** The person's directory: settings.json. */
  readonly files: AtomicFiles;
  /** `budgetark/`: the copies of the files the person added. */
  readonly copies: AtomicFiles;
  readonly copiesDirApi: Dir;
  /** Budget edits, phases, the crew plan, the commitments and the monthly closes (local.ts), in the person's directory beside settings.json. */
  readonly records: LocalRecords;
}

/** The files of the person's own records: a change to one is for their views, not for the plans. */
const RECORD_FILES: readonly string[] = [EDITS_FILE, PHASES_FILE, CREW_FILE, COMMITMENTS_FILE, CLOSES_KEY_FILE];

const reader = new WasmReader<Exports>(loadWasm);
/** How the worker reads e-conomic (W5b, economic.ts): its own origin's portal, the module, the page's clock. */
const economic: EconomicDeps = {
  fetch: (url, init) => fetch(url, init),
  call: (use) => reader.text(use),
  now: () => Date.now(),
};

/** How many copies of unreadable pairings this worker has kept: with the time, part of each copy's name. */
let asides = 0;

/** The most a pairings file may hold: project numbers and IDs only, far under this. */
const PAIRINGS_MAX_BYTES = 1024 * 1024;

/** The portal's answer to "whose files", shared by commands asked at the same moment and used for two seconds: a burst of
 * commands asks once (which also keeps a session's ID rotation from being raced by its own requests). */
let asked: { readonly at: number; readonly state: Promise<PortalState> } | null = null;
function portal(): Promise<PortalState> {
  const now = Date.now();
  if (asked && now - asked.at < 2000) return asked.state;
  const state = portalState(economic);
  asked = { at: now, state };
  return state;
}

/** The organization the last list was made for in this tab (W5b): a pair or unpair from that list must be for it. */
let listedOrg: string | null = null;
/** The last list's rows with their e-conomic project, by key: what a project's page may read (the desktop's `last_rows`). */
let lastPaired = new Map<string, Paired>();

/** The organization's pairings file in the person's directory, under its Web Lock (economic.ts). Read as the person's other
 * records are (local.ts): past the limit, not UTF-8 or not JSON, it is "pairings-unreadable" and left as it is; where the
 * browser keeps numbered generations, one that isn't whole falls back to the one before. */
function pairingsStore(b: Backend, orgId: string): PairingsStore {
  const name = pairingsFile(orgId);
  return {
    read: async () => {
      if (await b.files.exceeds(name, PAIRINGS_MAX_BYTES)) throw "pairings-unreadable";
      const bytes = await b.files.read(name, isJson);
      if (bytes === null) return null;
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw "pairings-unreadable";
      }
    },
    write: (text) => b.files.write(name, new TextEncoder().encode(text)),
    readRaw: () => b.files.read(name),
    // Each kept copy has a name of its own: a second start-over never overwrites the first one's.
    writeAside: (bytes) => b.files.write(name.replace(/\.json$/, `.unreadable-${Date.now()}-${++asides}.json`), bytes),
    locked: (work) => locked(name, work),
    changed: () => changed(name),
  };
}
const planCache: PlanCache = new Map();

/** The person whose files this worker keeps (W3b, ADR-0009 §3), bound once, at its first command: the portal's signed-in
 * person, or the plain web build's one person (scope.ts). Its storage, locks, channel and folder handle are all under it. */
const binder = new Binder();
/** The channel the tabs of the bound person tell each other what changed on. */
let channel: BroadcastChannel | null = null;

/** Binds the worker at its first command, or holds it to the scope it was bound to (scope.ts Binder). */
function bindScope(state: PortalState): Scope {
  const { scope, first } = binder.bind(state);
  if (first) {
    channel = new BroadcastChannel(channelName(scope));
    channel.onmessage = heard;
  }
  return scope;
}

const boundScope = (): Scope => {
  const scope = binder.bound;
  if (scope === null) throw "unexpected";
  return scope;
};

let backend: Promise<Backend> | null = null;
/** Starts the storage once: the person's directory, the write mode this browser supports, the orphans of writes that
 * never finished removed, and the request that the browser keep it. */
function ready(): Promise<Backend> {
  backend ??= (async () => {
    // Some browsers have no private file system for a private window, or refuse it: the page says so, in words.
    const root = await scopeDir(boundScope()).catch(() => {
      throw "storage-unavailable";
    });
    const files = new AtomicFiles(opfsDir(root));
    const copiesDir = await root.getDirectoryHandle(BUDGETARK_DIR, { create: true });
    const copiesDirApi = opfsDir(copiesDir);
    // One tab's probe and clearing at a time. Orphans are only temporary files old enough that no write of another tab can
    // still be making them (atomic.ts), so a tab starting never takes another's probe or write from under it either.
    const copies = await navigator.locks.request(startupLock(boundScope()), { mode: "exclusive" }, async () => {
      const probed = await files.probe();
      const made = new AtomicFiles(copiesDirApi, probed);
      await files.removeOrphans();
      await made.removeOrphans();
      return made;
    });
    // Not awaited: where a browser asks the person, the answer isn't ours to wait for. It is reported by `web_storage`.
    void navigator.storage?.persist?.().catch(() => undefined);
    const records = new LocalRecords({
      files,
      call: (use) => reader.records(use),
      locked,
      changed,
      now: () => Date.now(),
    });
    return { files, copies, copiesDirApi, records };
  })();
  backend.catch(() => {
    backend = null;
  });
  return backend;
}

/** Whether the browser said it has no room left. */
function isQuota(error: unknown): boolean {
  return error instanceof DOMException && error.name === "QuotaExceededError";
}

/** Settings that can't be used are never written over: before anything changes for them, the person is told. */
async function requireUsableSettings(b: Backend): Promise<void> {
  if ((await loadSettings(b)).state === "corrupt") throw "settings-unreadable";
}

/** Holds the Web Lock named after a file while `work` runs: every read-modify-write of it takes this, in any tab. */
function locked<T>(file: string, work: () => Promise<T>, mode: LockMode = "exclusive"): Promise<T> {
  return navigator.locks.request(lockName(boundScope(), file), { mode }, work);
}

/** Tells the other tabs which file changed; each reads it again. */
function changed(file: string): void {
  channel?.postMessage({ file });
}

/** The settings, read where the caller already holds the file's lock (updateSettings). */
async function readSettings(b: Backend) {
  return parseSettings(await b.files.read(SETTINGS_FILE, isWholeSettings));
}

/** The settings, read under a shared lock: another tab's write in flight is waited for, never seen half way. */
function loadSettings(b: Backend) {
  return locked(SETTINGS_FILE, () => readSettings(b), "shared");
}

/** Changes the settings under their lock, from what is in the file now. A settings file that can't be used is never
 * written over: that is "settings-unreadable". */
async function updateSettings(change: (settings: WebSettings) => WebSettings): Promise<WebSettings> {
  const b = await ready();
  const next = await locked(SETTINGS_FILE, async () => {
    const loaded = await readSettings(b);
    if (loaded.state === "corrupt") throw "settings-unreadable";
    const settings = change(loaded.settings);
    try {
      await b.files.write(SETTINGS_FILE, serializeSettings(settings));
    } catch (error) {
      throw typeof error === "string" ? error : isQuota(error) ? "storage-full" : "settings-not-saved";
    }
    return settings;
  });
  changed(SETTINGS_FILE);
  return next;
}

// What the folder handle may do. `queryPermission` and `requestPermission` are Chromium's; elsewhere there is no folder.
type Permission = "granted" | "prompt" | "denied";
interface PermissionHandle {
  queryPermission(options: { mode: "read" }): Promise<Permission>;
}

async function folderPermission(handle: FileSystemDirectoryHandle): Promise<Permission> {
  try {
    return await (handle as unknown as PermissionHandle).queryPermission({ mode: "read" });
  } catch {
    return "prompt";
  }
}

/** The Budgetarks of a kept folder, as entries: their size and time without their bytes. */
async function folderEntries(handle: FileSystemDirectoryHandle): Promise<Entry[]> {
  const entries: Entry[] = [];
  for await (const child of (handle as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (child.kind !== "file" || !isBudgetFile(child.name)) continue;
    // One past the limit is enough to know it is too many: the rest cost nothing.
    if (entries.length > MAX_FILES) break;
    try {
      const file = await (child as FileSystemFileHandle).getFile();
      entries.push({
        name: child.name,
        size: file.size,
        lastModified: file.lastModified,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      });
    } catch {
      entries.push({ name: child.name, size: 0, lastModified: 0, read: () => Promise.reject(new Error("unreadable")) });
    }
  }
  return entries;
}

async function copiedEntries(b: Backend): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const name of await b.copiesDirApi.list()) {
    if (!isBudgetFile(name)) continue;
    const stat = await b.copiesDirApi.stat(name);
    if (!stat) continue;
    entries.push({
      name,
      size: stat.size,
      lastModified: stat.lastModified,
      read: async () => (await b.copiesDirApi.read(name)) ?? Promise.reject(new Error("unreadable")),
    });
  }
  return entries;
}

const COPIES_LABEL = `${BUDGETARK_DIR}/`;

async function source(settings: WebSettings) {
  if (settings.source === "folder") {
    const handle = await loadFolderHandle(boundScope()).catch(() => null);
    if (handle) return { mode: "folder" as const, handle, name: handle.name };
  }
  if (settings.source === "files") return { mode: "files" as const, handle: null, name: COPIES_LABEL };
  return { mode: null, handle: null, name: null };
}

// The commands. Each answers as the desktop's does, or rejects with a code the page says in words.

async function settingsCommand(state: PortalState): Promise<Settings> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const settings = loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS;
  const where = await source(settings);
  // Served by the portal, e-conomic is read through it (W5b); the plain web build can't connect it.
  return {
    connectDir: "",
    budgetFolder: where.name,
    organizationName: settings.organizationName,
    liveProblem: state.kind === "none" ? "not-in-web" : state.kind === "signed-out" ? "signed-out" : null,
  };
}

async function portfolioCommand(state: PortalState): Promise<Portfolio> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const settings = loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS;
  const where = await source(settings);
  let plans: Plan[] = [];
  let problems: FileProblem[] = [];
  if (loaded.state === "corrupt") {
    // Reported, never emptied: the file stays as it is, and the list says it can't be read.
    problems = [{ file: SETTINGS_FILE, code: "unreadable" }];
  } else if (where.mode === "folder") {
    if ((await folderPermission(where.handle)) === "granted") {
      try {
        ({ plans, problems } = await readPlans(
          await folderEntries(where.handle),
          where.name,
          (bytes, file) => reader.read(bytes, file),
          planCache,
        ));
      } catch {
        problems = [{ file: where.name, code: "folder-unreadable" }];
      }
    } else {
      // The person presses "Tillad adgang til <mappe>"; the page never asks on load.
      problems = [{ file: where.name, code: "folder-unreadable" }];
    }
  } else if (where.mode === "files") {
    ({ plans, problems } = await locked(
      BUDGETARK_DIR,
      async () => readPlans(await copiedEntries(b), where.name, (bytes, file) => reader.read(bytes, file), planCache),
      "shared",
    ));
  }
  // Served by the portal: e-conomic, read now that the list is opened, and the pairings (W5b). Whatever can't be read, the
  // Budgetarks are shown on their own with the reason, as the desktop does.
  if (state.kind !== "none") {
    const own = async (missing: {
      liveProblem?: Portfolio["liveProblem"] | undefined;
      readProblem?: Portfolio["readProblem"] | undefined;
    }) => {
      const rows = await reader.portfolio(plans);
      return {
        liveProblem: missing.liveProblem ?? null,
        readProblem: missing.readProblem ?? null,
        organizationName: state.kind === "session" ? state.orgName : settings.organizationName,
        connections: [],
        retrievedAt: null,
        projects: rows.projects as Portfolio["projects"],
        stale: [],
        unpaired: [],
        budgetFolder: where.name,
        files: { read: plans.length, problems },
        pairedByNumber: 0,
        totals: rows.totals as Portfolio["totals"],
      } satisfies Portfolio;
    };
    lastPaired = new Map();
    if (state.kind === "signed-out") {
      listedOrg = null;
      return own({ liveProblem: "signed-out" });
    }
    // The portal itself out of reach, as on a phone without a connection: the list's last figures are this person's still.
    const orgId = state.kind === "session" ? state.orgId : listedOrg;
    if (orgId === null) return own({ readProblem: "unavailable" });
    // A fitter reaches no e-conomic (module 7): the portal refuses them its Connect pass-through, so it isn't asked, and
    // their page (Mine timer) shows no list.
    if (state.kind === "session" && state.role === "fitter") return own({});
    listedOrg = orgId;
    // e-conomic's answer is read by the module, 1.2 MB that a phone on a slow line waited for after it: fetched beside it.
    reader.prepare();
    // Every number the Budgetarks hold, only where a source was read and all of it: a pairing is said not to be loaded only
    // then (with no source, or one that couldn't be read, nothing is known not to be there).
    const loaded = where.mode !== null && problems.length === 0 ? plans.map((p) => p.number) : null;
    const live = await readLive(economic, pairingsStore(b, orgId), orgId, plans, loaded);
    if ("projects" in live) {
      lastPaired = pairedRows(live.projects);
      return {
        ...live,
        organizationName: live.organizationName ?? (state.kind === "session" ? state.orgName : settings.organizationName),
        budgetFolder: where.name,
        files: { read: plans.length, problems },
      } as Portfolio;
    }
    return own(live);
  }
  const rows = await reader.portfolio(plans);
  return {
    liveProblem: "not-in-web",
    readProblem: null,
    organizationName: settings.organizationName,
    connections: [],
    retrievedAt: null,
    projects: rows.projects as Portfolio["projects"],
    stale: [],
    unpaired: [],
    budgetFolder: where.name,
    files: { read: plans.length, problems },
    pairedByNumber: 0,
    totals: rows.totals as Portfolio["totals"],
  };
}

/** Keeps the folder the page picked (its handle came through the page's own picker, the only place one can be asked for). */
async function chooseFolder(args: Record<string, unknown>): Promise<string> {
  const handle = args.handle;
  if (!(handle instanceof FileSystemDirectoryHandle)) throw "invalid-folder";
  // The settings first: the kept handle isn't replaced for settings that can't be used.
  await requireUsableSettings(await ready());
  await saveFolderHandle(boundScope(), handle).catch((error: unknown) => {
    throw isQuota(error) ? "storage-full" : "settings-not-saved";
  });
  await updateSettings((s) => ({ ...s, source: "folder" }));
  planCache.clear();
  changed(SETTINGS_FILE);
  return handle.name;
}

/** Copies the files the person added into OPFS, `budgetark/`, and makes them the source. The limits apply before a byte
 * is read: a file over 20 MiB is refused by its `size`, and a 501st file is too many. */
async function addFiles(args: Record<string, unknown>): Promise<AddedFiles> {
  const given = Array.isArray(args.files) ? (args.files as unknown[]).filter((f): f is File => f instanceof File) : [];
  const b = await ready();
  // The settings first: nothing is copied for settings that can't be used, since the source couldn't be recorded.
  await requireUsableSettings(b);
  const refused: { file: string; code: RefusedCode }[] = [];
  let added = 0;
  let full = false;
  await locked(BUDGETARK_DIR, async () => {
    const have = new Set((await b.copiesDirApi.list()).filter(isBudgetFile));
    for (const file of given) {
      const name = copiedName(file.name);
      if (name === null) {
        refused.push({ file: file.name, code: "unsupported" });
      } else if (file.size > FILE_BYTES) {
        refused.push({ file: name, code: "too-large" });
      } else if (!have.has(name) && have.size >= MAX_FILES) {
        refused.push({ file: name, code: "too-many-files" });
      } else if (full) {
        // The browser has said it has no room: the rest aren't tried.
        refused.push({ file: name, code: "storage-full" });
      } else {
        try {
          await b.copies.writeCopy(name, new Uint8Array(await file.arrayBuffer()));
          have.add(name);
          added += 1;
        } catch (error) {
          if (isQuota(error)) {
            full = true;
            refused.push({ file: name, code: "storage-full" });
          } else {
            console.error("omnie worker: a copy failed:", error);
            refused.push({ file: name, code: "unreadable" });
          }
        }
      }
    }
  });
  if (added > 0) {
    await updateSettings((s) => ({ ...s, source: "files" satisfies Source }));
    changed(BUDGETARK_DIR);
  }
  return { added, refused };
}

/**
 * Removes a Budgetark the person added in this browser (Indstillinger → Budgetark): Omnie's copy only, under the copies'
 * lock, and the other tabs are told. Never a file of a chosen folder: those are the person's own, and leave Omnie by
 * being moved out of the folder. Codes: "invalid-request" (no plain Budgetark name, or the source isn't added files),
 * "not-in-folder" (no such copy).
 */
async function removeFile(args: Record<string, unknown>): Promise<null> {
  const file = typeof args.file === "string" ? args.file : null;
  if (file === null || !isBudgetFile(file) || file.includes("/") || file.includes("\\")) throw "invalid-request";
  const b = await ready();
  const loaded = await loadSettings(b);
  const where = await source(loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS);
  if (where.mode !== "files") throw "invalid-request";
  const removed = await locked(BUDGETARK_DIR, () => b.copies.removeCopy(file));
  if (!removed) throw "not-in-folder";
  planCache.delete(file);
  changed(BUDGETARK_DIR);
  return null;
}

/** The files of the source, each with its size and when it was last changed: a folder's as the file says, a copy's as it was
 * added. Nothing of them is read. None where there is no source, or a folder the browser may not read now. */
async function budgetFiles(): Promise<BudgetFileAt[]> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const where = await source(loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS);
  if (where.mode === null) return [];
  if (where.mode === "folder" && (await folderPermission(where.handle)) !== "granted") return [];
  const entries =
    where.mode === "folder" ? await folderEntries(where.handle) : await locked(BUDGETARK_DIR, () => copiedEntries(b), "shared");
  return entries
    .filter((e) => e.lastModified > 0)
    .map((e) => ({ file: e.name, size: e.size, modified: new Date(e.lastModified).toISOString() }));
}

/** Which project a workbook the person picked is the Budgetark of, before anything is kept: so one that isn't one is never
 * laid over one that is. Its bytes are the page's. Rejects with the file's code ("not-a-budgetark", ...). */
async function identifyBytes(args: Record<string, unknown>): Promise<{ readonly number: string; readonly name: string }> {
  const { bytes, file } = args;
  if (!(bytes instanceof Uint8Array) || typeof file !== "string" || !isBudgetFile(file) || /[/\\]/.test(file)) throw "invalid-request";
  if (bytes.byteLength > FILE_BYTES) throw "too-large";
  const answer = await reader.read(bytes, file);
  if (!("ok" in answer)) throw answer.error;
  return { number: answer.ok.number, name: answer.ok.name };
}

async function webSource(): Promise<WebSource> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const settings = loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS;
  const where = await source(settings);
  const copied = (await b.copiesDirApi.list()).filter(isBudgetFile).length;
  return {
    mode: where.mode,
    name: where.name,
    permission: where.mode === "folder" ? await folderPermission(where.handle) : null,
    copied,
    settingsUnreadable: loaded.state === "corrupt",
  };
}

async function webStorage(): Promise<WebStorage & { readonly write: string | null }> {
  const b = await ready();
  const [persistent, estimate] = await Promise.all([
    navigator.storage?.persisted?.().catch(() => false) ?? false,
    navigator.storage?.estimate?.().catch(() => ({}) as StorageEstimate) ?? {},
  ]);
  return { persistent, usage: estimate.usage ?? null, quota: estimate.quota ?? null, write: b.files.mode };
}

/** The kept folder's handle, for the page to ask the browser's permission for with a click. */
async function folderHandle(): Promise<FileSystemDirectoryHandle> {
  const handle = await loadFolderHandle(boundScope()).catch(() => null);
  if (!handle) throw "invalid-folder";
  return handle;
}

/** An export's workbook (transport/web.ts asks for it, then saves it from the page): the `.xlsx` file's bytes, written by
 * the desktop's writer in the module, or the desktop's code. Nothing is kept. */
/** An object the page sent, as JSON for Rust to read strictly; anything else is refused. */
function asJson(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw "invalid-request";
  try {
    return JSON.stringify(value);
  } catch {
    throw "invalid-request";
  }
}

async function writeWorkbook(args: Record<string, unknown>): Promise<Uint8Array> {
  return reader.workbook(asJson(args.book));
}

/** An offer's PDF (module 2): the document the page laid out, written by omnie_files::pdf_write. */
async function writeDocument(args: Record<string, unknown>): Promise<Uint8Array> {
  return reader.pdf(asJson(args.document));
}

/** A workbook the person picked to import (a sales calculation, module 1c): its first sheet that isn't hidden, as the
 * sheet view reads it, by the same module and limits. Its bytes are the page's, not read from the source: nothing is kept
 * and no one's files are read, so no portal is asked. Codes: "invalid-request", "too-large", or the file's own. */
async function viewBytes(args: Record<string, unknown>): Promise<WorkbookView> {
  const { bytes, file } = args;
  if (!(bytes instanceof Uint8Array) || typeof file !== "string" || !isBudgetFile(file) || /[/\\]/.test(file)) throw "invalid-request";
  if (bytes.byteLength > FILE_BYTES) throw "too-large";
  return reader.view(bytes, file, null);
}

/** Pairs or unpairs a project by hand (the desktop's `pair` and `unpair`), in the signed-in organization's pairings. The
 * plain web build has no e-conomic to pair with: "not-in-web". A list made for another organization than the session's
 * now (the person switched in another tab) can't change this one's pairings: "organization-changed", and the page reads
 * again. */
async function pairCommand(args: Record<string, unknown>, remove: boolean, state: PortalState): Promise<unknown> {
  const change = pairingChangeOf(args, remove);
  if (state.kind === "none") throw "not-in-web";
  if (state.kind === "signed-out") throw "signed-out";
  if (state.kind === "unavailable") throw "live-unavailable";
  if (listedOrg !== state.orgId) throw "organization-changed";
  return changePairing(economic, pairingsStore(await ready(), state.orgId), change);
}

/** A paired project's own e-conomic figures (the desktop's `economic_project`), read now: the row must be one of this tab's
 * last list, paired, for the session's organization. */
async function economicProjectCommand(args: Record<string, unknown>, state: PortalState): Promise<unknown> {
  const key = typeof args.key === "string" ? args.key : null;
  const to = typeof args.to === "string" ? args.to : null;
  if (key === null || to === null || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw "invalid-request";
  if (state.kind === "none") throw "not-in-web";
  if (state.kind === "signed-out") throw "signed-out";
  if (state.kind === "unavailable") throw "economic-unavailable";
  if (listedOrg !== state.orgId) throw "organization-changed";
  const paired = lastPaired.get(key);
  if (!paired) throw "not-paired";
  return readProject(economic, state.orgId, paired, to, args.invoices === true);
}

/** Starts the signed-in organization's pairings over, where the file can't be read (economic.ts resetPairings). */
async function pairingsResetCommand(state: PortalState): Promise<null> {
  if (state.kind !== "session") throw state.kind === "signed-out" ? "signed-out" : "not-in-web";
  await resetPairings(economic, pairingsStore(await ready(), state.orgId));
  return null;
}

/**
 * The sheet view of one file of the source (as the desktop's `view_workbook`): its sheets, and one sheet's values. Only a
 * file the source lists by that plain name, at most FILE_BYTES; nothing is kept. Codes: "invalid-request", "no-folder",
 * "folder-unreadable", "not-in-folder", or the file's own ("too-large", "unreadable", "unsupported", ...).
 */
async function viewCommand(args: Record<string, unknown>): Promise<WorkbookView> {
  const file = typeof args.file === "string" ? args.file : null;
  const sheet = args.sheet ?? null;
  if (file === null || (sheet !== null && !(Number.isSafeInteger(sheet) && (sheet as number) >= 0))) throw "invalid-request";
  return withFile(file, (bytes) => reader.view(bytes, file, sheet as number | null));
}

/** One file of the source as it is, for the person to save or to work in a copy of. Codes as `viewCommand`'s. */
async function fileBytes(args: Record<string, unknown>): Promise<Uint8Array> {
  if (typeof args.file !== "string") throw "invalid-request";
  return withFile(args.file, async (bytes) => bytes);
}

/** `use` with the bytes of a file the source lists by that plain name, at most FILE_BYTES. */
async function withFile<T>(file: string, use: (bytes: Uint8Array) => Promise<T>): Promise<T> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const where = await source(loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS);
  if (where.mode === null) throw "no-folder";
  if (!isBudgetFile(file) || file.includes("/") || file.includes("\\")) throw "not-in-folder";
  const read = async (size: number, bytes: () => Promise<Uint8Array | null>) => {
    if (size > FILE_BYTES) throw "too-large";
    const got = await bytes().catch(() => null);
    if (got === null) throw "unreadable";
    return use(got);
  };
  if (where.mode === "folder") {
    if ((await folderPermission(where.handle)) !== "granted") throw "folder-unreadable";
    const handle = await where.handle.getFileHandle(file).catch(() => null);
    if (!handle) throw "not-in-folder";
    const got = await handle.getFile().catch(() => null);
    if (!got) throw "unreadable";
    return read(got.size, async () => new Uint8Array(await got.arrayBuffer()));
  }
  return locked(
    BUDGETARK_DIR,
    async () => {
      const stat = await b.copiesDirApi.stat(file);
      if (!stat) throw "not-in-folder";
      return read(stat.size, () => b.copiesDirApi.read(file));
    },
    "shared",
  );
}

/** Clears the signed-in person's own files in this browser before they sign out (W3b, ADR-0009 §3): their directory, every
 * copy, record and pairing in it, and their folder handle. Under their start-up lock, so no other tab of theirs is starting
 * meanwhile; the other tabs are told, and read again (finding nothing). Never the plain web build's, and never another
 * person's: only the scope this worker is bound to. */
async function clearOwnCommand(state: PortalState): Promise<null> {
  if (state.kind !== "session") throw "not-in-web";
  const scope = boundScope();
  await navigator.locks.request(startupLock(scope), { mode: "exclusive" }, async () => {
    // A folder handle that can't be forgotten fails the clear: it isn't said to be done while the person's folder is still
    // reachable from here.
    await forgetFolderHandle(scope);
    await removeScopeDir(scope);
  });
  backend = null;
  planCache.clear();
  changed(SETTINGS_FILE);
  return null;
}

async function run(command: string, args: Record<string, unknown>): Promise<unknown> {
  // Whose files: asked of the portal for every command that keeps or reads any, and held to the person the worker was bound
  // to (W3b). The command is given this state: never one another command saw while it was waiting.
  if (command === "write_workbook") return writeWorkbook(args);
  if (command === "write_document") return writeDocument(args);
  if (command === "view_workbook_bytes") return viewBytes(args);
  if (command === "identify_budget_bytes") return identifyBytes(args);
  const state = await portal();
  bindScope(state);
  switch (command) {
    case "settings":
      return settingsCommand(state);
    case "portfolio":
      return portfolioCommand(state);
    case "choose_budget_folder":
      return chooseFolder(args);
    case "add_budget_files":
      return addFiles(args);
    case "budget_files":
      return budgetFiles();
    case "budget_file_bytes":
      return fileBytes(args);
    case "web_source":
      return webSource();
    case "web_storage":
      return webStorage();
    case "web_folder_handle":
      return folderHandle();
    case "pair":
      return pairCommand(args, false, state);
    case "unpair":
      return pairCommand(args, true, state);
    case "economic_project":
      return economicProjectCommand(args, state);
    case "web_pairings_reset":
      return pairingsResetCommand(state);
    case "web_clear_own":
      return clearOwnCommand(state);
    case "view_workbook":
      return viewCommand(args);
    case "remove_budget_file":
      return removeFile(args);
    default:
      if (isRecordsCommand(command)) return (await ready()).records.run(command, args);
      throw "not-in-web";
  }
}

const post = (message: WorkerResponse) => self.postMessage(message);

self.onmessage = (event: MessageEvent<unknown>) => {
  // What the page sends is checked, not trusted: an object with a numeric id and a string command, or it is dropped.
  const data = event.data;
  if (typeof data !== "object" || data === null) return;
  const { id, command, args } = data as Record<string, unknown>;
  if (typeof id !== "number" || !Number.isFinite(id) || typeof command !== "string") return;
  const given = typeof args === "object" && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  run(command, given).then(
    (value) => post({ id, ok: true, value }),
    (error: unknown) => {
      // A code is an answer the page says in words; anything else is a fault, and is logged for whoever looks.
      if (typeof error !== "string") console.error("omnie worker:", error);
      post({ id, ok: false, code: typeof error === "string" ? error : "unexpected" });
    },
  );
};

// Another tab of the same person changed a file: the page reads again.
function heard(event: MessageEvent<{ file?: unknown }>): void {
  const file = typeof event.data?.file === "string" ? event.data.file : "";
  // What the plans were read from is the Budgetarks and the settings; another tab's change to a record doesn't touch it.
  // Nor does a change to the pairings (W5b): the list is made again from the same plans.
  if (!RECORD_FILES.includes(file) && !isClosesFile(file) && !file.startsWith("pairings.")) planCache.clear();
  post({ event: "changed", file });
}
