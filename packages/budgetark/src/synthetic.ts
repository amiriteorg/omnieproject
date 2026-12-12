import { roundDecimal } from "./number.ts";
import type { CellValue, Sheet } from "./xlsx.ts";

// Synthetic Budgetark sheets in exactly the layout of the pilot's workbooks, with invented projects and
// amounts (docs/discovery/pilot-sample-workbooks.md, "Using the samples"). The demo runs on these unless it
// is pointed at real workbooks, and the importer's tests use them. Deterministic: the same seed gives the
// same sheets.

const MONTH_NAMES = [
  "Januar",
  "Februar",
  "Marts",
  "April",
  "Maj",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "December",
];

interface CategorySpec {
  readonly label: string;
  readonly share: number; // of the project's cost budget
  readonly timing: "early" | "middle" | "late" | "spread" | "before";
}

const ALTANER: readonly CategorySpec[] = [
  { label: "1 - Beton / Fiberbeton", share: 0, timing: "early" },
  { label: "2 -Stål", share: 0.245, timing: "early" },
  { label: "11 - iBond", share: 0.045, timing: "early" },
  { label: "12 - Hårdtræ", share: 0.05, timing: "before" },
  { label: "13 - Håndliste", share: 0.011, timing: "early" },
  { label: "14 - Glas", share: 0.012, timing: "middle" },
  { label: "15 - Fragt på altan materialer:", share: 0, timing: "early" },
];
const STANDALONE: readonly CategorySpec[] = [
  { label: "3 - Døre & Vinduer", share: 0.066, timing: "middle" },
  { label: "4 - Stillads og platform", share: 0.035, timing: "spread" },
];
const EKSTERN: readonly CategorySpec[] = [
  { label: "5 - VVS", share: 0.025, timing: "middle" },
  { label: "16 - Elektrikker", share: 0.021, timing: "middle" },
  { label: "17 - Diverse underleverandører", share: 0.016, timing: "late" },
];
const OEVRIGE: readonly CategorySpec[] = [
  { label: "6 - Diverse byggemarked (materialer)", share: 0.078, timing: "spread" },
  { label: "7 - Affald", share: 0.012, timing: "late" },
  { label: "8 - Container/Byggeplads/Skurvogn/Transport/Kran", share: 0.046, timing: "spread" },
  { label: "9 - Øvrige (statik, landmåler, gebyr, parkering)", share: 0.012, timing: "before" },
];
const LABOUR_SHARE = 0.3;
const BONUS_SHARE = 0.017;
const RATE = 400;

export interface SyntheticProjectSpec {
  readonly number: string;
  readonly name: string;
  readonly balconies: number;
  readonly contract: number; // kr. excl. VAT
  readonly start: string; // "YYYY-MM": the first month with activity
  readonly duration: number; // months of activity
  readonly margin: number; // budgeted DG, 0–1
  readonly overrun: number; // final cost against the revised budget: 0.04 = 4 % over
  readonly changes: readonly { readonly label: string; readonly amount: number; readonly month: number }[];
  readonly withSold?: boolean;
  // The sale, where it differs from the signed contract and the project budget: what was quoted, and the
  // quoted cost as a share of the project budget's.
  readonly soldRevenue?: number;
  readonly soldCostFactor?: number;
}

