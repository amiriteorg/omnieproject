import { describe, expect, it } from "vitest";
import type { ProjectRow } from "./ipc.ts";
import { findProjects, fold } from "./palette.ts";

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
