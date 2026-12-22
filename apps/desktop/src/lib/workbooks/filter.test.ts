import { makeWorkbook, platformCompression } from "@omnie/workbook";
import { describe, expect, it } from "vitest";
import { exampleWorkbook } from "../demo/workbook.ts";
import { type Block, Desk } from "./desk.ts";
import { choicesOf, type Filtering, filterable, filterBy, filterOn, headsOf, inSight, likeliest, showAll } from "./filter.ts";
import { changesFrom, layOn } from "./merge.ts";
import { sort, sortable } from "./sort.ts";

// Invented lists only.
const spot = (name: string) => {
  const [, letter = "A", row = "1"] = /^([A-Z])(\d+)$/.exec(name) ?? [];
  return { row: Number(row) - 1, column: letter.charCodeAt(0) - 65 };
};
const block = (a: string, b = a): Block => ({
  fromRow: spot(a).row,
  fromColumn: spot(a).column,
  toRow: spot(b).row,
  toColumn: spot(b).column,
});
const bytes = await makeWorkbook(
  [
    {
      name: "Opgaver",
      cells: {
        A1: ["Opgaver", "title"],
        A3: ["Opgave", "head"],
        B3: ["Hvem", "head"],
        C3: ["Timer", "headRight"],
        A4: ["Stillads"],
        B4: ["Per"],
        C4: [8],
        A5: ["Tagpap"],
        B5: ["Ida"],
        C5: [12],
        A6: ["Render"],
        C6: [3],
        A7: ["Skotrender"],
        B7: ["Per"],
        C7: [5],
        A8: ["I alt", "total"],
        C8: [{ formula: "SUBTOTAL(9,C4:C7)" }, "totalAmount"],
      },
    },
  ],
  platformCompression,
);
const open = (kept?: Parameters<typeof Desk.open>[1]) => Desk.open(bytes, kept);
const at = (desk: Desk, name: string): Filtering => {
  const f = filterable(desk, 0, spot(name));
  if (!f) throw new Error("no list");
  return f;
};
const value = (desk: Desk, name: string) => desk.cell({ sheet: 0, ...spot(name) })?.value ?? null;
const hidden = (desk: Desk) => [...desk.filteredOut(0)].map((r) => r + 1);

