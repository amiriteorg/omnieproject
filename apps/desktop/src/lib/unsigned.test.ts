import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { Figure, Plan, ProjectRow } from "./ipc.ts";
import { awaitsSignature, forecastUnsignedNote, portfolioUnsignedNote, portfolioUnsignedShort, unsignedNote } from "./unsigned.ts";

const da = desktopUi("da");
const en = desktopUi("en");
const sheet = (amount: string): Figure => ({ state: "known", amount, source: "budgetark" });
const plan = (count: number, revenue: string | null) => ({ unsigned: { count, revenue } }) as Plan;
// Intl's spaces are no-break; compare as plain text.
const plain = (s: string | null) => s?.replace(/[\u00a0\u202f]/g, " ") ?? null;

describe("unsignedNote", () => {
  it("says how many unsigned changes Solgt leaves out and their sum, in Danish and English", () => {
    expect(plain(unsignedNote(da, "da", plan(1, "34000"), sheet("2560000")))).toBe(
      "Ikke medregnet: 1 ikke underskrevet ændring på 34.000,00 kr.",
    );
    expect(plain(unsignedNote(da, "da", plan(2, "50000.5"), sheet("2560000")))).toBe(
      "Ikke medregnet: 2 ikke underskrevne ændringer på i alt 50.000,50 kr.",
    );
    expect(plain(unsignedNote(en, "en", plan(1, "34000"), sheet("2560000")))).toBe("Not counted: 1 unsigned change of DKK 34,000.00");
    expect(plain(unsignedNote(en, "en", plan(3, "1"), sheet("2560000")))).toBe("Not counted: 3 unsigned changes totalling DKK 1.00");
  });

  it("keeps the count, ikke and the word it negates on one line", () => {
    expect(unsignedNote(da, "da", plan(1, "34000"), sheet("1"))).toContain("1\u00a0ikke\u00a0underskrevet");
    expect(unsignedNote(da, "da", plan(2, "34000"), sheet("1"))).toContain("2\u00a0ikke\u00a0underskrevne");
    expect(unsignedNote(en, "en", plan(2, "34000"), sheet("1"))).toContain("2\u00a0unsigned");
    expect(unsignedNote(da, "da", plan(2, "34000"), sheet("1"))).toContain("på i\u00a0alt");
  });

  it("says the amount is unknown where one isn't an amount, never 0", () => {
    expect(plain(unsignedNote(da, "da", plan(2, null), sheet("1")))).toBe("Ikke medregnet: 2 ikke underskrevne ændringer, beløb ukendt");
    expect(plain(unsignedNote(da, "da", plan(1, null), sheet("1")))).toBe("Ikke medregnet: 1 ikke underskrevet ændring, beløb ukendt");
    expect(plain(unsignedNote(en, "en", plan(1, null), sheet("1")))).toBe("Not counted: 1 unsigned change, amount unknown");
  });

  it("says nothing where nothing is left out, where Solgt isn't the Budgetark's, or without a Plan", () => {
    expect(unsignedNote(da, "da", plan(0, null), sheet("1"))).toBeNull();
    expect(unsignedNote(da, "da", plan(1, "34000"), { state: "known", amount: "1", source: "economic" })).toBeNull();
    expect(unsignedNote(da, "da", plan(1, "34000"), { state: "missing", reason: "incomplete" })).toBeNull();
    expect(unsignedNote(da, "da", null, sheet("1"))).toBeNull();
  });

  it("takes a Plan from before this was sent as nothing left out, not as a fault", () => {
    expect(unsignedNote(da, "da", {} as Plan, sheet("1"))).toBeNull();
  });
});

const row = (unsigned: { count: number; revenue: string | null } | null, revenue: Figure = sheet("1")) =>
  ({ revenue, plan: unsigned ? { unsigned } : null }) as unknown as ProjectRow;

