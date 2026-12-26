import { parseDecimal } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import type { EconomicInvoice } from "./ipc.ts";
import { ageOf, askable, owedOf, owedSums, readOwed } from "./owed.ts";

const TODAY = "2026-12-18";
const invoice = (number: string, remainder: string, dueDate: string | null, grossAmount = "1000.00"): EconomicInvoice => ({
  number,
  date: "2026-10-01",
  dueDate,
  netAmount: "800.00",
  grossAmount,
  remainder,
});
const project = (number: string, sourceProjectId = number) => ({
  key: `k${number}`,
  number,
  name: `Vej ${number}`,
  economic: { connectionId: "c1", sourceProjectId },
});

describe("what the customers owe", () => {
  it("counts the days past the due date, and none for one due today, later or on no date", () => {
    const { owed } = owedOf(
      project("1"),
      "DKK",
      [
        invoice("1", "1000.00", "2026-12-17"),
        invoice("2", "1000.00", TODAY),
        invoice("3", "1000.00", "2027-01-02"),
        invoice("4", "250.00", null),
        invoice("5", "0.00", "2026-01-01"),
      ],
      TODAY,
    );
    expect(owed.map((i) => [i.invoice, i.days, i.partly])).toEqual([
      ["1", 1, false],
      ["2", 0, false],
      ["3", 0, false],
      ["4", 0, true],
    ]);
  });

  it("keeps a credit note not used apart: it is not taken off what is owed", () => {
    const { owed, credit } = owedOf(
      project("1"),
      "DKK",
      [invoice("1", "1000.00", TODAY), invoice("2", "-300.50", TODAY, "-300.50")],
      TODAY,
    );
    expect(owed).toHaveLength(1);
    expect(credit.toFixed(2)).toBe("300.50");
  });

  it("puts 30, 31, 60 and 61 days where they belong", () => {
    expect([0, 1, 30, 31, 60, 61].map(ageOf)).toEqual(["notDue", "month", "month", "two", "two", "more"]);
  });

  it("asks an e-conomic project two projects share once, and none whose connection gives no invoices", () => {
    const got = askable(
      [
        project("1", "a"),
        project("2", "a"),
        project("3", "b"),
        { ...project("4"), economic: null },
        { ...project("5"), economic: { connectionId: "c2" } },
      ],
      [{ id: "c1", canReadInvoices: true }, { id: "c2" }],
    );
    expect(got.map((p) => p.number)).toEqual(["1", "3"]);
  });

  it("names a project that can't be read, and never counts it as owing nothing", async () => {
    const read = await readOwed(
      [project("1"), project("2"), project("3")],
      async (key) => {
        if (key === "k1") throw new Error("offline");
        if (key === "k2") return { currency: "DKK", invoices: null, invoicesError: "economic-needs-reconnect" };
        return { currency: "DKK", invoices: [invoice("9", "10.10", "2026-12-01"), invoice("8", "20.20", "2026-09-01")] };
      },
      TODAY,
    );
    expect(read.failed).toEqual(["Vej 1", "Vej 2"]);
    // The longest past its date first.
    expect(read.invoices.map((i) => i.invoice)).toEqual(["8", "9"]);
  });

  it("adds up one currency exactly, by age", () => {
    const of = (days: number, amount: string, currency = "DKK") => ({
      key: `${days}`,
      project: "1",
      name: "",
      invoice: "1",
      currency,
      due: null,
      days,
      amount: parseDecimal(amount),
      partly: false,
    });
    const sums = owedSums([of(0, "0.10"), of(5, "0.20"), of(90, "100.05"), of(90, "7", "EUR")], "DKK");
    expect([sums.total, sums.late, sums.ages.notDue, sums.ages.more].map((d) => d.toFixed(2))).toEqual([
      "100.35",
      "100.25",
      "0.10",
      "100.05",
    ]);
  });
});
