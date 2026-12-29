import { describe, expect, it } from "vitest";
import { amountTest, choicesOf, type Facet, type FindIn, found, NONE, NOTHING, toggled, typed } from "./find.ts";

interface Row {
  readonly name: string;
  readonly state: string;
  readonly who: string | null;
  readonly amount: number | null;
}
const ROWS: readonly Row[] = [
  { name: "Østerbrogade 88", state: "late", who: "line", amount: 60_000 },
  { name: "Strandvejen 12", state: "late", who: null, amount: 1_600_000 },
  { name: "Åboulevarden 3", state: "ok", who: "line", amount: null },
  { name: "Nørre Allé 7", state: "ok", who: "ole", amount: 480_500 },
];
const state: Facet<Row> = {
  key: "state",
  label: "Status",
  of: (r) => r.state,
  name: (v) => ({ late: "Overskredet", ok: "På sporet" })[v] ?? v,
  order: ["late", "ok"],
};
const who: Facet<Row> = {
  key: "who",
  label: "Hvem",
  of: (r) => r.who,
  name: (v) => ({ line: "Line Brandt", ole: "Ole Friis" })[v] ?? v,
  none: "Ingen",
};
const inside: FindIn<Row> = { facets: [state, who], text: (r) => [r.name], amount: (r) => r.amount };
const names = (rows: readonly Row[]) => rows.map((r) => r.name);

describe("finding in a list", () => {
  it("reads an amount to be over or under, as it is written in either language", () => {
    expect(amountTest(">500.000")).toEqual({ than: "more", amount: 500_000 });
    expect(amountTest("< 1,5 mio")).toEqual({ than: "less", amount: 1_500_000 });
    expect(amountTest(">1.5m")).toEqual({ than: "more", amount: 1_500_000 });
    expect(amountTest(">200 t")).toEqual({ than: "more", amount: 200_000 });
    expect(amountTest(">1,234,567")).toEqual({ than: "more", amount: 1_234_567 });
    expect(amountTest("500")).toBeNull();
    expect(amountTest(">x")).toBeNull();
  });

  it("takes what is typed apart", () => {
    expect(typed("Line >100t Øster")).toEqual({ words: ["line", "øster"], amounts: [{ than: "more", amount: 100_000 }] });
    expect(typed(">50000 <1 mio")).toEqual({
      words: [],
      amounts: [
        { than: "more", amount: 50_000 },
        { than: "less", amount: 1_000_000 },
      ],
    });
  });

  it("finds by what a row says and by what it is", () => {
    expect(found(ROWS, NOTHING, inside)).toBe(ROWS);
    expect(names(found(ROWS, { ...NOTHING, text: "line overskredet" }, inside))).toEqual(["Østerbrogade 88"]);
    expect(names(found(ROWS, { ...NOTHING, text: "ingen" }, inside))).toEqual(["Strandvejen 12"]);
    expect(names(found(ROWS, { ...NOTHING, text: ">100t" }, inside))).toEqual(["Strandvejen 12", "Nørre Allé 7"]);
    expect(names(found(ROWS, { ...NOTHING, text: "allé >100t" }, inside))).toEqual(["Nørre Allé 7"]);
    expect(names(found(ROWS, { ...NOTHING, text: "allé >1 mio" }, inside))).toEqual([]);
    expect(names(found(ROWS, { ...NOTHING, text: "allé" }, inside))).toEqual(["Nørre Allé 7"]);
  });

  it("one of several in a facet, and every facet", () => {
    let f = toggled(NOTHING, "who", "line");
    expect(names(found(ROWS, f, inside))).toEqual(["Østerbrogade 88", "Åboulevarden 3"]);
    f = toggled(f, "who", "ole");
    expect(found(ROWS, f, inside)).toHaveLength(3);
    f = toggled(f, "state", "ok");
    expect(names(found(ROWS, f, inside))).toEqual(["Åboulevarden 3", "Nørre Allé 7"]);
    expect(toggled(toggled(NOTHING, "who", "line"), "who", "line")).toEqual(NOTHING);
    expect(names(found(ROWS, toggled(NOTHING, "who", NONE), inside))).toEqual(["Strandvejen 12"]);
  });

  it("offers what choosing would leave, in the facet's own order, and keeps one chosen that finds nothing", () => {
    expect(choicesOf(ROWS, NOTHING, inside, state)).toEqual([
      { value: "late", name: "Overskredet", count: 2 },
      { value: "ok", name: "På sporet", count: 2 },
    ]);
    const ole = toggled(NOTHING, "who", "ole");
    expect(choicesOf(ROWS, ole, inside, state)).toEqual([{ value: "ok", name: "På sporet", count: 1 }]);
    // Its own choice doesn't count against it.
    expect(choicesOf(ROWS, ole, inside, who).map((c) => [c.name, c.count])).toEqual([
      ["Line Brandt", 2],
      ["Ole Friis", 1],
      ["Ingen", 1],
    ]);
    const both = toggled(ole, "state", "late");
    expect(choicesOf(ROWS, both, inside, state).map((c) => [c.name, c.count])).toEqual([
      ["Overskredet", 0],
      ["På sporet", 1],
    ]);
  });
});
