import { describe, expect, it } from "vitest";
import { oldBy } from "./old-by.ts";

const now = Date.parse("2026-12-26T12:00:00Z");
describe("how old the figures are, beside Hent nyeste", () => {
  it("says nothing of figures under an hour old", () => {
    expect(oldBy("da", "2026-12-26T11:01:00Z", now)).toBeNull();
    expect(oldBy("da", "not a time", now)).toBeNull();
  });
  it("says hours, then days, in few characters", () => {
    expect(oldBy("da", "2026-12-26T06:30:00Z", now)?.replace(/\s/g, "")).toBe("5t");
    expect(oldBy("en", "2026-12-26T06:30:00Z", now)?.replace(/\s/g, "")).toBe("5h");
    expect(oldBy("da", "2026-12-24T11:00:00Z", now)?.replace(/\s/g, "")).toBe("2d");
  });
});
