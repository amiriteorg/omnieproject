import type { RecordHead } from "./records.ts";

interface Named {
  readonly number: string;
  readonly name: string;
}

/** The projects, and the jobs sold in Omnie that aren't among them yet: such a job is a project once its budget is approved
 * (lib/own-projects.ts), and is called what it was sold as until then, not only by its number (the walk through a job,
 * 2026-12-28). `budgets`: for a job whose number was chosen as its budget was made. */
export function withSoldJobs<P extends Named>(
  projects: readonly P[],
  calculations: readonly Pick<RecordHead, "id" | "project" | "title">[],
  budgets: readonly {
    readonly head: Pick<RecordHead, "project">;
    readonly budget: { readonly basis: { readonly kind: string; readonly id: string } };
  }[] = [],
): readonly (P | Named)[] {
  const names = new Map<string, string>();
  const known = new Set(projects.map((p) => p.number));
  const add = (number: string | null | undefined, name: string) => {
    if (number && !known.has(number) && !names.has(number)) names.set(number, name.trim());
  };
  for (const { head, budget } of budgets)
    if (budget.basis.kind === "calculation") add(head.project, calculations.find((c) => c.id === budget.basis.id)?.title ?? "");
  for (const c of calculations) add(c.project, c.title);
  return names.size === 0 ? projects : [...projects, ...[...names].map(([number, name]) => ({ number, name }))];
}
