import { describe, expect, it } from "vitest";
import { EchoGuard } from "./echo.ts";

describe("search box echoes", () => {
  it("ignores its own values coming back late, in any interleaving with typing", () => {
    const g = new EchoGuard();
    g.sent("8");
    g.sent("81");
    expect(g.external("8")).toBe(false); // arrives after "81" was typed: not taken
    g.sent("811");
    expect(g.external("81")).toBe(false);
    expect(g.external("811")).toBe(false);
  });

  it("takes a value it once sent when it comes back later, as with the back button", () => {
    const g = new EchoGuard();
    for (const v of ["8", "81", "811"]) g.sent(v);
    for (const v of ["8", "81", "811"]) expect(g.external(v)).toBe(false);
    g.sent(""); // clear filters
    expect(g.external("")).toBe(false);
    expect(g.external("811")).toBe(true); // back
  });

  it("takes anything it didn't send", () => {
    const g = new EchoGuard();
    g.sent("a");
    expect(g.external("view")).toBe(true);
    expect(g.external("a")).toBe(true); // forgotten once something else arrived
  });

  it("settles a repeated value by its newest copy when only that echo arrives", () => {
    const g = new EchoGuard();
    for (const v of ["8", "81", "8"]) g.sent(v);
    expect(g.external("8")).toBe(false);
    expect(g.external("81")).toBe(true); // back to "81" later
  });
});
