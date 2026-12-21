import { describe, expect, it } from "vitest";
import { startPlace } from "./start-place.ts";

const TODAY = "2026-12-21";
const at = { offered: true, demo: false, left: "stade", day: "2026-12-18", today: TODAY } as const;

describe("where Omnie opens", () => {
  it("opens on I dag the first time each day, and where it was left later the same day", () => {
    expect(startPlace(at)).toBe("today");
    expect(startPlace({ ...at, day: TODAY })).toBe("stade");
  });
  it("opens where it was left where I dag isn't offered", () => {
    expect(startPlace({ ...at, offered: false })).toBe("stade");
    expect(startPlace({ ...at, offered: false, left: null })).toBe("projects");
  });
  it("opens a new organization on Projekter, where Kom i gang is, and the demo on I dag", () => {
    expect(startPlace({ ...at, left: null, day: null })).toBe("projects");
    expect(startPlace({ ...at, left: null, day: null, demo: true })).toBe("today");
  });
});
