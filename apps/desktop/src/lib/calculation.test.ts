import type { Calculation } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import {
  addGroup,
  addLine,
  budgetLineFor,
  budgetLinesOf,
  calculate,
  calculationOf,
  copiedCells,
  copyGroup,
  describeLine,
  firmLines,
  forReading,
  type ItemColumn,
  knownItems,
  linesByText,
  moveLine,
  newCalculation,
  newPercent,
  nextGroupName,
  nextItem,
  paragraphs,
  parseField,
  parseFieldExpression,
  pasteLines,
  removeGroup,
  sameCalculation,
  setBudgetLines,
  switchRule,
  tidy,
  updateGroup,
  updateLine,
  withFirmLines,
} from "./calculation.ts";

// Invented figures only.
const BUDGET = [
  { number: "1", name: "Stål" },
  { number: "2", name: "Montage" },
];

/** The thing, or the test fails here: a fixture that isn't there is a broken test, not a case to handle. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("fixture missing");
  return value;
}

function oneType() {
  let c = newCalculation(BUDGET);
  const g = must(c.groups[0]);
  const line = must(g.lines[0]);
  c = updateGroup(c, g.id, { count: "4" });
  c = updateLine(c, g.id, line.id, { text: "Værn", quantity: "7.1", unitCost: "1550", budgetLine: "1" });
  return { c, g, line };
}

describe("typing into a calculation", () => {
  it("reads each field in the language's way, within its limits", () => {
    expect(parseField("quantity", "7,1", "da")).toEqual({ ok: true, amount: "7.1" });
    expect(parseField("quantity", "1.234,5678", "da")).toEqual({ ok: true, amount: "1234.5678" });
    expect(parseField("unitCost", "-1,234.50", "en")).toEqual({ ok: true, amount: "-1234.5" });
    expect(parseField("quantity", "-1", "da")).toEqual({ ok: false, problem: "negative" });
    expect(parseField("count", "2,5", "da")).toEqual({ ok: false, problem: "decimals" });
    expect(parseField("quantity", "1.5", "da")).toEqual({ ok: false, problem: "not-a-number" });
    expect(parseField("factor", "1,6", "da")).toEqual({ ok: true, amount: "1.6" });
  });
});

describe("changing a calculation", () => {
  it("a new one is a valid calculation the engine reads", () => {
    const c = newCalculation(BUDGET);
    expect(calculationOf(JSON.parse(JSON.stringify(c)))).not.toBeNull();
    // On no line where there are several to choose between: said in red, where the wrong one would be said by nothing.
    expect(c.groups[0]?.lines[0]).toMatchObject({ kind: "item", budgetLine: null });
    expect(newCalculation(BUDGET.slice(0, 1)).groups[0]?.lines[0]).toMatchObject({ budgetLine: "1" });
  });

  it("each step is a new calculation, and the figures follow", () => {
    const { c, g } = oneType();
    expect(calculate(c).cost.toFixed()).toBe("44020");
    const withSurcharge = addLine(c, g.id, { ...newPercent(BUDGET), percent: "15" });
    // 11 005 a unit and 15 % of it: 12 655.75; four: 50 623.
    expect(calculate(withSurcharge).cost.toFixed()).toBe("50623");
    expect(calculate(c).cost.toFixed()).toBe("44020");
  });

  it("an item keeps no percent, and a percent line no quantity", () => {
    const { c, g, line } = oneType();
    const changed = updateLine(c, g.id, line.id, { percent: "10", quantity: "2" });
    expect(changed.groups[0]?.lines[0]).toMatchObject({ kind: "item", quantity: "2" });
    expect(changed.groups[0]?.lines[0]).not.toHaveProperty("percent");
  });

  it("copies a type with new IDs right after it, and moves and removes", () => {
    const { c, g } = oneType();
    const copied = copyGroup(c, g.id, "Type B");
    expect(copied.groups.map((x) => x.name)).toEqual(["Type A", "Type B"]);
    expect(copied.groups[1]?.id).not.toBe(g.id);
    expect(copied.groups[1]?.lines[0]?.id).not.toBe(g.lines[0]?.id);
    expect(calculationOf(JSON.parse(JSON.stringify(copied)))).not.toBeNull();
    expect(removeGroup(copied, g.id).groups.map((x) => x.name)).toEqual(["Type B"]);
    const two = addLine(c, g.id, { ...newPercent(BUDGET), text: "Tillæg" });
    const second = two.groups[0]?.lines[1]?.id ?? "";
    expect(moveLine(two, g.id, second, -1).groups[0]?.lines.map((l) => l.text)).toEqual(["Tillæg", "Værn"]);
    expect(moveLine(two, g.id, second, 1)).toEqual(two);
    expect(addGroup(c, "Fælles").groups).toHaveLength(2);
  });

  it("budget lines taken over leave lines on a number that's gone on no line, so the difference shows them", () => {
    const { c } = oneType();
    const moved = setBudgetLines(c, [{ number: "2", name: "Montage" }]);
    expect(moved.groups[0]?.lines[0]?.budgetLine).toBeNull();
    expect(calculate(moved).undistributed.toFixed()).toBe("44020");
  });

  it("takes a project's budget lines from its Budgetark, each number once", () => {
    expect(
      budgetLinesOf([
        { number: "1", name: " Stål " },
        { number: null, name: "Sum" },
        { number: "1", name: "Again" },
        { number: "12", name: "Tillæg" },
      ]),
    ).toEqual([
      { number: "1", name: "Stål" },
      { number: "12", name: "Tillæg" },
    ]);
  });
});

// A full case, 2027-01-02: a firm with 36 Budgetarks was offered no budget line for its first estimate, and its budget was one
// line, "1 Omkostninger", with nowhere to put what e-conomic booked.
describe("the budget lines of a firm that comes with its Budgetarks", () => {
  const sheet = (...lines: [string | null, string][]) => ({
    groups: [{ lines: lines.map(([number, name]) => ({ number, name, labour: name.startsWith("Montage") })) }],
  });

  it("are those in at least half of them, in order, by the name most give them", () => {
    expect(
      firmLines([
        sheet(["10", "Kran"], ["2", "Stål"], [null, "Montage (Timeløn)"], [null, "I alt"]),
        sheet(["2", "Stål"], ["10", "Kraner"], ["7", "Kun her"], [null, "Montage (Timeløn)"]),
        sheet(["2", "Staal"], ["10", "Kran"]),
        sheet(),
      ]),
    ).toEqual([
      { number: "2", name: "Stål" },
      { number: "10", name: "Kran" },
      { number: "L1", name: "Montage (Timeløn)" },
    ]);
    expect(firmLines([])).toEqual([]);
  });

  it("put in a calculation already priced, place each cost its words name, and leave the rest to be seen", () => {
    let c = newCalculation();
    const g = must(c.groups[0]);
    c = pasteLines(
      c,
      g.id,
      must(g.lines[0]).id,
      "text",
      copiedCells("Stål HEB\t2\tstk\t100\nKranleje\t1\tdag\t50") ?? [],
      "da",
      new Map(),
    ).calculation;
    const placed = withFirmLines(c, BUDGET);
    expect(placed.groups[0]?.lines.map((l) => l.budgetLine)).toEqual(["1", null]);
    expect(calculate(placed).undistributed.toFixed()).toBe("50");
  });
});

describe("a calculation priced without budget lines, made a budget", () => {
  const priced = (text: string) => {
    const c = newCalculation();
    const g = must(c.groups[0]);
    return pasteLines(c, g.id, must(g.lines[0]).id, "text", copiedCells(text) ?? [], "da", new Map()).calculation;
  };

  it("has a line for each description, the same one in two types together, and not a krone more or less", () => {
    const one = priced("Altaner\t2\tstk\t100\nMontage\t3\ttimer\t500");
    const c = copyGroup(one, must(one.groups[0]).id, "Type B");
    const lined = linesByText(c);
    expect(lined.budgetLines).toEqual([
      { number: "P1", name: "Altaner" },
      { number: "P2", name: "Montage" },
    ]);
    const was = calculate(c);
    const now = calculate(lined);
    expect(now.price).toEqual(was.price);
    expect(now.undistributed.isZero()).toBe(true);
    expect(now.budget.map((b) => b.cost.toFixed())).toEqual(["400", "3000"]);
  });

  it("is left as it is with budget lines of its own, or with one thing in it", () => {
    const { c } = oneType();
    expect(linesByText(c)).toBe(c);
    const single = priced("Altaner\t2\tstk\t100\naltaner \t1\tstk\t90");
    expect(linesByText(single)).toBe(single);
  });
});

describe("switching how the price is set", () => {
  it("keeps the price: a factor becomes the DG it comes to, and either a fixed amount", () => {
    const { c } = oneType();
    const markup = { ...c, pricing: { rule: "markup", factor: "1.6", roundTo: "1" } } as const;
    const margin = switchRule(markup, "margin", calculate(markup));
    expect(margin.pricing).toEqual({ rule: "margin", percent: "37.5", roundTo: "1" });
    const fixed = switchRule(markup, "fixed", calculate(markup));
    // 11 005 × 1.6 = 17 608 a unit, four: 70 432.
    expect(fixed.pricing).toEqual({ rule: "fixed", amount: "70432", roundTo: "1" });
    const back = switchRule(margin, "markup", calculate(margin));
    expect(back.pricing).toEqual({ rule: "markup", factor: "1.6", roundTo: "1" });
  });

  it("with no price yet, a rule starts from its default", () => {
    const empty = { ...newCalculation(BUDGET), groups: [] };
    expect(switchRule(empty, "markup", calculate(empty)).pricing).toMatchObject({ rule: "markup", factor: "1.5" });
    expect(switchRule(empty, "fixed", calculate(empty)).pricing).toMatchObject({ rule: "fixed", amount: "0" });
  });
});

describe("typing it fast", () => {
  it("works out a sum typed in a field, exactly, in the language's way", () => {
    expect(parseFieldExpression("quantity", "2,4*3,1", "da")).toEqual({ ok: true, amount: "7.44", computed: true });
    expect(parseFieldExpression("quantity", "=2.4×3.1", "en")).toEqual({ ok: true, amount: "7.44", computed: true });
    expect(parseFieldExpression("quantity", "(1,2 + 0,3) x 4", "da")).toEqual({ ok: true, amount: "6", computed: true });
    expect(parseFieldExpression("unitCost", "1.200 - 1.500", "da")).toEqual({ ok: true, amount: "-300", computed: true });
    expect(parseFieldExpression("unitCost", "-(100+50)/3", "da")).toEqual({ ok: true, amount: "-50", computed: true });
    // 0.1 + 0.2 is 0.3, not 0.30000000000000004.
    expect(parseFieldExpression("quantity", "0,1+0,2", "da")).toEqual({ ok: true, amount: "0.3", computed: true });
    // More decimals than the field keeps: half up to them.
    expect(parseFieldExpression("quantity", "10/3", "da")).toEqual({ ok: true, amount: "3.3333", computed: true });
    expect(parseFieldExpression("quantity", "2/3", "da")).toEqual({ ok: true, amount: "0.6667", computed: true });
    expect(parseFieldExpression("count", "5/2", "da")).toEqual({ ok: true, amount: "3", computed: true });
  });

  it("a plain number is read as before, and what isn't a sum is not a number", () => {
    expect(parseFieldExpression("quantity", "7,1", "da")).toEqual({ ok: true, amount: "7.1" });
    expect(parseFieldExpression("unitCost", "-1.234,5", "da")).toEqual({ ok: true, amount: "-1234.5" });
    for (const text of ["2*", "(2+3", "2+*3", "4/0", "2 3", "1,2,3*2", "abc*2", "2)"]) {
      expect(parseFieldExpression("quantity", text, "da")).toEqual({ ok: false, problem: "not-a-number" });
    }
    expect(parseFieldExpression("quantity", "1-2", "da")).toEqual({ ok: false, problem: "negative" });
    expect(parseFieldExpression("count", "999999*10", "da")).toEqual({ ok: false, problem: "too-large" });
  });

  it("a line typed before comes back with its unit, cost and budget line, unless the line has a cost of its own", () => {
    const { c, g } = oneType();
    const known = knownItems([c]);
    const blank = nextItem(c, g.id);
    expect(describeLine(c, blank, "  værn ", known)).toEqual({ text: "  værn ", unit: "stk", unitCost: "1550", budgetLine: "1" });
    expect(describeLine(c, { ...blank, unitCost: "99" }, "Værn", known)).toEqual({ text: "Værn" });
    expect(describeLine(c, blank, "Noget nyt", known)).toEqual({ text: "Noget nyt" });
    // A budget line the calculation doesn't have isn't brought along.
    const elsewhere = setBudgetLines(c, [{ number: "2", name: "Montage" }]);
    expect(describeLine(elsewhere, blank, "Værn", knownItems([c]))).toEqual({ text: "Værn", unit: "stk", unitCost: "1550" });
    // It goes on the one its words name instead: the last estimate was made before the firm's own lines were there.
    const named = setBudgetLines(c, [{ number: "14", name: "Værn og glas" }]);
    expect(describeLine(named, blank, "Værn", knownItems([c]))).toEqual({ text: "Værn", unit: "stk", unitCost: "1550", budgetLine: "14" });
  });

  it("a new line is as the one above it; a new type's name is the next letter", () => {
    const { c, g, line } = oneType();
    const onTwo = updateLine(c, g.id, line.id, { unit: "m", budgetLine: "2" });
    expect(nextItem(onTwo, g.id)).toMatchObject({ kind: "item", unit: "m", budgetLine: "2", unitCost: "0" });
    expect(nextGroupName(c, "Type {letter}")).toBe("Type B");
    expect(nextGroupName(addGroup(c, "Type B"), "Type {letter}")).toBe("Type C");
  });
});

describe("a change that changes nothing", () => {
  it("is no step: the calculation given back is the same one", () => {
    const { c, g, line } = oneType();
    expect(updateLine(c, g.id, line.id, { quantity: "7.1" })).toBe(c);
    expect(updateGroup(c, g.id, { count: "4" })).toBe(c);
    expect(updateLine(c, g.id, line.id, { quantity: "7.2" })).not.toBe(c);
  });
});

describe("the offer's words, as they are saved (module 2)", () => {
  it("keep their line breaks, one each, and nothing else a control character", () => {
    expect(paragraphs("Kære kunde,\r\nHer er\ttilbuddet.\rTak.\u0007", 100)).toBe("Kære kunde,\nHer er tilbuddet.\nTak. ");
    expect(paragraphs("abc", 2)).toBe("ab");
  });

  it("are trimmed, and two calculations saying the same are the same whatever order their fields were set in", () => {
    const { c, g } = oneType();
    const offer = { title: " Altaner ", intro: "Hej\n", validDays: 30, vatPercent: "25", payment: "", terms: " AB 18 " };
    const a = { ...updateGroup(c, g.id, {}), offer, groups: c.groups.map((x) => ({ ...x, description: " Stål " })) };
    const b = { offer: { ...offer }, ...c, groups: c.groups.map((x) => ({ description: "Stål", ...x })) };
    expect(sameCalculation(a, b)).toBe(true);
    expect(tidy(a).offer).toEqual({ title: "Altaner", intro: "Hej", validDays: 30, vatPercent: "25", payment: "", terms: "AB 18" });
    expect(tidy(a).groups[0]?.description).toBe("Stål");
    // A description of nothing is none, as the store reads it.
    expect(tidy({ ...c, groups: c.groups.map((x) => ({ ...x, description: "  " })) }).groups[0]).not.toHaveProperty("description");
    expect(sameCalculation(a, { ...a, offer: { ...offer, validDays: 14 } })).toBe(false);
  });

  it("keep a type's unit trimmed, and a unit of nothing is a piece, as none", () => {
    const { c, g } = oneType();
    const roof = updateGroup(c, g.id, { unit: " m² " });
    expect(tidy(roof).groups[0]?.unit).toBe("m²");
    expect(Object.keys(tidy(roof).groups[0] ?? {})).toEqual(["id", "name", "count", "unit", "lines"]);
    expect(tidy(updateGroup(c, g.id, { unit: "  " })).groups[0]).not.toHaveProperty("unit");
    expect(sameCalculation(c, updateGroup(c, g.id, { unit: "" }))).toBe(true);
    expect(sameCalculation(c, roof)).toBe(false);
    // The same unit again is no step for Undo.
    expect(updateGroup(roof, g.id, { unit: " m² " })).toBe(roof);
  });
});

// The QC of 2026-12-20: "2547200" in a field under "2.547.200,00 kr.". A field not being typed in groups its number.
describe("forReading", () => {
  it("groups the whole part by thousands in the language's way, the decimals as they are", () => {
    expect(forReading("2547200", "da")).toBe("2.547.200");
    expect(forReading("97533.8", "da")).toBe("97.533,8");
    expect(forReading("2547200", "en")).toBe("2,547,200");
    expect(forReading("97533.8", "en")).toBe("97,533.8");
    expect(forReading("-1234.50", "da")).toBe("-1.234,50");
    expect(forReading("999", "da")).toBe("999");
    expect(forReading("0.5", "da")).toBe("0,5");
  });
  it("leaves what isn't a plain decimal as the field would show it", () => {
    expect(forReading("", "da")).toBe("");
    expect(forReading("12.5.3", "da")).toBe("12,5.3");
  });
});

// The audit of 2026-12-26: rows copied in Excel all landed in the one field they were pasted in, and steel stood as wages.
describe("rows pasted from a spreadsheet", () => {
  const { c, g } = oneType();
  const at = g.lines[0]?.id ?? "";
  const lines = (calc: Calculation) =>
    (calc.groups[0]?.lines ?? []).map((l) => (l.kind === "item" ? [l.text, l.quantity, l.unit, l.unitCost] : [l.text]));
  const paste = (text: string, from: ItemColumn = "text") => pasteLines(c, g.id, at, from, copiedCells(text) ?? [], "da", new Map());

  it("become a line each, over the one pasted in and on from the last", () => {
    const got = paste("Glas\t12\tm2\t1.450,00 kr.\r\nHåndliste\t24\tm\t320\r\n");
    expect([got.rows, got.unread]).toEqual([2, 0]);
    expect(lines(got.calculation).slice(0, 2)).toEqual([
      ["Glas", "12", "m2", "1450"],
      ["Håndliste", "24", "m", "320"],
    ]);
  });
  it("go on the budget line each names, and on none where it names none, never on the one above's", () => {
    const got = pasteLines(c, g.id, at, "text", copiedCells("Stål HEB 200\t4\tstk\t1200\nKranleje\t1\tdag\t9000") ?? [], "da", new Map());
    expect(got.calculation.groups[0]?.lines.slice(0, 2).map((l) => l.budgetLine)).toEqual(["1", null]);
  });
  it("take a price for a price where the unit was left out, and heads for heads", () => {
    const got = paste("Beskrivelse\tAntal\tPris\nGlas\t12\t1450\n\nHåndliste\t24\t320");
    expect(got.rows).toBe(2);
    expect(lines(got.calculation)[1]?.[3]).toBe("320");
  });
  it("fall from the field pasted in, and say what they couldn't read", () => {
    const got = paste("7\tm\taftales", "quantity");
    expect(got.unread).toBe(1);
    expect(lines(got.calculation)[0]?.slice(1, 3)).toEqual(["7", "m"]);
  });
  it("are only for cells: plain text is the field's own", () => {
    expect(copiedCells("Glas 12 m2")).toBeNull();
    expect(copiedCells("Glas\n")).toBeNull();
  });
});

describe("the budget line a description names", () => {
  const budget = [
    { number: "1", name: "Montage altaner" },
    { number: "2", name: "Stål" },
    { number: "3", name: "Underentreprenør" },
  ];
  it("is the one that shares its word, and none where none does or two do", () => {
    expect(["Stål HEB 200", "Underentreprenør, murer", "Montage 2 mand", "Glas"].map((t) => budgetLineFor(budget, t))).toEqual([
      "2",
      "3",
      "1",
      null,
    ]);
    expect(budgetLineFor([...budget, { number: "4", name: "Montage tag" }], "Montage")).toBeNull();
  });
});
