import { describe, expect, it } from "vitest";
import { CATALOGUES } from "./catalogue.ts";
import { DESKTOP_UI } from "./desktop.ts";
import {
  createDesktopLoader,
  firstDesktopUi,
  hasFirstDesktopUi,
  loadDesktopUi,
  loadedDesktopUi,
  loadFirstDesktopUi,
  readyDesktopUi,
} from "./desktop-lang.ts";
import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatMonth,
  formatMonthSpan,
  formatPercent,
  formatPoints,
  shortDates,
} from "./format.ts";
import { GLOSSARY } from "./glossary.ts";
import { fromAcceptLanguage, LANGS, pickLang } from "./lang.ts";
import { shared } from "./shared.ts";
import { ui } from "./ui.ts";

// Intl uses no-break spaces; compare with plain ones.
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("language choice", () => {
  it("prefers ?lang=, then the remembered choice, then the browser, then Danish", () => {
    expect(pickLang("en", "da", "da")).toBe("en");
    expect(pickLang(null, "en", "da")).toBe("en");
    expect(pickLang("xx", null, "en-GB,en;q=0.9")).toBe("en");
    expect(pickLang(undefined, undefined, undefined)).toBe("da");
    expect(pickLang(null, null, "de-DE,fr;q=0.8")).toBe("da");
  });

  it("reads Accept-Language q-values", () => {
    expect(fromAcceptLanguage("en;q=0.4, da;q=0.9")).toBe("da");
    expect(fromAcceptLanguage("da-DK, en;q=0.8")).toBe("da");
    expect(fromAcceptLanguage("de, en;q=0.5")).toBe("en");
    expect(fromAcceptLanguage("en;q=0, da;q=0")).toBeNull();
    expect(fromAcceptLanguage("")).toBeNull();
  });

  it("ignores entries with a malformed q-value", () => {
    expect(fromAcceptLanguage("en;q=1e-1, da;q=0.5")).toBe("da");
    expect(fromAcceptLanguage("en;q=2, da;q=0.1")).toBe("da");
    expect(fromAcceptLanguage("en;q=0.9999, da;q=0.1")).toBe("da");
  });
});

describe("formatting", () => {
  it("formats money exactly from decimal strings", () => {
    expect(plain(formatMoney("da", "1250000", "DKK"))).toBe("1.250.000,00 kr.");
    expect(plain(formatMoney("en", "1250000", "DKK"))).toBe("DKK 1,250,000.00");
    // Beyond what a JS number can hold exactly.
    expect(plain(formatMoney("da", "12345678901234567.895", "DKK"))).toBe("12.345.678.901.234.567,90 kr.");
    expect(plain(formatMoney("da", "-50000", "DKK"))).toBe("-50.000,00 kr.");
  });

  it("refuses anything that isn't a decimal string instead of showing 0, NaN or ∞", () => {
    for (const bad of ["", "   ", "abc", "Infinity", "0x10", "1e5"]) {
      expect(() => formatMoney("da", bad, "DKK"), JSON.stringify(bad)).toThrow(RangeError);
      expect(() => formatPercent("da", bad), JSON.stringify(bad)).toThrow(RangeError);
      expect(() => formatPoints("da", bad), JSON.stringify(bad)).toThrow(RangeError);
    }
  });

  it("never shows a negative zero", () => {
    expect(plain(formatMoney("da", "-0.004", "DKK"))).toBe("0,00 kr.");
    expect(plain(formatPercent("en", "-0.04"))).toBe("0.0%");
    expect(plain(formatPoints("en", "-0.04"))).toBe("0.0 pp");
  });

  it("formats percentages and percentage points", () => {
    expect(plain(formatPercent("da", "21.818181818181818"))).toBe("21,8 %");
    expect(plain(formatPercent("en", "21.818181818181818"))).toBe("21.8%");
    expect(plain(formatPoints("da", "-3.181818"))).toBe("\u22123,2 point");
    expect(plain(formatPoints("en", "1.25"))).toBe("+1.3 pp");
  });

  it("formats dates in Copenhagen time, and shows an unreadable one as it is", () => {
    expect(plain(formatDate("da", "2026-11-26"))).toBe("26. november 2026");
    expect(plain(formatDate("en", "2026-11-26"))).toBe("26 November 2026");
    expect(plain(formatDateTime("da", "2026-11-26T23:30:00Z"))).toContain("27. november 2026");
    expect(formatDateTime("en", "not a date")).toBe("not a date");
  });

  it("shows dates that don't exist, and timestamps without an offset, as given", () => {
    expect(formatDate("da", "2026-02-30")).toBe("2026-02-30");
    expect(formatDate("da", "2026-02-29")).toBe("2026-02-29");
    expect(plain(formatDate("da", "2028-02-29"))).toBe("29. februar 2028");
    expect(formatDateTime("da", "2026-11-26T10:00:00")).toBe("2026-11-26T10:00:00");
    expect(plain(formatDateTime("da", "2026-11-26T10:00:00+01:00"))).toContain("26. november 2026");
  });
});

