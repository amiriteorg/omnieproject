import { describe, expect, it } from "vitest";
import type { Figure } from "./ipc.ts";
import { oneScale } from "./one-scale.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "economic" });
const missing: Figure = { state: "missing", reason: "no-budgetark" };
const said = (s: ReturnType<typeof oneScale>) =>
  s && [s.sold, s.budget, s.db, s.spent, s.left, s.invoiced, s.toInvoice].map((d) => d.toFixed());

describe("oneScale", () => {
  it("draws all of them on the sale, and says what is over and what is left in whole kroner", () => {
    const s = oneScale(known("1884000"), known("1520000"), known("1570826.66"), known("1700000"));
    expect(said(s)).toEqual(["1884000", "1520000", "364000", "1570827", "-50827", "1700000", "184000"]);
    expect(s?.at).toEqual({ sold: 100, budget: 80.679, spent: 83.377, invoiced: 90.234 });
  });
  it("adds up as shown, whatever the øre are", () => {
    const s = oneScale(known("1000.5"), known("700.5"), known("300.49"), known("0"));
    expect(s && s.budget.plus(s.db).eq(s.sold) && s.spent.plus(s.left).eq(s.budget)).toBe(true);
  });
  it("takes its scale from what goes past the sale", () => {
    expect(oneScale(known("1000"), known("800"), known("2000"), known("500"))?.at).toEqual({
      sold: 50,
      budget: 40,
      spent: 100,
      invoiced: 25,
    });
    expect(said(oneScale(known("1000"), known("800"), known("0"), known("1250")))?.at(-1)).toBe("-250");
  });
  it("draws nothing it can't", () => {
    const k = known("100");
    for (const at of [0, 1, 2, 3]) {
      const four = [k, k, k, k].map((f, i) => (i === at ? missing : f)) as [Figure, Figure, Figure, Figure];
      expect(oneScale(...four)).toBeNull();
    }
    expect(oneScale(known("0"), known("0"), k, k)).toBeNull();
    expect(oneScale(k, known("101"), k, k)).toBeNull();
    expect(oneScale(k, k, known("-1"), k)).toBeNull();
    expect(oneScale(k, k, k, known("-1"))).toBeNull();
  });
});
