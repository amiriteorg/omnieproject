import { describe, expect, it } from "vitest";
import type { Offer, OfferLine, SheetValue } from "./ipc.ts";
import { includedLines, linesDiffer, percentOf, unincludedLines, validUntil } from "./offer.ts";

const v = (amount: string): SheetValue => ({ state: "amount", amount });
const line = (label: string, kind: OfferLine["kind"], quantity: SheetValue, total: string): OfferLine => ({
  kind,
  label,
  detail: null,
  cell: "A1",
  quantity,
  unit: v(total),
  total: v(total),
});

const offer = (over: Partial<Offer> = {}): Offer => ({
  sheet: "Tilbud",
  problem: null,
  number: "042-2026",
  date: "2026-12-06",
  validDays: 60,
  exclVat: v("100000"),
  vat: v("25000"),
  inclVat: v("125000"),
  lines: [
    line("Type A", "item", v("1"), "70000"),
    line("Type B", "item", v("0"), "0"),
    line("Type C", "item", { state: "error" }, "0"),
    line("Byggeplads", "shared", v("1"), "55000"),
  ],
  moreLines: 0,
  linesTotal: v("125000"),
  schedule: [],
  options: [],
  moreOptions: 0,
  terms: [],
  moreTerms: 0,
  calculation: null,
  withheld: 0,
  leftOut: false,
  also: [],
  ...over,
});

describe("the offer on a project's page", () => {
  it("shows the lines included, and keeps those at quantity 0 apart; an unreadable quantity is shown", () => {
    expect(includedLines(offer()).map((l) => l.label)).toEqual(["Type A", "Type C", "Byggeplads"]);
    expect(unincludedLines(offer()).map((l) => l.label)).toEqual(["Type B"]);
  });

  it("says where the lines don't add up to the offer's total, and only where both are known", () => {
    expect(linesDiffer(offer())).toBeNull();
    expect(linesDiffer(offer({ linesTotal: v("124999.99") }))).toEqual({ lines: "124999.99", offer: "125000" });
    expect(linesDiffer(offer({ linesTotal: { state: "error" } }))).toBeNull();
    expect(linesDiffer(offer({ inclVat: { state: "blank" } }))).toBeNull();
  });

  it("reads the margin as a percentage exactly", () => {
    expect(percentOf(v("0.375"))).toBe("37.5");
    expect(percentOf(v("0.173913"))).toBe("17.3913");
    expect(percentOf({ state: "blank" })).toBeNull();
  });

  it("works out the last day the offer holds", () => {
    expect(validUntil(offer())).toBe("2027-02-04");
    expect(validUntil(offer({ validDays: null }))).toBeNull();
    expect(validUntil(offer({ date: null }))).toBeNull();
    expect(validUntil(offer({ date: "6/12" }))).toBeNull();
  });
});
