import { describe, expect, test } from "vitest";
import { sameView, stateOf, viewIn } from "./view-history.ts";

describe("view history", () => {
  test("a view kept in an entry reads back as itself", () => {
    const view = { kind: "project", key: "036", from: "projects" };
    expect(viewIn(stateOf(view))).toEqual(view);
  });

  test.each([null, undefined, 1, "projects", {}, { other: { kind: "projects" } }, { omnieView: null }, { omnieView: { kind: 4 } }])(
    "an entry the app didn't write, %j, holds no view",
    (state) => {
      expect(viewIn(state)).toBeNull();
    },
  );

  test("the same place is the same view; another project is not", () => {
    expect(sameView({ kind: "crew" }, { kind: "crew" })).toBe(true);
    expect(sameView({ kind: "project", key: "036", from: "projects" }, { kind: "project", key: "038", from: "projects" })).toBe(false);
  });
});
