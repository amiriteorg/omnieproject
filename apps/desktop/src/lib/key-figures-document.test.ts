import { parseDecimal } from "@omnie/finance";
import { desktopUi } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import type { DocumentBlock } from "./export.ts";
import { type InOutMonth, type MarginRow, margins } from "./key-figures.ts";
import reportCase from "./key-figures-case.json";
import { type KeyFiguresPaper, keyFiguresDocument } from "./key-figures-document.ts";

// Nøgletal as a PDF: invented figures only. The marks of its charts are held against the amounts they stand for, and
// everything they show is said in words or figures too.

const d = parseDecimal;
const month = (m: string, f: Partial<Record<"invoiced" | "planned" | "approved" | "waiting" | "held", string>>): InOutMonth => ({
  month: m,
  invoiced: d(f.invoiced ?? "0"),
  planned: d(f.planned ?? "0"),
  overdue: d("0"),
  approved: d(f.approved ?? "0"),
  waiting: d(f.waiting ?? "0"),
  held: d(f.held ?? "0"),
});
const margin = (number: string, name: string, sold: string, expected: string): MarginRow => ({
  ...{ key: number, number, name, revenue: d("1000000"), sold: d(sold).times(10000), expected: d(expected).times(10000) },
  ...{ soldRatio: d(sold), expectedRatio: d(expected), moved: d(expected).minus(d(sold)) },
});
const source = (change: Partial<KeyFiguresPaper> = {}): KeyFiguresPaper => ({
  sender: "Eksempel Altaner A/S",
  today: "2026-12-15",
  says: "DG ender på 17,1 %, 1,2 procentpoint under budgettet",
  figures: [
    { label: "Solgt", text: "2.000.000 kr.", note: "2 projekter", bad: false },
    { label: "Forfalden fakturering", text: "591.500 kr.", note: "1 rate fra 3. december 2026", bad: true },
    { label: "Til fakturering, 30 dage", text: null, note: "Ingen betalingsplan endnu", bad: false },
  ],
  lookAt: [
    { number: "036", name: "Strandvejen 12", what: "DG er 6,0 procentpoint under budgettet" },
    { number: "036", name: "Strandvejen 12", what: "Over budget med 50.827 kr." },
    { number: "", name: "Alle projekter", what: "Timer for november 2026 er ikke godkendt: 1 timeseddel" },
  ],
  margins: { rows: [margin("036", "Strandvejen 12", "19.3", "13.3"), margin("038", "Østerbrogade 88", "17.4", "17.4")], leftOut: [] },
  leftOut: "Ikke med: 1 uden Budgetark.",
  inOut: [
    month("2026-11", { invoiced: "1000000", approved: "177000", held: "90000" }),
    month("2026-12", {}),
    month("2027-01", { planned: "500000", waiting: "336000" }),
  ],
  inOutOf: null,
  money: [
    {
      ...{ month: "2026-11", under: d("400000"), over: d("80000"), earned: d("0"), invoiced: d("0") },
      ...{ counted: 2, unknown: 0, behind: 0 },
    },
  ],
  ...change,
});
const made = (change: Partial<KeyFiguresPaper> = {}, lang: "da" | "en" = "da") => keyFiguresDocument(desktopUi(lang), lang, source(change));
const only = <K extends DocumentBlock["kind"]>(blocks: readonly DocumentBlock[], kind: K) =>
  blocks.filter((b): b is Extract<DocumentBlock, { kind: K }> => b.kind === kind);
const headings = (blocks: readonly DocumentBlock[]) => only(blocks, "heading").map((h) => h.text);

