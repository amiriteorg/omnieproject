import { describe, expect, it } from "vitest";
import { fromDanish, toDanish } from "./danish.ts";

describe("a formula as Danish Excel shows it", () => {
  const pairs = [
    ['IF(A1>0,1.5,"nej, tak")', 'HVIS(A1>0;1,5;"nej, tak")'],
    ["SUMPRODUCT('Type A, ny'!B2:B9,$C$2:$C$9)", "SUMPRODUKT('Type A, ny'!B2:B9;$C$2:$C$9)"],
    ["ROUND(SUM(Tilbud!A1:A3)*1.25,2)", "AFRUND(SUM(Tilbud!A1:A3)*1,25;2)"],
    ["IF(TRUE,1,FALSE)", "HVIS(SAND;1;FALSK)"],
  ] as const;

  it("is translated, and back again, with what stands in quotes left alone", () => {
    for (const [file, danish] of pairs) {
      expect(toDanish(file)).toBe(danish);
      expect(fromDanish(danish)).toBe(file);
    }
  });

  it("takes English typed by habit, small letters, and a function newer than the format", () => {
    expect(fromDanish("sum(a1:a3)*1,25")).toBe("SUM(A1:A3)*1.25");
    expect(fromDanish("IF(A1>0,1.5,2)")).toBe("IF(A1>0,1.5,2)");
    expect(fromDanish("xopslag(a1;b1:b9;c1:c9)")).toBe("_xlfn.XLOOKUP(A1,B1:B9,C1:C9)");
    expect(fromDanish("a1×2−1")).toBe("A1*2-1");
  });

  it("shows one it can't read as the file has it", () => {
    expect(toDanish("A1 § 2")).toBe("A1 § 2");
  });
});