// Invented projects. Names are made up and refer to no real building, owner or customer.
export const SYNTHETIC_PROJECTS: readonly SyntheticProjectSpec[] = [
  {
    number: "801",
    name: "AB Solsikkehaven",
    balconies: 12,
    contract: 1_840_000,
    start: "2025-03",
    duration: 6,
    margin: 0.39,
    overrun: 0.01,
    changes: [
      { label: "Tillægsaftale nr. 1 Miljøsanering", amount: 38_500, month: 2 },
      { label: "Aftaleseddel Nr. 01 Ekstra lysninger (Eksempelvej)", amount: 12_400, month: 4 },
    ],
  },
  {
    number: "802",
    name: "EF Kastanjevej 9",
    balconies: 6,
    contract: 865_000,
    start: "2025-05",
    duration: 5,
    margin: 0.37,
    overrun: 0.07,
    changes: [{ label: "Aftaleseddel Nr. 01 Udskiftning af nedløb (Eksempelvej)", amount: 9_800, month: 3 }],
  },
  {
    number: "803",
    name: "AB Lyngbakken etape 1",
    balconies: 28,
    contract: 4_120_000,
    start: "2025-08",
    duration: 9,
    margin: 0.4,
    overrun: -0.02,
    changes: [
      { label: "Tillægsaftale nr. 1 Ændringer", amount: -64_000, month: 1 },
      { label: "Aftaleseddel Nr. 01 Miljøhåndtering (Eksempelvej)", amount: 41_250, month: 3 },
      { label: "Aftaleseddel Nr. 02 Tørledning (Eksempelvej)", amount: 18_900, month: 5 },
      { label: "Parkering - Råden over vej", amount: 21_600, month: 6 },
    ],
  },
  {
    number: "804",
    name: "Tranehøj 14",
    balconies: 1,
    contract: 238_000,
    start: "2025-10",
    duration: 3,
    margin: 0.45,
    overrun: 0.0,
    changes: [],
    withSold: true,
    soldRevenue: 232_000,
    soldCostFactor: 0.92,
  },
  {
    number: "805",
    name: "AB Fuglebakken",
    balconies: 18,
    contract: 2_560_000,
    start: "2026-02",
    duration: 8,
    margin: 0.38,
    overrun: 0.09,
    changes: [
      { label: "Aftaleseddel Nr. 01 Skæring af bjælkeender (Eksempelvej)", amount: 26_400, month: 2 },
      { label: "Tillægsaftale nr. 2 Radiator (ikke underskrevet)", amount: 34_000, month: 4 },
    ],
  },
  {
    number: "806",
    name: "EF Pilevej 31-33",
    balconies: 9,
    contract: 1_312_000,
    start: "2026-04",
    duration: 7,
    margin: 0.36,
    overrun: 0.03,
    changes: [{ label: "Aftaleseddel Nr. 01 Miljøsanering (Eksempelvej)", amount: 17_750, month: 1 }],
  },
  {
    number: "807",
    name: "AB Engbo etape 2",
    balconies: 40,
    contract: 6_280_000,
    start: "2026-05",
    duration: 10,
    margin: 0.41,
    overrun: 0.02,
    changes: [
      { label: "Tillægsaftale nr. 1 Ekstra platform", amount: 52_000, month: 2 },
      { label: "Aftaleseddel Nr. 01 Lysninger (Eksempelvej)", amount: 64_800, month: 4 },
      { label: "Aftaleseddel Nr. 02 Fugemasse (Eksempelvej)", amount: -12_500, month: 5 },
    ],
  },
  {
    number: "808",
    name: "Bøgely 5",
    balconies: 2,
    contract: 412_000,
    start: "2026-08",
    duration: 4,
    margin: 0.42,
    overrun: 0.05,
    changes: [],
  },
  {
    number: "809",
    name: "AB Havtornen",
    balconies: 14,
    contract: 2_045_000,
    start: "2026-10",
    duration: 6,
    margin: 0.39,
    overrun: 0,
    changes: [],
    withSold: true,
    soldCostFactor: 0.96,
  },
  {
    number: "810",
    name: "EF Mågevej 2",
    balconies: 4,
    contract: 698_000,
    start: "2027-01",
    duration: 4,
    margin: 0.4,
    overrun: 0,
    changes: [],
    withSold: true,
  },
];

