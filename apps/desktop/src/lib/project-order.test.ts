import { expect, it } from "vitest";
import { openAndClosed } from "./project-order.ts";

// Invented projects only. A full case, 2027-01-02: 60 old jobs stood before the 36 open ones everywhere a project is chosen.
it("sets the open projects before the closed ones, each in their own order", () => {
  const old = { number: "701", economic: { closed: true } };
  const now = { number: "801", economic: { closed: false } };
  const sheet = { number: "802", economic: null };
  const typed = { number: "803" };
  expect(openAndClosed([old, now, sheet, typed])).toEqual({ open: [now, sheet, typed], closed: [old] });
  const open = [now, sheet];
  expect(openAndClosed(open).open).toBe(open);
});
