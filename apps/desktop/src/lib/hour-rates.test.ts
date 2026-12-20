import { type HourRates, readRates } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { newRates, parseRate, rateRows, withoutRate, withoutRates, withRate } from "./hour-rates.ts";

const IDA = { user: "u-ida", name: "Ida Testesen" };
const BO = { user: "u-bo", name: "Bo Prøvesen" };
const RATES: HourRates = {
  format: 1,
  currency: "DKK",
  people: [
    { user: IDA.user, name: IDA.name, rate: "420", from: "2026-12-10" },
    { user: IDA.user, name: IDA.name, rate: "400", from: "2026-01-01" },
    { user: IDA.user, name: IDA.name, rate: "440", from: "2027-01-01" },
    { user: "u-gone", name: "Åse Tidligere", rate: "380", from: "2025-01-01" },
  ],
};

describe("Timesatser", () => {
  it("lists every fitter and anyone with a rate by name, each with the rate on the day and the next set ahead", () => {
    const rows = rateRows(RATES, [IDA, BO], "2026-12-15");
    expect(rows.map((r) => r.name)).toEqual(["Bo Prøvesen", "Ida Testesen", "Åse Tidligere"]);
    const ida = rows.find((r) => r.user === IDA.user);
    expect(ida?.now?.rate).toBe("420");
    expect(ida?.now?.from).toBe("2026-12-10");
    expect(ida?.next?.rate).toBe("440");
    expect(rows.find((r) => r.user === BO.user)).toEqual({ user: BO.user, name: BO.name, now: null, next: null });
    // On the day before the change, the earlier rate.
    expect(rateRows(RATES, [IDA], "2026-12-09").find((r) => r.user === IDA.user)?.now?.rate).toBe("400");
  });

  it("says which fitters have no rate today, not anyone who is no longer a fitter", () => {
    const rows = rateRows(RATES, [IDA, BO], "2026-12-15");
    expect(withoutRates(rows, [IDA, BO]).map((r) => r.user)).toEqual([BO.user]);
    // A rate only ahead is none yet.
    const ahead = withRate(newRates(), BO, "350", "2027-02-01");
    expect(withoutRates(rateRows(ahead, [BO], "2026-12-15"), [BO]).map((r) => r.user)).toEqual([BO.user]);
  });

  it("adds a rate from a day, changes the one already from that day, and takes one off", () => {
    const added = withRate(RATES, BO, "375.5", "2026-12-15");
    expect(added.people).toHaveLength(5);
    expect(rateRows(added, [BO], "2026-12-15")[0]?.now?.rate).toBe("375.5");
    const changed = withRate(added, BO, "380", "2026-12-15");
    expect(changed.people.filter((p) => p.user === BO.user)).toEqual([{ ...BO, rate: "380", from: "2026-12-15" }]);
    const off = withoutRate(changed, IDA.user, "2027-01-01");
    expect(rateRows(off, [IDA], "2026-12-15").find((r) => r.user === IDA.user)?.next).toBeNull();
    // What is made is a record the portal takes.
    expect(readRates(off).ok).toBe(true);
    expect(readRates(withRate(newRates(), IDA, "395", "2026-12-15")).ok).toBe(true);
  });

  it("reads a rate as it is typed in the language, above 0 and to the øre", () => {
    expect(parseRate("425,50", "da")).toEqual({ ok: true, rate: "425.5" });
    expect(parseRate("1.425 kr.", "da")).toEqual({ ok: true, rate: "1425" });
    expect(parseRate("425.50", "en")).toEqual({ ok: true, rate: "425.5" });
    expect(parseRate("", "da")).toEqual({ ok: false, problem: "empty" });
    expect(parseRate("0", "da")).toEqual({ ok: false, problem: "zero" });
    expect(parseRate("0,00", "da")).toEqual({ ok: false, problem: "zero" });
    expect(parseRate("-400", "da")).toEqual({ ok: false, problem: "negative" });
    expect(parseRate("400,505", "da")).toEqual({ ok: false, problem: "decimals" });
    expect(parseRate("12345678", "da")).toEqual({ ok: false, problem: "too-large" });
    expect(parseRate("fire hundrede", "da")).toEqual({ ok: false, problem: "not-a-number" });
  });
});
