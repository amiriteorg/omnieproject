import { describe, expect, it } from "vitest";
import { parseTyped, toTyped } from "./typed.ts";

describe("typed amounts", () => {
  it("reads Danish amounts, with thousands only in groups of three", () => {
    expect(parseTyped("12500", "da")).toBe("12500");
    expect(parseTyped("12.500", "da")).toBe("12500");
    expect(parseTyped("1.234.567,5", "da")).toBe("1234567.5");
    expect(parseTyped("12500,50", "da")).toBe("12500.50");
    expect(parseTyped("007", "da")).toBe("7");
    expect(parseTyped("0", "da")).toBe("0");
  });

  it("refuses what could mean two things, instead of guessing", () => {
    for (const t of ["12.5", "1.5", "1.2.3.4", "12,500.5", "-5", "", "12,5,0", "1e5"]) expect(parseTyped(t, "da"), t).toBeNull();
    for (const t of ["12,5", "1,2,3", "12.500,5", "-5"]) expect(parseTyped(t, "en"), t).toBeNull();
  });

  it("reads English amounts", () => {
    expect(parseTyped("12,500.25", "en")).toBe("12500.25");
    expect(parseTyped("12.5", "en")).toBe("12.5");
  });

  it("shows stored amounts the way they are typed back", () => {
    expect(parseTyped(toTyped("86543.36", "da"), "da")).toBe("86543.36");
    expect(parseTyped(toTyped("86543.36", "en"), "en")).toBe("86543.36");
  });
});
