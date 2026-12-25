import { describe, expect, it } from "vitest";
import type { EconomicRef, Figure, PaymentItem, PaymentPlan, ProjectRow, SheetValue } from "./ipc.ts";
import {
  byKind,
  differenceToOre,
  type EconomicInvoiced,
  economicInvoiced,
  nextInstalment,
  paymentStatus,
  plansAgree,
  reconcileInvoiced,
  type SheetInvoiced,
  sheetInvoiced,
  statedMismatches,
  toOreText,
} from "./payment-plan.ts";

// Invented rows and amounts only.
const v = (amount: string): SheetValue => ({ state: "amount", amount });
const blank: SheetValue = { state: "blank" };
const item = (label: string, excl: SheetValue, invoiced = false, kind: PaymentItem["kind"] = "milestone"): PaymentItem => ({
  kind,
  label,
  cell: "A1",
  inclVat: blank,
  exclVat: excl,
  invoice: invoiced ? { date: "2026-03-02", number: "1043", amount: excl } : null,
});
const plan = (items: PaymentItem[], extra: Partial<PaymentPlan> = {}): PaymentPlan => ({
  sheet: "Faktureringsskema",
  problem: null,
  contract: null,
  items,
  moreItems: 0,
  total: blank,
  invoiced: blank,
  notInvoiced: blank,
  invoicedWithoutAmount: 0,
  stated: { total: null, invoiced: null, notInvoiced: null },
  notes: [],
  moreNotes: 0,
  withheld: 0,
  leftOut: false,
  ...extra,
});

describe("paymentStatus", () => {
  it("is invoiced where the sheet gives an invoice, nothing to invoice at 0, otherwise not invoiced", () => {
    expect(paymentStatus(item("a", v("100000"), true))).toBe("invoiced");
    expect(paymentStatus(item("b", v("0")))).toBe("nothing");
    expect(paymentStatus(item("c", v("0.00")))).toBe("nothing");
    expect(paymentStatus(item("d", v("200000")))).toBe("not-invoiced");
    expect(paymentStatus(item("e", blank))).toBe("not-invoiced");
    expect(paymentStatus(item("f", { state: "error" }))).toBe("not-invoiced");
  });
});

describe("nextInstalment", () => {
  it("is the first milestone not invoiced with an amount other than 0", () => {
    const p = plan([
      item("Betaling ved underskrift", v("100000"), true),
      item("Betaling ved byggetilladelse", v("0")),
      item("Betaling ved levering", blank),
      item("Tillægsaftale nr. 1", v("10000"), false, "change-order"),
      item("Betaling efter montage", v("150000")),
      item("Betaling ved aflevering", v("50000")),
    ]);
    expect(nextInstalment(p)?.label).toBe("Betaling efter montage");
  });

  it("never picks a deduction (a negative instalment)", () => {
    expect(nextInstalment(plan([item("Fradrag ved underskrift", v("-10000")), item("Betaling ved aflevering", v("50000"))]))?.label).toBe(
      "Betaling ved aflevering",
    );
    expect(nextInstalment(plan([item("a", v("-0.01"))]))).toBeNull();
  });

  it("counts one whose amount can't be read, and is null when every instalment is invoiced", () => {
    expect(nextInstalment(plan([item("a", v("1"), true), item("b", { state: "error" }), item("c", v("5"))]))?.label).toBe("b");
    expect(nextInstalment(plan([item("a", v("1"), true), item("b", v("0")), item("c", v("10"), false, "change-order")]))).toBeNull();
  });
});

// DESK-075: the sheet's invoiced against e-conomic's. Invented amounts only.
const card = (amount: string): Figure => ({ state: "known", amount, source: "economic" });
const paired: EconomicRef = {
  connectionId: "c1",
  connectionName: "Eksempel Altaner A/S",
  sourceProjectId: "36",
  number: "36",
  name: "Strandvejen 12",
  closed: false,
  byNumber: true,
};
const projectRow = (invoiced: Figure, economic: EconomicRef | null = paired): ProjectRow =>
  ({ key: "plan:036", number: "036", name: "Strandvejen 12", plan: null, economic, invoiced }) as unknown as ProjectRow;
const READ_AT = "2026-12-15T10:56:00Z";
const CARD_AT = "2026-12-15T10:50:00Z";
const online = { live: null, readAt: CARD_AT, invoicesReadable: true };
const read = (netInvoiced: string | null, currency = "DKK", retrievedAt = READ_AT) => ({ netInvoiced, currency, retrievedAt });
const known = (amount: string, from: "invoices" | "card" = "card"): EconomicInvoiced =>
  from === "card"
    ? { state: "known", amount, from, readAt: CARD_AT, invoicesReadable: true, newerThanRead: null }
    : { state: "known", amount, from, readAt: READ_AT };

