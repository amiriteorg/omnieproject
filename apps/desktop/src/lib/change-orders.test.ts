import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { nextNumber } from "./change-order.ts";
import {
  type Entry,
  gather,
  inFilter,
  invoicedOf,
  invoicedText,
  needOf,
  readInFull,
  sheetNumbers,
  signedText,
  totals,
} from "./change-orders.ts";
import { changeOrdersReport, reportCsv } from "./export.ts";
import type { ChangeOrder, ChangeOrders, ProjectRow, SheetValue } from "./ipc.ts";

const da = desktopUi("da");
const en = desktopUi("en");
const v = (x: string | null | "ERR" | "BIG"): SheetValue =>
  x === null
    ? { state: "blank" }
    : x === "ERR"
      ? { state: "error" }
      : x === "BIG"
        ? { state: "too-large" }
        : { state: "amount", amount: x };
const order = (
  label: string,
  amount: string | null | "ERR" | "BIG",
  toDate: string | null | "ERR",
  signed = true,
  cell = "B5",
): ChangeOrder => ({
  label,
  cell,
  signed,
  amount: v(amount),
  toDate: v(toDate),
});
const row = (number: string, changeOrders: ChangeOrders | null | undefined, plan = true): ProjectRow =>
  ({
    key: `plan:${number}`,
    number,
    name: `Eksempelvej ${number}`,
    plan: plan ? (changeOrders === undefined ? {} : { changeOrders }) : null,
  }) as unknown as ProjectRow;
const orders = (...items: ChangeOrder[]): ChangeOrders => ({ items, more: 0, rowsUnread: false, reconciliation: "reconciled" });
/** Change orders as a sheet read with something short: reconciled unless said otherwise. */
const read = (o: Partial<ChangeOrders>): ChangeOrders => ({ items: [], more: 0, rowsUnread: false, reconciliation: "reconciled", ...o });
// Intl's spaces are no-break; compare as plain text.
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("invoicedOf: what the sheet's Indt. til dato says", () => {
  it("is invoiced where it reaches the amount, partly below it, and not where it is 0", () => {
    expect(invoicedOf(order("Tillæg 1", "34000", "34000"))).toEqual({ state: "yes" });
    expect(invoicedOf(order("Tillæg 1", "34000", "34000.01"))).toEqual({ state: "yes" });
    expect(invoicedOf(order("Tillæg 1", "34000", "10000.5"))).toEqual({ state: "partly", invoiced: "10000.5" });
    expect(invoicedOf(order("Tillæg 1", "34000", "0"))).toEqual({ state: "no" });
    // A deduction runs the other way.
    expect(invoicedOf(order("Fradrag", "-64000", "-64000"))).toEqual({ state: "yes" });
    expect(invoicedOf(order("Fradrag", "-64000", "-1000"))).toEqual({ state: "partly", invoiced: "-1000" });
  });

  it("is unknown, with why, where the sheet doesn't say: a blank Indt. til dato is no 0", () => {
    expect(invoicedOf(order("Tillæg 1", "34000", null))).toEqual({ state: "unknown", why: "to-date-blank" });
    expect(invoicedOf(order("Tillæg 1", "34000", "ERR"))).toEqual({ state: "unknown", why: "to-date-unreadable" });
    expect(invoicedOf(order("Tillæg 1", "ERR", "5000"))).toEqual({ state: "unknown", why: "amount-unreadable" });
    expect(invoicedOf(order("Tillæg 1", null, "5000"))).toEqual({ state: "unknown", why: "amount-blank" });
    expect(invoicedOf(order("Tillæg 1", "34000", "-5000"))).toEqual({ state: "unknown", why: "mismatch" });
    expect(invoicedOf(order("Tillæg 1", "0", "5000"))).toEqual({ state: "unknown", why: "mismatch" });
  });

  it("says nothing is invoiced where Indt. til dato is 0, whatever the amount", () => {
    expect(invoicedOf(order("Tillæg 1", "ERR", "0"))).toEqual({ state: "no" });
  });
});

describe("needOf: what needs attention", () => {
  it("puts a signature first, then invoicing, then what isn't known, then nothing", () => {
    const need = (o: ChangeOrder) => needOf(o, invoicedOf(o));
    expect(need(order("Tillæg 2 (ikke underskrevet)", "34000", "34000", false))).toBe("unsigned");
    expect(need(order("Tillæg 1", "34000", "0"))).toBe("not-invoiced");
    expect(need(order("Tillæg 1", "34000", "1"))).toBe("not-invoiced");
    expect(need(order("Tillæg 1", "34000", null))).toBe("invoiced-unknown");
    expect(need(order("Tillæg 1", "34000", "34000"))).toBe("settled");
  });
});

