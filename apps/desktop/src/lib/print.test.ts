import { describe, expect, it } from "vitest";
import { PAPER, paperWidth } from "./print.ts";

describe("a page on paper", () => {
  it("is as wide as it is on a computer, so its pictures stay as drawn", () => {
    expect(paperWidth(1004)).toBe(1004);
    expect(paperWidth(1108.4)).toBe(1108);
  });
  it("is a computer's page from a phone or a very wide window", () => {
    expect(paperWidth(362)).toBe(PAPER);
    expect(paperWidth(1760)).toBe(PAPER);
    expect(paperWidth(0)).toBe(PAPER);
  });
});
