import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { commitmentsTotal, monthChoices, newCommitmentId, parseCommitmentAmount, withCommitments } from "./commitments.ts";
import type { Commitment, Portfolio, ProjectRow } from "./ipc.ts";

// Invented commitments and projects only.

const ordered = (id: string, amount: string): Commitment => ({
  id,
  description: "Glas, Eksempel Glas ApS",
  amount,
  line: null,
  month: null,
});
const row = (key: string) => ({ key }) as unknown as ProjectRow;
const portfolio = (...keys: string[]) => ({ projects: keys.map(row) }) as unknown as Portfolio;

describe("withCommitments", () => {
  it("puts each project's commitments on its row by its key, and leaves the others as they are", () => {
    const before = portfolio("plan:036", "plan:041");
    const after = withCommitments(before, { "plan:036": [ordered("c1", "1")], "plan:999": [ordered("c2", "2")] });
    expect(after.projects[0]?.commitments).toEqual([ordered("c1", "1")]);
    expect(after.projects[1]).toBe(before.projects[1]);
    // None: the portfolio itself.
    expect(withCommitments(before, {})).toBe(before);
  });

  it("never takes a key from the object's prototype", () => {
    const after = withCommitments(portfolio("toString", "__proto__"), { "plan:1": [ordered("c1", "1")] });
    expect(after.projects.map((p) => p.commitments)).toEqual([undefined, undefined]);
  });
});

describe("commitmentsTotal", () => {
  it("adds the amounts up exactly", () => {
    expect(commitmentsTotal([ordered("a", "0.1"), ordered("b", "0.2"), ordered("c", "48000.5")])).toBe("48000.8");
    expect(commitmentsTotal([])).toBe("0");
  });
  it("is unknown, never 0, where an amount isn't one", () => {
    expect(commitmentsTotal([ordered("a", "1"), ordered("b", "1.234,50")])).toBeNull();
  });
});

describe("parseCommitmentAmount", () => {
  it("takes an amount in the language's own way, as the exact decimal Rust keeps", () => {
    expect(parseCommitmentAmount("48.000,50", "da")).toEqual({ ok: true, amount: "48000.5" });
    expect(parseCommitmentAmount("48,000.50", "en")).toEqual({ ok: true, amount: "48000.5" });
    expect(parseCommitmentAmount("1.234,5 kr.", "da")).toEqual({ ok: true, amount: "1234.5" });
  });
  it.each([
    ["", "empty"],
    ["abc", "not-a-number"],
    ["1.5", "not-a-number"],
    ["-100", "negative"],
    ["0", "zero"],
    ["0,00", "zero"],
    ["1,005", "decimals"],
    ["1234567890123", "too-large"],
  ])("says what is wrong with %j in Danish: %s", (text, problem) => {
    expect(parseCommitmentAmount(text, "da")).toEqual({ ok: false, problem });
  });
});

describe("monthChoices", () => {
  it("runs from three months back to two years on, with the one kept wherever it is", () => {
    const months = monthChoices(new Date(2026, 11, 15), null);
    expect(months[0]).toBe("2026-09");
    expect(months.at(-1)).toBe("2028-12");
    expect(months).toContain("2027-01");
    expect(monthChoices(new Date(2026, 11, 15), "2020-05")[0]).toBe("2020-05");
  });
});

describe("newCommitmentId", () => {
  it("is an id commitments.rs takes: 1 to 64 of a–z, A–Z, 0–9 and '-', a new one each time", () => {
    const a = newCommitmentId();
    expect(a).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(newCommitmentId()).not.toBe(a);
  });
});

// The commitments stay on this computer (commitments.rs holds the Rust side). In the webview, only lib/ipc.ts names their
// commands, only views/commitments.tsx calls them, and the forecast reads them from the rows, which are the webview's own:
// nothing that sends (Spørg AI sends a project's key and a question, and Rust builds the rest) takes them along. Found at
// test time, so a new file is held too.
const SRC = fileURLToPath(new URL("..", import.meta.url));
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const files = sources(SRC)
  .map((path) => ({ file: relative(SRC, path).replaceAll("\\", "/"), text: readFileSync(path, "utf8") }))
  .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

describe("the commitments in the webview", () => {
  it("were looked for in the webview's sources", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.map((f) => f.file)).toContain("views/ask.tsx");
  });

  it("have their commands named in the IPC layer alone", () => {
    const naming = files.filter((f) => /\binvoke\b[^(]*\(\s*["'`]commitments(_save)?["'`]/.test(f.text)).map((f) => f.file);
    expect(naming).toEqual(["lib/ipc.ts"]);
  });

  it("are read and saved by their own hook alone", () => {
    const callers = files.filter((f) => /\bapi\s*\.\s*commitments(Save)?\b/.test(f.text)).map((f) => f.file);
    expect(callers).toEqual(["views/commitments.tsx"]);
  });

  it("are never named where a question to an AI is made", () => {
    for (const file of ["views/ask.tsx", "views/ai-settings.tsx"]) {
      const text = files.find((f) => f.file === file)?.text ?? "";
      expect(text).not.toMatch(/commitment/i);
    }
  });
});
