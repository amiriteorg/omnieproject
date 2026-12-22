import { describe, expect, it } from "vitest";
import { followUpAfter, newQuote, type Quote, type QuoteFacts, quoteProblem, quoteStage, readQuote, salesFigures } from "./quote.ts";

const ID = "00000000-0000-4000-8000-000000000001";
const sent: Quote = { ...newQuote(ID), sent: { on: "2026-12-01", version: 2 }, followUp: "2026-12-15", source: "known" };

describe("a quote's record", () => {
  it("reads back what it wrote", () => {
    for (const q of [
      newQuote(ID),
      sent,
      { ...sent, decided: { outcome: "won", on: "2026-12-10" } },
      { ...sent, decided: { outcome: "lost", on: "2026-12-10", reason: null } },
      { ...sent, decided: { outcome: "lost", on: "2026-12-10", reason: "price" } },
    ] as Quote[])
      expect(readQuote(JSON.parse(JSON.stringify(q)))).toEqual({ ok: true, quote: q });
  });

  it("refuses what isn't one, saying where", () => {
    const wrong = (change: object) => {
      const read = readQuote({ ...sent, ...change });
      return read.ok ? [] : read.problems.map((p) => p.path);
    };
    expect(wrong({ customer: "Kære kunde" })).toEqual(["customer"]);
    expect(wrong({ calculation: "x" })).toEqual(["calculation"]);
    expect(wrong({ sent: { on: "2026-02-30", version: 0 } })).toEqual(["sent.version", "sent.on"]);
    expect(wrong({ source: "a friend of Ole" })).toEqual(["source"]);
    expect(wrong({ decided: { outcome: "lost", on: "2026-12-10", reason: "too dear for them" } })).toEqual(["decided.reason"]);
    expect(wrong({ decided: { outcome: "won", on: "2026-12-10", reason: "price" } })).toEqual(["decided.reason"]);
    expect(wrong({ decided: { outcome: "maybe", on: "2026-12-10" } })).toEqual(["decided.outcome"]);
    // Decided before it was sent.
    expect(wrong({ decided: { outcome: "won", on: "2026-11-30" } })).toEqual(["decided.on"]);
    expect(readQuote(null).ok).toBe(false);
  });

  it("is one for each calculation, of a version there is, with days that have come", () => {
    expect(quoteProblem(sent, 2, [], "2026-12-22")).toBeNull();
    expect(quoteProblem(sent, null, [], "2026-12-22")).toBe("quote-no-calculation");
    expect(quoteProblem(sent, 1, [], "2026-12-22")).toBe("quote-no-version");
    expect(quoteProblem(sent, 2, [ID], "2026-12-22")).toBe("quote-exists");
    expect(quoteProblem(sent, 2, [], "2026-11-30")).toBe("quote-ahead");
    expect(quoteProblem({ ...sent, followUp: "2027-06-01" }, 2, [], "2026-12-22")).toBeNull();
  });
});

describe("where a quote stands", () => {
  it("follows what was said of it, and an approved calculation is sold", () => {
    expect(quoteStage(null, false)).toBe("draft");
    expect(quoteStage(newQuote(ID), false)).toBe("draft");
    expect(quoteStage(sent, false)).toBe("sent");
    expect(quoteStage({ ...sent, decided: { outcome: "won", on: "2026-12-10" } }, false)).toBe("won");
    const lost: Quote = { ...sent, decided: { outcome: "lost", on: "2026-12-10", reason: null } };
    expect(quoteStage(lost, false)).toBe("lost");
    expect(quoteStage(lost, true)).toBe("won");
    expect(quoteStage(null, true)).toBe("won");
  });
  it("is followed up two weeks on", () => expect(followUpAfter("2026-12-22")).toBe("2027-01-05"));
});

describe("the sales figures", () => {
  const q = (over: Partial<QuoteFacts>): QuoteFacts => ({
    stage: "sent",
    value: "100000",
    decidedOn: null,
    reason: null,
    followUp: null,
    ...over,
  });
  const figures = (...of: QuoteFacts[]) => salesFigures(of, "2025-12-23", "2026-12-22");

  it("adds up what is out, and counts what is to follow up", () => {
    const f = figures(q({ followUp: "2026-12-22" }), q({ followUp: "2026-12-23" }), q({ value: null }), q({ stage: "draft" }));
    expect([f.out.count, f.out.value.toFixed(), f.due]).toEqual([3, "200000", 1]);
  });
  it("has no rate before anything is decided", () => {
    expect(figures(q({})).rate).toBeNull();
    expect(figures(q({})).rateByValue).toBeNull();
  });
  it("rates by number and by value, a replaced quote in neither, and nothing from before the period", () => {
    const f = figures(
      q({ stage: "won", value: "300000", decidedOn: "2026-10-01" }),
      q({ stage: "lost", value: "50000", decidedOn: "2026-10-02", reason: "price" }),
      q({ stage: "lost", value: "50000", decidedOn: "2026-10-03" }),
      q({ stage: "lost", value: "900000", decidedOn: "2026-10-04", reason: "replaced" }),
      q({ stage: "lost", value: "900000", decidedOn: "2025-12-22", reason: "price" }),
    );
    expect([f.won.count, f.lost.count]).toEqual([1, 2]);
    expect(f.rate?.toFixed(1)).toBe("33.3");
    expect(f.rateByValue?.toFixed(1)).toBe("75.0");
  });
});
