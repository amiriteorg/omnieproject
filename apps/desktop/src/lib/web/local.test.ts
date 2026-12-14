import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AtomicFiles, type Dir } from "./atomic.ts";
import { CLOSES_FILE_PREFIX, CLOSES_KEY_FILE, COMMITMENTS_FILE, CREW_FILE, EDITS_FILE, PHASES_FILE } from "./layout.ts";
import { CLOSES, COMMITMENTS, CREW, EDITS, isRecordsCommand, LocalRecords, PHASES, revisionOf } from "./local.ts";
import type { RecordsAnswer, RecordsGlue } from "./reader.ts";

// The orchestration around the module (local.ts): the files' names, the locks, the write, what is left as it is, the
// quota, the notice to the other tabs and the time. The rules are the module's (crates/omnie-local, held natively, in the
// parity run and in the browsers); a module that answers what it is told stands in for it here.

function memory(options: { quota?: boolean; fails?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const dir: Dir = {
    async read(name) {
      return files.get(name) ?? null;
    },
    async write(name, bytes) {
      if (options.quota && !name.includes("probe")) throw new DOMException("quota", "QuotaExceededError");
      if (options.fails && !name.includes("probe")) throw new DOMException("gone", "AbortError");
      files.set(name, bytes.slice());
    },
    async replace(from, to) {
      const bytes = files.get(from);
      if (!bytes) throw new DOMException("no such file", "NotFoundError");
      files.delete(from);
      files.set(to, bytes);
    },
    async remove(name) {
      files.delete(name);
    },
    async list() {
      return [...files.keys()];
    },
    async stat(name) {
      const bytes = files.get(name);
      return bytes ? { size: bytes.length, lastModified: 0 } : null;
    },
  };
  return { dir, files };
}

const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : null);

function setup(
  options: { quota?: boolean; fails?: boolean; moduleSays?: (call: string, file: string | undefined) => RecordsAnswer | null } = {},
) {
  const mem = memory();
  const faulty = memory(options);
  const files = new AtomicFiles(options.quota || options.fails ? faulty.dir : mem.dir, "move");
  const kept = options.quota || options.fails ? faulty.files : mem.files;
  const calls: { call: string; file: string | undefined; change: string | undefined; now: bigint | undefined }[] = [];
  const locks: { file: string; mode: LockMode }[] = [];
  const notices: string[] = [];
  const answer = (call: string, file: string | undefined, change?: string, now?: bigint): string => {
    calls.push({ call, file, change, now });
    const said = options.moduleSays?.(call, file);
    if (said) return JSON.stringify(said);
    const answered = file === undefined ? { items: [] } : { items: [file] };
    const next = JSON.stringify({ changed: call, change: change ?? null, at: now?.toString() ?? null });
    return JSON.stringify({
      ok:
        call.endsWith("set") || call.endsWith("remove") || call.endsWith("_save") ? { file: next, answer: answered } : { answer: answered },
    });
  };
  const glue: RecordsGlue = {
    budget_edits: (f) => answer("budget_edits", f),
    budget_edit_set: (f, c, n) => answer("budget_edit_set", f, c, n),
    budget_edit_remove: (f, c) => answer("budget_edit_remove", f, c),
    phases: (f) => answer("phases", f),
    phase_set: (f, c, n) => answer("phase_set", f, c, n),
    phase_remove: (f, c) => answer("phase_remove", f, c),
    crew: (f) => answer("crew", f),
    crew_save: (f, c) => answer("crew_save", f, c),
    commitments: (f) => answer("commitments", f),
    commitments_save: (f, c) => answer("commitments_save", f, c),
    closes: (f, p) => answer("closes", f, p),
    closes_save: (f, c, n) => answer("closes_save", f, c, n),
    closes_key: (f) => answer("closes_key", f),
    closes_key_create: (f, c) => answer("closes_key_create", f, c),
  };
  const records = new LocalRecords({
    files,
    call: async (use) => JSON.parse(use(glue)) as RecordsAnswer,
    locked: async (file, work, mode) => {
      locks.push({ file, mode });
      return work();
    },
    changed: (file) => notices.push(file),
    now: () => 1_796_985_612_999,
  });
  return { records, kept, calls, locks, notices };
}

