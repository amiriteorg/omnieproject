import { parseDecimal } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { demoRecords } from "./demo/records.ts";
import { readSubcontracts, type Totals, totals } from "./subcontracts.ts";
import { kroner, subcontractsSays } from "./subcontracts-says.ts";

// Underentreprenører's sentence (place 6), on the demo's invented firms on the checks' fixed day (Tuesday 15 December
// 2026), and on figures made to reach each of its forms.

const AT = new Date("2026-12-15T09:00:00Z");
const TODAY = "2026-12-15";
const da = desktopUi("da");
const en = desktopUi("en");
const spaced = (text: string) => text.replace(/[  ]/g, " ");

async function firms() {
  const read = await readSubcontracts(
    demoRecords(() => AT),
    TODAY,
  );
  if (read.state !== "ready") throw new Error("expected ready");
  return read.firms;
}

const zero = parseDecimal("0");
const sums = (waiting: string, waitingCount: number, overdue: number): Totals => ({
  waiting: parseDecimal(waiting),
  waitingCount,
  beyond: zero,
  beyondCount: 0,
  held: zero,
  heldCount: 0,
  retained: zero,
  approved: zero,
  overdue,
});

describe("what Underentreprenører says", () => {
  it("says, for every firm, how many invoices wait, their sum to the øre and how many are overdue, as the key figures do", async () => {
    const rows = await firms();
    const all = totals(rows, TODAY);
    expect(spaced(subcontractsSays(da, "da", all, rows.length))).toBe(
      "6 firmaer: 5 fakturaer for 336.000,00 kr. venter på en beslutning, 1 af dem forfalden",
    );
    expect(spaced(subcontractsSays(en, "en", all, rows.length))).toBe(
      "6 firms: 5 invoices for DKK 336,000.00 waiting for a decision, 1 of them overdue",
    );
  });

  it("says a chosen firm's own, by its name", async () => {
    const rows = await firms();
    const says = (name: string) => {
      const row = rows.filter((r) => r.firm.body.name === name);
      return spaced(subcontractsSays(da, "da", totals(row, TODAY), 1, name));
    };
    expect(says("Nordlys Altanmontage ApS")).toBe("Nordlys Altanmontage ApS: 1 faktura for 195.000,00 kr. venter på en beslutning");
    // KF-131 overdue; KF-118 held, so not waiting.
    expect(says("Fugemester Nord ApS")).toBe("Fugemester Nord ApS: 1 forfalden faktura for 60.000,00 kr. venter på en beslutning");
    expect(says("Tagværket Øst ApS")).toBe("Tagværket Øst ApS: ingen fakturaer venter på en beslutning");
  });

  it("counts firms and overdue invoices in the singular and the plural, and keeps the øre", () => {
    expect(spaced(subcontractsSays(da, "da", sums("1234.5", 3, 0), 1))).toBe(
      "1 firma: 3 fakturaer for 1.234,50 kr. venter på en beslutning",
    );
    expect(spaced(subcontractsSays(da, "da", sums("10.01", 2, 2), 2))).toBe(
      "2 firmaer: 2 fakturaer for 10,01 kr. venter på en beslutning, 2 af dem forfaldne",
    );
    expect(spaced(subcontractsSays(en, "en", sums("10.01", 1, 0), 2))).toBe("2 firms: 1 invoice for DKK 10.01 waiting for a decision");
    expect(spaced(subcontractsSays(en, "en", sums("10.01", 1, 1), 2))).toBe(
      "2 firms: 1 overdue invoice for DKK 10.01 waiting for a decision",
    );
    expect(spaced(subcontractsSays(en, "en", sums("0", 0, 0), 1))).toBe("1 firm: no invoices waiting for a decision");
  });
});

describe("an amount beside Underentreprenører's pictures", () => {
  it("is exact: to the krone where it is whole, to the øre where it isn't", () => {
    expect(kroner("da", parseDecimal("72000"))).toBe("72.000 kr.");
    expect(kroner("da", parseDecimal("22777.78"))).toBe("22.777,78 kr.");
    expect(kroner("da", parseDecimal("100.5"))).toBe("100,50 kr.");
    // Rounded to the øre first, as every amount the page says: 0.004 is no øre.
    expect(kroner("da", parseDecimal("41610.004"))).toBe("41.610 kr.");
    expect(kroner("en", parseDecimal("72000"))).toBe("DKK 72,000");
    expect(kroner("en", parseDecimal("72000.1"))).toBe("DKK 72,000.10");
  });
});
