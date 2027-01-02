// The WebAssembly core, kept alive across a trap (crates/omnie-wasm/README.md). A Rust panic on wasm32 is an abort, not
// an unwind: it reaches JavaScript as a `WebAssembly.RuntimeError` and leaves the instance's memory in an unknown state.
// So when a call into the instance throws, it is discarded, never called again, and the next call instantiates a new one;
// the file that caused it is answered as `unreadable`.

import type { FileCode, Plan, WorkbookView } from "../ipc.ts";

/** What the worker calls in the module: the exports of crates/omnie-wasm. */
export interface Glue {
  read_budgetark(bytes: Uint8Array, file: string): string;
  portfolio(plansJson: string): string;
}

/** What the worker calls for the person's own records. */
export interface RecordsGlue {
  /** The person's own records (crates/omnie-wasm/src/local.rs): the file's text (undefined: no file yet), the change as JSON
   * and, where the rules read a clock, `now` in seconds since 1970. Each answers `{"ok": {"file"?, "answer"}}` or
   * `{"error": "<code>"}`. */
  budget_edits(file: string | undefined): string;
  budget_edit_set(file: string | undefined, change: string, now: bigint): string;
  budget_edit_remove(file: string | undefined, change: string): string;
  phases(file: string | undefined): string;
  phase_set(file: string | undefined, change: string, now: bigint): string;
  phase_remove(file: string | undefined, change: string): string;
  crew(file: string | undefined): string;
  crew_save(file: string | undefined, plan: string): string;
  commitments(file: string | undefined): string;
  commitments_save(file: string | undefined, save: string): string;
  closes(file: string | undefined, period: string): string;
  closes_save(file: string | undefined, save: string, now: bigint): string;
  closes_key(file: string | undefined): string;
  closes_key_create(file: string | undefined, offered: string): string;
}

/** What the worker calls to write an export (crates/omnie-wasm `write_workbook`): the `.xlsx` file's bytes for a `Book`
 * as JSON, or a thrown string, the code the desktop answers with. A thrown string is an answer, not a trap. */
export interface ExportGlue {
  write_workbook(bookJson: string): Uint8Array;
  /** A PDF's bytes for a `Document` as JSON (crates/omnie-wasm `write_document`), or a thrown code. */
  write_document(documentJson: string): Uint8Array;
}

/** What the worker calls for the sheet view (crates/omnie-wasm `view_workbook`): `sheet` negative for the first shown. */
export interface ViewGlue {
  view_workbook(bytes: Uint8Array, file: string, sheet: number): string;
}

/** The codes `write_workbook` answers with, as the desktop's `save_workbook` does. */
const WORKBOOK_CODES: readonly string[] = ["invalid-request", "export-too-large", "export-not-saved"];

/** What a records call answers (omnie-wasm's `local`): the answer, and the text of the file to keep where it changed one. */
export type RecordsAnswer = { readonly ok: { readonly file?: string; readonly answer: unknown } } | { readonly error: string };

/** `trapped` says the answer is the module's failing, not its judgement of the file: it isn't kept for the file. */
export type ReadAnswer = { readonly ok: Plan } | { readonly error: FileCode; readonly trapped?: true };

export class WasmReader<G extends Glue = Glue> {
  readonly #load: () => Promise<G>;
  #glue: G | null = null;
  #loading: Promise<G> | null = null;
  /** How many instances have been made, for the tests and for the page's diagnostics. */
  instances = 0;
  /** How many instances have been discarded after a trap. */
  traps = 0;

  /** `load` makes a fresh instance each time it is called (the first call is the first instance). */
  constructor(load: () => Promise<G>) {
    this.#load = load;
  }