describe("economicInvoiced", () => {
  it("is the last read of the invoices where it gave them, with when it was read", () => {
    expect(economicInvoiced(projectRow(card("1200000")), read("1046000"), online)).toEqual(known("1046000", "invoices"));
    // Read at the same moment as the list: still the read's.
    expect(economicInvoiced(projectRow(card("1200000")), read("1046000", "DKK", CARD_AT), online)).toMatchObject({ from: "invoices" });
  });

  it("is otherwise the project card's, with when the list was read and whether the invoices can be read", () => {
    expect(economicInvoiced(projectRow(card("1200000")), null, online)).toEqual(known("1200000"));
    // A read that gave the costs but not the invoicing.
    expect(economicInvoiced(projectRow(card("1200000")), read(null), online)).toEqual(known("1200000"));
    expect(economicInvoiced(projectRow(card("1200000")), null, { ...online, invoicesReadable: false })).toMatchObject({
      from: "card",
      invoicesReadable: false,
    });
  });

  it("never sets a read of the invoices older than the card's beside the sheet: the card's, saying it is newer", () => {
    // Read at 10:00 (1.000.000, as the sheet), the list read again at 11:00 after an invoice of 60.000 was booked.
    const at10 = "2026-12-15T10:00:00Z";
    const at11 = { ...online, readAt: "2026-12-15T11:00:00Z" };
    const got = economicInvoiced(projectRow(card("1060000")), read("1000000", "DKK", at10), at11);
    expect(got).toEqual({
      state: "known",
      amount: "1060000",
      from: "card",
      readAt: "2026-12-15T11:00:00Z",
      invoicesReadable: true,
      newerThanRead: at10,
    });
    // So the sheet's 1.000.000 is not "the same": the card says 60.000 more.
    expect(reconcileInvoiced({ state: "known", amount: "1000000" }, got)).toMatchObject({
      outcome: "economic-higher",
      difference: "-60000",
    });
    // Read and card at the same moment: the read stays (only a card read strictly later makes it out of date).
    expect(economicInvoiced(projectRow(card("1060000")), read("1000000", "DKK", at10), { ...online, readAt: at10 })).toMatchObject({
      from: "invoices",
      readAt: at10,
    });
    // Where the card has no figure, the read is the only one, and is used with its own time.
    expect(economicInvoiced(projectRow({ state: "missing", reason: "not-provided" }), read("1000000", "DKK", at10), at11)).toMatchObject({
      from: "invoices",
      readAt: at10,
    });
  });

  it("says why there is none: not connected, can't be read, not paired, not read, nothing recorded, another currency", () => {
    const missing = (why: string) => ({ state: "missing", why });
    expect(economicInvoiced(projectRow(card("1")), null, { ...online, live: "not-configured" })).toEqual(missing("not-connected"));
    for (const live of ["invalid-config", "token-readable-by-others", "pairings-unreadable", "unreadable"] as const) {
      expect(economicInvoiced(projectRow(card("1")), read("1"), { ...online, live })).toEqual(missing("unreadable"));
    }
    expect(economicInvoiced(projectRow({ state: "known", amount: "1046000", source: "budgetark" }, null), null, online)).toEqual(
      missing("not-paired"),
    );
    // A paired project whose e-conomic wasn't read comes without its pairing, its figures not read.
    expect(economicInvoiced(projectRow({ state: "missing", reason: "not-read" }, null), null, online)).toEqual(missing("not-read"));
    expect(economicInvoiced(projectRow({ state: "missing", reason: "not-read" }), null, online)).toEqual(missing("not-read"));
    expect(economicInvoiced(projectRow({ state: "missing", reason: "not-provided" }), null, online)).toEqual(missing("not-provided"));
    expect(economicInvoiced(projectRow({ state: "missing", reason: "currency-mismatch" }), null, online)).toEqual(missing("currency"));
    expect(economicInvoiced(projectRow(card("1200000")), read("1046000", "EUR"), online)).toEqual(missing("currency"));
  });

  it("never uses a card figure that isn't e-conomic's, or whose read time isn't known", () => {
    expect(economicInvoiced(projectRow({ state: "known", amount: "5", source: "budgetark" }), null, online)).toEqual({
      state: "missing",
      why: "not-read",
    });
    expect(economicInvoiced(projectRow(card("5")), null, { ...online, readAt: null })).toEqual({ state: "missing", why: "not-read" });
  });
});

