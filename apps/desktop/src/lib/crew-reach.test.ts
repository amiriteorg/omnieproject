import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { crewNames } from "./crew-store.ts";

// The crew plan is the office's: the organization's one plan on the portal (the owner's decision of 2026-12-22, ADR-0010
// amendment 4), this computer's own in the desktop app (2026-12-07; crew.rs holds the Rust side). In the webview only
// views/crew.tsx reads and saves it, through lib/crew-store.ts: Bemanding's page, its panel on a project's page
// (ProjectCrew) and its export, which the person saves themselves; Timer (lib/team-hours.ts) reads the shared one, for who
// is on what and away. No other page (Spørg AI, the other exports, Kilder) can take it along: only lib/ipc.ts names its
// commands, only those files call them or use lib/crew.ts (and lib/cashflow.ts, Penge pr. uge, which only the page uses),
// and the app and a project's page take nothing from views/crew.tsx but the place, the panel, and for Gå til the crew's
// names (crewNames). Found at test time, so a new file is held too.

const SRC = fileURLToPath(new URL("..", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

// Sorted by path: the order a directory lists its entries in differs between file systems (GitHub's runners list
// them otherwise than macOS), and what the checks below compare is which files, not the order they were found in.
const files = sources(SRC)
  .map((path) => ({ file: relative(SRC, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }))
  .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

// An import of lib/crew.ts or lib/cashflow.ts from anywhere in the webview, whatever the path to it, with or without
// its extension, and a dynamic import() too (the review of #75).
const CREW = /(?:from|import\s*\()\s*["'][^"']*\bcrew(?:\.ts)?["']/;
const CASHFLOW = /(?:from|import\s*\()\s*["'][^"']*\bcashflow(?:\.ts)?["']/;

describe("the crew plan in the webview", () => {
  it.each([
    ['import { a } from "./lib/crew.ts";', true],
    ['import { a } from "../lib/crew";', true],
    ['const m = await import("./crew.ts");', true],
    ['import { CrewView } from "./views/crew.tsx";', false],
  ])("knows an import of its helpers when it sees one: %s", (line, found) => {
    expect(CREW.test(line)).toBe(found);
    expect(CASHFLOW.test(line.replace("crew", "cashflow"))).toBe(found);
  });

  it("was looked for in the webview's sources", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.map((f) => f.file)).toContain("views/ask.tsx");
  });

  it("is loaded and saved by Bemanding's page alone", () => {
    const callers = files.filter((f) => /\bapi\s*\.\s*crew(Save)?\b/.test(f.text)).map((f) => f.file);
    // The page itself calls it for one thing: a browser's own plan, offered to the shared one.
    expect(callers).toEqual(["lib/crew-store.ts", "views/crew.tsx"]);
    const page = files.find((f) => f.file === "views/crew.tsx")?.text ?? "";
    expect(page.match(/\bapi\s*\.\s*crew(Save)?\b/g)).toEqual(["api.crew"]);
  });

  it("is reached through its store by Bemanding's page alone, and the shared one by Timer too", () => {
    const stores = files.filter((f) => /(?:from|import\s*\()\s*["'][^"']*\bcrew-store(?:\.ts)?["']/.test(f.text)).map((f) => f.file);
    expect(stores).toEqual(["views/crew.tsx"]);
    const readers = files.filter((f) => /\.\s*(crewPlan|keepCrewPlan)\s*\(/.test(f.text)).map((f) => f.file);
    // The portal's client in the page's memory passes the ask on, as every other of the records' (lib/web/kept-records.ts):
    // no page of its own, and it hands the plan to nobody but who asked.
    expect(readers).toEqual(["lib/crew-store.ts", "lib/team-hours.ts", "lib/web/kept-records.ts"]);
  });

  it("has its helpers used by Bemanding's page alone", () => {
    const users = files.filter((f) => CREW.test(f.text)).map((f) => f.file);
    // Penge pr. uge (lib/cashflow.ts) spreads money over the plan's weeks, and is Bemanding's page's alone in turn.
    expect(users).toEqual(["lib/cashflow.ts", "views/crew.tsx"]);
  });

  it("has Penge pr. uge, worked out from it, used by Bemanding's page alone", () => {
    const users = files.filter((f) => CASHFLOW.test(f.text)).map((f) => f.file);
    expect(users).toEqual(["views/crew.tsx"]);
  });

  it("gives the rest of the app its place and its panel, and nothing else", () => {
    const taken = files
      .flatMap((f) =>
        [...f.text.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](?:\.\/views|\.)\/crew\.tsx["']/g)].map(
          (m) => `${f.file}: ${(m[1] ?? "").replace(/\s+/g, " ").trim()}`,
        ),
      )
      .sort();
    // The place is loaded when it is first opened, so the first screen doesn't carry it (views/lazy.ts, ADR-0009 decision 6):
    // app.tsx takes CrewView from there, and nothing else loads the page by import().
    expect(taken).toEqual(["views/project.tsx: ProjectCrew"]);
    const loaded = files.filter((f) => /\bimport\(\s*["']\.\/crew\.tsx["']\s*\)/.test(f.text)).map((f) => f.file);
    expect(loaded).toEqual(["views/lazy.ts"]);
    const app = files.find((f) => f.file === "app.tsx")?.text ?? "";
    expect(app).toMatch(/\bCrewView\b[^;]*from\s*["']\.\/views\/lazy\.ts["']/);
    // By any other path to it, too.
    const elsewhere = files.filter((f) => /\bimport\(\s*["'][^"']*\/views\/crew(\.tsx)?["']\s*\)/.test(f.text)).map((f) => f.file);
    expect(elsewhere).toEqual([]);
  });

  it("gives Gå til the names alone, never what someone is on or when they are away", async () => {
    // Beside the place, lazy.ts passes on two things of the page's: the names, and whom to open it on.
    const lazy = files.find((f) => f.file === "views/lazy.ts")?.text ?? "";
    expect([...lazy.matchAll(/\bloaders\.crew\(\)\.then\(\s*\(m\) => (?:\(\{ default: )?m\.(\w+)/g)].map((m) => m[1])).toEqual([
      "CrewView",
      "crewNames",
      "showInCrew",
    ]);
    const plan = {
      format: 1,
      people: [{ id: "p1", name: "Nora Bech", role: "Smed", user: "u1" }],
      assignments: [{ id: "a1", person: "p1", project: "036", projectName: "Strandvejen 12", from: "2026-12-14", weeks: 2, note: "" }],
      away: [{ id: "w1", person: "p1", from: "2026-12-28", to: "2026-12-30", kind: "holiday" }],
    };
    const records = { crewPlan: async () => ({ ok: true, value: { plan, revision: 1 } }) };
    expect(await crewNames(records as never, "project-manager")).toEqual([{ id: "p1", name: "Nora Bech" }]);
  });

  it("has its commands named in the IPC layer alone", () => {
    const naming = files.filter((f) => /\binvoke\b[^(]*\(\s*["'`]crew(_save)?["'`]/.test(f.text)).map((f) => f.file);
    expect(naming).toEqual(["lib/ipc.ts"]);
  });
});
