import { describe, expect, it } from "vitest";
import { addressOf, atAddress, recordAddress } from "./address.ts";

describe("addresses", () => {
  it("says a place, and a project by its number", () => {
    expect([addressOf("paymentPlans"), addressOf("projects", "036"), addressOf("projects", "A/1 æ")]).toEqual([
      "#/betalingsplaner",
      "#/projekter/036",
      "#/projekter/A%2F1%20%C3%A6",
    ]);
  });

  it("reads back what it says", () => {
    expect(atAddress(addressOf("keyFigures"))).toEqual({ place: "keyFigures", project: null });
    expect(atAddress(addressOf("projects", "A/1 æ"))).toEqual({ place: "projects", project: "A/1 æ" });
  });

  it("says a part of a project, and opens the project itself for a part it doesn't have", () => {
    expect(addressOf("projects", "036", "money")).toBe("#/projekter/036/betaling");
    expect(atAddress("#/projekter/036/betaling")).toEqual({ place: "projects", project: "036", part: "money" });
    expect(addressOf("projects", "036", "all")).toBe("#/projekter/036/alt");
    expect(atAddress("#/projekter/036/alt")).toEqual({ place: "projects", project: "036", part: "all" });
    expect(atAddress("#/projekter/036/ukendt")).toEqual({ place: "projects", project: "036" });
    expect(atAddress("#/projekter/036")).toEqual({ place: "projects", project: "036" });
  });

  it("says a kept record of a place by its id, and the list for one with none", () => {
    const id = "0f9b7a52-6c1e-4d3a-9b8f-1f2e3d4c5b6a";
    expect(recordAddress("calculations", id)).toBe(`#/kalkulationer/${id}`);
    expect(atAddress(`#/kalkulationer/${id}`)).toEqual({ place: "calculations", project: null, record: id });
    expect(recordAddress("budgets", null)).toBe("#/budgetter");
    // Only a place whose records have a page, and only an id as Omnie makes them: never a name.
    expect(atAddress(`#/noegletal/${id}`)).toBeNull();
    expect(atAddress("#/kalkulationer/Skovvej")).toBeNull();
    expect(recordAddress("budgets", "Skovvej 3")).toBe("#/budgetter");
  });

  it("is null for what isn't Omnie's", () => {
    for (const hash of ["", "#", "#/", "#/ukendt", "#/stade/036", "#/projekter/%E0%A4%A", "#/projekter/1/2", "#main"]) {
      expect(atAddress(hash)).toBeNull();
    }
  });
});