describe("catalogues", () => {
  const leaves = (o: object, path = ""): [string, unknown][] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v !== null ? leaves(v, `${path}${k}.`) : [[`${path}${k}`, v]]));

  it("have the same keys in both languages and no empty strings", () => {
    const en = leaves(CATALOGUES.en);
    const da = leaves(CATALOGUES.da);
    expect(da.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const lang of LANGS) for (const [key, value] of leaves(CATALOGUES[lang])) expect(value, `${lang}:${key}`).toMatch(/\S/);
  });

  it("has a Danish and an English term for every glossary entry", () => {
    for (const [key, entry] of Object.entries(GLOSSARY)) {
      expect(entry.da, key).toMatch(/\S/);
      expect(entry.en, key).toMatch(/\S/);
    }
  });

  it("shares the phases, problems and krone of the web catalogue with the desktop, the same in both languages", () => {
    const keys = (lang: "da" | "en") => leaves(shared(lang)).map(([k]) => k);
    expect(keys("da")).toEqual(keys("en"));
    for (const lang of LANGS) {
      for (const [key, value] of leaves(shared(lang))) expect(value, `${lang}:${key}`).toMatch(/\S/);
      const u = ui(lang);
      expect({ kr: u.app.kr, phase: u.phase, issues: u.issues, issueValues: u.issueValues }).toEqual({
        kr: shared(lang).kr,
        phase: shared(lang).phase,
        issues: shared(lang).issues,
        issueValues: shared(lang).issueValues,
      });
    }
  });

  it("has the desktop's strings in both languages with the same keys and no empty strings", () => {
    // The same keys, not the same order: the desktop catalogue is written by area in each language.
    const keys = (lang: "da" | "en") =>
      leaves(DESKTOP_UI[lang])
        .map(([k]) => k)
        .sort();
    expect(keys("da")).toEqual(keys("en"));
    // A complete answer has no note to say so, in either language: the one string that is empty on purpose.
    const EMPTY_ON_PURPOSE = new Set(["ai.stop.complete"]);
    for (const lang of LANGS)
      for (const [key, value] of leaves(DESKTOP_UI[lang])) {
        if (EMPTY_ON_PURPOSE.has(key)) expect(value, `${lang}:${key}`).toBe("");
        else expect(value, `${lang}:${key}`).toMatch(/\S/);
      }
  });

  // The audit of 2026-12-21 (sales 11): the English rounding steps said "100 kr." beside amounts said "DKK 276,504.90".
  it("says the krone in English as DKK, as its amounts are, never kr.", () => {
    for (const [key, value] of leaves(DESKTOP_UI.en)) expect(value, `en:${key}`).not.toMatch(/\bkr\./);
  });

  it("loads the desktop's languages one at a time: the first screen's Danish is there, the rest and English arrive when asked for", async () => {
    expect(hasFirstDesktopUi("da")).toBe(true);
    expect(hasFirstDesktopUi("en")).toBe(false);
    const first = firstDesktopUi("da");
    expect(await loadFirstDesktopUi("da")).toBe(first);
    expect(await loadDesktopUi("da")).toBe(DESKTOP_UI.da);
    expect(loadedDesktopUi("da")).toBe(DESKTOP_UI.da);
    // The same object after as before, so what is drawn from it isn't worked out again.
    expect(firstDesktopUi("da")).toBe(first);
    // What it says is what the whole catalogue says, sentence for sentence.
    const whole = new Map(leaves(DESKTOP_UI.da));
    for (const [key, value] of leaves(first)) expect(value, key).toBe(whole.get(key));
    // Not yet here, English falls back on the Danish the app carries.
    expect(firstDesktopUi("en")).toBe(first);
    expect(await loadDesktopUi("en")).toBe(DESKTOP_UI.en);
    expect(loadedDesktopUi("en")).toBe(DESKTOP_UI.en);
    expect(readyDesktopUi("en")).toBe(DESKTOP_UI.en);
    expect(hasFirstDesktopUi("en")).toBe(true);
    expect(firstDesktopUi("en")).toBe(DESKTOP_UI.en);
  });

  it("forgets a failed load of a language and loads it on the next ask", async () => {
    let calls = 0;
    const loader = createDesktopLoader({
      da: () => Promise.resolve(DESKTOP_UI.da),
      en: () => (++calls === 1 ? Promise.reject(new Error("Failed to fetch dynamically imported module")) : Promise.resolve(DESKTOP_UI.en)),
    });
    await expect(loader.load("en")).rejects.toThrow("dynamically imported");
    expect(loader.loaded("en")).toBeUndefined();
    expect(() => loader.ready("en")).toThrow();
    expect(await loader.load("en")).toBe(DESKTOP_UI.en);
    expect(loader.ready("en")).toBe(DESKTOP_UI.en);
    expect(calls).toBe(2);
    // Asked again, it is there and nothing is fetched.
    await loader.load("en");
    expect(calls).toBe(2);
  });
});