describe("toOreText", () => {
  it("rounds to the øre, half away from zero, as shown and compared", () => {
    expect(toOreText("100000.004")).toBe("100000");
    expect(toOreText("100.005")).toBe("100.01");
    expect(toOreText("-100.005")).toBe("-100.01");
    expect(toOreText("-0.004")).toBe("0");
    expect(toOreText("12.5")).toBe("12.5");
    expect(toOreText("1e5")).toBeNull();
  });
});

describe("sheetInvoiced", () => {
  it("is the invoiced rows' amounts added up, and nothing invoiced is 0", () => {
    expect(sheetInvoiced(plan([], { invoiced: v("1046000") }))).toEqual({ state: "known", amount: "1046000" });
    expect(sheetInvoiced(plan([], { invoiced: blank }))).toEqual({ state: "known", amount: "0" });
  });

  it("isn't known where its total isn't a figure, invoiced rows have no amount, or the sheet can't be read", () => {
    const unknown = (why: string) => ({ state: "missing", why });
    expect(sheetInvoiced(plan([], { invoiced: { state: "error" } }))).toEqual(unknown("sheet-unreadable"));
    expect(sheetInvoiced(plan([], { invoiced: { state: "too-large" } }))).toEqual(unknown("sheet-unreadable"));
    expect(sheetInvoiced(plan([], { invoiced: v("100"), invoicedWithoutAmount: 1 }))).toEqual(unknown("sheet-incomplete"));
    expect(sheetInvoiced(plan([], { invoiced: blank, invoicedWithoutAmount: 2 }))).toEqual(unknown("sheet-incomplete"));
    expect(sheetInvoiced(plan([], { invoiced: v("100"), problem: { code: "no-header", params: {} } }))).toEqual(
      unknown("sheet-unreadable"),
    );
  });
});

describe("reconcileInvoiced", () => {
  const sheet = (amount: string): SheetInvoiced => ({ state: "known", amount });

  it("is the same where they agree", () => {
    expect(reconcileInvoiced(sheet("1046000"), known("1046000"))).toMatchObject({ outcome: "same", difference: "0" });
    expect(reconcileInvoiced(sheet("1046000.00"), known("1046000"))).toMatchObject({ outcome: "same", difference: "0" });
  });

  it("says the sheet is higher, and by how much", () => {
    expect(reconcileInvoiced(sheet("1200000"), known("1075000"))).toMatchObject({ outcome: "sheet-higher", difference: "125000" });
  });

  it("says e-conomic is higher, and by how much (the sheet less e-conomic, negative)", () => {
    expect(reconcileInvoiced(sheet("1046000"), known("1200000", "invoices"))).toMatchObject({
      outcome: "economic-higher",
      difference: "-154000",
    });
  });

  it("compares each to the øre as shown, half an øre away from zero", () => {
    expect(reconcileInvoiced(sheet("100.004"), known("100"))).toMatchObject({ outcome: "same", difference: "0" });
    expect(reconcileInvoiced(sheet("100.005"), known("100"))).toMatchObject({ outcome: "sheet-higher", difference: "0.01" });
    expect(reconcileInvoiced(sheet("100"), known("100.005"))).toMatchObject({ outcome: "economic-higher", difference: "-0.01" });
    expect(reconcileInvoiced(sheet("-100.005"), known("-100.01"))).toMatchObject({ outcome: "same", difference: "0" });
    expect(reconcileInvoiced(sheet("0.004"), known("-0.004"))).toMatchObject({ outcome: "same", difference: "0" });
  });

  it("works with credit notes: a negative net on either side", () => {
    // More credited than invoiced in e-conomic; nothing invoiced on the sheet.
    expect(reconcileInvoiced(sheet("0"), known("-5000", "invoices"))).toMatchObject({ outcome: "sheet-higher", difference: "5000" });
    expect(reconcileInvoiced(sheet("-2500.5"), known("-2500.50"))).toMatchObject({ outcome: "same", difference: "0" });
    expect(reconcileInvoiced(sheet("-10000"), known("2500"))).toMatchObject({ outcome: "economic-higher", difference: "-12500" });
  });

  it("isn't compared where either isn't known, never as 0, e-conomic's reason first", () => {
    const missingE: EconomicInvoiced = { state: "missing", why: "not-paired" };
    const missingS: SheetInvoiced = { state: "missing", why: "sheet-unreadable" };
    expect(reconcileInvoiced(sheet("1046000"), missingE)).toEqual({
      sheet: sheet("1046000"),
      economic: missingE,
      outcome: "not-compared",
      why: ["not-paired"],
    });
    expect(reconcileInvoiced(missingS, known("1"))).toMatchObject({ outcome: "not-compared", why: ["sheet-unreadable"] });
    expect(reconcileInvoiced(missingS, { state: "missing", why: "not-read" })).toMatchObject({
      outcome: "not-compared",
      why: ["not-read", "sheet-unreadable"],
    });
    expect(reconcileInvoiced(sheet("1"), { state: "missing", why: "currency" })).not.toHaveProperty("difference");
  });

  it("isn't compared where an amount isn't an exact decimal", () => {
    expect(reconcileInvoiced(sheet("1e5"), known("100000"))).toMatchObject({ outcome: "not-compared" });
  });
});

