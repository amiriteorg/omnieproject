import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { makeCode } from "./connect-setup-code.ts";

// Invented settings only.
const URL = "https://e-conomic.omnie.dk";
const ORG = "7c1e2f4a-0000-4000-8000-000000000001";
const ORG_TOKEN = "omnie-pt-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SERVICE_TOKEN = "invented-token-0123456789abcdefghijklmnopqrstuvwxyz";
const decode = (code: string) => JSON.parse(Buffer.from(code.replace("omnie-connect-1.", ""), "base64url").toString("utf8"));

describe("setup codes", () => {
  it("carries an organization's own token, trimmed, with the settings the app reads", () => {
    const made = makeCode({ url: `${URL}/`, organizationId: ORG, token: `  ${ORG_TOKEN}\n`, organizationName: "Eksempel ApS" });
    expect(made.ok).toBe(true);
    if (made.ok) expect(decode(made.code)).toEqual({ url: URL, organizationId: ORG, token: ORG_TOKEN, organizationName: "Eksempel ApS" });
  });

  it("refuses the service token, which reads every organization, unless told so", () => {
    const refused = makeCode({ url: URL, organizationId: ORG, token: SERVICE_TOKEN });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toMatch(/isn't an organization's own token/);
    expect(makeCode({ url: URL, organizationId: ORG, token: SERVICE_TOKEN, anyOrganization: true }).ok).toBe(true);
  });

  it("makes the very code the app's own test reads, so the two never drift apart", () => {
    const made = makeCode({
      url: URL,
      organizationId: ORG,
      token: SERVICE_TOKEN,
      organizationName: "Eksempel Altaner A/S",
      anyOrganization: true,
    });
    expect(made.ok).toBe(true);
    const rust = readFileSync(new globalThis.URL("../apps/desktop/src-tauri/src/setup.rs", import.meta.url), "utf8");
    if (made.ok) expect(rust).toContain(`parse("${made.code}")`);
  });

  it.each([
    ["http://e-conomic.omnie.dk", ORG, ORG_TOKEN, undefined],
    ["https://E-conomic.omnie.dk", ORG, ORG_TOKEN, undefined],
    ["https://u@h.dk", ORG, ORG_TOKEN, undefined],
    ["https://h.dk:99999", ORG, ORG_TOKEN, undefined],
    ["https://h.dk/path", ORG, ORG_TOKEN, undefined],
    [URL, ORG.toUpperCase(), ORG_TOKEN, undefined],
    [URL, ORG, "short", undefined],
    [URL, ORG, "omnie-pt-", undefined],
    [URL, ORG, ORG_TOKEN, "   "],
    [URL, ORG, ORG_TOKEN, "a‮b"],
    [URL, ORG, ORG_TOKEN, "x".repeat(201)],
  ])("refuses %s / %s / %s / %j", (url, organizationId, token, organizationName) => {
    expect(makeCode({ url, organizationId, token, organizationName }).ok).toBe(false);
  });
});