describe("gather", () => {
  it("lists every change order of every Budgetark, what needs attention first, then by project and the sheet's order", () => {
    const register = gather([
      row("10", orders(order("Tilvalg 1", "5000", "5000", true, "B5"), order("Tillæg 2", "800", "0", true, "B6"))),
      row("9", orders(order("Tillæg 1", "100", null, true, "B5"), order("Tillæg 3 (ikke underskrevet)", "7", "0", false, "B6"))),
      row("2", orders(order("Tillæg 4", "1", "0", true, "B7"), order("Tillæg 5", "2", "0", true, "B8"))),
      row("1", null, false),
    ]);
    expect(register.entries.map((e) => `${e.row.number} ${e.order.cell} ${e.need}`)).toEqual([
      "9 B6 unsigned",
      "2 B7 not-invoiced",
      "2 B8 not-invoiced",
      "10 B6 not-invoiced",
      "9 B5 invoiced-unknown",
      "10 B5 settled",
    ]);
    expect(register.none).toEqual([]);
  });

  it("says which sheets hold none, which were read before they were carried, and which may hold more", () => {
    const register = gather([
      row("1", orders()),
      row("2", undefined),
      row("3", read({ items: [order("Tillæg 1", "1", "0")], more: 4 })),
      row("4", read({ rowsUnread: true })),
      row("5", null, false),
    ]);
    expect(register.none.map((r) => r.number)).toEqual(["1"]);
    expect(register.notCarried.map((r) => r.number)).toEqual(["2"]);
    expect(register.more.map((m) => [m.row.number, m.count])).toEqual([["3", 4]]);
    expect(register.rowsUnread.map((r) => r.number)).toEqual(["4"]);
  });
});

describe("totals", () => {
  it("adds up the unsigned ones, and what is left to invoice of the signed ones, exactly", () => {
    const t = totals(
      gather([
        row(
          "1",
          orders(
            order("A (ikke underskrevet)", "0.1", "0", false),
            order("B (ikke underskrevet)", "0.2", "0", false),
            order("C", "1000", "250.5"),
            order("D", "99.99", "0"),
            order("E", "500", null),
            order("F", "7", "7"),
          ),
        ),
      ]),
    );
    expect(t.unsigned).toEqual({ count: 2, amount: { state: "known", amount: "0.3" } });
    expect(t.notInvoiced).toEqual({ count: 2, amount: { state: "known", amount: "849.49" } });
    expect(t.invoicedUnknown).toEqual({ count: 1, amount: { state: "known", amount: "500" } });
  });

  it("is unknown where an amount can't be read, or where a sheet may hold more, never short", () => {
    const broken = totals(gather([row("1", orders(order("A (ikke underskrevet)", "ERR", "0", false), order("B", "5", "0")))]));
    expect(broken.unsigned.amount).toEqual({ state: "unknown", why: "amount-unreadable" });
    expect(broken.notInvoiced.amount).toEqual({ state: "known", amount: "5" });
    const short = totals(gather([row("1", read({ items: [order("B", "5", "0")], more: 1 }))]));
    expect(short.notInvoiced).toEqual({ count: 1, amount: { state: "unknown", why: "sheets-short" } });
    const unread = totals(gather([row("1", orders(order("B", "5", "0"))), row("2", read({ rowsUnread: true }))]));
    expect(unread.notInvoiced.amount).toEqual({ state: "unknown", why: "sheets-short" });
    const older = totals(gather([row("1", orders(order("B", "5", "0"))), row("2", undefined)]));
    expect(older.notInvoiced.amount).toEqual({ state: "unknown", why: "sheets-short" });
  });

  it("counts nothing as 0 where there is nothing of the kind, the sheets read in full", () => {
    expect(totals(gather([row("1", orders())])).unsigned).toEqual({
      count: 0,
      amount: { state: "known", amount: "0" },
    });
  });
});

describe("inFilter", () => {
  it("narrows to the unsigned ones, or the signed ones not invoiced in full", () => {
    const { entries } = gather([
      row("1", orders(order("A (ikke underskrevet)", "1", "0", false), order("B", "1", "0"), order("C", "1", null), order("D", "1", "1"))),
    ]);
    const labels = (f: "all" | "unsigned" | "not-invoiced") => entries.filter((e) => inFilter(f, e)).map((e) => e.order.label);
    expect(labels("all")).toEqual(["A (ikke underskrevet)", "B", "C", "D"]);
    expect(labels("unsigned")).toEqual(["A (ikke underskrevet)"]);
    expect(labels("not-invoiced")).toEqual(["B"]);
  });
});

