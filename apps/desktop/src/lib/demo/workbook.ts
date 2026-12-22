import {
  type MadeCell,
  type MadeLook,
  type MadeSheet,
  makeWorkbook,
  platformCompression,
  type Shape,
  serialOf,
  WorkbookFile,
} from "@omnie/workbook";

// The demo's workbook to open, made here (no workbook file is kept in the repository): a roof job, its people and every
// number invented. Seven sheets that draw on one another, as a contractor's own do.

export const EXAMPLE_NAME = "Nyt tag, Prøvevej 12.xlsx";

type Cells = Record<string, readonly [MadeCell, MadeLook?]>;
const f = (formula: string): MadeCell => ({ formula });
const POSTS = ["Tagflade", "Rygning", "Inddækning", "Afvanding", "Vinduer", "Nedtagning", "Stillads", "Oprydning"];
const heads = (row: number, names: readonly string[]): Cells =>
  Object.fromEntries(names.map((n, i) => [`${String.fromCharCode(65 + i)}${row}`, [n, i === 0 ? "head" : "headRight"] as const]));
const totals = (row: number, name: string, columns: string, from: number, to: number): Cells => ({
  [`A${row}`]: [name, "total"],
  ...Object.fromEntries([...columns].map((c) => [`${c}${row}`, [f(`SUM(${c}${from}:${c}${to})`), "totalAmount"] as const])),
});
/** One row after another, from row 4. */
const rows = <T>(all: readonly T[], cells: (it: T, row: number) => Cells): Cells =>
  Object.assign({}, ...all.map((it, i) => cells(it, i + 4)));

const FRONT: Cells = {
  A1: ["Nyt tag, Prøvevej 12", "title"],
  A3: ["Kunde"],
  B3: ["Ejerforeningen Prøvevej 12", "input"],
  A4: ["Byggeplads"],
  B4: ["Prøvevej 12, 9999 Prøveby", "input"],
  A5: ["Projekt"],
  B5: ["061", "input"],
  A6: ["Startdato"],
  B6: [serialOf(2027, 2, 1), "inputDate"],
  A7: ["Arbejdsdage"],
  B7: [f("ROUNDUP(Timer!E14/(B9*7.4),0)"), "left"],
  A8: ["Forventet slut"],
  B8: [f("WORKDAY(B6,B7)"), "dateLeft"],
  A9: ["Mand på pladsen"],
  B9: [4, "input"],
  A11: ["Økonomi", "head"],
  B11: ["Beløb", "headRight"],
  C11: ["Andel", "headRight"],
  A12: ["Kostpris"],
  B12: [f("Tilbud!C12"), "amount"],
  C12: [f("B12/$B$13"), "share"],
  A13: ["Salgspris"],
  B13: [f("Tilbud!D12"), "amount"],
  C13: [f("B13/$B$13"), "share"],
  A14: ["Dækningsbidrag", "bold"],
  B14: [f("B13-B12"), "boldAmount"],
  C14: [f("B14/$B$13"), "share"],
  A16: ["Status"],
  B16: [f('IF(C14<Satser!B8,"DG er for lav","Klar til at sende")'), "bold"],
};

const RATES: Cells = {
  A1: ["Satser", "title"],
  ...heads(3, ["Sats", "Værdi", "Bruges til"]),
  ...rows(
    [
      ["Timeløn, svend", 385, "Timer"],
      ["Timeløn, lærling", 240, "Timer"],
      ["Spild på materialer", 0.07, "Materialer"],
      ["Avance", 0.24, "Tilbud"],
      ["Laveste DG", 0.18, "Forside"],
      ["Moms", 0.25, "Tilbud"],
    ] as const,
    ([name, value, use], r) => ({
      [`A${r}`]: [name],
      [`B${r}`]: [value, value < 1 ? "inputShare" : "inputExact"],
      [`C${r}`]: [use, "right"],
    }),
  ),
};

const GOODS: Cells = {
  A1: ["Materialer", "title"],
  ...heads(3, ["Vare", "Mængde", "Enhed", "Pris", "Med spild", "I alt", "Post"]),
  ...rows(
    [
      ["Tegl, røde", 9200, "stk", 11.5, "Tagflade"],
      ["Lægter 38x73", 1450, "m", 14.25, "Tagflade"],
      ["Undertag", 640, "m²", 48, "Tagflade"],
      ["Rygningssten", 62, "stk", 96, "Rygning"],
      ["Rygningsbånd", 48, "m", 74, "Rygning"],
      ["Zinkinddækning", 38, "m", 310, "Inddækning"],
      ["Skotrender", 22, "m", 420, "Inddækning"],
      ["Tagrender", 74, "m", 265, "Afvanding"],
      ["Nedløb", 48, "m", 225, "Afvanding"],
      ["Tagvindue 78x118", 6, "stk", 4850, "Vinduer"],
    ] as const,
    ([name, amount, unit, price, post], r) => ({
      [`A${r}`]: [name],
      [`B${r}`]: [amount, "inputAmount"],
      [`C${r}`]: [unit, "right"],
      [`D${r}`]: [price, "inputExact"],
      [`E${r}`]: [f(`D${r}*(1+Satser!$B$6)`), "exact"],
      [`F${r}`]: [f(`B${r}*E${r}`), "amount"],
      [`G${r}`]: [post, "right"],
    }),
  ),
  ...totals(14, "I alt", "F", 4, 13),
};

