// The web build's worker (ADR-0009 decision 2): a module Worker, built by Vite as a file (never a blob), that owns the
// WebAssembly core and all storage. The page talks to it by messages (transport/web.ts); a large workbook never blocks
// the page, and OPFS's synchronous file handles, which only workers have, are here.
//
// What it keeps, all under the person's `/<organization>/<user>/` (layout.ts):
//   settings.json         the settings, written whole or not at all (atomic.ts)
//   budget-edits.json, phases.json, crew.json
//                         the person's own records, with the desktop's names and rules (local.ts)
//   budgetark/<file>      Budgetarks the person added, copied in (where the source is "files")
// and, in IndexedDB under the same key, the folder handle (handles.ts; where the source is "folder").
// Nothing of e-conomic's is ever written: this version has no connection to e-conomic yet.

import type { AddedFiles, Plan, Portfolio, RefusedCode, Settings, WebSource, WebStorage } from "../ipc.ts";
import { AtomicFiles, type Dir } from "./atomic.ts";
import { changePairing, type EconomicDeps, type PairingsStore, pairingsFile, portalSession, readLive } from "./economic.ts";
import { loadFolderHandle, saveFolderHandle } from "./handles.ts";
import {
  BUDGETARK_DIR,
  CHANNEL_NAME,
  CREW_FILE,
  copiedName,
  EDITS_FILE,
  FILE_BYTES,
  isBudgetFile,
  lockName,
  MAX_FILES,
  PHASES_FILE,
  SETTINGS_FILE,
  STARTUP_LOCK,
} from "./layout.ts";
import { isRecordsCommand, LocalRecords } from "./local.ts";
import { opfsDir, scopeDir } from "./opfs.ts";
import { type Entry, type FileProblem, type PlanCache, readPlans } from "./plans.ts";
import { WasmReader } from "./reader.ts";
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
  /** Budget edits, phases and the crew plan (local.ts), in the person's directory beside settings.json. */
  readonly records: LocalRecords;
}

/** The files of the person's own records: a change to one is for their views, not for the plans. */
const RECORD_FILES: readonly string[] = [EDITS_FILE, PHASES_FILE, CREW_FILE];

const reader = new WasmReader<Exports>(loadWasm);
/** How the worker reads e-conomic (W5b, economic.ts): its own origin's portal, the module, the page's clock. */
const economic: EconomicDeps = {
  fetch: (url, init) => fetch(url, init),
  call: (use) => reader.text(use),
  now: () => Date.now(),
};

/** The organization's pairings file in the person's directory, under its Web Lock (economic.ts). */
function pairingsStore(b: Backend, orgId: string): PairingsStore {
  const name = pairingsFile(orgId);
  return {
    read: async () => {
      const bytes = await b.files.read(name);
      return bytes === null ? null : new TextDecoder().decode(bytes);
    },
    write: (text) => b.files.write(name, new TextEncoder().encode(text)),
    locked: (work) => locked(name, work),
    changed: () => changed(name),
  };
}
const planCache: PlanCache = new Map();
const channel = new BroadcastChannel(CHANNEL_NAME);

let backend: Promise<Backend> | null = null;
/** Starts the storage once: the person's directory, the write mode this browser supports, the orphans of writes that
 * never finished removed, and the request that the browser keep it. */
