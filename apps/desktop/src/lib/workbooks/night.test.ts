import { describe, expect, it } from "vitest";
import { nightFill, nightInk, nightLine } from "./night.ts";

const light = (hex: string) => Number.parseInt(hex.slice(1, 3), 16) / 255;

describe("a file's colours on a dark page", () => {
  it("turns the greys round, so what stands out on paper stands out at night", () => {
    const [title, note] = [nightInk("#0f0f0e", null), nightInk("#6b6b66", null)];
    expect(light(title)).toBeGreaterThan(0.85);
    expect(light(note)).toBeGreaterThan(0.55);
    expect(light(title)).toBeGreaterThan(light(note));
    expect(light(nightFill("#f4f4f1"))).toBeLessThan(0.2);
    // The strong line under the heads stays the strong one.
    expect(light(nightLine("#1c1c1a"))).toBeGreaterThan(light(nightLine("#e4e4df")) + 0.4);
  });
  it("keeps white writing white on a coloured cell, and a colour a colour", () => {
    expect(nightInk("#ffffff", "#0070c0")).toBe("#ffffff");
    expect(light(nightInk("#000000", "#fff8dc"))).toBeGreaterThan(0.85);
    expect(nightInk("#c42f1a", null)).toContain("#c42f1a");
    expect(nightFill("#fff8dc")).toContain("#fff8dc");
    // White on a black band becomes black on a white one.
    expect([light(nightInk("#ffffff", "#1c1c1a")), light(nightFill("#1c1c1a"))]).toEqual([expect.closeTo(0.2, 1), expect.closeTo(0.87, 1)]);
  });
});
