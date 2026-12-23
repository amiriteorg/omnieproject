import { describe, expect, it } from "vitest";
import { PLAIN } from "./grid.ts";
import { keptView } from "./grid-view.ts";
import { shownLook } from "./look.ts";

const FIELDS = [
  { key: "name", kind: "text" },
  { key: "status", kind: "choice" },
  { key: "spent", kind: "amount" },
] as const;

describe("a grid's view, as it is kept on the computer", () => {
  it("lets go of a filter on names, and keeps the others", () => {
    const view = {
      ...PLAIN,
      group: "status",
      filters: { name: { is: ["Eksempelvej 7"] }, status: { is: ["over"] }, spent: { from: "1000", to: null } },
    };
    expect(keptView(view, FIELDS)).toEqual({
      ...view,
      filters: { status: { is: ["over"] }, spent: { from: "1000", to: null } },
    });
    expect(JSON.stringify(keptView(view, FIELDS))).not.toContain("Eksempelvej");
  });
});

describe("the looks a place offers", () => {
  const offered = (listed: boolean, compact: boolean) => ["grid", "tiles", "list"].filter((l) => shownLook(l, listed, compact));
  it("is the sheet and the tiles on a computer, with the list only for who came with it", () => {
    expect(offered(false, false)).toEqual(["grid", "tiles"]);
    expect(offered(true, false)).toEqual(["grid", "tiles", "list"]);
  });
  it("is never the sheet on a phone", () => {
    expect(offered(false, true)).toEqual(["tiles", "list"]);
  });
});
