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
  it("says the sum waiting and how many are overdue, as the key figures do", async () => {
    const all = totals(await firms(), TODAY);
    expect(spaced(subcontractsSays(da, "da", all))).toBe("336 t kr. til beslutning · 1 forfalden");
    expect(spaced(subcontractsSays(en, "en", all))).toBe("DKK 336k to decide · 1 overdue");
  });

  it("says a chosen firm's own", async () => {
    const rows = await firms();
    const says = (name: string) => {
      const row = rows.filter((r) => r.firm.body.name === name);
      expect(row).toHaveLength(1);
      return spaced(subcontractsSays(da, "da", totals(row, TODAY)));
    };
    expect(says("Nordlys Altanmontage ApS")).toBe("195 t kr. til beslutning");
    // KF-131 overdue; KF-118 held, so not waiting.
    expect(says("Fugemester Nord ApS")).toBe("60 t kr. til beslutning · forfalden");
    expect(says("Tagværket Øst ApS")).toBe("Intet venter");
  });

  it("counts overdue invoices in the singular and the plural, and says a small sum in whole kroner", () => {
    expect(spaced(subcontractsSays(da, "da", sums("1234.5", 3, 0)))).toBe("1.235 kr. til beslutning");
    expect(spaced(subcontractsSays(da, "da", sums("10.01", 2, 2)))).toBe("10 kr. til beslutning · 2 forfaldne");
    expect(spaced(subcontractsSays(en, "en", sums("10.01", 1, 0)))).toBe("DKK 10 to decide");
    expect(spaced(subcontractsSays(en, "en", sums("10.01", 1, 1)))).toBe("DKK 10 to decide · overdue");
    expect(spaced(subcontractsSays(en, "en", sums("0", 0, 0)))).toBe("Nothing waiting");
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
