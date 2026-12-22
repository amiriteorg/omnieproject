import { describe, expect, it } from "vitest";
import { currentSection } from "./current-section.ts";

const at = (...tops: number[]) => tops.map((top, i) => ({ id: `s${i}`, top }));
const page = { bar: 100, foot: 800, left: 5000, whole: 6000 };

describe("the section being read", () => {
  it("is the last whose heading has reached the bar", () => {
    expect(currentSection(at(-400, 90, 500), page)).toBe("s1");
  });

  it("is the first before any has, and none where there are none", () => {
    expect(currentSection(at(300, 600), { ...page, left: 6000 })).toBe("s0");
    expect(currentSection([], page)).toBeNull();
  });

  it("is the last one at the page's end, though it can't reach the bar", () => {
    expect(currentSection(at(-900, 300, 700), { ...page, left: 0 })).toBe("s2");
    // Most of a windowful from the end, the line is still at the bar; then it moves down.
    expect(currentSection(at(-900, 300, 700), { ...page, left: 350 })).toBe("s0");
    expect(currentSection(at(-900, 300, 700), { ...page, left: 117 })).toBe("s1");
  });

  it("starts at the first on a page that scrolls less than a window, and on one that doesn't scroll", () => {
    expect(currentSection(at(120, 300, 700), { ...page, left: 200, whole: 200 })).toBe("s0");
    expect(currentSection(at(120, 300, 700), { ...page, left: 0, whole: 0 })).toBe("s0");
  });
});
