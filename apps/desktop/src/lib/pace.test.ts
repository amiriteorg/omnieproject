import { describe, expect, it } from "vitest";
import type { Figure } from "./ipc.ts";
import { pace } from "./pace.ts";

const known = (amount: string): Figure => ({ state: "known", amount, source: "calculated" });
const missing: Figure = { state: "missing", reason: "not-read" };

describe("invoicing against progress", () => {
  it("says how much more the work done has earned than is invoiced", () => {
    // 60 % of the expected 1.000.000 spent, 40 % of the 1.200.000 contract invoiced: 720.000 earned, 480.000 billed.
    expect(pace(known("1200000"), known("480000"), known("600000"), known("1000000"))).toEqual({
      state: "under",
      invoicedPercent: "40",
      progressPercent: "60",
      amount: "240000",
    });
  });

  it("says invoicing ahead of the work, and keeping pace within 1 % of the contract", () => {
    expect(pace(known("1000000"), known("700000"), known("500000"), known("1000000"))).toMatchObject({ state: "ahead", amount: "200000" });
    // 10.000 apart on a contract of 1.000.000: within 1 %.
    expect(pace(known("1000000"), known("490000"), known("500000"), known("1000000"))).toMatchObject({ state: "even", amount: "0" });
    // Just past 1 %: said.
    expect(pace(known("1000000"), known("489999"), known("500000"), known("1000000"))).toMatchObject({ state: "under", amount: "10001" });
  });

  it("says nothing where what is invoiced is below nothing, or past the contract (changes not yet signed may be billed)", () => {
    expect(pace(known("1000000"), known("-50000"), known("100000"), known("1000000"))).toBeNull();
    expect(pace(known("1000000"), known("1200000"), known("1000000"), known("1000000"))).toBeNull();
    // The whole contract invoiced is still said.
    expect(pace(known("1000000"), known("1000000"), known("500000"), known("1000000"))).toMatchObject({ state: "ahead", amount: "500000" });
  });

  it("says ahead from just past 1 % of the contract, and keeps pace at it", () => {
    expect(pace(known("1000000"), known("510000"), known("500000"), known("1000000"))).toMatchObject({ state: "even" });
    expect(pace(known("1000000"), known("510001"), known("500000"), known("1000000"))).toMatchObject({ state: "ahead", amount: "10001" });
  });

  it("with nothing spent and nothing invoiced, keeps pace", () => {
    expect(pace(known("1000000"), known("0"), known("0"), known("1000000"))).toMatchObject({ state: "even", progressPercent: "0" });
  });

  it("rounds the shares to whole percent, half up", () => {
    expect(pace(known("1000"), known("335"), known("665"), known("1000"))).toMatchObject({ invoicedPercent: "34", progressPercent: "67" });
  });

  it("says nothing once the cost to date has reached the expected cost: how far the work has come isn't known", () => {
    // The forecast is raised to what is booked there (lib/forecast.ts), so "all of it done" would be a guess.
    expect(pace(known("1000000"), known("400000"), known("1300000"), known("1200000"))).toBeNull();
    expect(pace(known("1000000"), known("400000"), known("1200000"), known("1200000"))).toBeNull();
    // Just under it, it still speaks.
    expect(pace(known("1000000"), known("400000"), known("1199999"), known("1200000"))).toMatchObject({ state: "under" });
  });

  it("works exactly, in whole kroner, past binary noise", () => {
    // A third done of 300.000,03: 100.000,01 earned.
    expect(pace(known("300000.03"), known("0"), known("1"), known("3"))).toMatchObject({
      state: "under",
      amount: "100000",
      progressPercent: "33",
    });
  });

  it.each([
    ["the contract missing", missing, known("1"), known("1"), known("1")],
    ["what is invoiced missing", known("1"), missing, known("1"), known("1")],
    ["the cost to date missing", known("1"), known("1"), missing, known("1")],
    ["the expected cost missing", known("1"), known("1"), known("1"), missing],
    ["nothing sold", known("0"), known("0"), known("1"), known("1")],
    ["no expected cost", known("1"), known("0"), known("0"), known("0")],
  ])("says nothing with %s", (_why, revenue, invoiced, spent, expected) => {
    expect(pace(revenue, invoiced, spent, expected)).toBeNull();
  });
});
