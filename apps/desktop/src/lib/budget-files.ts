import { type FileLine, fileLines } from "./file-list.ts";
import type { AddedFiles, BudgetFileAt, FileCode, Portfolio, ProjectRow } from "./ipc.ts";
import { copiedName } from "./web/layout.ts";
import { numberKey } from "./web/plans.ts";

// The Budgetarks as Regneark lists them, and how one that is added finds its place (the owner's request of 2026-12-25): a
// newer sheet of a project takes the older one's place, whatever the file is called, and one press takes it back.

/** How many things a sheet has to fix, as Fejl i Budgetark counts them. */
export const faultsOf = (row: ProjectRow): number =>
  row.plan ? row.plan.problems.length + (row.plan.finances.unlabelledFigures ? 1 : 0) + row.plan.moreProblems : 0;

export interface BudgetFile {
  readonly file: string;
  /** The project it is read as; null where it isn't used. */
  readonly row: ProjectRow | null;
  /** Why it isn't used. */
  readonly code: FileCode | null;
  readonly faults: number;
  /** Known to have no project in e-conomic: only said once e-conomic is read. */
  readonly unpaired: boolean;
  readonly modified: string | null;
}

/** Whether a person has something to do about it. */
export const wantsCare = (f: BudgetFile): boolean => f.code !== null || f.faults > 0 || f.unpaired;

export function budgetFiles(
  data: Pick<Portfolio, "projects" | "files" | "liveProblem" | "readProblem" | "connections">,
  at: readonly BudgetFileAt[],
): BudgetFile[] {
  const when = new Map(at.map((a) => [a.file, a.modified]));
  const inEconomic = data.liveProblem === null && data.readProblem === null && data.connections.length > 0;
  return fileLines(data).map((line: FileLine): BudgetFile => {
    const row = line.kind === "read" ? (data.projects.find((p) => p.key === line.key) ?? null) : null;
    return {
      file: line.file,
      row,
      code: line.kind === "read" ? null : line.code,
      faults: row ? faultsOf(row) : 0,
      unpaired: row !== null && inEconomic && row.economic === null,
      modified: when.get(line.file) ?? null,
    };
  });
}

/** A file the person gave, and the project it is the Budgetark of. */
export interface Given {
  readonly file: File;
  readonly number: string;
  readonly name: string;
}
export interface IntakeApi {
  addBudgetFiles(files: readonly File[]): Promise<AddedFiles>;
  budgetFileBytes(file: string): Promise<Uint8Array>;
  removeBudgetFile(file: string): Promise<null>;
}
export interface Taken {
  /** The projects that had no sheet, and those whose sheet was changed for a newer one: number and name. */
  readonly added: readonly string[];
  readonly updated: readonly string[];
  readonly refused: AddedFiles["refused"];
  /** Everything as it was: the new ones gone, the older ones back. */
  readonly undo: () => Promise<void>;
}

/** Adds Budgetarks to the copies this browser keeps. The sheet a project has already is taken out for the new one, once that
 * one is in: two of the same number, and Omnie would use neither. */
export async function takeIn(api: IntakeApi, given: readonly Given[], data: Pick<Portfolio, "projects" | "files"> | null): Promise<Taken> {
  const read = (data?.projects ?? []).flatMap((p) => (p.plan ? [{ file: p.plan.file, number: numberKey(p.plan.number) }] : []));
  const there = new Set([...read.map((r) => r.file), ...(data?.files.problems ?? []).map((p) => p.file)]);
  const plans = given.map((g) => {
    const name = copiedName(g.file.name) ?? g.file.name;
    const older = read.filter((r) => r.number === numberKey(g.number)).map((r) => r.file);
    return { ...g, name, project: `${g.number} ${g.name}`.trim(), older };
  });
  // What is laid over or taken out is read first, so it can be put back.
  const names = new Set(plans.flatMap((p) => [p.name, ...p.older]).filter((n) => there.has(n)));
  const before = await Promise.all([...names].map(async (n) => new File([(await api.budgetFileBytes(n)) as BlobPart], n)));
  const { refused } = await api.addBudgetFiles(plans.map((p) => p.file));
  const isIn = plans.filter((p) => !refused.some((r) => r.file === p.name || r.file === p.file.name));
  const now = new Set(isIn.map((p) => p.name));
  const out = [...new Set(isIn.flatMap((p) => p.older))].filter((f) => !now.has(f));
  for (const file of out) await api.removeBudgetFile(file);
  const touched = before.filter((f) => now.has(f.name) || out.includes(f.name));
  return {
    added: isIn.filter((p) => p.older.length === 0).map((p) => p.project),
    updated: isIn.filter((p) => p.older.length > 0).map((p) => p.project),
    refused,
    undo: async () => {
      if (touched.length > 0) await api.addBudgetFiles(touched);
      for (const file of now) if (!there.has(file)) await api.removeBudgetFile(file);
    },
  };
}
