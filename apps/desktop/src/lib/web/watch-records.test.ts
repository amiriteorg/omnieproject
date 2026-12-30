import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FRESH, type KeptRecords, keptRecords } from "./kept-records.ts";
import { watchRecords } from "./watch-records.ts";

// The browser's window, document and timer, stood in for by hand: these run under Bun's own runner too, which has no
// vi.stubGlobal and no timers that wait for a promise.
const STOOD_IN = ["window", "document", "setInterval", "clearInterval"] as const;
const globals = globalThis as unknown as Record<string, unknown>;

describe("a page whose person is no longer signed in", () => {
  const own = STOOD_IN.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const stand = (name: (typeof STOOD_IN)[number], value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  /** How many times they were asked to sign in where they are. */
  let asked = 0;
  let timer: { readonly look: () => void; readonly every: number } | null = null;

  beforeEach(() => {
    timer = null;
    stand("window", new EventTarget());
    stand("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    stand("setInterval", (look: () => void, every: number) => {
      timer = { look, every };
      return 1;
    });
    stand("clearInterval", () => {
      timer = null;
    });
  });
  afterEach(() => {
    for (const [name, was] of own) {
      if (was) Object.defineProperty(globalThis, name, was);
      else delete globals[name];
    }
  });

  const answering = (status: number): KeptRecords =>
    keptRecords("org", async () => new Response(JSON.stringify(status === 200 ? { mark: "1" } : { error: "signed_out" }), { status }));

  /** How many times the page is left once its timer has gone off, and the timer let go with it. */
  const left = async (status: number, unsaved = false, looks = 1): Promise<number> => {
    let times = 0;
    asked = 0;
    const stop = watchRecords(
      answering(status),
      () => {
        times += 1;
      },
      () => unsaved,
      async () => {
        asked += 1;
        return false;
      },
    );
    expect(timer?.every).toBeLessThan(FRESH);
    for (let i = 0; i < looks; i++) {
      timer?.look();
      await new Promise((done) => setTimeout(done, 5));
    }
    stop();
    expect(timer).toBeNull();
    return times;
  };

  it("is left for the sign-in page, within a quarter of a minute", async () => {
    expect(FRESH).toBeLessThanOrEqual(15_000);
    expect(await left(401)).toBe(1);
  });

  it("stays while there is work not saved, and asks them to sign in over it, once", async () => {
    expect(await left(401, true, 3)).toBe(0);
    expect(asked).toBe(1);
  });

  it("stays where the portal answers, or can't", async () => {
    expect(await left(200)).toBe(0);
    expect(await left(503)).toBe(0);
  });
});