function ready(): Promise<Backend> {
  backend ??= (async () => {
    // Some browsers have no private file system for a private window, or refuse it: the page says so, in words.
    const root = await scopeDir().catch(() => {
      throw "storage-unavailable";
    });
    const files = new AtomicFiles(opfsDir(root));
    const copiesDir = await root.getDirectoryHandle(BUDGETARK_DIR, { create: true });
    const copiesDirApi = opfsDir(copiesDir);
    // One tab's probe and clearing at a time. Orphans are only temporary files old enough that no write of another tab can
    // still be making them (atomic.ts), so a tab starting never takes another's probe or write from under it either.
    const copies = await navigator.locks.request(STARTUP_LOCK, { mode: "exclusive" }, async () => {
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
  return navigator.locks.request(lockName(file), { mode }, work);
}

/** Tells the other tabs which file changed; each reads it again. */
function changed(file: string): void {
  channel.postMessage({ file });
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
    const handle = await loadFolderHandle().catch(() => null);
    if (handle) return { mode: "folder" as const, handle, name: handle.name };
  }
  if (settings.source === "files") return { mode: "files" as const, handle: null, name: COPIES_LABEL };
  return { mode: null, handle: null, name: null };
}

// The commands. Each answers as the desktop's does, or rejects with a code the page says in words.

async function settingsCommand(): Promise<Settings> {
  const b = await ready();
  const loaded = await loadSettings(b);
  const settings = loaded.state === "ok" ? loaded.settings : DEFAULT_SETTINGS;
  const where = await source(settings);
  // Served by the portal, e-conomic is read through it (W5b); the plain web build can't connect it.
  const session = await portalSession(economic);
  return {
    connectDir: "",
    budgetFolder: where.name,
    organizationName: settings.organizationName,
    liveProblem: session ? null : "not-in-web",
  };
}

async function portfolioCommand(): Promise<Portfolio> {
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
  // Served by the portal for a signed-in person: e-conomic, read now that the list is opened, and the pairings (W5b).
  const session = await portalSession(economic);
  if (session) {
    // Every number the Budgetarks hold, only where all of them were read: a pairing is said not to be loaded only then.
    const loaded = problems.length === 0 ? plans.map((p) => p.number) : null;
    const live = await readLive(economic, pairingsStore(b, session.orgId), plans, loaded);
    if ("projects" in live) {
      return {
        ...live,
        organizationName: live.organizationName ?? session.orgName,
        budgetFolder: where.name,
        files: { read: plans.length, problems },
      } as Portfolio;
    }
    const rows = await reader.portfolio(plans);
    return {
      liveProblem: live.liveProblem,
      readProblem: null,
      organizationName: session.orgName,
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
  await saveFolderHandle(handle).catch((error: unknown) => {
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
  const handle = await loadFolderHandle().catch(() => null);
  if (!handle) throw "invalid-folder";
  return handle;
}

/** An export's workbook (transport/web.ts asks for it, then saves it from the page): the `.xlsx` file's bytes, written by
 * the desktop's writer in the module, or the desktop's code. Nothing is kept. */
async function writeWorkbook(args: Record<string, unknown>): Promise<Uint8Array> {
  const book = args.book;
  if (typeof book !== "object" || book === null || Array.isArray(book)) throw "invalid-request";
  let json: string;
  try {
    json = JSON.stringify(book);
  } catch {
    throw "invalid-request";
  }
  return reader.workbook(json);
}

/** Pairs or unpairs a project by hand (the desktop's `pair` and `unpair`), in the signed-in organization's pairings. The
 * plain web build has no e-conomic to pair with: "not-in-web". */
async function pairCommand(args: Record<string, unknown>, remove: boolean): Promise<unknown> {
  const session = await portalSession(economic);
  if (!session) throw "not-in-web";
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const number = text(args.number);
  if (number === null) throw "invalid-request";
  const connectionId = text(args.connectionId);
  const sourceProjectId = text(args.sourceProjectId);
  if (!remove && (connectionId === null || sourceProjectId === null)) throw "invalid-request";
  const b = await ready();
  return changePairing(economic, pairingsStore(b, session.orgId), {
    number,
    link: remove || connectionId === null || sourceProjectId === null ? null : { connectionId, sourceProjectId },
    replaces: remove ? null : text(args.replaces),
    forget: remove && args.forget === true,
  });
}

async function run(command: string, args: Record<string, unknown>): Promise<unknown> {
  switch (command) {
    case "settings":
      return settingsCommand();
    case "portfolio":
      return portfolioCommand();
    case "choose_budget_folder":
      return chooseFolder(args);
    case "add_budget_files":
      return addFiles(args);
    case "web_source":
      return webSource();
    case "web_storage":
      return webStorage();
    case "web_folder_handle":
      return folderHandle();
    case "pair":
      return pairCommand(args, false);
    case "unpair":
      return pairCommand(args, true);
    case "write_workbook":
      return writeWorkbook(args);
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

// Another tab changed a file: the page reads again.
channel.onmessage = (event: MessageEvent<{ file?: unknown }>) => {
  const file = typeof event.data?.file === "string" ? event.data.file : "";
  // What the plans were read from is the Budgetarks and the settings; another tab's change to a record doesn't touch it.
  // Nor does a change to the pairings (W5b): the list is made again from the same plans.
  if (!RECORD_FILES.includes(file) && !file.startsWith("pairings.")) planCache.clear();
  post({ event: "changed", file });
};
