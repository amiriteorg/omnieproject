import { afterEach, describe, expect, it, vi } from "vitest";
import { installs } from "./install.ts";

const touch = (points: number) => vi.stubGlobal("navigator", { maxTouchPoints: points });
afterEach(() => vi.unstubAllGlobals());

describe("Omnie as an app of its own", () => {
  it("is asked for where the browser asks itself", () => {
    touch(0);
    expect(installs(true, undefined)).toBe("ask");
  });

  it("is done by hand in Safari on an iPhone or iPad, and not from its icon", () => {
    touch(5);
    expect(installs(false, false)).toBe("by-hand");
    expect(installs(false, true)).toBeNull();
  });

  it("is offered nowhere else: a computer's Safari, Firefox, the desktop's own", () => {
    touch(0);
    expect(installs(false, false)).toBeNull();
    expect(installs(false, undefined)).toBeNull();
  });
});
