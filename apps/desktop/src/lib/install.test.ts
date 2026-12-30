import { describe, expect, it } from "vitest";
import { installs } from "./install.ts";

describe("Omnie as an app of its own", () => {
  it("is asked for where the browser asks itself", () => {
    expect(installs({ asks: true, standalone: undefined, touch: false })).toBe("ask");
  });

  it("is done by hand in Safari on an iPhone or iPad, and not from its icon", () => {
    expect(installs({ asks: false, standalone: false, touch: true })).toBe("by-hand");
    expect(installs({ asks: false, standalone: true, touch: true })).toBeNull();
  });

  it("is offered nowhere else: a computer's Safari, Firefox, the desktop's own", () => {
    expect(installs({ asks: false, standalone: false, touch: false })).toBeNull();
    expect(installs({ asks: false, standalone: undefined, touch: true })).toBeNull();
  });
});
