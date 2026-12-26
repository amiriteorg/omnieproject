import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { snapshot } from "./close-make.ts";
import { contribution, originalBudget } from "./contribution.ts";
import { financesReport, portfolioReport, timelineReport } from "./export.ts";
import { expectedLoss, forecast } from "./forecast.ts";
import type { Figure, Plan, ProjectRow, SheetValue } from "./ipc.ts";
import { problemText } from "./problems.ts";
import { unsignedNote } from "./unsigned.ts";

// Since the reviews of #56, Solgt (approved revenue) is unknown where Budget PROJEKT's revenue lines can't be checked
// against Indtægter i alt (a blank total, a line that isn't a figure) or don't add up. Every place that reads it says it is
// missing, with why, and none breaks or stands a figure in for it: the forecast and its expected loss, DB and DG, the
// monthly close, the list's export and the unsigned note. Invented figures only.

const da = desktopUi("da");
const a = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };

/** A Budgetark whose Indtægter i alt is blank in Budget PROJEKT: its costs known, Solgt not. */
const plan: Plan = {
  number: "036",
  name: "Eksempelvej 1",
  file: "036.xlsx",
  revenue: null,
  revenueUnknown: "unreadable",
  costBudgetProject: "600",
  unsigned: { count: 0, revenue: null },
  costToDate: "300",
  needsAttention: true,
  problems: [{ code: "total-blank", cell: "B5", params: { what: "revenue", field: "project" } }],
  moreProblems: 0,
  finances: {
    groups: [
      {
        kind: "sheet",
        label: null,
        lines: [{ number: "1", name: "Materialer", labour: false, figures: { budget: a("600"), toDate: a("300"), left: a("300") } }],
        total: { budget: a("600"), toDate: a("300"), left: a("300") },
      },
    ],
    total: { budget: a("600"), toDate: a("300"), left: a("300") },
    moreLines: 0,
    beforeStart: { cost: blank, revenue: blank },
    months: [],
    moreMonths: 0,
    leftOut: false,
    monthProblem: false,
    unlabelledFigures: false,
  },
};
const missing: Figure = { state: "missing", reason: "sheet-error" };
const known = (amount: string, source: "budgetark" | "economic" | "calculated" = "budgetark"): Figure => ({
  state: "known",
  amount,
  source,
});
const row = {
  key: "plan:036",
  number: "036",
  name: "Eksempelvej 1",
  plan,
  economic: null,
  revenue: missing,
  costBudget: known("600"),
  costToDate: known("300"),
  invoiced: { state: "missing", reason: "not-provided" },
  leftToInvoice: { state: "missing", reason: "incomplete" },
  budgetLeft: known("300", "calculated"),
  status: "needs-attention",
  commitments: [],
} as unknown as ProjectRow;

