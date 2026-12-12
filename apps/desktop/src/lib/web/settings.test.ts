import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, MAX_SETTINGS_BYTES, parseSettings, serializeSettings } from "./settings.ts";

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));

describe("the web build's settings", () => {
  it("are the defaults where there is no file", () => {
    expect(parseSettings(null)).toEqual({ state: "ok", settings: DEFAULT_SETTINGS });
  });
  it("round-trip", () => {
    const settings = { version: 1, organizationName: "Eksempel Altaner A/S", source: "files" } as const;
    expect(parseSettings(serializeSettings(settings))).toEqual({ state: "ok", settings });
  });
  it("fill what a file leaves out", () => {
    expect(parseSettings(bytes({ version: 1 }))).toEqual({ state: "ok", settings: DEFAULT_SETTINGS });
  });
  it.each([
    ["not JSON", "{"],
    ["not an object", "[]"],
    ["null", "null"],
    ["another version", { version: 2 }],
    ["no version", {}],
    ["a field it doesn't know", { version: 1, extra: true }],
    ["a source that isn't one", { version: 1, source: "cloud" }],
    ["a name that isn't text", { version: 1, organizationName: 3 }],
    ["a name too long", { version: 1, organizationName: "x".repeat(201) }],
  ])("report %s as corrupt, never as empty", (_what, value) => {
    expect(parseSettings(bytes(value))).toEqual({ state: "corrupt" });
  });
  it("report a file past the bound as corrupt without parsing it", () => {
    expect(parseSettings(new Uint8Array(MAX_SETTINGS_BYTES + 1).fill(32))).toEqual({ state: "corrupt" });
  });
  it("report bytes that aren't UTF-8 as corrupt", () => {
    expect(parseSettings(new Uint8Array([0x7b, 0xff, 0x7d]))).toEqual({ state: "corrupt" });
  });
});
