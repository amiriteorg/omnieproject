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
