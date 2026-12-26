import { type DesktopUi, desktopDa, desktopEn } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { ProjectRow } from "./ipc.ts";
import { findPlaces, findProjects, findRecords, fold, type PaletteRecord } from "./palette.ts";

const project = (number: string, name: string) => ({ key: `plan:${number}`, number, name }) as ProjectRow;
const rows = [
  project("036", "Strandvejen 12"),
  project("038", "Østerbrogade 88"),
  project("039", "Amagerbrogade 140"),
  project("041", "Frederiksberg Allé 3, bagbygning"),
  project("47", "Valby Langgade 60"),
  project("136", "Café Strand"),
];
const found = (q: string) => findProjects(rows, q).map((r) => r.number);

describe("findProjects", () => {
  it("is every project, in order, for nothing typed", () => {
    expect(found("  ")).toEqual(["036", "038", "039", "041", "47", "136"]);
  });

  it("puts a number that starts with what was typed first, leading zeros or not", () => {
    expect(found("36")).toEqual(["036", "136"]);
    expect(found("047")).toEqual(["47"]);
  });

  it("then a name that starts with it, then one that holds it", () => {
    expect(found("strand")).toEqual(["036", "136"]);
    expect(found("café")).toEqual(["136"]);
  });

  it("finds a calculation by its name, or by its project's number, as a project is", () => {
    const calculations = [
      { id: "a", number: "", name: "Eksempelvej 7, tilbud" },
      { id: "b", number: "048", name: "Lyngby Hovedgade 22, solgt" },
    ];
    const ids = (q: string) => findProjects(calculations, q).map((c) => c.id);
    expect(ids("eksempel")).toEqual(["a"]);
    expect(ids("48")).toEqual(["b"]);
    expect(ids("7")).toEqual(["a"]);
    expect(ids("strand")).toEqual([]);
  });

  it("finds every word, anywhere, in any case, accents aside", () => {
    expect(found("AMAGER 140")).toEqual(["039"]);
    expect(found("brogade")).toEqual(["038", "039"]);
    expect(found("alle 3")).toEqual(["041"]);
    expect(found("cafe")).toEqual(["136"]);
  });

  // Ø, Æ and Å are letters of their own in Danish, not O, AE and A with a mark (the review of #36: Å became A).
  it("keeps Æ, Ø and Å their own letters, however Å is written", () => {
    expect(fold("Østerbro")).toBe("østerbro");
    expect(found("øster")).toEqual(["038"]);
    expect(found("oster")).toEqual([]);
    expect(fold("Århus Ærø")).toBe("århus ærø");
    expect(fold("A\u030Arhus")).toBe("århus");
    const nordic = [project("1", "Århus Havn"), project("2", "Arne Jacobsens Allé")];
    expect(findProjects(nordic, "år").map((r) => r.number)).toEqual(["1"]);
    expect(findProjects(nordic, "arhus")).toEqual([]);
  });

  // The re-check of #36: lowered before decomposing, a compatibility letter kept its capital.
  it("ends in lower case, whatever a letter decomposes into", () => {
    expect(fold("ℍotel Ⅻ")).toBe("hotel xii");
    expect(fold("Müller Señor Crème")).toBe("muller senor creme");
  });

  it("finds nothing for a word no project has", () => {
    expect(found("strand 99")).toEqual([]);
  });
});

// The audit of 2026-12-21 (shell 2): a word's start ranks above a match inside a word ("dg" in "Hovedgade").
describe("findProjects, by a word's start", () => {
  it("puts a project with a word that starts with it before one that only holds it", () => {
    const two = [project("1", "Hovedgade 4"), project("2", "Nørrebrogade 9, DG Byg")];
    expect(findProjects(two, "dg").map((r) => r.number)).toEqual(["2", "1"]);
    expect(findProjects(two, "byg nørre").map((r) => r.number)).toEqual(["2"]);
  });
});

// Gå til's places, in the sidebar's order, as the palette lists them, with the words they are also known by.
const PLACES = [
  "workbooks",
  "calculations",
  "projects",
  "timeline",
  "crew",
  "changeOrders",
  "stade",
  "hours",
  "subcontracts",
  "keyFigures",
  "budgets",
  "paymentPlans",
  "toFix",
  "sources",
  "settings",
] as const;
const places = (ui: DesktopUi) => [
  ...PLACES.map((place) => ({ label: ui.app[place], also: ui.palette.also[place] })),
  { label: ui.calculation.newEstimate, also: ui.palette.also.newCalculation },
  { label: ui.closes.close, also: ui.palette.also.closeMonth },
];
const goes = (ui: DesktopUi, q: string) => findPlaces(places(ui), q).map((p) => p.label);