// The review of #50: clearing the web build's files on signing out deletes the person's directory, the commitments and the monthly
// closes in it too, so the label names them; and a close's "can't be changed or deleted" is said of Omnie, with the clearing noted.
describe("what clearing the web build's files removes", () => {
  it("names the commitments and the monthly closes where it is chosen, in Danish and English", () => {
    expect(DESKTOP_UI.da.portal.clearHint).toMatch(/disponeringer/);
    expect(DESKTOP_UI.da.portal.clearHint).toMatch(/månedsafslutninger/);
    expect(DESKTOP_UI.en.portal.clearHint).toMatch(/commitments/);
    expect(DESKTOP_UI.en.portal.clearHint).toMatch(/monthly closes/);
  });

  it("is said where a close is said to be unchangeable", () => {
    expect(DESKTOP_UI.da.closes.final).toMatch(/i Omnie/);
    expect(DESKTOP_UI.en.closes.final).toMatch(/in Omnie/);
    expect(DESKTOP_UI.da.closes.finalWeb).toMatch(/ryd/i);
    expect(DESKTOP_UI.en.closes.finalWeb).toMatch(/clear/i);
  });
});

// The second review of #50: one Danish word for a close's fingerprint, "fingeraftryk", as the strings that came first say it.
describe("the Danish word for a fingerprint", () => {
  it("is fingeraftryk throughout", () => {
    const all = JSON.stringify(DESKTOP_UI.da);
    expect(all).toMatch(/fingeraftryk/);
    expect(all).not.toMatch(/fingerprint/i);
  });
});

// The fourth review of #50: a key file left half-written by a crash answers unreadable for good; the desktop's words say where it is
// and that it may be moved aside (it was never used), and nothing deletes it.
describe("an unreadable fingerprint key on the desktop", () => {
  it("says where the file is and that it can be moved aside", () => {
    for (const lang of ["da", "en"] as const) {
      const said = DESKTOP_UI[lang].app.errors["closes-key-unreadable"];
      expect(said).toMatch(/closes\.key/);
      expect(said).toMatch(lang === "da" ? /indstillingsmappe/ : /settings folder/);
      expect(said).toMatch(lang === "da" ? /[Ff]lyt/ : /[Mm]ove/);
    }
  });
});

// The QC of 2026-12-20: British English shortens September to "Sept" (CLDR) and every other month to three letters, so
// a month axis read "Aug Sept Oct". Omnie writes "Sep" with the others.
describe("September, short", () => {
  it("is three letters, as every other month", () => {
    const sep = new Date("2026-09-03T00:00:00Z");
    expect(formatMonth("en", "2026-09", "short")).toBe("Sep 2026");
    expect(shortDates("en", { month: "short", timeZone: "UTC" }).format(sep)).toBe("Sep");
    expect(shortDates("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(sep)).toBe("3 Sep");
    expect(shortDates("en", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(sep)).toBe("Thu 3 Sep");
    expect(shortDates("en", { month: "short", timeZone: "UTC" }).format(new Date("2026-10-01T00:00:00Z"))).toBe("Oct");
    expect(shortDates("da", { month: "short", timeZone: "UTC" }).format(sep)).toBe("sep.");
  });
});

// A span of months, as Nøgletal's Ind og ud says the months taken (place 4 of docs/plans/thinking-out-loud.md).
describe("a span of months", () => {
  it("says the year once where both months share it, and one month as itself", () => {
    expect(formatMonthSpan("da", "2026-09", "2026-12")).toBe("september–december 2026");
    // English sets the dash between spaces, thin ones or plain as the engine's ICU has it (Node's thin, Bun's plain).
    expect(formatMonthSpan("en", "2026-09", "2026-12")).toMatch(/^September[\u2009 ]–[\u2009 ]December 2026$/u);
    expect(formatMonthSpan("da", "2026-09", "2026-09")).toBe("september 2026");
    // Across a new year each month keeps its year (the dash's spacing is the platform's).
    const across = formatMonthSpan("da", "2026-11", "2027-02");
    expect(across.indexOf("november 2026")).toBe(0);
    expect(across.endsWith("februar 2027")).toBe(true);
    expect(formatMonthSpan("en", "2026-08", "2026-09")).toMatch(/^August[\u2009 ]–[\u2009 ]September 2026$/u);
    expect(formatMonthSpan("da", "x", "2026-09")).toBe("x – september 2026");
  });
});
