import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { Finances, ProjectRow } from "./ipc.ts";
import { countFixes, fixesOf, moreText, sheetsToFix } from "./to-fix.ts";

const t = desktopUi("da");
const finances = { unlabelledFigures: false } as Finances;
const missing = { state: "missing", reason: "incomplete" } as const;

// A project, with a Budgetark holding the given problems unless `plan` is false.
function project(number: string, options: { problems?: number; more?: number; unlabelled?: boolean; plan?: boolean } = {}): ProjectRow {
  const { problems = 0, more = 0, unlabelled = false, plan = true } = options;
  return {
    key: `plan:${number}`,
    number,
    name: `Projekt ${number}`,
    plan: plan
      ? {
          number,
          name: `Projekt ${number}`,
          file: `${number}.xlsx`,
          costToDate: null,
          needsAttention: problems > 0,
          problems: Array.from({ length: problems }, (_, i) => ({
            code: "error-cells",
            cell: `F${i + 2}`,
            params: { cells: `F${i + 2}` },
          })),
          moreProblems: more,
          finances: { ...finances, unlabelledFigures: unlabelled },
        }
      : null,
    economic: null,
    revenue: missing,
    costBudget: missing,
    costToDate: missing,
    invoiced: missing,
    leftToInvoice: missing,
    budgetLeft: missing,
    status: "needs-attention",
  } as unknown as ProjectRow;
}

describe("fixesOf", () => {
  it("says each problem with its cell once, and without it for a file", () => {
    const [fix] = fixesOf(t, "da", project("036", { problems: 1 }));
    expect(fix).toEqual({
      shown: "Celler uden et tal (fx #REF! eller tekst): F2",
      text: "Celler uden et tal (fx #REF! eller tekst): F2",
      cell: "F2",
    });
  });

  // The import only warns about it, but no month counts those figures, so the months add up short.
  it("adds figures in a month column without a month, after the problems", () => {
    const fixes = fixesOf(t, "da", project("036", { problems: 1, unlabelled: true }));
    expect(fixes.map((f) => f.cell)).toEqual(["F2", null]);
    expect(fixes[1]?.text).toBe(t.toFix.unlabelled);
  });

  it("is nothing without a Budgetark", () => {
    expect(fixesOf(t, "da", project("47", { plan: false }))).toEqual([]);
  });
});

describe("sheetsToFix", () => {
  it("keeps the sheets with something to fix, in the order given, and counts what a Plan leaves out too", () => {
    const sheets = sheetsToFix(t, "da", [
      project("036", { problems: 2 }),
      project("038"),
      project("039", { more: 5 }),
      project("041", { unlabelled: true }),
      project("47", { plan: false }),
    ]);
    expect(sheets.map((s) => s.row.number)).toEqual(["036", "039", "041"]);
    expect(countFixes(sheets)).toBe(2 + 5 + 1);
  });
});

// What a Plan leaves out: after what it lists, or on its own when its problems were too long to carry (the review
// of #35: "… og 5 flere" under nothing).
describe("moreText", () => {
  it("says how many more after what is listed, one in the singular", () => {
    expect(moreText(t, 2, 3)).toBe("… og 3 flere i arket.");
    expect(moreText(t, 2, 1)).toBe("… og 1 til i arket.");
  });

  it("says how many there are when nothing is listed", () => {
    expect(moreText(t, 0, 5)).toBe("5 ting at rette i arket, som ikke kan vises her.");
    expect(moreText(t, 0, 1)).toBe("1 ting at rette i arket, som ikke kan vises her.");
  });

  it("is nothing when nothing is left out", () => {
    expect(moreText(t, 3, 0)).toBeNull();
  });
});