  async #instance(): Promise<G> {
    if (this.#glue) return this.#glue;
    this.#loading ??= this.#load().then(
      (glue) => {
        this.instances += 1;
        this.#glue = glue;
        this.#loading = null;
        return glue;
      },
      (error: unknown) => {
        this.#loading = null;
        throw error;
      },
    );
    return this.#loading;
  }

  /** Begins to fetch the module, for a caller that will need it once something else has answered. Fails nothing: the call that needs it does. */
  prepare(): void {
    void this.#instance().catch(() => undefined);
  }

  /** The instance that was called trapped: it is dropped, and the next call makes another. A call that resumed after
   * another trapped, and finds the instance it holds already replaced, drops nothing: the newer one is healthy. */
  #discard(trapped: G): void {
    if (this.#glue !== trapped) return;
    this.#glue = null;
    this.traps += 1;
  }

  /**
   * Calls into the current instance. The check that it is still the current one and the call are in one synchronous step: a
   * call that resumed after another trapped holds a dead instance, and asks again for the new one rather than call it.
   * A throw out of the instance, a `RuntimeError` above all, means its memory can't be trusted, whatever the cause:
   * it is dropped (unless a newer one has replaced it already) and the call answers `trapped`.
   */
  async #call<T>(use: (glue: G) => T): Promise<{ readonly value: T } | { readonly trapped: true }> {
    for (;;) {
      const glue = await this.#instance();
      if (this.#glue !== glue) continue;
      try {
        return { value: use(glue) };
      } catch {
        this.#discard(glue);
        return { trapped: true };
      }
    }
  }

  /** Reads one Budgetark's bytes. A trap answers `unreadable`, for that file alone; the next file reads on a new instance. */
  async read(bytes: Uint8Array, file: string): Promise<ReadAnswer> {
    const called = await this.#call((glue) => JSON.parse(glue.read_budgetark(bytes, file)) as ReadAnswer);
    return "value" in called ? called.value : { error: "unreadable", trapped: true };
  }

  /**
   * One of the records calls (budget edits, phases, the crew plan). A trap in the module (it should have none: the rules don't
   * panic) rejects with "unexpected" and changes nothing: the caller writes nothing for a call that didn't answer.
   */
  async records(use: (glue: G) => string): Promise<RecordsAnswer> {
    const called = await this.#call((glue) => JSON.parse(use(glue)) as RecordsAnswer);
    if (!("value" in called)) throw "unexpected";
    const answer = called.value;
    if (typeof answer !== "object" || answer === null || !("ok" in answer || "error" in answer)) throw "unexpected";
    return answer;
  }

  /**
   * An export's workbook: its bytes, or a rejection with the desktop's code. A thrown string is the module's answer and
   * the instance goes on; any other throw is a trap, which drops the instance and rejects with "export-not-saved".
   */
  async workbook(this: WasmReader<G & ExportGlue>, bookJson: string): Promise<Uint8Array> {
    return this.#export((glue) => glue.write_workbook(bookJson));
  }

  /** An offer's PDF (module 2): its bytes, or a rejection with a code, as `workbook`. */
  async pdf(this: WasmReader<G & ExportGlue>, documentJson: string): Promise<Uint8Array> {
    return this.#export((glue) => glue.write_document(documentJson));
  }

  async #export(this: WasmReader<G & ExportGlue>, write: (glue: G & ExportGlue) => Uint8Array): Promise<Uint8Array> {
    const called = await this.#call((glue) => {
      try {
        return { bytes: write(glue) };
      } catch (error) {
        if (typeof error === "string") return { code: error };
        throw error;
      }
    });
    if (!("value" in called)) throw "export-not-saved";
    const answer = called.value;
    if ("code" in answer) throw WORKBOOK_CODES.includes(answer.code) ? answer.code : "unexpected";
    if (!(answer.bytes instanceof Uint8Array)) throw "export-not-saved";
    return answer.bytes;
  }

  /**
   * A workbook's sheets and one sheet's values, for the sheet view. Rejects with the file's code, as the desktop's
   * `view_workbook` does; a trap drops the instance and rejects with "unreadable", for that file alone.
   */
  async view(this: WasmReader<G & ViewGlue>, bytes: Uint8Array, file: string, sheet: number | null): Promise<WorkbookView> {
    const index = sheet === null ? -1 : sheet;
    const called = await this.#call((glue) => JSON.parse(glue.view_workbook(bytes, file, index)) as unknown);
    if (!("value" in called)) throw "unreadable";
    const answer = called.value as { ok?: WorkbookView; error?: unknown };
    if (typeof answer?.error === "string") throw answer.error;
    if (typeof answer?.ok !== "object" || answer.ok === null || !Array.isArray(answer.ok.sheets)) throw "unreadable";
    return answer.ok;
  }

  /** A call that answers text (the e-conomic calls, W5b). A trap rejects with "unexpected": the instance is dropped and
   * the caller shows nothing of what it would have answered. */
  async text(use: (glue: G) => string): Promise<string> {
    const called = await this.#call(use);
    if (!("value" in called) || typeof called.value !== "string") throw "unexpected";
    return called.value;
  }

  /** The portfolio of plans. Rejects with "folder-read-failed" (a code the page says) if the module traps. */
  async portfolio(plans: readonly Plan[]): Promise<{ readonly projects: unknown[]; readonly totals: unknown }> {
    const called = await this.#call((glue) => JSON.parse(glue.portfolio(JSON.stringify(plans))) as unknown);
    if (!("value" in called)) throw "folder-read-failed";
    const answer = called.value;
    if (typeof answer !== "object" || answer === null || !("projects" in answer) || !("totals" in answer)) throw "folder-read-failed";
    return answer as { projects: unknown[]; totals: unknown };
  }
}