describe("Nøgletal as a PDF", () => {
  it("is the document Rust writes in its own tests (crates/omnie-wasm tests/common/document_cases.rs)", () => {
    expect(made().document).toEqual(reportCase);
  });

  it("says the one sentence first, then the figures, a figure not known as a dash and never 0", () => {
    const { document, name } = made();
    expect(name).toBe("Nøgletal-2026-12-15.pdf");
    expect(document.sender.name).toBe("Eksempel Altaner A/S");
    expect(document.blocks.slice(0, 2)).toEqual([
      { kind: "title", text: "Nøgletal pr. 15. december 2026" },
      { kind: "text", text: "DG ender på 17,1 %, 1,2 procentpoint under budgettet." },
    ]);
    expect(only(document.blocks, "figures")[0]?.items.map((f) => [f.value, f.bad ?? false])).toEqual([
      ["2.000.000 kr.", false],
      ["591.500 kr.", true],
      ["–", false],
    ]);
  });

  it("names a project once over all there is to look at on it", () => {
    expect(only(made().document.blocks, "table")[0]?.rows.map((r) => r.cells[0])).toEqual(["036 Strandvejen 12", "", "Alle projekter"]);
  });

  it("draws each project's DG where it was and where it is, a fall of more than two points in red, and says both", () => {
    const [spans] = only(made().document.blocks, "spans");
    expect(spans?.rows.map((r) => [r.label, r.value.replace(/\s/g, " "), r.bad ?? false])).toEqual([
      ["036 Strandvejen 12", "13,3 % (-6,0)", true],
      ["038 Østerbrogade 88", "17,4 % (uændret)", false],
    ]);
    const [fell, same] = spans?.rows ?? [];
    expect((fell?.to ?? 0) < (fell?.from ?? 0)).toBe(true);
    expect(same?.to).toBe(same?.from);
    // The axis is read back: 13,3 % sits where 13,3 is between its first line and its last.
    const ticks = spans?.ticks ?? [];
    const [low, high] = [Number.parseFloat(ticks[0]?.label ?? ""), Number.parseFloat(ticks.at(-1)?.label ?? "")];
    expect(low + (((fell?.to ?? 0) + 1000) / 2000) * (high - low)).toBeCloseTo(13.3, 1);
  });

  it("draws the months in proportion, up and down from one zero", () => {
    const [chart] = only(made().document.blocks, "chart");
    const zero = chart?.ticks.find((t) => t.label === "0")?.at ?? Number.NaN;
    const [november, december, january] = chart?.columns ?? [];
    const size = (c: typeof november, tone: string) => {
      const b = c?.bars.find((x) => x.tone === tone);
      return b ? b.to - b.from : 0;
    };
    expect(november?.bars.filter((b) => b.from === zero).map((b) => b.tone)).toEqual(["blue", "gray"]);
    expect(december?.bars).toEqual([]);
    expect(size(january, "blueSoft") / size(november, "blue")).toBeCloseTo(0.5, 2);
    expect(-size(november, "gray") / size(november, "blue")).toBeCloseTo(0.177, 2);
    // What is held is drawn under what is approved, not over it.
    expect(november?.bars.find((b) => b.tone === "graySoft")?.from).toBe(november?.bars.find((b) => b.tone === "gray")?.to);
  });

  it("says the months in figures too, the empty ones left out, and adds them up", () => {
    expect(
      only(made().document.blocks, "table")
        .at(-1)
        ?.rows.map((r) => r.cells),
    ).toEqual([
      ["november 2026", "1.000.000", "", "177.000", "90.000"],
      ["januar 2027", "", "500.000", "", "336.000"],
      ["I alt", "1.000.000", "500.000", "177.000", "426.000"],
    ]);
  });

  it("says whose Faktureret the months have, where not every project's", () => {
    const texts = (r: Partial<KeyFiguresPaper>) => only(made(r).document.blocks, "text").map((b) => b.text);
    const some = "Kun de 4 af 8 projekter, der har en betalingsplan.";
    expect(texts({ inOutOf: some })).toContain(some);
    // Nothing invoiced in any month: no chart to say it of.
    expect(texts({ inOutOf: some, inOut: null })).not.toContain(some);
  });

  it("leaves out what there is nothing of", () => {
    const bare = made({ says: null, lookAt: null, margins: margins([]), leftOut: null, inOut: null, inOutOf: null, money: null });
    expect(headings(bare.document.blocks)).toEqual([]);
    expect(bare.document.blocks.map((b) => b.kind)).toEqual(["title", "figures"]);
    // Months read, and nothing in any of them: no empty chart.
    expect(headings(made({ inOut: [month("2026-12", {})], money: [] }).document.blocks)).toEqual(["At se på", "DG pr. projekt"]);
  });

  it("is in English too", () => {
    const { document, name } = made({}, "en");
    expect(name).toBe("Key-figures-2026-12-15.pdf");
    expect(document.blocks[0]).toEqual({ kind: "title", text: "Key figures, 15 December 2026" });
    expect(JSON.stringify(document.blocks.slice(4))).not.toMatch(/Måned|ekskl/);
  });
});
