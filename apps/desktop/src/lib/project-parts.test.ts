import { describe, expect, it } from "vitest";
import { OPENABLE } from "./folds.ts";
import { PART_WORDS, PARTS, partAt, partOf, SECTIONS_OF, WHOLE } from "./project-parts.ts";

describe("a project's parts", () => {
  it("has every section a person can open in exactly one of them, so none is out of reach", () => {
    for (const section of OPENABLE) {
      expect(
        PARTS.filter((p) => SECTIONS_OF[p].includes(section)),
        section,
      ).toHaveLength(1);
    }
    expect(partOf("no-such-section")).toBeNull();
  });

  it("is found by its word in the address, each its own", () => {
    for (const p of [...PARTS, WHOLE] as const) expect(partAt(PART_WORDS[p])).toBe(p);
    expect(new Set(Object.values(PART_WORDS)).size).toBe(PARTS.length + 1);
    expect(partAt("ukendt")).toBeNull();
    expect(partAt(undefined)).toBeNull();
  });
});