describe("only some of a list's rows in sight", () => {
  it("says what a column shows, and hides the rest; the total, a subtotal, counts those left", async () => {
    const desk = await open();
    const f = at(desk, "B5");
    expect([f.name, f.filter.area]).toEqual(["Hvem", block("A3", "C7")]);
    expect(choicesOf(desk, f)).toEqual([
      { text: "Ida", count: 1, on: true },
      { text: "Per", count: 2, on: true },
      { text: "", count: 1, on: true },
    ]);
    filterBy(desk, f, new Set(["Per"]));
    expect([hidden(desk), value(desk, "C8")]).toEqual([[5, 6], 13]);
    const on = filterOn(desk, 0);
    expect(on && inSight(desk, 0, on)).toEqual({ shown: 2, all: 4, sum: null });
    expect([0, 2, 5].map((c) => on && inSight(desk, 0, on, c).sum)).toEqual([null, "13", null]);
    // A second column is chosen among the rows the first lets through.
    expect(choicesOf(desk, at(desk, "A4")).map((c) => c.text)).toEqual(["Skotrender", "Stillads"]);
    filterBy(desk, at(desk, "C4"), new Set(["8"]));
    expect([hidden(desk), value(desk, "C8")]).toEqual([[5, 6, 7], 8]);
    filterBy(desk, at(desk, "B4"), null);
    expect(hidden(desk)).toEqual([5, 6, 7]);
    desk.undo();
    desk.undo();
    expect([hidden(desk), value(desk, "C8")]).toEqual([[5, 6], 13]);
    desk.undo();
    expect([hidden(desk), value(desk, "C8"), desk.canUndo]).toEqual([[], 28, false]);
    desk.redo();
    expect(hidden(desk)).toEqual([5, 6]);
    const again = filterOn(desk, 0);
    if (again) showAll(desk, 0, again);
    expect([hidden(desk), desk.sheets[0]?.filters]).toEqual([[], []]);
  });

  it("is kept beside the file, saved in it, and is no change of what the workbook holds", async () => {
    const desk = await open();
    filterBy(desk, at(desk, "B5"), new Set([""]));
    expect([hidden(desk), desk.written]).toEqual([[4, 5, 7], 0]);
    const kept = desk.kept();
    expect(kept.cells).toEqual([]);
    const back = await open(JSON.parse(JSON.stringify(kept)));
    expect([hidden(back), value(back, "C8")]).toEqual([[4, 5, 7], 3]);
    const saved = await Desk.open(await desk.save());
    expect([hidden(saved), saved.proof.same]).toEqual([[4, 5, 7], 1]);
    expect(choicesOf(saved, at(saved, "B3")).map((c) => c.on)).toEqual([false, false, true]);
    // Another's changes laid under it: the same rows are in sight.
    const [base, mine, theirs] = [await open(), await open(), await open()];
    filterBy(mine, at(mine, "B5"), new Set(["Per"]));
    theirs.change([{ sheet: 0, ...spot("C4"), content: { value: 9 } }]);
    layOn(theirs, mine, changesFrom(base, mine));
    expect([hidden(theirs), value(theirs, "C8")]).toEqual([[5, 6], 14]);
  });

  it("does nothing to the rows it hides: cleared, dressed, filled, copied and pasted", async () => {
    const desk = await open();
    filterBy(desk, at(desk, "B5"), new Set(["Per"]));
    expect(desk.copy(0, block("A4", "A7")).text).toBe("Stillads\nSkotrender");
    desk.dress(0, block("A4", "C7"), { bold: true });
    expect([4, 5, 6, 7].map((r) => desk.look({ sheet: 0, ...spot(`A${r}`) }).bold)).toEqual([true, false, false, true]);
    desk.fill(0, block("C4"), block("C4", "C7"), true);
    expect([4, 5, 6, 7].map((r) => value(desk, `C${r}`))).toEqual([8, 12, 3, 8]);
    const put = desk.paste(0, block("C4"), "1\n2", null);
    expect([4, 5, 6, 7].map((r) => value(desk, `C${r}`))).toEqual([1, 12, 3, 2]);
    expect(put.toRow).toBe(6);
    desk.clear(0, block("A4", "C7"));
    expect([4, 5, 6, 7].map((r) => value(desk, `A${r}`))).toEqual([null, "Tagpap", "Render", null]);
  });

  it("copies a formula from the row it stood on", async () => {
    const desk = await open();
    desk.change([4, 5, 6, 7].map((r) => ({ sheet: 0, ...spot(`D${r}`), content: { formula: `C${r}*2` }, style: 0 })));
    filterBy(desk, at(desk, "B5"), new Set(["Per"]));
    desk.paste(0, block("E4"), desk.copy(0, block("D4", "D7")).text, desk.copy(0, block("D4", "D7")));
    expect([desk.typed({ sheet: 0, ...spot("E4") }), desk.typed({ sheet: 0, ...spot("E7") }), value(desk, "E5")]).toEqual([
      "=D4*2",
      "=D7*2",
      null,
    ]);
  });

  it("goes along with rows put in over it, and with a sort of those in sight", async () => {
    const desk = await open();
    filterBy(desk, at(desk, "B5"), new Set(["Per"]));
    const s = sortable(desk, 0, spot("C4"), block("C4"));
    if (s) sort(desk, s, false);
    expect([4, 5, 6, 7].map((r) => value(desk, `A${r}`))).toEqual(["Skotrender", "Tagpap", "Render", "Stillads"]);
    await desk.shape({ kind: "insert", sheet: 0, axis: "row", at: 0, count: 1 });
    expect(hidden(desk)).toEqual([6, 7]);
    const on = filterOn(desk, 0);
    if (on) showAll(desk, 0, on);
    expect(hidden(desk)).toEqual([]);
    desk.undo();
    desk.undo();
    expect(hidden(desk)).toEqual([5, 6]);
  });

  it("leaves a row someone hid themselves hidden", async () => {
    const desk = await open();
    const heights = desk.sheets[0]?.heights as Map<number, number> | undefined;
    heights?.set(5, 0);
    expect(choicesOf(desk, at(desk, "B5")).map((c) => c.text)).toEqual(["Ida", "Per"]);
    filterBy(desk, at(desk, "B5"), new Set(["Per"]));
    expect(hidden(desk)).toEqual([5]);
    const on = filterOn(desk, 0);
    if (on) showAll(desk, 0, on);
    expect(desk.sheets[0]?.heights.get(5)).toBe(0);
  });

  it("on a phone opens on what the rows have in common", async () => {
    const desk = await Desk.open(await exampleWorkbook());
    const goods = filterable(desk, 2, { row: 0, column: 5 }, true);
    expect(goods?.name).toBe("I alt");
    expect(goods && likeliest(desk, goods).name).toBe("Post");
    expect(goods && headsOf(desk, goods).map((h) => h.name)).toEqual(["Vare", "Mængde", "Enhed", "Pris", "Med spild", "I alt", "Post"]);
    expect(filterable(desk, 0, { row: 40, column: 9 })).toBeNull();
  });
});
