import { describe, expect, it } from "vitest";
import { projectShown } from "./which-project.ts";

// Invented projects only.

const omnie = { key: "omnie:837", number: "837" };
const economic = { key: "economic:c1/837", number: "837" };
const other = { key: "plan:801", number: "801" };

describe("the project a page shows", () => {
  it("is the one of its name", () => {
    expect(projectShown([other, omnie], "omnie:837", "837")).toBe(omnie);
    expect(projectShown([other, omnie], "omnie:837", undefined)).toBe(omnie);
  });

  // A full case, 2027-01-02: Hent nyeste on a job won in Omnie, set up in e-conomic meanwhile, threw the person back to the list.
  it("is still the same one after it came to e-conomic, or got a Budgetark", () => {
    expect(projectShown([other, economic], "omnie:837", "837")).toBe(economic);
  });

  it("is none where it is gone, never seen, or two have its number", () => {
    expect(projectShown([other], "omnie:837", "837")).toBeUndefined();
    expect(projectShown([other, economic], "omnie:837", undefined)).toBeUndefined();
    expect(projectShown([economic, { ...economic, key: "economic:c2/9" }], "omnie:837", "837")).toBeUndefined();
  });
});