describe("statedMismatches", () => {
  it("names a stated total that differs from the rows' sum, and nothing where they agree", () => {
    const p = plan([], {
      total: v("512500"),
      invoiced: v("110000"),
      stated: { total: v("512500"), invoiced: v("100000"), notInvoiced: null },
    });
    expect(statedMismatches(p)).toEqual([{ which: "invoiced", stated: "100000", sum: "110000" }]);
    expect(statedMismatches(plan([], { total: v("5"), stated: { total: v("5.001"), invoiced: null, notInvoiced: null } }))).toEqual([]);
  });

  it("never sets the instalments' subtotal against the rows' total, but compares a grand total that leaves change orders out", () => {
    const items = [item("a", v("100000")), item("b", v("400000")), item("t", v("12500"), false, "change-order")];
    const at = (total: string, totalRow: number) => ({
      total: v("512500"),
      firstChangeOrderRow: 16,
      stated: { total: v(total), totalRow, invoiced: null, notInvoiced: null },
    });
    // The sheet's total is the instalments' 500.000, on a row above the change orders: no note.
    expect(statedMismatches(plan(items, at("500000", 15)))).toEqual([]);
    // Under the change orders, the same 500.000 is a grand total that leaves them out: the sheet's error, said.
    expect(statedMismatches(plan(items, at("500000", 20)))).toEqual([{ which: "total", stated: "500000", sum: "512500" }]);
    // However many rows past those the Plan names, and whatever a row holds, the comparison is made.
    const many = { ...at("499000", 20), moreItems: 3 };
    expect(statedMismatches(plan([...items, item("x", { state: "error" })], many))).toEqual([
      { which: "total", stated: "499000", sum: "512500" },
    ]);
    // Without change orders there is no subtotal to tell apart.
    expect(
      statedMismatches(
        plan(items.slice(0, 2), { total: v("512500"), stated: { total: v("500000"), totalRow: 15, invoiced: null, notInvoiced: null } }),
      ),
    ).toEqual([{ which: "total", stated: "500000", sum: "512500" }]);
  });

  it("compares nothing it can't read", () => {
    const p = plan([], { total: { state: "error" }, stated: { total: v("1"), invoiced: { state: "error" }, notInvoiced: null } });
    expect(statedMismatches(p)).toEqual([]);
  });
});

describe("byKind and differenceToOre", () => {
  it("splits the rows by kind in the sheet's order", () => {
    const p = plan([item("a", v("1")), item("t", v("2"), false, "change-order"), item("b", v("3"))]);
    const { milestones, changeOrders } = byKind(p);
    expect(milestones.map((i) => i.label)).toEqual(["a", "b"]);
    expect(changeOrders.map((i) => i.label)).toEqual(["t"]);
  });

  it("works to the øre without floats", () => {
    expect(differenceToOre("0.3", "0.1")).toBe("0.2");
    expect(differenceToOre("100000000000000000.005", "0")).toBe("100000000000000000.01");
    expect(differenceToOre("x", "1")).toBeNull();
  });
});

describe("plansAgree", () => {
  const omnie = { planned: "1884000", invoiced: "1700000" };
  const sheet = (total: SheetValue, invoiced: SheetValue, extra: Partial<PaymentPlan> = {}) => plan([], { total, invoiced, ...extra });

  it("agrees where what is agreed and what is invoiced are the same to the øre", () => {
    expect(plansAgree(sheet(v("1884000.00"), v("1700000.004")), omnie)).toBe(true);
    expect(plansAgree(sheet(v("1884000"), { state: "blank" }), { ...omnie, invoiced: "0" })).toBe(true);
  });

  it("disagrees on either, and on what can't be read or isn't filled in", () => {
    expect(plansAgree(sheet(v("1840000"), v("1700000")), omnie)).toBe(false);
    expect(plansAgree(sheet(v("1884000"), v("1700000.01")), omnie)).toBe(false);
    expect(plansAgree(sheet(v("1884000"), { state: "blank" }), omnie)).toBe(false);
    expect(plansAgree(sheet({ state: "error" }, v("1700000")), omnie)).toBe(false);
    expect(plansAgree(sheet(v("1884000"), v("1700000"), { invoicedWithoutAmount: 1 }), omnie)).toBe(false);
  });
});