describe("findPlaces", () => {
  it("is every place, in the sidebar's order, for nothing typed", () => {
    expect(goes(desktopDa, " ")).toEqual(places(desktopDa).map((p) => p.label));
  });

  it("puts a place whose name starts with it before one with a word that does", () => {
    expect(goes(desktopDa, "budget")).toEqual(["Budgetter", "Fejl i Budgetark"]);
    expect(goes(desktopDa, "fejl i budget")).toEqual(["Fejl i Budgetark"]);
  });

  it("finds a place by a word it is also known by, in Danish and English", () => {
    expect(goes(desktopDa, "tilbud")[0]).toBe("Kalkulationer");
    expect(goes(desktopDa, "ny kalk")[0]).toBe("Ny kalkulation");
    expect(goes(desktopDa, "nyt tilbud")[0]).toBe("Ny kalkulation");
    expect(goes(desktopDa, "dg")[0]).toBe("Nøgletal");
    expect(goes(desktopDa, "sprog")[0]).toBe("Indstillinger");
    expect(goes(desktopDa, "tema")[0]).toBe("Indstillinger");
    expect(goes(desktopDa, "mcp")[0]).toBe("Indstillinger");
    expect(goes(desktopDa, "ue")[0]).toBe("Underentreprenører");
    expect(goes(desktopDa, "montør")[0]).toBe("Bemanding");
    expect(goes(desktopDa, "aftaleseddel")[0]).toBe("Tillæg");
    expect(goes(desktopDa, "aftalesedler")[0]).toBe("Tillæg");
    expect(goes(desktopDa, "timeseddel")[0]).toBe("Timer");
    expect(goes(desktopDa, "til at rette")[0]).toBe("Fejl i Budgetark");
    expect(goes(desktopDa, "economic")[0]).toBe("Datakilder");
    expect(goes(desktopEn, "quote")[0]).toBe("Estimates");
    expect(goes(desktopEn, "offer")[0]).toBe("Estimates");
    expect(goes(desktopEn, "fix")[0]).toBe("Budgetark issues");
  });

  it("finds a word inside a name last, and nothing for a word no place has", () => {
    expect(goes(desktopDa, "ark")).toEqual(["Regneark", "Fejl i Budgetark"]);
    expect(goes(desktopDa, "zzz")).toEqual([]);
  });

  it("gives every place words it is also known by, in both languages", () => {
    for (const ui of [desktopDa, desktopEn]) {
      for (const p of places(ui)) expect(p.also.split(",").every((w) => w.trim() !== "")).toBe(true);
    }
  });
});

describe("what is written, found by name", () => {
  const records: PaletteRecord[] = [
    { kind: "invoice", id: "b1", number: "038", name: "Fugemester Nord ApS KF-131" },
    { kind: "person", id: "p1", number: "", name: "Nora Bech" },
    { kind: "firm", id: "f1", number: "038", name: "Fugemester Nord ApS" },
    { kind: "calculation", id: "c1", number: "038", name: "Nordre Fasanvej 3", offer: "2026-014" },
  ];
  const ids = (query: string) => findRecords(records, query).map((r) => r.id);
  it("comes a kind at a time: calculations, firms, people, invoices", () => {
    expect(ids("nor")).toEqual(["c1", "f1", "p1", "b1"]);
  });
  it("finds a number with its hyphen or without", () => {
    expect(ids("KF-131")).toEqual(["b1"]);
    expect(ids("kf131")).toEqual(["b1"]);
  });
  it("finds a calculation by its offer's number", () => {
    expect(ids("2026-014")).toEqual(["c1"]);
    expect(ids("2026014")).toEqual(["c1"]);
  });
  it("finds a customer, by their name alone and not by their offer's number", () => {
    const customer: PaletteRecord = {
      kind: "customer",
      id: "k1",
      number: "",
      name: "Ejerforeningen Havnen",
      of: "Facade",
      offer: "2026-014",
    };
    const with1 = (query: string) => findRecords([...records, customer], query).map((r) => r.id);
    expect(with1("ejerfor")).toEqual(["k1"]);
    expect(with1("2026-014")).toEqual(["c1"]);
  });
  it("finds a project's own by its number, and nothing that doesn't fit", () => {
    expect(ids("38")).toEqual(["c1", "f1", "b1"]);
    expect(ids("sten")).toEqual([]);
  });
});
