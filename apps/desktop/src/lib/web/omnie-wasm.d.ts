// The glue `scripts/wasm-web.sh` generates into ./pkg (git-ignored build output), as the worker uses it. `#omnie-wasm` is
// an alias vite.config.ts points at ./pkg/omnie_wasm.js in the web build; the desktop build never reaches it.
declare module "#omnie-wasm" {
  /** Instantiates the module (fetching it from `module_or_path`) unless it is instantiated already. */
  export default function init(options: { module_or_path: URL | string }): Promise<unknown>;
  /** Forgets the instance, so the next `init` makes a new one: added to the glue by scripts/wasm-web.sh, because
   * wasm-bindgen's own `init` returns the first instance for ever, and a trapped instance must never be called again. */
  export function discard(): void;
  export function read_budgetark(bytes: Uint8Array, file: string): string;
  export function portfolio(plansJson: string): string;
  /** The sheet view: `{"ok": <WorkbookView>}` or `{"error": "<code>"}`; `sheet` negative for the first shown sheet. */
  export function view_workbook(bytes: Uint8Array, file: string, sheet: number): string;
  export function budget_edits(file: string | undefined): string;
  export function budget_edit_set(file: string | undefined, change: string, now: bigint): string;
  export function budget_edit_remove(file: string | undefined, change: string): string;
  export function phases(file: string | undefined): string;
  export function phase_set(file: string | undefined, change: string, now: bigint): string;
  export function phase_remove(file: string | undefined, change: string): string;
  export function crew(file: string | undefined): string;
  export function crew_save(file: string | undefined, plan: string): string;
  export function commitments(file: string | undefined): string;
  export function commitments_save(file: string | undefined, save: string): string;
  export function closes(file: string | undefined, period: string): string;
  export function closes_save(file: string | undefined, save: string, now: bigint): string;
  export function closes_key(file: string | undefined): string;
  export function closes_key_create(file: string | undefined, offered: string): string;
  /** The `.xlsx` file's bytes for a `Book` as JSON; throws a string, the desktop's code, where it can't be written. */
  export function write_workbook(bookJson: string): Uint8Array;
  /** The `.pdf` file's bytes for a `Document` as JSON; throws a string, the code, where it can't be written. */
  export function write_document(documentJson: string): Uint8Array;
  /** e-conomic in the web build (W5b, crates/omnie-wasm live.rs): each takes and answers JSON. */
  export function connections_to_read(answerJson: string): string;
  export function live(inputJson: string): string;
  export function apply_by_number(inputJson: string): string;
  export function pairings_change(inputJson: string): string;
  export function economic_project(inputJson: string): string;
}