// The month the synthetic sheets are filled in to: later months are still empty.
export const SYNTHETIC_THROUGH = "2026-11";

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const addMonths = (ym: string, n: number) => {
  const [y = 0, m = 1] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

// Whole kroner and øre only, as text, so the sheet holds what a person would type.
const kr = (v: number) => roundDecimal(v.toFixed(6), 2);

function weights(timing: CategorySpec["timing"], n: number): number[] {
  const w = Array.from({ length: n }, (_, i) => {
    const x = n === 1 ? 0.5 : i / (n - 1);
    if (timing === "early") return Math.max(0.05, 1 - x * 1.4);
    if (timing === "late") return Math.max(0.05, x * 1.4 - 0.2);
    if (timing === "middle") return Math.max(0.05, 1 - Math.abs(x - 0.5) * 1.8);
    return 1;
  });
  const total = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / total);
}

// Splits an amount over months in whole øre, the last month taking the remainder so the parts add up exactly.
function spread(amount: number, parts: readonly number[]): number[] {
  const cents = Math.round(amount * 100);
  const out = parts.map((p) => Math.round(cents * p));
  out[out.length - 1] = (out[out.length - 1] ?? 0) + cents - out.reduce((a, b) => a + b, 0);
  return out.map((c) => c / 100);
}

const num = (v: number): CellValue => ({ kind: "number", text: kr(v) });
const str = (text: string): CellValue => ({ kind: "string", text });