const HOURS: Cells = {
  A1: ["Timer", "title"],
  ...heads(3, ["Post", "Svend, t", "Lærling, t", "Timeløn i alt", "Timer i alt", "Pr. time"]),
  ...rows(
    [
      [310, 120],
      [38, 12],
      [64, 10],
      [40, 20],
      [54, 16],
      [120, 90],
      [18, 18],
      [16, 40],
    ] as const,
    ([journeyman, apprentice], r) => ({
      [`A${r}`]: [POSTS[r - 4] ?? ""],
      [`B${r}`]: [journeyman, "inputAmount"],
      [`C${r}`]: [apprentice, "inputAmount"],
      [`D${r}`]: [f(`B${r}*Satser!$B$4+C${r}*Satser!$B$5`), "amount"],
      [`E${r}`]: [f(`B${r}+C${r}`), "amount"],
      [`F${r}`]: [f(`IFERROR(D${r}/E${r},0)`), "exact"],
    }),
  ),
  ...totals(14, "I alt", "BCDE", 4, 13),
};

/** What is hired in, beside the hours and the materials. */
const HIRED: Readonly<Record<string, string>> = { Nedtagning: "+18500", Stillads: "+64000" };
const OFFER: Cells = {
  A1: ["Tilbud", "title"],
  ...heads(3, ["Post", "Timer", "Kostpris", "Salgspris", "DG"]),
  ...rows(POSTS, (post, r) => ({
    [`A${r}`]: [f(`Timer!A${r}`)],
    [`B${r}`]: [f(`VLOOKUP(A${r},Timer!$A$4:$E$13,5,FALSE)`), "amount"],
    [`C${r}`]: [f(`SUMIF(Materialer!$G$4:$G$13,A${r},Materialer!$F$4:$F$13)+Timer!D${r}${HIRED[post] ?? ""}`), "amount"],
    [`D${r}`]: [f(`ROUND(C${r}/(1-Satser!$B$7),-2)`), "amount"],
    [`E${r}`]: [f(`(D${r}-C${r})/D${r}`), "share"],
  })),
  ...totals(12, "I alt ekskl. moms", "BCD", 4, 11),
  E12: [f("(D12-C12)/D12"), "totalShare"],
  A13: ["Moms"],
  D13: [f("D12*Satser!B9"), "amount"],
  A14: ["I alt inkl. moms", "bold"],
  D14: [f("D12+D13"), "boldAmount"],
};

const BUDGET: Cells = {
  A1: ["Budget mod forbrug", "title"],
  ...heads(3, ["Post", "Budget", "Forbrug", "Tilbage", "Brugt"]),
  ...rows([212400, 21800, 0, 0, 0, 91200, 79950, 3100], (used, r) => ({
    [`A${r}`]: [f(`Tilbud!A${r}`)],
    [`B${r}`]: [f(`Tilbud!C${r}`), "amount"],
    [`C${r}`]: [used, "inputAmount"],
    [`D${r}`]: [f(`B${r}-C${r}`), "amount"],
    [`E${r}`]: [f(`IF(B${r}=0,0,C${r}/B${r})`), "share"],
  })),
  ...totals(12, "I alt", "BCD", 4, 11),
  E12: [f("C12/B12"), "totalShare"],
};

const PAYMENTS: Cells = {
  A1: ["Betalingsplan", "title"],
  ...heads(3, ["Rate", "Andel", "Dato", "Beløb", "Løbende"]),
  ...rows(
    [
      ["Ved aftale", 0.2, "Forside!B6-14"],
      ["Stillads rejst", 0.2, "Forside!B6+7"],
      ["Tag tæt", 0.35, "C5+28"],
      ["Aflevering", 0.2, "Forside!B8"],
      ["Efter mangler", 0.05, "C7+30"],
    ] as const,
    ([name, share, date], r) => ({
      [`A${r}`]: [name],
      [`B${r}`]: [share, "inputShare"],
      [`C${r}`]: [f(date), "date"],
      [`D${r}`]: [f(`Tilbud!$D$12*B${r}`), "amount"],
      [`E${r}`]: [f(`SUM($D$4:D${r})`), "amount"],
    }),
  ),
  ...totals(9, "I alt", "D", 4, 8),
  B9: [f("SUM(B4:B8)"), "totalShare"],
};

const still = { rows: 3, columns: 1 };
const SHEETS: readonly MadeSheet[] = [
  { name: "Forside", cells: FRONT, widths: [30, 18, 16, 16] },
  { name: "Satser", cells: RATES, widths: [34, 16, 24], frozen: still },
  { name: "Materialer", cells: GOODS, widths: [34, 12, 10, 14, 14, 16, 18], frozen: still },
  { name: "Timer", cells: HOURS, widths: [34, 14, 14, 16, 14, 16], frozen: still },
  { name: "Tilbud", cells: OFFER, widths: [34, 14, 16, 16, 12], frozen: still },
  { name: "Budget", cells: BUDGET, widths: [34, 16, 16, 16, 14], frozen: still },
  { name: "Rater", cells: PAYMENTS, widths: [34, 12, 16, 16, 16], frozen: still },
];
/** What each post is offered at, drawn under the offer, where it is in sight at any width: the largest is seen before a number is read. */
const DRAWN: Shape = {
  kind: "add-chart",
  sheet: SHEETS.findIndex((s) => s.cells === OFFER),
  chart: {
    kind: "bar",
    stack: "none",
    title: { text: null, formula: "Tilbud!$D$3" },
    series: [
      {
        name: { text: null, formula: "Tilbud!$D$3" },
        labels: "Tilbud!$A$4:$A$11",
        counted: false,
        values: "Tilbud!$D$4:$D$11",
        color: "#3b68d4",
      },
    ],
  },
  at: { row: 13, column: 0, down: 0, across: 0 },
  width: 600,
  height: 240,
};
export async function exampleWorkbook(): Promise<Uint8Array> {
  const file = await WorkbookFile.open(await makeWorkbook(SHEETS, platformCompression), platformCompression);
  file.prove();
  return (await file.shaped(DRAWN)).file.save();
}