describe("the files", () => {
  it("are the desktop's names, which the Rust side says too", () => {
    const rust = (module: string) =>
      /pub const FILE: &str = "([^"]+)"/.exec(
        readFileSync(new URL(`../../../../../crates/omnie-local/src/${module}.rs`, import.meta.url), "utf8"),
      )?.[1];
    expect([EDITS_FILE, PHASES_FILE, CREW_FILE, COMMITMENTS_FILE]).toEqual([
      rust("budget_edits"),
      rust("phases"),
      rust("crew"),
      rust("commitments"),
    ]);
    // The closes: one file per month, by the same prefix.
    const prefix = /pub const FILE_PREFIX: &str = "([^"]+)"/.exec(
      readFileSync(new URL("../../../../../crates/omnie-local/src/closes.rs", import.meta.url), "utf8"),
    )?.[1];
    expect(CLOSES_FILE_PREFIX).toBe(prefix);
  });

  it("are limited as the desktop limits them: the same most bytes the Rust side reads", () => {
    const limit = (module: string) => {
      const m = /pub const MAX_BYTES: u64 = (\d+) \* 1024 \* 1024;/.exec(
        readFileSync(new URL(`../../../../../crates/omnie-local/src/${module}.rs`, import.meta.url), "utf8"),
      );
      return Number(m?.[1]) * 1024 * 1024;
    };
    expect([EDITS.maxBytes, PHASES.maxBytes, CREW.maxBytes, COMMITMENTS.maxBytes, CLOSES.maxBytes]).toEqual([
      limit("budget_edits"),
      limit("phases"),
      limit("crew"),
      limit("commitments"),
      limit("closes"),
    ]);
  });

  it("are the commands the desktop has, no more", () => {
    for (const command of [
      "budget_edits",
      "budget_edit_set",
      "budget_edit_remove",
      "phases",
      "phase_set",
      "phase_remove",
      "crew",
      "crew_save",
      "commitments",
      "commitments_save",
      "closes",
      "closes_save",
      "closes_key",
      "closes_key_create",
    ]) {
      expect(isRecordsCommand(command)).toBe(true);
    }
    for (const other of ["settings", "portfolio", "toString", "__proto__", "constructor", "hasOwnProperty"]) {
      expect(isRecordsCommand(other)).toBe(false);
    }
  });
});

describe("a read", () => {
  it("answers what the module answers for no file, under a shared lock, and writes nothing", async () => {
    const { records, kept, calls, locks, notices } = setup();
    expect(await records.run("phases", {})).toEqual({ items: [] });
    expect(calls).toEqual([{ call: "phases", file: undefined, change: undefined, now: undefined }]);
    expect(locks).toEqual([{ file: PHASES_FILE, mode: "shared" }]);
    expect(kept.size).toBe(0);
    expect(notices).toEqual([]);
  });

  it("gives the module the file's text as it was written", async () => {
    const { records, kept } = setup();
    kept.set(CREW_FILE, enc('{"people":[]}'));
    // The crew plan carries which version of the file it was read from.
    expect(await records.run("crew", {})).toEqual({ items: ['{"people":[]}'], revision: await revisionOf('{"people":[]}') });
  });
});

