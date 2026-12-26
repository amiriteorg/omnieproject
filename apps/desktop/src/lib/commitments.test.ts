import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUSY,
  type CommitmentStore,
  commitmentsTotal,
  earlierKeys,
  invoicePassed,
  lineChoices,
  lineFound,
  monthChoices,
  moveCommitments,
  moveState,
  newCommitmentId,
  oneAtATime,
  orphanCommitments,
  parseCommitmentAmount,
  withCommitments,
} from "./commitments.ts";
import type { Commitment, CostLine, Plan, Portfolio, ProjectRow } from "./ipc.ts";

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

  // The review of #47: while the commitments can't be read, or aren't read yet, every row says so, so its forecast is missing.
  it("marks every row with why while the commitments aren't known", () => {
    const before = portfolio("plan:036", "economic:e-1/47");
    for (const unknown of ["commitments-unreadable", "commitments-not-read"] as const) {
      const after = withCommitments(before, { "plan:036": [ordered("c1", "1")] }, unknown);
      expect(after.projects.map((p) => p.commitments)).toEqual([{ unknown }, { unknown }]);
    }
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

  it("are read and saved through the place they are kept alone, by their own hook and the offer of this computer's", () => {
    const callers = files.filter((f) => /\bapi\s*\.\s*commitments(Save)?\b/.test(f.text)).map((f) => f.file);
    expect(callers).toEqual(["lib/kept.ts"]);
    const hooks = files
      .filter((f) => /\.\s*commitments(Save)?\s*\(/.test(f.text) && !/^lib\/(kept\.ts|web\/|transport\/|demo\/)/.test(f.file))
      .map((f) => f.file);
    expect(hooks).toEqual(["views/commitments.tsx", "views/own-kept.tsx"]);
  });

  it("are never named where a question to an AI is made", () => {
    for (const file of ["views/ask.tsx", "views/ai-settings.tsx"]) {
      const text = files.find((f) => f.file === file)?.text ?? "";
      expect(text).not.toMatch(/commitment/i);
    }
  });
});

// The review of #47.
const costLine = (number: string | null, name: string): CostLine => ({
  number,
  name,
  labour: false,
  figures: { budget: { state: "blank" }, toDate: { state: "blank" }, left: { state: "blank" } },
});
const planOf = (...lines: CostLine[]) =>
  ({ finances: { groups: [{ kind: "sheet", label: null, lines, total: lines[0]?.figures }] } }) as unknown as Plan;

describe("lineChoices", () => {
  // The second review of #47: a line numbered "" was offered and said found, but the forecast didn't find it.
  it('offers a line numbered "" as one without a number, which the forecast finds', () => {
    const p = planOf(costLine("", "Glas"));
    expect(lineChoices(p)).toEqual([{ number: null, name: "Glas" }]);
    expect(lineFound(p, { number: null, name: "Glas" })).toBe(true);
  });

  it("offers a line only where the sheet has it once: one there twice can't be told apart, so it isn't offered", () => {
    const choices = lineChoices(
      planOf(costLine("14", "Glas"), costLine(null, "Diverse"), costLine("2", "Stål"), costLine(null, "Diverse")),
    );
    expect(choices).toEqual([
      { number: "14", name: "Glas" },
      { number: "2", name: "Stål" },
    ]);
  });
});

describe("orphanCommitments", () => {
  /** The list as read: its rows' keys, the Budgetark folder, the files that couldn't be read, and whether e-conomic was. */
  const read = (keys: string[], more: Partial<Pick<Portfolio, "files" | "budgetFolder" | "liveProblem" | "readProblem">> = {}) =>
    ({
      ...portfolio(...keys),
      budgetFolder: "/Budgetark",
      files: { read: keys.length, problems: [] },
      liveProblem: null,
      readProblem: null,
      ...more,
    }) as unknown as Portfolio;
  const kept = { "plan:036": [ordered("c1", "1")], "plan:999": [ordered("c2", "2.5"), ordered("c3", "10")] };

  it("names the keys no project in the list has, with how many and their total, and nothing while the list isn't read", () => {
    expect(orphanCommitments(kept, read(["plan:036", "plan:041"]))).toEqual([
      { key: "plan:999", count: 2, total: "12.5", certain: true, why: null },
    ]);
    expect(orphanCommitments(kept, read(["plan:036", "plan:999"]))).toEqual([]);
    expect(orphanCommitments(kept, null)).toEqual([]);
    // A file that isn't a Budgetark is no project: still certain.
    const notOne = read(["plan:036"], { files: { read: 2, problems: [{ file: "Gammel kalkule.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments(kept, notOne)[0]?.certain).toBe(true);
  });

  // The third review of #47: the reader says "not a Budgetark" also of a file it couldn't read whole (a sheet too large or
  // corrupt, a header gone), so a file so said whose name has the project's number may be the project.
  it("is not certain a project is gone while a file said not to be a Budgetark has its number in its name", () => {
    const named = read(["plan:041"], { files: { read: 2, problems: [{ file: "036 - Strandvejen.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments(kept, named).map((o) => [o.key, o.certain, o.why, o.file ?? null])).toEqual([
      ["plan:036", false, "named-file", "036 - Strandvejen.xlsx"],
      ["plan:999", true, null, null],
    ]);
    // Numbers compared as pairing compares them: "36" in the name is 036's.
    const short = read(["plan:041"], { files: { read: 2, problems: [{ file: "Sag 36 kopi.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments(kept, short)[0]?.certain).toBe(false);
    // Another number in the name is another project: 1036 isn't 036.
    const other = read(["plan:041"], { files: { read: 2, problems: [{ file: "1036 Tag.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments(kept, other)[0]?.certain).toBe(true);
  });

  // The third review of #47: a sheet renumbered "036" to "36" moves the project's key; its commitments are under the old one.
  // The fourth review of #47: a number that isn't digits alone matched only as written, case and all.
  it("leans uncertain for a number that isn't digits alone: any case, and its own runs of digits", () => {
    const keptA = { "plan:A-036": [ordered("c1", "1")], "plan:2026-036": [ordered("c2", "1")] };
    for (const file of ["a-036.xlsx", "A036.xlsx", "Sag 36.xlsx"]) {
      const named = read([], { files: { read: 1, problems: [{ file, code: "not-a-budgetark" }] } });
      expect(orphanCommitments({ "plan:A-036": keptA["plan:A-036"] }, named)[0]?.certain, file).toBe(false);
    }
    const dated = read([], { files: { read: 1, problems: [{ file: "2026_036.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments({ "plan:2026-036": keptA["plan:2026-036"] }, dated)[0]?.certain).toBe(false);
    // A name with none of its digits is still no project of it.
    const none = read([], { files: { read: 1, problems: [{ file: "B-77.xlsx", code: "not-a-budgetark" }] } });
    expect(orphanCommitments({ "plan:A-036": keptA["plan:A-036"] }, none)[0]?.certain).toBe(true);
  });

  it("is not certain, and says the number changed, where a project in the list has the same number written otherwise", () => {
    expect(orphanCommitments(kept, read(["plan:36", "plan:041"])).map((o) => [o.key, o.certain, o.why, o.now ?? null])).toEqual([
      ["plan:036", false, "renumbered", "36"],
      ["plan:999", true, null, null],
    ]);
  });

  // The second review of #47: a project's key is plan:<number> only while its Budgetark is read. One that can't be read now (or is
  // set aside for a number another file has too), or no folder at all, may be the project: its commitments are not gone.
  it("is not certain a project is gone while a Budgetark can't be read, two share a number, or there is no folder", () => {
    for (const code of ["unreadable", "encrypted", "too-large", "took-too-long", "duplicate-number"] as const) {
      const locked = read(["plan:041"], { files: { read: 1, problems: [{ file: "036 - Strandvejen 12.xlsx", code }] } });
      expect(orphanCommitments(kept, locked).map((o) => [o.key, o.certain, o.why])).toEqual([
        ["plan:036", false, "files"],
        ["plan:999", false, "files"],
      ]);
    }
    expect(orphanCommitments(kept, read([], { budgetFolder: null })).map((o) => [o.certain, o.why])).toEqual([
      [false, "no-folder"],
      [false, "no-folder"],
    ]);
    // A key from e-conomic, while e-conomic wasn't read.
    const fromEconomic = { "economic:e-1/47": [ordered("c4", "1")] };
    expect(orphanCommitments(fromEconomic, read([], { liveProblem: "not-configured" })).map((o) => [o.certain, o.why])).toEqual([
      [false, "economic-not-read"],
    ]);
    expect(orphanCommitments(fromEconomic, read([])).map((o) => [o.certain, o.why])).toEqual([[true, null]]);
  });
});

describe("invoicePassed", () => {
  it("is whether the month it is expected to be invoiced in is before this one", () => {
    const now = new Date(2026, 11, 15);
    expect(invoicePassed("2026-10", now)).toBe(true);
    expect(invoicePassed("2026-12", now)).toBe(false);
    expect(invoicePassed("2027-01", now)).toBe(false);
    expect(invoicePassed(null, now)).toBe(false);
  });
});

describe("oneAtATime", () => {
  // The review of #47: a save asked for while another runs did nothing, and said it had succeeded.
  it("answers a call made while another runs with a code of its own, never as a success, and runs the next one after", async () => {
    let release = () => {};
    const ran: string[] = [];
    const save = oneAtATime(async (name: string) => {
      ran.push(name);
      await new Promise<void>((done) => {
        release = done;
      });
      return null;
    });
    const first = save("a");
    expect(await save("b")).toBe(BUSY);
    expect(BUSY).not.toBeNull();
    release();
    expect(await first).toBeNull();
    const third = save("c");
    release();
    expect(await third).toBeNull();
    expect(ran).toEqual(["a", "c"]);
  });
});

// The fourth review of #47: moving the commitments kept under a project's earlier number, against a store with commitments.rs's
// rules (a revision each save names and moves on, every id once in the file, at most MAX in all), whose saves can be made to fail.
function store(projects: Record<string, readonly Commitment[]>, max = 5000) {
  let kept = { revision: 0, projects: { ...projects } };
  const failing: string[] = [];
  const s: CommitmentStore & { failNext: (code: string) => void; kept: () => typeof kept } = {
    get projects() {
      return kept.projects;
    },
    save: async (project, list) => {
      const code = failing.shift();
      if (code) return code;
      const next = { ...kept.projects, [project]: list };
      if (list.length === 0) delete next[project];
      const all = Object.values(next).flat();
      if (all.length > max) return "commitments-too-many";
      if (new Set(all.map((c) => c.id)).size !== all.length) return "invalid-request";
      kept = { revision: kept.revision + 1, projects: next };
      return null;
    },
    failNext: (code) => failing.push(code),
    kept: () => kept,
  };
  return s;
}

describe("moveCommitments", () => {
  const kran = { ...ordered("c-1", "50000"), description: "Kran" };
  const glas = { ...ordered("c-2", "1000"), description: "Glas" };

  it("moves them under the key now and takes them from the earlier one", async () => {
    const st = store({ "plan:038": [kran, glas] });
    expect(earlierKeys(st.projects, "plan:38")).toEqual(["plan:038"]);
    expect(await moveCommitments(st, "plan:038", "plan:38")).toBeNull();
    expect(Object.keys(st.kept().projects)).toEqual(["plan:38"]);
    expect(st.kept().projects["plan:38"]?.map((c) => [c.description, c.amount])).toEqual([
      ["Kran", "50000"],
      ["Glas", "1000"],
    ]);
  });

  it("is safe to repeat: a move whose second save failed, tried again, adds no second copy", async () => {
    const st = store({ "plan:038": [kran, glas] });
    // The copies are saved; taking them from the earlier key fails (another window saved, say).
    const saveTwice = st.save;
    let calls = 0;
    const flaky: CommitmentStore = {
      get projects() {
        return st.projects;
      },
      save: (p, l) => {
        calls += 1;
        return calls === 2 ? Promise.resolve("commitments-changed") : saveTwice(p, l);
      },
    };
    expect(await moveCommitments(flaky, "plan:038", "plan:38")).toBe("commitments-changed");
    expect(st.kept().projects["plan:38"]?.length).toBe(2);
    // Tried again: only the earlier key is taken away; each is under the key now once.
    expect(await moveCommitments(st, "plan:038", "plan:38")).toBeNull();
    expect(Object.keys(st.kept().projects)).toEqual(["plan:38"]);
    expect(st.kept().projects["plan:38"]?.map((c) => c.description)).toEqual(["Kran", "Glas"]);
  });

  it("tells a move not made, one whose copies are saved and the earlier ones still there, and one not needed", async () => {
    const st = store({ "plan:038": [kran, glas] });
    expect(moveState(st.projects, "plan:038", "plan:38")).toBe("none");
    await st.save("plan:38", [
      { ...kran, id: "c-1-m" },
      { ...glas, id: "c-2-m" },
    ]);
    expect(moveState(st.projects, "plan:038", "plan:38")).toBe("copied");
  });

  it("keeps what is under the key now, and adds them after it", async () => {
    const tag = { ...ordered("c-9", "7"), description: "Tag" };
    const st = store({ "plan:038": [kran], "plan:38": [tag] });
    expect(await moveCommitments(st, "plan:038", "plan:38")).toBeNull();
    expect(st.kept().projects["plan:38"]?.map((c) => c.description)).toEqual(["Tag", "Kran"]);
  });

  // The copies are saved before the earlier ones are taken away, so for a moment the file holds both: where that passes the most
  // the file may hold, the first save is refused and nothing changes. The person removes some, or the file has room again.
  it("is refused, changing nothing, where the copies would take the file past the most it may hold", async () => {
    const many = Array.from({ length: 4999 }, (_, i) => ordered(`x-${i}`, "1"));
    const st = store({ "plan:041": many, "plan:038": [kran, glas] }, 5001);
    expect(await moveCommitments(st, "plan:038", "plan:38")).toBe("commitments-too-many");
    expect(st.kept().revision).toBe(0);
    expect(st.kept().projects["plan:038"]).toEqual([kran, glas]);
  });
});
