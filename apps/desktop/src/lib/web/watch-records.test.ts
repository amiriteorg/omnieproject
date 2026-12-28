import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdsUnsaved } from "../unsaved.ts";
import { FRESH, type KeptRecords, keptRecords } from "./kept-records.ts";
import { watchRecords } from "./watch-records.ts";

let unsaved = false;
holdsUnsaved(() => unsaved);

describe("a page whose person is no longer signed in", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    unsaved = false;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const answering = (status: number): KeptRecords =>
    keptRecords("org", async () => new Response(JSON.stringify(status === 200 ? { mark: "1" } : { error: "signed_out" }), { status }));

  it("is left for the sign-in page, within a quarter of a minute", async () => {
    const leave = vi.fn();
    const stop = watchRecords(answering(401), leave);
    await vi.advanceTimersByTimeAsync(FRESH);
    expect(leave).toHaveBeenCalledOnce();
    stop();
  });

  it("stays while there is work not saved", async () => {
    unsaved = true;
    const leave = vi.fn();
    const stop = watchRecords(answering(401), leave);
    await vi.advanceTimersByTimeAsync(FRESH);
    expect(leave).not.toHaveBeenCalled();
    stop();
  });

  it("stays where the portal answers, or can't", async () => {
    for (const status of [200, 503]) {
      const leave = vi.fn();
      const stop = watchRecords(answering(status), leave);
      await vi.advanceTimersByTimeAsync(FRESH);
      expect(leave).not.toHaveBeenCalled();
      stop();
    }
  });
});