export function syntheticSheet(spec: SyntheticProjectSpec, through: string = SYNTHETIC_THROUGH, seed = 7): Sheet {
  const rand = prng(seed * 1000 + Number(spec.number));
  const jitter = (width: number) => 1 + (rand() * 2 - 1) * width;
  const months = Array.from({ length: spec.duration }, (_, i) => addMonths(spec.start, i));
  // The sheet has a column for every planned month; months after `through` are still empty.
  const visible = months.filter((m) => m <= through);
  const columnsShown = months.length;
  const header: (CellValue | undefined)[] = [
    undefined,
    str(`${spec.balconies} altaner`),
    str("Budget SALG"),
    str("Budget PROJEKT"),
    str("Budget reg."),
    str("Revideret projekt"),
    str("Difference ift realiseret"),
    str("%"),
    str("Indt./udg. til dato"),
    str("Før opstart"),
  ];
  for (let i = 0; i < columnsShown + 2; i++) {
    const m = months[i];
    if (m) {
      const [y, mo] = m.split("-").map(Number);
      header.push(str(i === 0 || mo === 1 ? `${MONTH_NAMES[(mo ?? 1) - 1]} ${y}` : (MONTH_NAMES[(mo ?? 1) - 1] ?? "")));
    } else header.push(str("mdr"));
  }

  const rows: (CellValue | undefined)[][] = [
    [
      undefined,
      str(`${spec.number} - ${spec.name}`),
      str("Budget"),
      undefined,
      undefined,
      undefined,
      undefined,
      str("Færdig"),
      str("Realiseret"),
    ],
    header,
    [undefined, str("Indtægter")],
  ];
  const monthCount = visible.length;
  const startCol = 10;

  // A line: budget columns, then actuals before start and per visible month.
  const addLine = (
    label: string,
    b: { sold?: number; project?: number; adjustment?: number },
    actualBefore: number,
    actuals: readonly number[],
  ) => {
    const revised = (b.project ?? 0) + (b.adjustment ?? 0);
    const toDate = actualBefore + actuals.reduce((a, c) => a + c, 0);
    const row: (CellValue | undefined)[] = [
      undefined,
      str(label),
      b.sold === undefined ? undefined : num(b.sold),
      b.project === undefined ? undefined : num(b.project),
      b.adjustment === undefined ? undefined : num(b.adjustment),
      num(revised),
      num(revised - toDate),
      revised === 0 ? num(0) : { kind: "number", text: String(toDate / revised) },
      num(toDate),
      actualBefore ? num(actualBefore) : undefined,
    ];
    actuals.forEach((a, i) => {
      row[startCol + i] = a ? num(a) : undefined;
    });
    rows.push(row);
    return { revised, toDate, project: b.project ?? 0, adjustment: b.adjustment ?? 0, sold: b.sold ?? 0, actualBefore, actuals };
  };
  const sumOf = (label: string, parts: readonly ReturnType<typeof addLine>[]) => {
    const total = (f: (p: ReturnType<typeof addLine>) => number) => parts.reduce((a, p) => a + f(p), 0);
    return addLine(
      label,
      { sold: total((p) => p.sold), project: total((p) => p.project), adjustment: total((p) => p.adjustment) },
      total((p) => p.actualBefore),
      Array.from({ length: monthCount }, (_, i) => total((p) => p.actuals[i] ?? 0)),
    );
  };

  // Revenue: the contract is invoiced by milestones: 20 % on signing (before start), then by progress,
  // and the last 10 % on handover.
  const finished = months.length === visible.length;
  const invoiceWeights = weights("spread", spec.duration).map((w) => w * 0.7);
  invoiceWeights[invoiceWeights.length - 1] = (invoiceWeights[invoiceWeights.length - 1] ?? 0) + 0.1;
  const started = visible.length > 0;
  const contractMonthly = spread(spec.contract, [0.2, ...invoiceWeights]);
  const revenue = [
    addLine(
      "Entreprisesum (Underskrevet)",
      { ...(spec.withSold ? { sold: spec.soldRevenue ?? spec.contract } : {}), project: spec.contract },
      started || spec.start <= addMonths(through, 2) ? (contractMonthly[0] ?? 0) : 0,
      contractMonthly.slice(1, monthCount + 1),
    ),
  ];
  // As in the pilot's sheets: tillægsaftaler agreed before handover are in Budget PROJEKT; aftalesedler and
  // other later revenue are regulation (Budget reg.), entered once agreed.
  for (const c of spec.changes) {
    const shown = c.month < monthCount;
    const contracted = /^tillægsaftale/i.test(c.label);
    revenue.push(
      addLine(
        c.label,
        contracted
          ? { ...(spec.withSold ? { sold: 0 } : {}), project: c.amount }
          : { ...(spec.withSold ? { sold: 0 } : {}), project: 0, adjustment: shown ? c.amount : 0 },
        0,
        Array.from({ length: monthCount }, (_, i) =>
          shown && i === Math.min(c.month + 1, monthCount - 1) && !/ikke underskre/i.test(c.label) ? c.amount : 0,
        ),
      ),
    );
  }
  for (let n = spec.changes.filter((c) => c.label.startsWith("Aftaleseddel")).length + 1; n <= 4; n++) {
    addLine(`Aftaleseddel Nr. ${String(n).padStart(2, "0")} SKAL VÆRE UNDERSKREVET.`, { sold: 0, project: 0 }, 0, []);
  }
  sumOf("Indtægter i alt", revenue);

  // Costs: the budget is the contract less the margin, split by category; actuals follow each category's
  // timing and end at the revised budget times the project's overrun.
  rows.push([undefined, str("Eksterne omkostninger")]);
  const budgetCost = spec.contract * (1 - spec.margin);
  const sold = (budgeted: number) => Math.round(budgeted * (spec.soldCostFactor ?? 1));
  const progress = finished ? 1 : monthCount / spec.duration;
  const category = (c: CategorySpec) => {
    const project = Math.round(budgetCost * c.share * jitter(0.08));
    const adjustment = c.share > 0 && rand() < 0.45 ? Math.round(project * (rand() * 0.16 - 0.06)) : 0;
    const final = (project + adjustment) * (1 + spec.overrun) * jitter(0.04);
    const w = weights(c.timing === "before" ? "early" : c.timing, spec.duration);
    const before = c.timing === "before" && started ? final * 0.6 : 0;
    const monthly = spread(final - before, w).slice(0, monthCount);
    const shown = finished ? monthly : monthly.map((v) => v * (progress > 0 ? 1 : 0));
    return addLine(
      c.label,
      { ...(spec.withSold ? { sold: sold(project) } : {}), project, ...(adjustment ? { adjustment } : {}) },
      before,
      shown,
    );
  };
  const altaner = ALTANER.map(category);
  const altanerTotal = sumOf("Altaner TOTAL:", altaner);
  const standalone = STANDALONE.map(category);
  const ekstern = EKSTERN.map(category);
  const eksternTotal = sumOf("Ekstern håndværker TOTAL:", ekstern);
  const oevrige = OEVRIGE.map(category);
  const external = sumOf("Eksterne omkostninger", [altanerTotal, ...standalone, eksternTotal, ...oevrige]);

  const hoursBudget = Math.round((budgetCost * LABOUR_SHARE) / RATE);
  const hoursAdj = rand() < 0.5 ? Math.round(hoursBudget * (rand() * 0.1 - 0.03)) : 0;
  const hoursFinal = (hoursBudget + hoursAdj) * (1 + spec.overrun * 1.5) * jitter(0.05);
  const hoursMonthly = spread(hoursFinal, weights("middle", spec.duration))
    .slice(0, monthCount)
    .map((h) => Math.round(h * 2) / 2);
  addLine(
    "Antal timer",
    { ...(spec.withSold ? { sold: sold(hoursBudget) } : {}), project: hoursBudget, ...(hoursAdj ? { adjustment: hoursAdj } : {}) },
    0,
    hoursMonthly,
  );
  const rateRow: (CellValue | undefined)[] = [undefined, str("Timesats"), undefined, num(RATE), num(RATE), num(RATE)];
  hoursMonthly.forEach((h, i) => {
    rateRow[startCol + i] = h ? num(RATE) : { kind: "error", text: "#DIV/0!" };
  });
  rows.push(rateRow);
  const labour = addLine(
    "Montage altaner (Timeløn)",
    {
      ...(spec.withSold ? { sold: sold(hoursBudget) * RATE } : {}),
      project: hoursBudget * RATE,
      ...(hoursAdj ? { adjustment: hoursAdj * RATE } : {}),
    },
    0,
    hoursMonthly.map((h) => h * RATE),
  );
  const bonusBudget = Math.round(budgetCost * BONUS_SHARE);
  const bonus = addLine(
    "23 - Bonus",
    { ...(spec.withSold ? { sold: sold(bonusBudget) } : {}), project: bonusBudget },
    0,
    Array.from({ length: monthCount }, (_, i) => (finished && i === monthCount - 1 ? bonusBudget * (spec.overrun > 0.05 ? 0.4 : 1) : 0)),
  );
  sumOf("Omkostninger i alt", [external, labour, bonus]);
  rows.push([undefined, str("Rest beløb til udførelse:")]);
  rows.push([undefined, str("Dækningsbidrag")]);
  rows.push([undefined, str("Dækningsgrad")]);
  rows.push([]);
  rows.push([undefined, str("Bemærkninger:"), str("Beløb:"), str("Dato:")]);
  return { name: "Forside", rows };
}

export function syntheticSheets(through: string = SYNTHETIC_THROUGH): Sheet[] {
  return SYNTHETIC_PROJECTS.map((p) => syntheticSheet(p, through));
}

// An invented project that isn't in the demo, handed out as a workbook for trying the import (write.ts).
export const EXAMPLE_PROJECT: SyntheticProjectSpec = {
  number: "811",
  name: "AB Eksempelhaven",
  balconies: 16,
  contract: 2_150_000,
  start: "2026-05",
  duration: 9,
  margin: 0.36,
  overrun: 0.03,
  changes: [
    { label: "Tillægsaftale nr. 1 Ekstra gelændere", amount: 44_000, month: 2 },
    { label: "Aftaleseddel Nr. 01 Flytning af nedløb", amount: 9_800, month: 4 },
  ],
  withSold: true,
};
