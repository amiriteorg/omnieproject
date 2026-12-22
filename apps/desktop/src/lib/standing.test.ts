import { describe, expect, it } from "vitest";
import type { Figure } from "./ipc.ts";
import { standing } from "./standing.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "calculated" });
const missing: Figure = { state: "missing", reason: "not-read" };

describe("how far a job is", () => {
  it("splits what it is sold for into spent, still to spend and what is left, in whole kroner that add up", () => {
    expect(standing(known("1000"), known("250"), known("300.5"), known("800"))).toEqual({
      sold: "1000",
      spent: "301",
      toSpend: "499",
      left: "200",
      invoiced: "250",
      share: { spent: 30.05, toSpend: 49.95, left: 20, invoiced: 25, sold: 100 },
    });
  });

  it("is drawn on what is invoiced where that is more than is sold", () => {
    expect(standing(known("1000"), known("2000"), known("0"), known("500"))?.share).toEqual({
      spent: 0,
      toSpend: 25,
      left: 25,
      invoiced: 100,
      sold: 50,
    });
  });

  it("says nothing where a figure is missing, or the parts aren't parts of the whole", () => {
    const k = known("1000");
    expect(standing(missing, k, k, k)).toBeNull();
    expect(standing(k, missing, k, k)).toBeNull();
    expect(standing(k, k, missing, k)).toBeNull();
    expect(standing(k, k, k, missing)).toBeNull();
    expect(standing(known("0"), known("0"), known("0"), known("0"))).toBeNull();
    expect(standing(k, known("-1"), known("1"), known("2"))).toBeNull();
    expect(standing(k, k, known("-1"), known("2"))).toBeNull();
    // Spent past the expected cost, and a loss.
    expect(standing(k, k, known("900"), known("800"))).toBeNull();
    expect(standing(k, k, known("900"), known("1200"))).toBeNull();
  });
});
