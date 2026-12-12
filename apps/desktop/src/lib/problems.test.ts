import { describe, expect, it } from "vitest";
import { problemText } from "./problems.ts";

// A Budgetark's problem reads as a sentence in the person's language, with its amounts, months and cell.
describe("problemText", () => {
  // The error-severity codes that reach the app, as the import sends them.
  it.each([
    ["error-cells", { cells: "E6, F6" }, "E6", "Celler uden et tal (fx #REF! eller tekst): E6, F6"],
    ["month-header", { label: "Kolonne Q" }, "Q3", "En månedskolonnes overskrift er ikke en måned: Kolonne Q (celle Q3)"],
    ["missing-year", {}, null, "Månedskolonner uden årstal: månedstal kan ikke dateres"],
  ])("says %s in Danish", (code, params, cell, expected) => {
    expect(problemText("da", { code, cell, params })).toBe(expected);
  });

  // The QA run of 2026-12-09 found "F42 (celle F42)".
  it("names a cell once, when the sentence names it already", () => {
    const one = { code: "error-cells", cell: "F42", params: { cells: "F42" } };
    expect(problemText("da", one)).toBe("Celler uden et tal (fx #REF! eller tekst): F42");
    expect(problemText("en", one)).toBe("Cells without a number (e.g. #REF! or text): F42");
    // A cell the sentence doesn't name is still said after it, and a cell that only starts like a named one is not named.
    const other = { code: "error-cells", cell: "F4", params: { cells: "F42, G7" } };
    expect(problemText("da", other)).toBe("Celler uden et tal (fx #REF! eller tekst): F42, G7 (celle F4)");
  });

  it("says a total doesn't add up, in kroner", () => {
    const problem = { code: "total-mismatch", cell: "F42", params: { what: "costs", sum: "1234.5", total: "1300" } };
    expect(problemText("da", problem)).toBe("En total stemmer ikke (omkostninger): 1.235 kr. mod 1.300 kr. (celle F42)");
    expect(problemText("en", problem)).toBe("A total doesn't add up (costs): 1,235 DKK against 1,300 DKK (cell F42)");
  });

  it("names the column a total was checked in, so the right one is checked", () => {
    const problem = { code: "total-mismatch", cell: "B6", params: { what: "revenue", field: "project", sum: "1000", total: "1050" } };
    expect(problemText("da", problem)).toBe("En total stemmer ikke (indtægter, Budget PROJEKT): 1.000 kr. mod 1.050 kr. (celle B6)");
    expect(problemText("en", problem)).toBe("A total doesn't add up (revenue, Budget PROJEKT): 1,000 DKK against 1,050 DKK (cell B6)");
    const revised = { ...problem, params: { ...problem.params, field: "revised" } };
    expect(problemText("da", revised)).toContain("(indtægter, Revideret projekt)");
    // A column it doesn't know is left out, never guessed.
    const odd = { ...problem, params: { ...problem.params, field: "other" } };
    expect(problemText("da", odd)).toContain("(indtægter):");
    // Only a total's sentence takes it: another with a field reads as before (the review of #59).
    const group = { code: "group-unmatched", cell: "B9", params: { what: "Altaner", field: "revised", total: "1050" } };
    expect(problemText("da", group)).not.toContain("Revideret projekt");
  });

  it("names a month by name", () => {
    const problem = {
      code: "month-order",
      cell: null,
      params: { label: "Okt", month: "2026-10", previous: "Nov", previousMonth: "2026-11", previousCell: "H3" },
    };
    expect(problemText("da", problem)).toContain("oktober 2026");
  });

  it("leaves the cell out when asked, for a file that has it in a column of its own", () => {
    expect(problemText("da", { code: "error-cells", cell: "E6", params: { cells: "E6" } }, false)).toBe(
      "Celler uden et tal (fx #REF! eller tekst): E6",
    );
  });

  it("names a code it has no sentence for, rather than hiding it, and keeps its cell even if params echo it", () => {
    expect(problemText("en", { code: "something-new", cell: null, params: {} })).toBe("Exception: something-new");
    expect(problemText("en", { code: "something-new", cell: "F42", params: { cells: "F42" } })).toBe("Exception: something-new (cell F42)");
  });
});
