import { afterEach, describe, expect, it } from "vitest";
import { addView, readViews, sameSearch, writeViews } from "./views.ts";

const g = globalThis as { localStorage?: unknown };

function stubStorage(initial: Record<string, string> = {}, fail = false) {
  const data = new Map(Object.entries(initial));
  g.localStorage = {
    getItem: (k: string) => {
      if (fail) throw new Error("blocked");
      return data.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (fail) throw new Error("blocked");
      data.set(k, v);
    },
  };
  return data;
}

afterEach(() => {
  delete g.localStorage;
});

describe("saved views", () => {
  it("keeps views in this browser, newest first, a name used again replacing the old one", () => {
    stubStorage();
    const one = addView([], { name: "Overskridelser", search: { flags: "overrun" } });
    const two = addView(one, { name: "Salg", search: { flags: "below-sale", base: "sales" } });
    writeViews(addView(two, { name: "Overskridelser", search: { flags: "overrun,warnings" } }));
    expect(readViews().map((v) => [v.name, v.search.flags])).toEqual([
      ["Overskridelser", "overrun,warnings"],
      ["Salg", "below-sale"],
    ]);
  });

  it("reads back only what it understands, and starts empty when storage fails", () => {
    stubStorage({
      "omnie.projectViews": JSON.stringify([{ name: "x", search: { flags: "nope,overrun", evil: "1" } }, { name: 3 }, "junk"]),
    });
    expect(readViews()).toEqual([{ name: "x", search: { flags: "overrun" } }]);
    stubStorage({ "omnie.projectViews": "{not json" });
    expect(readViews()).toEqual([]);
    stubStorage({}, true);
    expect(readViews()).toEqual([]);
    expect(() => writeViews([{ name: "y", search: {} }])).not.toThrow();
  });

  it("matches a view whatever order its keys come in", () => {
    expect(sameSearch({ flags: "overrun", base: "sales" }, { base: "sales", flags: "overrun" })).toBe(true);
    expect(sameSearch({ flags: "overrun" }, { flags: "overrun", q: "8" })).toBe(false);
  });
});
