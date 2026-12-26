import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// An icon that is only drawn once Regneark is loaded (icons-sheet.ts) is nothing at all anywhere else, without an error: so a
// file that names one loads it.
describe("a spreadsheet's own icons", () => {
  it("are loaded by every file that names one", () => {
    const root = new URL(".", import.meta.url);
    const sheet = readFileSync(new URL("icons-sheet.ts", root), "utf8");
    const names = [...sheet.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(5);
    const naming = new RegExp(`(?:name|icon)[=:] ?\\{?"(?:${names.join("|")})"`);
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    const users = files.filter((f) => naming.test(readFileSync(new URL(f, root), "utf8")));
    expect(users.length).toBeGreaterThan(0);
    for (const f of users) expect(readFileSync(new URL(f, root), "utf8"), f).toContain('icons-sheet.ts"');
  });
});
