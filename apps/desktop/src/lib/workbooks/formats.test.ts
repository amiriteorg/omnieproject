import { describe, expect, it } from "vitest";
import { decimals, formatNameOf } from "./formats.ts";

describe("number formats", () => {
  it("are named as a person means them, the file's own ones too", () => {
    expect(
      ["General", "#,##0;[Red]-#,##0", "#,##0.00", "0%", "yyyy-mm-dd", '#,##0.00" kr."', "[h]:mm", "0.00E+00"].map(formatNameOf),
    ).toEqual(["general", "whole", "exact", "percent", "date", "kroner", "date", "custom"]);
  });

  it("take a figure more, or one fewer, in every part of them", () => {
    expect(decimals("#,##0;[Red]-#,##0", true)).toBe("#,##0.0;[Red]-#,##0.0");
    expect(decimals('#,##0.00" kr."', false)).toBe('#,##0.0" kr."');
    expect(decimals("0.0%", false)).toBe("0%");
    expect(decimals("0%", false)).toBe("0%");
    expect(decimals("General", true)).toBe("0.0");
    expect(decimals("dd-mm-yyyy", true)).toBe("dd-mm-yyyy");
  });
});
