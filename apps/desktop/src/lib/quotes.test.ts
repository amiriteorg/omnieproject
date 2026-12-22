import { newQuote, type Quote } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { figuresOf, inStage, monthsOf, movedTo, quotesReport, reasonsOf, saleOf, sourcesOf, underWay, yearFrom } from "./quotes.ts";
import type { QuoteRow, RecordHead } from "./records.ts";

const TODAY = "2026-12-22";
let n = 0;
/** A calculation's row: its title is its name in these tests. */
function row(
  title: string,
  quote: Partial<Quote> | null,
  over: Partial<RecordHead> & { price?: string | null; currency?: string } = {},
): QuoteRow {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const { price = "100000", currency = "DKK", ...head } = over;
  return {
    head: {
      kind: "calculation",
      id,
      project: null,
      title,
      version: 1,
      state: "draft",
      createdAt: "2026-12-01T09:00:00.000Z",
      createdBy: "a",
      updatedAt: "2026-12-01T09:00:00.000Z",
      updatedBy: "a",
      approvedAt: null,
      approvedBy: null,
      approvedRole: null,
      approvedNote: null,
      ...head,
    },
    price,
    currency,
    quote: quote ? { id: `q${n}`, version: 1, body: { ...newQuote(id), ...quote } } : null,
    customer: null,
    number: null,
  };
}
const sale = (...a: Parameters<typeof row>) => saleOf(row(...a), TODAY);
const sent = (on: string, version = 1) => ({ sent: { on, version } });

describe("a quote as the board has it", () => {
  it("is in progress until something is said of it", () =>
    expect(sale("a", null)).toMatchObject({ stage: "draft", kept: null, due: false }));
  it("says when to follow it up, and that it was changed since it was sent", () => {
    expect(sale("a", { ...sent("2026-12-01"), followUp: TODAY })).toMatchObject({ stage: "sent", due: true, changed: false });
    expect(sale("a", { ...sent("2026-12-01"), followUp: "2026-12-23" }, { version: 2 })).toMatchObject({ due: false, changed: true });
  });
  it("is won by the customer's word, and waits for approval until the calculation is approved", () => {
    const won = { ...sent("2026-12-01"), decided: { outcome: "won", on: "2026-12-10" } as const };
    expect(sale("a", won)).toMatchObject({ stage: "won", toApprove: true, decidedOn: "2026-12-10" });
    expect(sale("a", won, { state: "approved", approvedAt: "2026-12-12T09:00:00.000Z" })).toMatchObject({
      toApprove: false,
      decidedOn: "2026-12-10",
    });
    expect(sale("a", null, { state: "approved", approvedAt: "2026-12-12T09:00:00.000Z" })).toMatchObject({
      stage: "won",
      decidedOn: "2026-12-12",
    });
  });
  it("one this version can't read is shown and never counted as anything it isn't", () => {
    const r = row("a", {});
    const read = saleOf({ ...r, quote: { id: "q", version: 3, body: { format: 9 } } }, TODAY);
    expect(read).toMatchObject({ unread: true, stage: "draft", kept: { id: "q", version: 3 } });
  });
  it("in another currency has a price and adds to no sum", () => {
    const s = sale("a", sent("2026-12-01"), { currency: "EUR", price: "5000" });
    expect(s).toMatchObject({ value: null, price: { amount: "5000", currency: "EUR" } });
    expect(figuresOf([s], TODAY).out).toMatchObject({ count: 1 });
    expect(figuresOf([s], TODAY).out.value.toFixed()).toBe("0");
  });
});

describe("moving a quote", () => {
  it("sends it today, at the version it has, to follow up in two weeks", () => {
    expect(movedTo(sale("a", null, { version: 4 }), "sent", TODAY)).toMatchObject({
      sent: { on: TODAY, version: 4 },
      followUp: "2027-01-05",
      decided: null,
    });
  });
  it("back from decided, it was sent when it was sent", () => {
    const lost = sale("a", { ...sent("2026-12-01"), source: "known", decided: { outcome: "lost", on: "2026-12-20", reason: "price" } });
    expect(movedTo(lost, "sent", TODAY)).toMatchObject({ sent: { on: "2026-12-01" }, decided: null, source: "known" });
  });
  it("decided, it is no longer to follow up, and a loss asks why", () => {
    const s = sale("a", { ...sent("2026-12-01"), followUp: "2026-12-30" });
    expect(movedTo(s, "won", TODAY)).toMatchObject({ followUp: null, decided: { outcome: "won", on: TODAY } });
    expect(movedTo(s, "lost", TODAY)).toMatchObject({ followUp: null, decided: { outcome: "lost", on: TODAY, reason: null } });
  });
});