describe("Solgt unknown because the sheet can't be checked", () => {
  it("leaves the forecast's result and DB unknown, never worked out from nothing", () => {
    const f = forecast(plan, row.costToDate, []);
    expect(f.cost.state).toBe("known");
    expect(f.result).toEqual({ state: "missing", reason: "incomplete" });
    expect(f.ratio).toBeNull();
    expect(expectedLoss(plan, row.costToDate, [])).toBeNull();
    expect(contribution(plan)).toEqual({ state: "missing", reason: "incomplete" });
    expect(originalBudget(plan).revenue.state).toBe("missing");
  });

  it("keeps it in a monthly close as missing, with why", () => {
    expect(snapshot(row).revenue).toEqual({ missing: "unreadable" });
  });

  it("exports it as an empty cell with why, never 0", () => {
    const table = portfolioReport(da, [row], null).tables[0];
    const header = table?.header ?? [];
    const cells = table?.rows[0]?.cells ?? [];
    const at = header.indexOf(da.columns.revenue);
    expect(cells[at]).toBeNull();
    expect(cells[at + 1]).toEqual({ kind: "text", text: da.missing["sheet-error"] });
  });

  it("says no unsigned note beside a Solgt that isn't known", () => {
    expect(unsignedNote(da, "da", { ...plan, unsigned: { count: 1, revenue: "34" } }, row.revenue)).toBeNull();
  });

  it("names the blank total as what to fix, in Til rettelse's words", () => {
    expect(problemText("da", plan.problems[0] as Plan["problems"][number])).toBe(
      "En total er tom (indtægter, Budget PROJEKT), så linjerne over den kan ikke afstemmes mod den (celle B5)",
    );
  });

  it("names an earlier row labelled Indtægter i alt as what to fix, in Danish and English", () => {
    const extra = { code: "extra-revenue-total", cell: "B5", params: { label: "Indtægter i alt ekskl. tillæg" } };
    expect(problemText("da", extra)).toBe(
      "En linje over Indtægter i alt hedder som en total: Indtægter i alt ekskl. tillæg. Den læses hverken som totalen eller som et tillæg (celle B5)",
    );
    expect(problemText("en", extra)).toBe(
      "A row above Indtægter i alt is labelled as a total: Indtægter i alt ekskl. tillæg. It isn't read as the total, nor as a change order (cell B5)",
    );
  });

  it("names a row among the costs labelled Indtægter i alt as ambiguous, in Danish and English", () => {
    const ambiguous = { code: "ambiguous-revenue-total", cell: "B8", params: { label: "Indtægter i alt inkl. moms" } };
    expect(problemText("da", ambiguous)).toBe(
      "En linje blandt omkostningerne hedder som indtægternes total: Indtægter i alt inkl. moms. Det kan ikke ses, hvilken linje der er Indtægter i alt, så Solgt og tillæggenes summer er ukendte (celle B8)",
    );
    expect(problemText("en", ambiguous)).toBe(
      "A row among the costs is labelled as the revenue total: Indtægter i alt inkl. moms. Which row is Indtægter i alt can't be told, so Sold and the change orders' totals are unknown (cell B8)",
    );
  });

  // The fourth review of #57: where two Indtægter i alt rows disagree, Før opstart's and the months' revenue are unknown
  // for that, said as such, not as a cell that isn't a figure.
  it("says the months' revenue is unknown because two total rows disagree, not that a cell isn't a figure", () => {
    const error: SheetValue = { state: "error" };
    const months = (disagree: boolean) => ({
      ...plan.finances,
      beforeStart: { cost: blank, revenue: error },
      months: [
        { month: "2026-03", label: "Marts 2026", figures: { cost: a("100"), revenue: error }, running: { cost: a("100"), revenue: error } },
      ],
      revenueTotalsDisagree: disagree,
    });
    const noteOf = (disagree: boolean) => {
      const table = financesReport(da, "da", row, months(disagree), "2026-12").tables.find((x) => x.header.includes(da.finances.month));
      const march = table?.rows.find((r) => r.cells[0]?.kind === "text" && r.cells[0].text === "2026-03");
      return march?.cells.at(-1);
    };
    expect(noteOf(true)).toEqual({ kind: "text", text: da.finances.totalsDisagree });
    expect(noteOf(false)).toEqual({ kind: "text", text: da.finances.error });
  });

  // The fifth review of #57: Tidslinje's summed months say it too, as a sum resting on such a sheet.
  it("says the summed months' revenue rests on a sheet whose total rows can't be told apart", () => {
    const error: SheetValue = { state: "error" };
    const summedMonths = (disagree: boolean) => ({
      ...plan.finances,
      groups: [],
      months: [
        { month: "2026-03", label: "2026-03", figures: { cost: a("100"), revenue: error }, running: { cost: a("100"), revenue: error } },
      ],
      ...(disagree ? { revenueTotalsDisagree: true } : {}),
    });
    const noteOf = (disagree: boolean) => {
      const report = timelineReport(da, [], [], { finances: summedMonths(disagree), notes: [] }, "da", "2026-12");
      const march = report.tables[1]?.rows.find((r) => r.cells[0]?.kind === "text" && r.cells[0].text === "2026-03");
      return march?.cells.at(-1);
    };
    expect(noteOf(true)).toEqual({ kind: "text", text: da.finances.totalsDisagreeDerived });
    expect(noteOf(false)).toEqual({ kind: "text", text: da.finances.errorDerived });
  });
});