describe("invoicedText", () => {
  const entry = (o: ChangeOrder): Entry => gather([row("1", orders(o))]).entries[0] as Entry;
  it("says it in words, in Danish and English, an unknown one with why", () => {
    expect(invoicedText(da, "da", entry(order("A", "34000", "34000")))).toBe("Ja");
    expect(invoicedText(en, "en", entry(order("A", "34000", "0")))).toBe("No");
    expect(plain(invoicedText(da, "da", entry(order("A", "34000", "10000"))))).toBe("Delvis: 10.000,00 kr. af 34.000,00 kr.");
    expect(plain(invoicedText(en, "en", entry(order("A", "34000", "10000"))))).toBe("Partly: DKK 10,000.00 of DKK 34,000.00");
    expect(invoicedText(da, "da", entry(order("A", "34000", null)))).toBe("Ukendt: arket har intet i Indt. til dato for det");
    expect(invoicedText(en, "en", entry(order("A", "34000", "ERR")))).toBe("Unknown: its cell in Indt. til dato isn't a figure");
  });
});

describe("changeOrdersReport", () => {
  it("exports the list as shown: exact amounts, an unknown one empty with why, never 0, and no date", () => {
    const { entries } = gather([row("7", orders(order("Tillæg 1 Ekstra dør", "34000.5", "0"), order("Tilvalg 2", "ERR", null)))]);
    const report = changeOrdersReport(da, "da", entries, ["Kun de viste."]);
    const table = report.tables[0];
    expect(table?.sheet).toBe("Tillæg");
    expect(table?.header).toEqual([
      "Nr.",
      "Projekt",
      "Tillæg",
      "Celle",
      "Beløb",
      "Note",
      "Underskrevet",
      "Faktureret",
      "Indt. til dato",
      "Dato",
    ]);
    expect(table?.rows[0]?.cells).toEqual([
      { kind: "text", text: "7" },
      { kind: "text", text: "Eksempelvej 7" },
      { kind: "text", text: "Tillæg 1 Ekstra dør" },
      { kind: "text", text: "B5" },
      { kind: "amount", amount: "34000.5" },
      null,
      { kind: "text", text: "Ikke markeret" },
      { kind: "text", text: "Nej" },
      { kind: "amount", amount: "0" },
      { kind: "text", text: "Ingen dato i arket" },
    ]);
    expect(table?.rows[1]?.cells[4]).toBeNull();
    expect(table?.rows[1]?.cells[5]).toEqual({ kind: "text", text: "Cellen i arket er ikke et tal" });
    expect(table?.rows[1]?.cells[8]).toBeNull();
    const csv = reportCsv(report, "da");
    expect(csv).toContain(";34000,5;");
    expect(csv).toContain('"Kun de viste."');
  });
});

