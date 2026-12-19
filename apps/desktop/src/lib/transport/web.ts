// The web build's transport (ADR-0009 decision 1). It answers every command the way Tauri's does: the command's answer,
// or a rejection with a code the UI says in words. The work is in a module Worker (../web/worker.ts) that owns the
// WebAssembly core and all storage; this posts it commands and waits for each answer. What the worker doesn't implement
// answers "not-in-web".
//
// Three start in the page, because only the page can ask the person: the folder picker, the browser's permission to
// read a folder again, and saving an export (its save dialog). Each follows a click; nothing here asks on load.

import type { Saved } from "../ipc.ts";
import type { WorkerRequest, WorkerResponse } from "../web/worker.ts";
import type { Capabilities } from "./capabilities.ts";

/** What a command is given: its arguments by name, as Tauri's `invoke` takes them. */
export type InvokeArgs = Record<string, unknown>;

type Permission = "granted" | "prompt" | "denied";
interface PickerWindow {
  showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}
interface PermissionHandle {
  requestPermission(options: { mode: "read" }): Promise<Permission>;
}

/** Feature detection, never the browser's name: the folder picker is there or it isn't. Files can always be added. */
export const capabilities: Capabilities = {
  folderPicker: typeof (globalThis as PickerWindow).showDirectoryPicker === "function",
  addFiles: true,
  browserStorage: true,
  // Budget edits, phases and the crew plan work here since W2b (the desktop's rules, kept in OPFS), and exports since W2d. The
  // rest waits for W5 and later:
  // nothing of these is offered, so nothing fails.
  editing: true,
  // Saving an export (W2d): the browser's save dialog where it has one, otherwise a download (web/save.ts).
  export: true,
  update: false,
  ai: false,
  connect: false,
  // No boundary between the page and its storage here: the page makes them with Web Crypto.
  backendFingerprints: false,
  demo: false,
};

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (code: string) => void }>();
const listeners = new Set<(file: string) => void>();

function start(): Worker {
  if (worker) return worker;
  // A module worker built as a file by Vite: `new URL(…, import.meta.url)` is what it recognizes.
  const made = new Worker(new URL("../web/worker.ts", import.meta.url), { type: "module" });
  made.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    if ("event" in message) {
      for (const listener of listeners) listener(message.file);
      return;
    }
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.ok) pending.resolve(message.value);
    else pending.reject(message.code);
  };
  // A worker that can't start (or dies) fails every command it was given with a code, rather than leaving them waiting.
  made.onerror = () => {
    // A worker that failed is stopped, not just forgotten: it would go on holding its locks and its channel.
    made.terminate();
    worker = null;
    for (const [id, pending] of waiting) {
      waiting.delete(id);
      pending.reject("unexpected");
    }
  };
  worker = made;
  return made;
}

function send<T>(command: string, args: InvokeArgs = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    next += 1;
    waiting.set(next, { resolve: resolve as (value: unknown) => void, reject });
    const request: WorkerRequest = { id: next, command, args };
    try {
      start().postMessage(request);
    } catch {
      waiting.delete(next);
      reject("unexpected");
    }
  });
}

async function chooseFolder(): Promise<string | null> {
  const picker = (globalThis as PickerWindow).showDirectoryPicker;
  if (typeof picker !== "function") return Promise.reject("no-folder-picker");
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker.call(globalThis, { id: "omnie-budgetark", mode: "read" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    // Some system folders are refused by the browser itself.
    return Promise.reject("folder-denied");
  }
  return send<string>("choose_budget_folder", { handle });
}

async function allowFolder(): Promise<Permission> {
  const handle = await send<FileSystemDirectoryHandle>("web_folder_handle");
  try {
    return await (handle as unknown as PermissionHandle).requestPermission({ mode: "read" });
  } catch {
    return "denied";
  }
}

type SaveCommand = "save_export" | "save_workbook" | "save_document";
const SAVE_KINDS = { save_export: "csv", save_workbook: "xlsx", save_document: "pdf" } as const;
const isSave = (command: string): command is SaveCommand => Object.hasOwn(SAVE_KINDS, command);

/** Saves an export as the desktop's `save_export` and `save_workbook` do (web/save.ts, loaded only when one is saved): the
 * name checked first, a workbook or a PDF written by the worker, then the browser's save dialog or a download. */
async function saveExport(command: SaveCommand, args: InvokeArgs = {}): Promise<Saved> {
  const { csvBytes, saveBytes, validName } = await import("../web/save.ts");
  const kind = SAVE_KINDS[command];
  const name = args.name;
  if (typeof name !== "string" || !validName(name, kind)) return Promise.reject("invalid-request");
  let bytes: Uint8Array;
  if (kind === "csv") {
    if (typeof args.content !== "string") return Promise.reject("invalid-request");
    bytes = csvBytes(args.content);
  } else if (kind === "xlsx") {
    bytes = await send<Uint8Array>("write_workbook", { book: args.book });
  } else {
    bytes = await send<Uint8Array>("write_document", { document: args.document });
  }
  return saveBytes(name, kind, bytes);
}

/** Sends a command and answers with its result, or rejects with a code. */
export function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  if (command === "choose_budget_folder") return chooseFolder() as Promise<T>;
  if (command === "allow_budget_folder") return allowFolder() as Promise<T>;
  if (isSave(command)) return saveExport(command, args) as Promise<T>;
  return send<T>(command, args);
}

/** Hears that another tab changed a file the page shows, so it can read again: the file's name is the one the person's
 * directory keeps it under (RECORD_FILES in ipc.ts, and settings.json and budgetark for the rest). */
export function onExternalChange(listener: (file: string) => void): () => void {
  listeners.add(listener);
  // The worker is what hears the other tabs: it must be running for the page to be told.
  start();
  return () => listeners.delete(listener);
}

/** Progress from a long command (an update's download), as Tauri's `Channel` gives it. */
export class Channel<T> {
  onmessage: (message: T) => void = () => {};
}