describe("portfolioUnsignedNote", () => {
  it("adds up every counted project's unsigned changes, exactly", () => {
    const rows = [row({ count: 1, revenue: "0.1" }), row({ count: 2, revenue: "0.2" }), row({ count: 0, revenue: null }), row(null)];
    expect(plain(portfolioUnsignedNote(da, "da", rows))).toBe("Ikke medregnet: 3 ikke underskrevne ændringer på i alt 0,30 kr.");
    expect(plain(portfolioUnsignedNote(en, "en", [row({ count: 1, revenue: "34000" })]))).toBe(
      "Not counted: 1 unsigned change of DKK 34,000.00",
    );
  });

  it("leaves out a project whose Solgt the total doesn't count: unknown, or not the Budgetark's", () => {
    const rows = [
      row({ count: 1, revenue: "34000" }),
      row({ count: 5, revenue: "1" }, { state: "missing", reason: "incomplete" }),
      row({ count: 5, revenue: "1" }, { state: "known", amount: "1", source: "economic" }),
    ];
    expect(plain(portfolioUnsignedNote(da, "da", rows))).toBe("Ikke medregnet: 1 ikke underskrevet ændring på 34.000,00 kr.");
  });

  it("is unknown where one project's sum is, never short", () => {
    const rows = [row({ count: 1, revenue: "34000" }), row({ count: 2, revenue: null })];
    expect(plain(portfolioUnsignedNote(da, "da", rows))).toBe("Ikke medregnet: 3 ikke underskrevne ændringer, beløb ukendt");
  });

  it("says nothing where nothing is left out, or for Plans from before this was sent", () => {
    expect(
      portfolioUnsignedNote(da, "da", [
        row({ count: 0, revenue: null }),
        row(null),
        { revenue: sheet("1"), plan: {} } as unknown as ProjectRow,
      ]),
    ).toBeNull();
    expect(portfolioUnsignedNote(da, "da", [])).toBeNull();
  });
});

describe("portfolioUnsignedShort", () => {
  it("draws the same count and sum short, and says the full sentence", () => {
    const rows = [row({ count: 1, revenue: "0.1" }), row({ count: 2, revenue: "0.2" }), row(null)];
    const da3 = portfolioUnsignedShort(da, "da", rows);
    expect(da3?.count).toBe(3);
    expect(plain(da3?.shown ?? null)).toBe("0,30 kr. ikke medregnet");
    expect(plain(da3?.said ?? null)).toBe(plain(portfolioUnsignedNote(da, "da", rows)));
    expect(plain(portfolioUnsignedShort(en, "en", [row({ count: 1, revenue: "34000" })])?.shown ?? null)).toBe("DKK 34,000.00 not counted");
  });

  it("is unknown where one sum is, and nothing where nothing is left out", () => {
    const unknown = portfolioUnsignedShort(da, "da", [row({ count: 1, revenue: "34000" }), row({ count: 2, revenue: null })]);
    expect(unknown?.shown).toBe("ikke medregnet");
    expect(plain(unknown?.said ?? null)).toBe("Ikke medregnet: 3 ikke underskrevne ændringer, beløb ukendt");
    expect(portfolioUnsignedShort(da, "da", [row({ count: 0, revenue: null }), row(null)])).toBeNull();
  });
});

describe("awaitsSignature", () => {
  it("is a project whose own Solgt leaves unsigned changes out, and no other", () => {
    expect(awaitsSignature(row({ count: 1, revenue: "34000" }))).toBe(true);
    expect(awaitsSignature(row({ count: 2, revenue: null }))).toBe(true);
    expect(awaitsSignature(row({ count: 0, revenue: null }))).toBe(false);
    expect(awaitsSignature(row(null))).toBe(false);
    expect(awaitsSignature({ revenue: sheet("1"), plan: {} } as unknown as ProjectRow)).toBe(false);
    expect(awaitsSignature(row({ count: 1, revenue: "1" }, { state: "missing", reason: "incomplete" }))).toBe(false);
  });
});

describe("forecastUnsignedNote", () => {
  const result: Figure = { state: "known", amount: "450", source: "calculated" };

  it("says in Hvorfor the unsigned changes the expected result leaves out, in Danish and English", () => {
    expect(plain(forecastUnsignedNote(da, "da", plan(2, "34000.5"), result))).toBe(
      "Ikke medregnet: 2 ikke underskrevne ændringer på i alt 34.000,50 kr.",
    );
    expect(plain(forecastUnsignedNote(en, "en", plan(1, "34000"), result))).toBe("Not counted: 1 unsigned change of DKK 34,000.00");
    expect(plain(forecastUnsignedNote(da, "da", plan(1, null), result))).toBe("Ikke medregnet: 1 ikke underskrevet ændring, beløb ukendt");
  });

  it("says it whatever Solgt's source, since the forecast's revenue is always the Budgetark's", () => {
    // Unlike unsignedNote: the key figure Solgt may be e-conomic's, but the expected result counts the sheet's revenue.
    expect(forecastUnsignedNote(da, "da", plan(1, "34000"), result)).not.toBeNull();
  });

  it("says nothing where nothing is left out, where the result isn't worked out, or without a Plan", () => {
    expect(forecastUnsignedNote(da, "da", plan(0, null), result)).toBeNull();
    expect(forecastUnsignedNote(da, "da", plan(1, "34000"), { state: "missing", reason: "incomplete" })).toBeNull();
    expect(forecastUnsignedNote(da, "da", null, result)).toBeNull();
    expect(forecastUnsignedNote(da, "da", {} as Plan, result)).toBeNull();
  });
});
