import { afterEach, describe, expect, it } from "vitest";
import { recall, remember } from "./remember.ts";

// A storage for the tests, as the webview's localStorage behaves; and one that refuses everything.
function storage(refuse = false) {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => {
      if (refuse) throw new Error("denied");
      return items.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (refuse) throw new Error("full");
      items.set(k, v);
    },
  };
}
const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterEach(() => {
  if (real) Object.defineProperty(globalThis, "localStorage", real);
  else Reflect.deleteProperty(globalThis, "localStorage");
});
const use = (s: ReturnType<typeof storage>) => Object.defineProperty(globalThis, "localStorage", { value: s, configurable: true });

describe("recall and remember", () => {
  const places = ["projects", "timeline", "toFix", "sources"] as const;

  it("gives back a remembered choice", () => {
    use(storage());
    remember("omnie.place", "timeline");
    expect(recall("omnie.place", places, "projects")).toBe("timeline");
  });

  it("gives the default for nothing remembered, or anything it may not be", () => {
    use(storage());
    expect(recall("omnie.place", places, "projects")).toBe("projects");
    remember("omnie.place", "settings");
    expect(recall("omnie.place", places, "projects")).toBe("projects");
    remember("omnie.place", "__proto__");
    expect(recall("omnie.place", places, "projects")).toBe("projects");
  });

  it("gives the default, and stays quiet, when the storage refuses", () => {
    use(storage(true));
    expect(() => remember("omnie.place", "timeline")).not.toThrow();
    expect(recall("omnie.place", places, "projects")).toBe("projects");
  });
});