// The review of #56: what the totals and the list say where the sheets don't say enough.
describe("the review of #56", () => {
  const known = (amount: string) => ({ state: "known", amount });
  it("1. a sheet whose lines don't add up to Indtægter i alt leaves the totals unknown, and is said", () => {
    const register = gather([
      row("1", read({ items: [order("Tillæg 1", "10", "0"), order("Tillæg i alt", "30", "0")], reconciliation: "mismatch" })),
    ]);
    expect(register.unreconciled.map((u) => [u.row.number, u.why])).toEqual([["1", "mismatch"]]);
    expect(totals(register).notInvoiced).toEqual({ count: 2, amount: { state: "unknown", why: "sheets-unreconciled" } });
    const empty = gather([row("2", read({ reconciliation: "mismatch" }))]);
    expect(empty.none).toEqual([]);
  });

  it("2. a file that couldn't be read leaves the totals unknown; one that isn't a Budgetark doesn't", () => {
    const rows = [row("1", orders(order("B", "5", "0"))), row("2", null, false)];
    expect(totals(gather(rows, [{ code: "unreadable" }])).notInvoiced.amount).toEqual({ state: "unknown", why: "files-unread" });
    expect(totals(gather(rows, [{ code: "duplicate-number" }])).notInvoiced.amount).toEqual({ state: "unknown", why: "files-unread" });
    expect(totals(gather(rows, [{ code: "not-a-budgetark" }])).notInvoiced.amount).toEqual(known("5"));
    expect(gather(rows, [{ code: "took-too-long" }, { code: "not-a-budgetark" }]).filesUnread).toBe(1);
  });

  it("3. a change order without the unsigned mark is shown as not marked, never as signed", () => {
    const { entries } = gather([
      row("1", orders(order("Tillæg 1 afventer underskrift", "5", "0"), order("Tillæg 2 (ikke underskrevet)", "5", "0", false))),
    ]);
    const byLabel = (l: string) => entries.find((e) => e.order.label.startsWith(l)) as Entry;
    expect(signedText(da, byLabel("Tillæg 1"))).toBe("Ikke markeret");
    expect(signedText(en, byLabel("Tillæg 1"))).toBe("Not marked");
    expect(signedText(da, byLabel("Tillæg 2"))).toBe("Nej");
    expect(changeOrdersReport(da, "da", entries, []).tables[0]?.rows.map((r) => r.cells[6])).toEqual([
      { kind: "text", text: "Nej" },
      { kind: "text", text: "Ikke markeret" },
    ]);
  });

  it("5. an amount of 0 is nothing to invoice, not something not invoiced", () => {
    expect(invoicedOf(order("Tillæg 1", "0", "0"))).toEqual({ state: "nothing" });
    expect(invoicedOf(order("Tillæg 1", "0", null))).toEqual({ state: "nothing" });
    const register = gather([row("1", orders(order("Tillæg 1", "0", "0"), order("Tillæg 2", "5", "0")))]);
    expect(register.entries.filter((e) => inFilter("not-invoiced", e)).map((e) => e.order.label)).toEqual(["Tillæg 2"]);
    expect(totals(register).notInvoiced).toEqual({ count: 1, amount: known("5") });
    expect(invoicedText(da, "da", register.entries.find((e) => e.order.label === "Tillæg 1") as Entry)).toBe("Intet at fakturere");
  });

  it("6. a blank amount says so in its own words, never that the sheet must be fixed", () => {
    expect(totals(gather([row("1", orders(order("A (ikke underskrevet)", null, "0", false)))])).unsigned.amount).toEqual({
      state: "unknown",
      why: "amount-blank",
    });
    expect(totals(gather([row("1", orders(order("A (ikke underskrevet)", "ERR", "0", false)))])).unsigned.amount).toEqual({
      state: "unknown",
      why: "amount-unreadable",
    });
    expect(invoicedOf(order("Tillæg 1", null, "5"))).toEqual({ state: "unknown", why: "amount-blank" });
    expect(da.changeOrders.totalWhy["amount-blank"]).not.toContain("rettes");
  });

  it("7. the page says there are none only where every sheet was read in full", () => {
    expect(readInFull(gather([row("1", orders())]))).toBe(true);
    expect(readInFull(gather([row("1", read({ rowsUnread: true }))]))).toBe(false);
    expect(readInFull(gather([row("1", undefined)]))).toBe(false);
    expect(readInFull(gather([row("1", orders())], [{ code: "unreadable" }]))).toBe(false);
    expect(readInFull(gather([row("1", orders())], [{ code: "not-a-budgetark" }]))).toBe(true);
  });
});

// The second review of #56: a sheet that couldn't be checked against Indtægter i alt is never taken as adding up.
describe("the second review of #56", () => {
  it("1. a sheet that can't be checked leaves the totals unknown, saying the sheet can't be reconciled", () => {
    for (const why of ["total-blank", "cell-unreadable", "ambiguous-total"] as const) {
      const register = gather([row("1", read({ items: [order("B", "5", "0")], reconciliation: why }))]);
      expect(register.unreconciled.map((u) => [u.row.number, u.why])).toEqual([["1", why]]);
      expect(totals(register).notInvoiced.amount).toEqual({ state: "unknown", why: "sheets-unchecked" });
      expect(readInFull(register)).toBe(false);
      expect(register.none).toEqual([]);
    }
    expect(da.changeOrders.totalWhy["sheets-unchecked"]).toMatch(/^Et ark kan ikke afstemmes/);
    expect(da.changeOrders.unchecked["total-blank"]).toContain("Arket kan ikke afstemmes:");
  });

  it("1. a Plan that doesn't say whether it reconciles counts as not checked, never as adding up", () => {
    const register = gather([row("1", { items: [order("B", "5", "0")], more: 0, rowsUnread: false })]);
    expect(register.unreconciled.map((u) => [u.row.number, u.why])).toEqual([["1", "not-checked"]]);
    expect(totals(register).notInvoiced.amount).toEqual({ state: "unknown", why: "sheets-unchecked" });
  });

  it("1. only a reconciled sheet's totals are known", () => {
    expect(totals(gather([row("1", orders(order("B", "5", "0")))])).notInvoiced.amount).toEqual({ state: "known", amount: "5" });
  });
});

describe("the numbers a Budgetark has given its change orders", () => {
  it("are read where the label says nr., with their zeros, so a new one goes on from them", () => {
    const labels = ["Tillægsaftale nr. 1 Ekstra gelænder", "Aftaleseddel nr. 02 Flytning af nedløb", "Tilvalg 3 Lys", "Nr.4", "Pr. 1. maj"];
    expect(sheetNumbers(labels)).toEqual(["1", "02", "4"]);
    expect(nextNumber(sheetNumbers(labels.slice(0, 2)))).toBe("03");
  });
});
