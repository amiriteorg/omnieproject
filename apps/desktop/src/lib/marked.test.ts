import { parseDecimal } from "@omnie/finance";
import { expect, test } from "vitest";
import { markedIn, notBooked } from "./marked.ts";

const rate = (id: string, amount: string, invoice: string | null) => ({
  id,
  name: id,
  phase: null,
  due: null,
  amount,
  invoice,
  changeOrder: null,
});
const row = (invoiced: string | null) =>
  ({ invoiced: invoiced === null ? null : { amount: parseDecimal(invoiced) } }) as unknown as Parameters<typeof notBooked>[1];

test("what is marked invoiced is the instalments with an invoice, by project, in kroner alone", () => {
  const marked = markedIn([
    { project: "046", currency: "DKK", milestones: [rate("a", "1025500", "1069"), rate("b", "591500", "1070"), rate("c", "200000", null)] },
    { project: "047", currency: "EUR", milestones: [rate("a", "10", "1")] },
    { project: null, currency: "DKK", milestones: [rate("a", "10", "1")] },
  ] as unknown as Parameters<typeof markedIn>[0]);
  expect([...marked].map(([k, v]) => [k, v.toFixed()])).toEqual([["046", "1617000"]]);
});

test("only what a month's own figure is short of is said, and never where that isn't known", () => {
  const marked = parseDecimal("1617000");
  expect(notBooked(marked, row("1025500"))?.toFixed()).toBe("591500");
  expect(notBooked(marked, row("1617000"))).toBeNull();
  // Booked beyond the plan, or a krone of rounding: nothing is missing.
  expect(notBooked(marked, row("1700000"))).toBeNull();
  expect(notBooked(marked, row("1616999.50"))).toBeNull();
  expect(notBooked(marked, row(null))).toBeNull();
  expect(notBooked(undefined, row("1"))).toBeNull();
});