describe("a change", () => {
  it("is written whole under the desktop's file name, under an exclusive lock, and the other tabs are told", async () => {
    const { records, kept, locks, notices } = setup();
    const saved = (await records.run("crew_save", { plan: { people: [], assignments: [] }, base: await revisionOf("") })) as {
      items: unknown[];
      revision: string;
    };
    expect(saved.items).toEqual([]);
    expect(saved.revision).toBe(await revisionOf(dec(kept.get(CREW_FILE)) ?? ""));
    expect(JSON.parse(dec(kept.get(CREW_FILE)) ?? "null")).toMatchObject({ changed: "crew_save" });
    expect([...kept.keys()]).toEqual([CREW_FILE]);
    expect(locks).toEqual([{ file: CREW_FILE, mode: "exclusive" }]);
    expect(notices).toEqual([CREW_FILE]);
  });

  it("refuses a crew save that doesn't say which version it was made from, and writes nothing", async () => {
    const { records, kept } = setup();
    await expect(records.run("crew_save", { plan: { people: [], assignments: [] } })).rejects.toBe("invalid-request");
    await expect(records.run("crew_save", { plan: { people: [], assignments: [] }, base: null })).rejects.toBe("invalid-request");
    expect(kept.has(CREW_FILE)).toBe(false);
  });

  it("reads the file under the same lock it writes it under, so what is changed is what is there now", async () => {
    const { records, kept, calls } = setup();
    kept.set(EDITS_FILE, enc('{"edits":[]}'));
    await records.run("budget_edit_remove", { project: "036", line: { number: null, name: "x" } });
    expect(calls[0]?.file).toBe('{"edits":[]}');
    expect(calls[0]?.change).toBe('{"project":"036","line":{"number":null,"name":"x"}}');
  });

  it("is given the page's clock, in whole seconds, because the rules read none", async () => {
    const { records, calls } = setup();
    await records.run("phase_set", { project: "036", projectName: "x", phase: "solgt", from: "2026-12-11", more: "ignored" });
    expect(calls[0]?.now).toBe(1_796_985_612n);
    expect(calls[0]?.change).toBe('{"project":"036","projectName":"x","phase":"solgt","from":"2026-12-11"}');
    await records.run("budget_edit_set", {
      who: { project: "1" },
      line: { number: null, name: "a" },
      amount: "1",
      note: "",
      sheet: null,
      at: null,
      more: 1,
    });
    expect(calls[1]?.now).toBe(1_796_985_612n);
    expect(JSON.parse(calls[1]?.change ?? "{}")).toEqual({
      who: { project: "1" },
      line: { number: null, name: "a" },
      amount: "1",
      note: "",
      sheet: null,
      at: null,
    });
  });

  it("is refused with the module's code, and the file is left as it is, when the module says the file can't be read", async () => {
    const broken = "fase: solgt";
    const { records, kept, notices } = setup({
      moduleSays: (call, file) => (file === undefined || call === "phases" ? null : { error: "phases-unreadable" }),
    });
    kept.set(PHASES_FILE, enc(broken));
    // Not JSON: the atomic read hands it over as it is, and the module judges it.
    await expect(records.run("phase_set", { project: "1", projectName: "", phase: "solgt", from: "2026-12-11" })).rejects.toBe(
      "phases-unreadable",
    );
    await expect(records.run("phase_remove", { project: "1", id: 1 })).rejects.toBe("phases-unreadable");
    expect(dec(kept.get(PHASES_FILE))).toBe(broken);
    expect(notices).toEqual([]);
  });

  it("is refused, and the file untouched, when its bytes aren't text or are past the limit, without asking the module", async () => {
    const { records, kept, calls } = setup();
    kept.set(EDITS_FILE, new Uint8Array([0xff, 0xfe, 0x7b]));
    await expect(records.run("budget_edits", {})).rejects.toBe("budget-edits-unreadable");
    await expect(records.run("budget_edit_remove", { project: "1", line: { number: null, name: "x" } })).rejects.toBe(
      "budget-edits-unreadable",
    );
    expect([...(kept.get(EDITS_FILE) ?? [])]).toEqual([0xff, 0xfe, 0x7b]);
    const big = enc(`"${"x".repeat(8 * 1024 * 1024)}"`);
    kept.set(CREW_FILE, big);
    await expect(records.run("crew_save", { plan: {} })).rejects.toBe("crew-unreadable");
    expect(kept.get(CREW_FILE)?.length).toBe(big.length);
    expect(calls).toEqual([]);
  });

  it("answers a full quota as storage-full, leaves the file as it was and tells nobody", async () => {
    const { records, notices, kept } = setup({ quota: true });
    // Saved from what was read: no file, whose version is the empty text's.
    await expect(records.run("crew_save", { plan: {}, base: await revisionOf("") })).rejects.toBe("storage-full");
    expect(kept.size).toBe(0);
    expect(notices).toEqual([]);
  });

  it("answers another failed write with the desktop's not-saved code for that file", async () => {
    const none = await revisionOf("");
    for (const [command, args, code] of [
      ["budget_edit_set", {}, "budget-edits-not-saved"],
      ["phase_set", {}, "phases-not-saved"],
      ["crew_save", { plan: {}, base: none }, "crew-not-saved"],
    ] as const) {
      const { records, notices } = setup({ fails: true });
      await expect(records.run(command, args)).rejects.toBe(code);
      expect(notices).toEqual([]);
    }
  });

  it("writes nothing for a call the module never answered (a trap)", async () => {
    const mem = memory();
    const notices: string[] = [];
    const records = new LocalRecords({
      files: new AtomicFiles(mem.dir, "move"),
      call: () => Promise.reject("unexpected"),
      locked: (_file, work) => work(),
      changed: (file) => notices.push(file),
      now: () => 0,
    });
    await expect(records.run("phase_set", {})).rejects.toBe("unexpected");
    expect(mem.files.size).toBe(0);
    expect(notices).toEqual([]);
  });

  it("answers an error of the module as its code, and writes nothing", async () => {
    const { records, kept } = setup({ moduleSays: () => ({ error: "phase-invalid-date" }) });
    await expect(records.run("phase_set", {})).rejects.toBe("phase-invalid-date");
    expect(kept.size).toBe(0);
  });

  it("is not in the web for a command that isn't one of the records'", async () => {
    const { records } = setup();
    await expect(records.run("settings", {})).rejects.toBe("not-in-web");
    await expect(records.run("constructor", {})).rejects.toBe("not-in-web");
  });

  it("takes the time once the file's lock is held, not before waiting for it", async () => {
    const mem = memory();
    let clock = 1_000_000;
    const seen: bigint[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const records = new LocalRecords({
      files: new AtomicFiles(mem.dir, "move"),
      call: async (use) => {
        const phaseSet = (_f: string | undefined, _c: string, n: bigint): string => {
          seen.push(n);
          return "{}";
        };
        use({ phase_set: phaseSet } as unknown as RecordsGlue);
        return { ok: { file: "{}", answer: {} } };
      },
      // Another tab holds the lock: this change waits for it.
      locked: async (_file, work) => {
        await held;
        return work();
      },
      changed: () => undefined,
      now: () => clock,
    });
    const asked = records.run("phase_set", {});
    clock += 60_000;
    release();
    await asked;
    expect(seen).toEqual([1060n]);
  });

  it("reads no byte of a file past the desktop's limit, and leaves it as it is", async () => {
    const mem = memory();
    const reads: string[] = [];
    const dir: Dir = {
      ...mem.dir,
      read: async (name) => {
        reads.push(name);
        return mem.dir.read(name);
      },
    };
    mem.files.set(EDITS_FILE, new Uint8Array(4 * 1024 * 1024 + 1));
    const records = new LocalRecords({
      files: new AtomicFiles(dir, "move"),
      call: async () => ({ ok: { answer: {} } }),
      locked: (_file, work) => work(),
      changed: () => undefined,
      now: () => 0,
    });
    await expect(records.run("budget_edits", {})).rejects.toBe("budget-edits-unreadable");
    expect(reads).toEqual([]);
    expect(mem.files.get(EDITS_FILE)?.length).toBe(4 * 1024 * 1024 + 1);
  });
});

describe("the crew plan across windows", () => {
  it("refuses a save made from a plan read before another save, with crew-changed, and keeps the other save", async () => {
    const { records, kept, notices } = setup();
    const first = (await records.run("crew", {})) as { revision: string };
    // Window A saves from the plan it read.
    const a = (await records.run("crew_save", {
      plan: { people: [{ id: "a" }], assignments: [], revision: first.revision },
      base: first.revision,
    })) as {
      revision: string;
    };
    expect(a.revision).not.toBe(first.revision);
    const kept1 = dec(kept.get(CREW_FILE));
    // Window B saves from the plan it read before A's save.
    await expect(
      records.run("crew_save", { plan: { people: [{ id: "b" }], assignments: [], revision: first.revision }, base: first.revision }),
    ).rejects.toBe("crew-changed");
    expect(dec(kept.get(CREW_FILE))).toBe(kept1);
    expect(notices).toEqual([CREW_FILE]);
    // From the plan it reads now, it goes through; the revision is not written into the file or passed to the module.
    const second = await records.run("crew_save", {
      plan: { people: [{ id: "b" }], assignments: [], revision: a.revision },
      base: a.revision,
    });
    expect((second as { revision: string }).revision).not.toBe(a.revision);
    expect(dec(kept.get(CREW_FILE))).not.toContain("revision");
  });

  it("refuses a save that sends no version: only the web page talks to this worker, and it always sends one", async () => {
    const { records } = setup();
    await expect(records.run("crew_save", { plan: { people: [], assignments: [] }, base: null })).rejects.toBe("invalid-request");
    await expect(records.run("crew_save", { plan: { people: [], assignments: [] } })).rejects.toBe("invalid-request");
  });
});

describe("the commitments", () => {
  it("are saved under the file's own lock with the revision they were read from, which the rules hold to, and the other tabs told", async () => {
    const { records, kept, calls, locks, notices } = setup();
    const commitments = [{ id: "c1", description: "Glas, Eksempel Glas ApS", amount: "48000.5", line: null, month: null }];
    await records.run("commitments_save", { project: "plan:036", commitments, base: 3, more: "not passed on" });
    // As Tauri takes the arguments by name: the project, the commitments and the base, and nothing else.
    expect(calls.map((c) => [c.call, c.change])).toEqual([
      ["commitments_save", JSON.stringify({ project: "plan:036", commitments, base: 3 })],
    ]);
    expect(locks).toEqual([{ file: COMMITMENTS_FILE, mode: "exclusive" }]);
    expect(JSON.parse(dec(kept.get(COMMITMENTS_FILE)) ?? "null")).toMatchObject({ changed: "commitments_save" });
    expect(notices).toEqual([COMMITMENTS_FILE]);
  });

  it("answer the rules' refusal of a save from an older revision with its code, and write nothing", async () => {
    const { records, kept, notices } = setup({
      moduleSays: (call) => (call === "commitments_save" ? { error: "commitments-changed" } : null),
    });
    await expect(records.run("commitments_save", { project: "plan:036", commitments: [], base: 0 })).rejects.toBe("commitments-changed");
    expect(kept.has(COMMITMENTS_FILE)).toBe(false);
    expect(notices).toEqual([]);
  });
});

describe("the monthly closes", () => {
  it("are saved under the file's own lock with the revision they were read from, stamped by the page's clock, and the other tabs told", async () => {
    const { records, kept, calls, locks, notices } = setup();
    const close = { id: "k1", period: "2026-11", calculation: 1, restates: null, projects: [] };
    await records.run("closes_save", { close, base: 2, madeAt: "not passed on" });
    // As Tauri takes the arguments by name: the close and the base, and nothing else; the time is the rules', from the clock.
    expect(calls.map((c) => [c.call, c.change, c.now])).toEqual([["closes_save", JSON.stringify({ close, base: 2 }), 1_796_985_612n]]);
    // Into its month's file.
    expect(locks).toEqual([{ file: "closes-2026-11.json", mode: "exclusive" }]);
    expect(JSON.parse(dec(kept.get("closes-2026-11.json")) ?? "null")).toMatchObject({ changed: "closes_save" });
    expect(notices).toEqual(["closes-2026-11.json"]);
  });

  it("are read one month's file at a time, and a month that isn't one names no file", async () => {
    const { records, locks } = setup();
    await records.run("closes", { period: "2025-12" });
    expect(locks).toEqual([{ file: "closes-2025-12.json", mode: "shared" }]);
    for (const period of ["1999-12", "2101-01", "2026-13", "2026", 2026, "../x", null]) {
      await expect(records.run("closes", { period })).rejects.toBe("invalid-request");
    }
    for (const close of [{}, { period: "2026-13" }, { period: "../x" }, null]) {
      await expect(records.run("closes_save", { close, base: 0 })).rejects.toBe("invalid-request");
    }
    expect(locks).toHaveLength(1);
  });

  it("answer the rules' refusal of a change to a close kept with its code, and write nothing", async () => {
    const { records, kept, notices } = setup({
      moduleSays: (call) => (call === "closes_save" ? { error: "closes-immutable" } : null),
    });
    await expect(records.run("closes_save", { close: { period: "2026-11" }, base: 0 })).rejects.toBe("closes-immutable");
    expect(kept.has("closes-2026-11.json")).toBe(false);
    expect(notices).toEqual([]);
  });
});

describe("the closes' fingerprint key", () => {
  it("is kept in its own file, never a month's closes, under that file's lock, and the other tabs told", async () => {
    const offered = { id: "a1b2c3d4e5f60718", key: "11".repeat(32) };
    // The rules keep the one offered where none is kept: the file to write, and the key.
    const { records, kept, calls, locks, notices } = setup({
      moduleSays: (call) => (call === "closes_key_create" ? { ok: { file: JSON.stringify(offered), answer: offered } } : null),
    });
    await records.run("closes_key_create", { offered, more: "not passed on" });
    expect(calls.map((c) => [c.call, c.change])).toEqual([["closes_key_create", JSON.stringify(offered)]]);
    expect(locks).toEqual([{ file: CLOSES_KEY_FILE, mode: "exclusive" }]);
    expect(kept.has(CLOSES_KEY_FILE)).toBe(true);
    expect([...kept.keys()].some((f) => f.startsWith(CLOSES_FILE_PREFIX))).toBe(false);
    expect(notices).toEqual([CLOSES_KEY_FILE]);
  });

  it("writes nothing, and tells no tab, where a key is kept already and the rules answer it", async () => {
    const { records, kept, notices } = setup({
      moduleSays: (call) => (call === "closes_key_create" ? { ok: { answer: { id: "0f1e2d3c4b5a6978", key: "22".repeat(32) } } } : null),
    });
    await expect(records.run("closes_key_create", { offered: {} })).resolves.toEqual({ id: "0f1e2d3c4b5a6978", key: "22".repeat(32) });
    expect(kept.has(CLOSES_KEY_FILE)).toBe(false);
    expect(notices).toEqual([]);
  });
});
