import { describe, expect, it } from "vitest";
import { createLangChooser, loadStoredLang, startedWithoutStoredLang } from "./lang.ts";

describe("the language chooser", () => {
  it("applies a language once its catalogue is here", async () => {
    const applied: string[] = [];
    createLangChooser(
      () => Promise.resolve(),
      (l) => applied.push(l),
      () => applied.push("failed"),
    )("en");
    await Promise.resolve();
    await Promise.resolve();
    expect(applied).toEqual(["en"]);
  });

  it("ends on the later of two choices in a row, whichever answers last", async () => {
    const answers: Record<string, () => void> = {};
    const applied: string[] = [];
    const choose = createLangChooser(
      (l) => new Promise<void>((resolve) => (answers[l] = resolve)),
      (l) => applied.push(l),
      () => applied.push("failed"),
    );
    choose("en");
    choose("da");
    answers.da?.();
    answers.en?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(applied).toEqual(["da"]);
  });

  it("applies nothing and reports a failure of the choice that is still the latest", async () => {
    const events: string[] = [];
    const choose = createLangChooser(
      (l) => (l === "en" ? Promise.reject(new Error("gone")) : Promise.resolve()),
      (l) => events.push(`apply ${l}`),
      (e) => events.push(`fail ${(e as Error).message}`),
    );
    choose("en");
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual(["fail gone"]);
    // A failure of a choice already replaced is not reported.
    const late: string[] = [];
    let reject: (e: Error) => void = () => {};
    const second = createLangChooser(
      (l) => (l === "en" ? new Promise((_, r) => (reject = r)) : Promise.resolve()),
      (l) => late.push(`apply ${l}`),
      () => late.push("fail"),
    );
    second("en");
    second("da");
    reject(new Error("late"));
    await new Promise((r) => setTimeout(r, 0));
    expect(late).toEqual(["apply da"]);
  });
});

describe("the stored language at start", () => {
  it("is there when it loads", async () => {
    expect(await loadStoredLang(() => Promise.resolve(), "en", 50)).toBe(true);
    expect(startedWithoutStoredLang()).toBe(false);
  });

  it("falls back, and says so, when it fails", async () => {
    expect(await loadStoredLang(() => Promise.reject(new Error("404")), "en", 50)).toBe(false);
    expect(startedWithoutStoredLang()).toBe(true);
  });

  it("falls back at the timeout when the request never answers", async () => {
    // A real, short wait: bun's test runner has no async fake timers.
    const started = Date.now();
    expect(await loadStoredLang(() => new Promise(() => {}), "en", 40)).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
    expect(startedWithoutStoredLang()).toBe(true);
  });
});
