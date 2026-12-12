import { describe, expect, it } from "vitest";
import type { Plan } from "../ipc.ts";
import { FILE_BYTES, MAX_FILES } from "./layout.ts";
import { type Entry, gather, numberKey, type PlanCache, readPlans } from "./plans.ts";
import type { ReadAnswer } from "./reader.ts";

const plan = (number: string, file: string): ReadAnswer => ({ ok: { number, name: `Project ${number}`, file } as unknown as Plan });

function entry(name: string, size = 10, lastModified = 1) {
  const reads: string[] = [];
  const made: Entry = {
    name,
    size,
    lastModified,
    async read() {
      reads.push(name);
      return new Uint8Array(Math.min(size, 4));
    },
  };
  return { entry: made, reads };
}

const readOne = async (_bytes: Uint8Array, file: string): Promise<ReadAnswer> => plan(file.slice(0, 3), file);

describe("project numbers", () => {
  it("count 001 and 1 as one project, as the desktop's pairing by number does", () => {
    expect(numberKey("001")).toBe(numberKey("1"));
    expect(numberKey("12")).toBe("12");
    expect(numberKey("A-12")).toBe("A-12");
    expect(numberKey("0000000000001")).toBe("0000000000001"); // 13 digits: not a small number
  });
});

describe("gathering the plans", () => {
  it("sets aside every file whose project number another file also claims, and keeps the order", () => {
    const read = gather([
      ["a.xlsx", plan("001", "a.xlsx")],
      ["b.xlsx", plan("002", "b.xlsx")],
      ["c.xlsx", plan("1", "c.xlsx")],
      ["d.xlsx", { error: "not-a-budgetark" }],
    ]);
    expect(read.plans.map((p) => p.file)).toEqual(["b.xlsx"]);
    expect(read.problems).toEqual([
      { file: "a.xlsx", code: "duplicate-number" },
      { file: "c.xlsx", code: "duplicate-number" },
      { file: "d.xlsx", code: "not-a-budgetark" },
    ]);
  });
});

describe("reading the Budgetarks of a source", () => {
  it("reads the Budgetarks by name, in order, and leaves other files alone", async () => {
    const files = [entry("002 b.xlsx"), entry("001 a.xlsx"), entry("notes.txt"), entry("~$001 a.xlsx"), entry(".x.xlsx")];
    const read = await readPlans(
      files.map((f) => f.entry),
      "budgetark/",
      readOne,
    );
    expect(read.plans.map((p) => p.file)).toEqual(["001 a.xlsx", "002 b.xlsx"]);
    expect(read.problems).toEqual([]);
    expect(files.map((f) => f.reads.length)).toEqual([1, 1, 0, 0, 0]);
  });

  it("refuses a file over 20 MiB by its size, without reading a byte of it", async () => {
    const big = entry("001 big.xlsx", FILE_BYTES + 1);
    const edge = entry("002 edge.xlsx", FILE_BYTES);
    const read = await readPlans([big.entry, edge.entry], "f", readOne);
    expect(read.problems).toEqual([{ file: "001 big.xlsx", code: "too-large" }]);
    expect(big.reads).toEqual([]);
    expect(edge.reads).toEqual(["002 edge.xlsx"]);
    expect(read.plans.map((p) => p.file)).toEqual(["002 edge.xlsx"]);
  });

  it("answers too-many-files for the folder past 500 files, reading none", async () => {
    const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => entry(`${String(i).padStart(4, "0")}.xlsx`));
    const read = await readPlans(
      files.map((f) => f.entry),
      "Budgetter",
      readOne,
    );
    expect(read).toEqual({ plans: [], problems: [{ file: "Budgetter", code: "too-many-files" }] });
    expect(files.every((f) => f.reads.length === 0)).toBe(true);
  });

  it("reads exactly 500", async () => {
    const files = Array.from({ length: MAX_FILES }, (_, i) => entry(`${String(i).padStart(4, "0")}.xlsx`));
    const read = await readPlans(
      files.map((f) => f.entry),
      "f",
      async (_b, file) => plan(file.slice(0, 4), file),
    );
    expect(read.plans).toHaveLength(MAX_FILES);
  });

  it("does not count files that aren't Budgetarks toward the 500", async () => {
    const files = [
      ...Array.from({ length: MAX_FILES }, (_, i) => entry(`${String(i).padStart(4, "0")}.xlsx`)),
      entry("a.txt"),
      entry("b.pdf"),
    ];
    const read = await readPlans(
      files.map((f) => f.entry),
      "f",
      async (_b, file) => plan(file.slice(0, 4), file),
    );
    expect(read.problems).toEqual([]);
  });

  it("reads a file again only when its size or time changed, and forgets the files that are gone", async () => {
    const cache: PlanCache = new Map();
    const a = entry("001 a.xlsx", 10, 1);
    const b = entry("002 b.xlsx", 10, 1);
    await readPlans([a.entry, b.entry], "f", readOne, cache);
    await readPlans([a.entry, b.entry], "f", readOne, cache);
    expect([a.reads.length, b.reads.length]).toEqual([1, 1]);
    const changed = entry("001 a.xlsx", 10, 2);
    await readPlans([changed.entry], "f", readOne, cache);
    expect(changed.reads).toEqual(["001 a.xlsx"]);
    expect([...cache.keys()]).toEqual(["001 a.xlsx"]);
  });

  it("keeps only what the reader answered about a file: a failure of the moment is asked again", async () => {
    const cache: PlanCache = new Map();
    const broken: Entry = { name: "001 a.xlsx", size: 1, lastModified: 1, read: () => Promise.reject(new Error("gone")) };
    await readPlans([broken], "f", readOne, cache);
    expect(cache.size).toBe(0);
    // The module trapped on it: that is not a verdict on the file either.
    const trapping = entry("002 b.xlsx");
    const trap = async (): Promise<ReadAnswer> => ({ error: "unreadable", trapped: true });
    const first = await readPlans([trapping.entry], "f", trap, cache);
    expect(first.problems).toEqual([{ file: "002 b.xlsx", code: "unreadable" }]);
    expect(cache.size).toBe(0);
    await readPlans([trapping.entry], "f", readOne, cache);
    expect(trapping.reads).toHaveLength(2);
    expect(cache.size).toBe(1);
    // A real verdict is kept: the file is not read again while it is as it was.
    const bad = entry("003 c.xlsx");
    const verdict = async (): Promise<ReadAnswer> => ({ error: "not-a-budgetark" });
    await readPlans([bad.entry], "f", verdict, cache);
    await readPlans([bad.entry], "f", verdict, cache);
    expect(bad.reads).toHaveLength(1);
  });

  it("answers a file that can't be read, or whose reader threw, as unreadable and goes on", async () => {
    const broken: Entry = { name: "001 a.xlsx", size: 1, lastModified: 1, read: () => Promise.reject(new Error("gone")) };
    const good = entry("002 b.xlsx");
    const read = await readPlans([broken, good.entry], "f", readOne);
    expect(read.problems).toEqual([{ file: "001 a.xlsx", code: "unreadable" }]);
    expect(read.plans.map((p) => p.file)).toEqual(["002 b.xlsx"]);
  });
});