describe("what is under way", () => {
  it("counts the drafts and adds up those priced in kroner, never one that is out, won or lost", () => {
    const got = underWay([
      sale("a", null, { price: "100000.50" }),
      sale("b", null, { price: null }),
      sale("c", null, { price: "900", currency: "EUR" }),
      sale("d", sent("2026-12-01")),
      sale("e", { decided: { outcome: "lost", on: "2026-12-10", reason: null } }),
      sale("f", null, { state: "approved", approvedAt: "2026-12-12T09:00:00.000Z" }),
    ]);
    expect([got.count, got.value.toFixed()]).toEqual([3, "100000.5"]);
  });
});

describe("the figures and charts", () => {
  const lost = (title: string, on: string, reason: "price" | "time" | "replaced" | null, price: string, source: Quote["source"] = null) =>
    sale(title, { source, decided: { outcome: "lost", on, reason } }, { price });
  const won = (title: string, on: string, price: string, source: Quote["source"] = null) =>
    sale(title, { source, decided: { outcome: "won", on } }, { price });
  const all = [
    won("w1", "2026-12-01", "300000", "known"),
    won("w2", "2026-02-28", "100000", "tender"),
    lost("l1", "2026-12-31", "price", "999999"), // not yet: no day ahead counts
    lost("l2", "2026-11-30", "price", "50000", "tender"),
    lost("l3", "2026-11-02", "time", "80000", "tender"),
    lost("l4", "2026-11-03", "replaced", "70000", "known"),
    lost("l5", "2026-10-31", null, "90000"),
    won("old", "2025-12-31", "900000"),
  ];

  it("reads the twelve months that end with this one", () => {
    expect(yearFrom(TODAY)).toBe("2026-01-01");
    expect(yearFrom("2026-03-05")).toBe("2025-04-01");
    const f = figuresOf(all, TODAY);
    expect([f.won.count, f.lost.count, f.won.value.toFixed(), f.lost.value.toFixed()]).toEqual([2, 3, "400000", "220000"]);
  });
  it("the months add up to the year's figures", () => {
    const months = monthsOf(all, TODAY);
    expect(months.map((m) => m.month)).toHaveLength(12);
    expect(months.filter((m) => m.wonCount + m.lostCount > 0).map((m) => [m.month, m.won.toFixed(), m.lost.toFixed()])).toEqual([
      ["2026-02", "100000", "0"],
      ["2026-10", "0", "90000"],
      ["2026-11", "0", "130000"],
      ["2026-12", "300000", "0"],
    ]);
  });
  it("why quotes were lost, the dearest first and the unsaid last, and one replaced isn't lost", () => {
    expect(reasonsOf(all, TODAY).map((r) => [r.reason, r.count, r.value.toFixed()])).toEqual([
      ["time", 1, "80000"],
      ["price", 1, "50000"],
      [null, 1, "90000"],
    ]);
  });
  it("where they come from, with how many were won", () => {
    expect(sourcesOf(all, TODAY).map((s) => [s.source, s.won, s.lost])).toEqual([
      ["known", 1, 0],
      ["tender", 1, 2],
      [null, 0, 1],
    ]);
  });
  it("those to follow up first come first; won ones still to approve before the rest", () => {
    const open = [
      sale("later", { ...sent("2026-12-01"), followUp: "2026-12-30" }),
      sale("no day", sent("2026-12-01")),
      sale("now", { ...sent("2026-12-01"), followUp: TODAY }),
    ];
    expect(inStage(open, "sent").map((s) => s.head.title)).toEqual(["now", "later", "no day"]);
    const approved = sale("sold", null, { state: "approved", approvedAt: "2026-12-20T09:00:00.000Z" });
    expect(inStage([approved, won("yes", "2026-12-01", "1")], "won").map((s) => s.head.title)).toEqual(["yes", "sold"]);
  });
  it("exports every quote, with a total only where there is one currency", () => {
    const report = quotesReport(desktopUi("da").quotes, all);
    expect(report.tables[0]?.rows).toHaveLength(all.length);
    expect(report.tables[0]?.reads?.total?.columns).toEqual([4]);
    expect(report.tables[0]?.header[1]).toBe("Tilbud nr.");
    const mixed = quotesReport(desktopUi("da").quotes, [...all, sale("e", null, { currency: "EUR" })]);
    expect(mixed.tables[0]?.reads?.total).toBeUndefined();
    expect(JSON.stringify(mixed)).toContain("EUR");
  });
});
