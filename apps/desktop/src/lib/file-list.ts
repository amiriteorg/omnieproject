import type { EconomicRef, FileCode, Portfolio } from "./ipc.ts";

/** One line of Indstillinger → Budgetark's file list: a Budgetark and the project it is read as, or a file that isn't used. */
export type FileLine =
  | {
      readonly kind: "read";
      readonly file: string;
      /** The row's key in `Portfolio.projects`, for its pairing. */
      readonly key: string;
      readonly number: string;
      readonly name: string;
      readonly economic: EconomicRef | null;
    }
  | { readonly kind: "not-used"; readonly file: string; readonly code: FileCode };

/** The codes that are about the folder as a whole, whose "file" is the folder: not a file in the list. */
const FOLDER_CODES: readonly FileCode[] = ["folder-unreadable", "too-many-files"];

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every file Omnie knows of, sorted by file name: the ones read as a project and the ones that aren't used, side by
 * side. The folder's own problems are left out: they are said above the list. */
export function fileLines(data: Pick<Portfolio, "projects" | "files">): FileLine[] {
  const read: FileLine[] = data.projects.flatMap((row) =>
    row.plan
      ? [{ kind: "read" as const, file: row.plan.file, key: row.key, number: row.plan.number, name: row.plan.name, economic: row.economic }]
      : [],
  );
  const notUsed: FileLine[] = data.files.problems
    .filter((p) => !FOLDER_CODES.includes(p.code))
    .map((p) => ({ kind: "not-used" as const, file: p.file, code: p.code }));
  return [...read, ...notUsed].sort((a, b) => byName.compare(a.file, b.file) || (a.kind === b.kind ? 0 : a.kind === "read" ? -1 : 1));
}

/** Words only, lower case, with a space at each end: anything but a letter or digit is a space. "036 - Strandvejen 12" is
 * " 036 strandvejen 12 ". */
function words(text: string): string {
  return ` ${text
    .toLocaleLowerCase("da")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

/** Whether a file's name already says the project it is read as, its number and its name, whole words each
 * ("036 - Strandvejen 12.xlsx" says 036 Strandvejen 12): then the list doesn't say it again (the QC of 2026-12-20: each
 * file said its project three times). */
export function namesProject(file: string, number: string, name: string): boolean {
  const said = words(file.replace(/\.[^.]+$/, ""));
  return words(number).trim() !== "" && words(name).trim() !== "" && said.includes(words(number)) && said.includes(words(name));
}

/** Whether two names are the same but for case and punctuation: the e-conomic project's name is said only if it isn't. */
export function sameName(a: string, b: string): boolean {
  return words(a) === words(b);
}
