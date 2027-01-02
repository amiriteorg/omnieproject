// The demo's invented company (vite --mode demo, transport/demo.ts): Eksempel Altaner A/S, a balcony firm with seven
// Budgetarks and an e-conomic agreement, every name and figure made up. It is made the way the Rust side would answer
// (crates/omnie-core/src/overview.rs): the list's figures, each project's Plan with its cost lines, months, payment plan
// and change orders, and e-conomic's figures to date. Amounts are exact: worked in øre as integers, written as the
// decimal strings the app reads, never floats. The months are placed around `now`, so the demo is current whenever it
// is opened. Invented data only: no client's names or figures.

import type {
  BudgetFileAt,
  ChangeOrder,
  CostFigures,
  CostGroup,
  CostLine,
  CrewPlan,
  EconomicCostLine,
  EconomicInvoice,
  EconomicProject,
  Figure,
  HoursPlan,
  Offer,
  PaymentItem,
  PaymentPlan,
  Plan,
  PlanMonth,
  Portfolio,
  ProjectRow,
  SheetValue,
  Source,
  Status,
} from "../ipc.ts";
import type { Phase } from "../phases.ts";
import { toDateCell } from "./sheet.ts";

export const ORGANIZATION = "Eksempel Altaner A/S";
export const CONNECTION_ID = "e-conomic-demo";
export const BUDGET_FOLDER = "Eksempel-Budgetark";

// ---- Exact money, in øre ------------------------------------------------------------------------------------------

const kr = (kroner: number): bigint => BigInt(Math.round(kroner)) * 100n;
/** `ore` times `percent` hundredths, rounded half away from zero to the øre. */
const pct = (ore: bigint, percent: number): bigint => {
  const scaled = ore * BigInt(Math.round(percent * 100));
  const q = scaled / 10000n;
  const r = scaled % 10000n;
  const twice = (r < 0n ? -r : r) * 2n;
  return twice >= 10000n ? q + (scaled < 0n ? -1n : 1n) : q;
};
/** An exact decimal string, as Rust's Amount writes it: no trailing zeros, no float. */
export function money(ore: bigint): string {
  const negative = ore < 0n;
  const abs = negative ? -ore : ore;
  const whole = abs / 100n;
  const cents = abs % 100n;
  const fraction = cents === 0n ? "" : `.${String(cents).padStart(2, "0").replace(/0$/, "")}`;
  return `${negative ? "-" : ""}${whole}${fraction}`;
}
const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const amount = (ore: bigint): SheetValue => ({ state: "amount", amount: money(ore) });
const BLANK: SheetValue = { state: "blank" };
const known = (ore: bigint, source: Source): Figure => ({ state: "known", amount: money(ore), source });

// ---- Months around now --------------------------------------------------------------------------------------------

const MONTHS_DA = [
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
] as const;
const pad = (n: number) => String(n).padStart(2, "0");
/** A month as an index (year * 12 + month 0–11). */
const indexOf = (date: Date) => date.getFullYear() * 12 + date.getMonth();
const monthKey = (index: number) => `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
const day = (index: number, d: number) => `${monthKey(index)}-${pad(d)}`;

// ---- The projects -------------------------------------------------------------------------------------------------

interface LineSpec {
  readonly number: string | null;
  readonly name: string;
  /** The line's share of the cost budget, in thousandths. */
  readonly share: number;
  readonly labour?: boolean;
}
interface GroupSpec {
  readonly kind: CostGroup["kind"];
  readonly label: string | null;
  readonly lines: readonly LineSpec[];
}
/** The cost lines of the firm's Budgetark template: shares that add up to 1000. */
const TEMPLATE: readonly GroupSpec[] = [
  {
    kind: "sheet",
    label: "Altaner",
    lines: [
      { number: "2", name: "Stål", share: 181 },
      { number: "11", name: "iBond", share: 32 },
      { number: "12", name: "Hårdtræ", share: 35 },
      { number: "13", name: "Håndliste", share: 8 },
      { number: "14", name: "Glas", share: 133 },
    ],
  },
  {
    kind: "sheet",
    label: "Ekstern håndværker",
    lines: [
      { number: "3", name: "Døre & Vinduer", share: 47 },
      { number: "4", name: "Stillads og platform", share: 26 },
      { number: "5", name: "VVS", share: 19 },
      { number: "16", name: "Elektriker", share: 15 },
    ],
  },
  {
    kind: "other-external",
    label: null,
    lines: [
      { number: "6", name: "Diverse byggemarked (materialer)", share: 52 },
      { number: "7", name: "Affald", share: 9 },
      { number: "8", name: "Container/Byggeplads/Skurvogn/Transport/Kran", share: 34 },
      { number: "9", name: "Øvrige (statik, landmåler, gebyr, parkering)", share: 10 },
    ],
  },
  { kind: "labour", label: null, lines: [{ number: null, name: "Montage altaner (Timeløn)", share: 387, labour: true }] },
  { kind: "other", label: null, lines: [{ number: "23", name: "Bonus", share: 12 }] },
];

interface ChangeSpec {
  readonly label: string;
  readonly amount: number;
  readonly signed: boolean;
  /** Invoiced in full once the project is this far along (0–1); never where absent. */
  readonly invoicedAt?: number;
}
interface ProjectSpec {
  readonly number: string;
  readonly name: string;
  /** e-conomic's project number, where the project is there. */
  readonly economic: string | null;
  /** Revideret projekt's cost, in kroner. */
  readonly costBudget: number;
  readonly contract: number;
  /** How far along the work is, 0–1: what share of each line's budget is spent, before its overrun. */
  readonly done: number;
  /** A line's cost to date over (or under) its share, in percent, by line name. */
  readonly overrun?: Readonly<Record<string, number>>;
  /** Budget reg.: what each line's budget was moved by after the project started, in kroner; the revised budget is its
   * share, and Budget PROJEKT that less this. */
  readonly corrections?: Readonly<Record<string, number>>;
  /** Budget SALG: what the sales calculation had a line at beyond Budget PROJEKT. Absent, the column is empty, as it is in
   * a firm whose sales calculation is somewhere else. */
  readonly sold?: Readonly<Record<string, number>>;
  /** The first month of the sheet's month columns, from this month (-6: six months ago), and how many there are. */
  readonly start: number;
  readonly months: number;
  /** e-conomic's cost booked this month, not yet in the sheet, in percent of the cost budget. */
  readonly bookedThisMonth: number;
  readonly changes: readonly ChangeSpec[];
  readonly phase: Phase;
  /** When the phase took effect, in days before today. */
  readonly phaseDays: number;
  readonly problem?: { readonly code: string; readonly params: Readonly<Record<string, string>> };
  readonly hours?: boolean;
  /** Closed in e-conomic: nothing more is booked on it. */
  readonly closed?: boolean;
}

const PROJECTS: readonly ProjectSpec[] = [
  {
    number: "036",
    name: "Strandvejen 12",
    economic: "36",
    costBudget: 1_520_000,
    contract: 1_840_000,
    done: 0.93,
    overrun: { Glas: 18, "Montage altaner (Timeløn)": 17, Stål: 9 },
    corrections: { Glas: 14_000, "Montage altaner (Timeløn)": 10_000, iBond: -4_000 },
    sold: { Stål: 12_000, Glas: 15_000, "Stillads og platform": -7_000 },
    start: -8,
    months: 10,
    bookedThisMonth: 1.6,
    changes: [
      { label: "Tillægsaftale nr. 1 Ekstra gelænder", amount: 44_000, signed: true, invoicedAt: 0.5 },
      { label: "Aftaleseddel nr. 02 Flytning af nedløb (ikke underskrevet)", amount: 9_800, signed: false },
    ],
    phase: "udfoerelse",
    phaseDays: 150,
    hours: true,
  },
  {
    number: "038",
    name: "Østerbrogade 88",
    economic: "38",
    costBudget: 1_950_000,
    contract: 2_310_000,
    done: 0.58,
    overrun: { Stål: -3, "Montage altaner (Timeløn)": -4 },
    corrections: { Stål: -15_000, VVS: 15_000 },
    sold: { Glas: 9_000, Hårdtræ: -9_000 },
    start: -5,
    months: 9,
    bookedThisMonth: 2.4,
    changes: [
      { label: "Tilvalg 1 Ekstra lysninger", amount: 12_400, signed: true },
      { label: "Tillægsaftale nr. 2 Miljøsanering", amount: 38_500, signed: true, invoicedAt: 0.5 },
    ],
    phase: "udfoerelse",
    phaseDays: 64,
  },
  {
    number: "039",
    name: "Amagerbrogade 140",
    economic: "39",
    costBudget: 2_640_000,
    contract: 3_120_000,
    done: 0.27,
    overrun: { Glas: 4 },
    corrections: {},
    sold: { Stål: 22_000, Affald: -4_000 },
    start: -3,
    months: 11,
    bookedThisMonth: 3.1,
    changes: [{ label: "Aftaleseddel nr. 01 Tørledning", amount: 18_900, signed: true }],
    phase: "opstart",
    phaseDays: 24,
    // Its cell is where Glas's "Til dato" stands in the demo's Budget PROJEKT (toDateCell), so the viewer can show it.
    problem: { code: "import-to-date-mismatch", params: { label: "Glas" } },
  },
  {
    number: "041",
    name: "Frederiksberg Allé 3, bagbygning",
    economic: "41",
    costBudget: 1_210_000,
    contract: 1_460_000,
    done: 1,
    overrun: { "Montage altaner (Timeløn)": 11, "Stillads og platform": 22, Affald: 15 },
    corrections: { "Stillads og platform": 6_000, iBond: -6_000 },
    sold: { "Montage altaner (Timeløn)": 12_000 },
    start: -11,
    months: 10,
    bookedThisMonth: 0.4,
    changes: [{ label: "Tillægsaftale nr. 1 Ændret værn", amount: 26_000, signed: true, invoicedAt: 0.9 }],
    phase: "aflevering",
    phaseDays: 19,
    closed: true,
  },
  {
    number: "044",
    name: "Nørre Allé 7",
    economic: null,
    costBudget: 780_000,
    contract: 960_000,
    done: 0.04,
    start: 0,
    months: 6,
    bookedThisMonth: 0,
    changes: [],
    phase: "solgt",
    phaseDays: 33,
  },
  {
    number: "046",
    name: "Valby Langgade 60",
    economic: "46",
    costBudget: 1_380_000,
    contract: 1_690_000,
    done: 0.71,
    overrun: { Glas: -6, Stål: 2 },
    corrections: { Glas: -10_000, Elektriker: 10_000 },
    sold: { VVS: 5_000, Elektriker: 3_000 },
    start: -6,
    months: 8,
    bookedThisMonth: 1.9,
    changes: [
      { label: "Tillægsaftale nr. 1 Ekstra altan, 4. sal", amount: 96_000, signed: true, invoicedAt: 0.6 },
      { label: "Tilvalg 2 Glasværn i stedet for stål (ikke underskrevet)", amount: 21_500, signed: false },
    ],
    phase: "udfoerelse",
    phaseDays: 120,
  },
  {
    number: "048",
    name: "Lyngby Hovedgade 22",
    economic: "48",
    costBudget: 2_080_000,
    contract: 2_540_000,
    done: 0.06,
    start: -1,
    months: 12,
    bookedThisMonth: 0.8,
    changes: [],
    phase: "byggetilladelse",
    phaseDays: 12,
  },
];

/** e-conomic projects with no Budgetark: shown on the list by e-conomic's figures alone. */
const ECONOMIC_ONLY = [{ number: "52", name: "Servicearbejder 2026", agreed: "240000", cost: "168450.75", invoiced: "182300" }] as const;

// ---- Making a project ---------------------------------------------------------------------------------------------

interface Made {
  readonly plan: Plan;
  /** What the sheet says is invoiced to date (its Indt. til dato), used where the project isn't in e-conomic. */
  readonly invoiced: bigint;
  /** e-conomic's figures to date, where the project is there. */
  readonly economic: { readonly number: string; readonly cost: bigint; readonly invoiced: bigint; readonly invoices: number } | null;
}

const MILESTONES = [
  { label: "Betaling ved underskrift", share: 25, at: 0 },
  { label: "Betaling ved levering af altaner og døre", share: 30, at: 0.4 },
  { label: "Betaling efter montage af altaner og døre", share: 35, at: 0.85 },
  { label: "Betaling ved godkendt aflevering", share: 10, at: 1 },
] as const;

let invoiceNumber = 1043;

function costFigures(budget: bigint, toDate: bigint): CostFigures {
  return { budget: amount(budget), toDate: amount(toDate), left: amount(budget - toDate) };
}

function makeProject(spec: ProjectSpec, now: number): Made {
  const budgetOre = kr(spec.costBudget);
  // Each line's budget, the last line taking what rounding leaves so the lines add up to the budget exactly.
  const specs = TEMPLATE.flatMap((g) => g.lines);
  const budgets = new Map<string, bigint>();
  let given = 0n;
  specs.forEach((line, i) => {
    const b = i === specs.length - 1 ? budgetOre - given : kr((spec.costBudget * line.share) / 1000);
    budgets.set(line.name, b);
    given += b;
  });
  const spent = (line: LineSpec): bigint => {
    // Bonus is paid at the end, if at all.
    if (line.name === "Bonus") return 0n;
    const b = budgets.get(line.name) ?? 0n;
    return pct(b, spec.done * (100 + (spec.overrun?.[line.name] ?? 0)));
  };
  const correction = (line: LineSpec) => kr(spec.corrections?.[line.name] ?? 0);
  const project = (line: LineSpec) => (budgets.get(line.name) ?? 0n) - correction(line);
  const soldAt = (line: LineSpec) => (spec.sold ? project(line) + kr(spec.sold[line.name] ?? 0) : null);
  const steps = (sold: bigint | null, own: bigint, moved: bigint) => ({
    ...(sold === null ? {} : { sold: amount(sold) }),
    project: amount(own),
    ...(moved === 0n ? {} : { adjustment: amount(moved) }),
  });
  const groups: CostGroup[] = TEMPLATE.map((g) => {
    const lines: CostLine[] = g.lines.map((l) => ({
      number: l.number,
      name: l.name,
      labour: l.labour ?? false,
      figures: costFigures(budgets.get(l.name) ?? 0n, spent(l)),
      steps: steps(soldAt(l), project(l), correction(l)),
    }));
    const budget = sum(g.lines.map((l) => budgets.get(l.name) ?? 0n));
    return { kind: g.kind, label: g.label, lines, total: costFigures(budget, sum(g.lines.map(spent))) };
  });
  const toDate = sum(specs.map(spent));
  const projectOre = sum(specs.map(project));

  // The months: recorded up to last month, the cost to date spread over them (a little before the start, for design).
  const first = now + spec.start;
  const recorded = Math.max(0, Math.min(spec.months, now - first));
  const beforeStartCost = recorded === 0 ? toDate : pct(toDate, 3);
  const spread = toDate - beforeStartCost;
  // More in the middle months than at the ends: weights 1, 2, 3, …, 3, 2, 1.
  const weights = Array.from({ length: recorded }, (_, i) => Math.min(i + 1, recorded - i, 4));
  const weightTotal = weights.reduce((a, b) => a + b, 0);
  const monthCost: bigint[] = [];
  let placed = 0n;
  weights.forEach((w, i) => {
    const c = i === recorded - 1 ? spread - placed : (spread * BigInt(w)) / BigInt(weightTotal);
    monthCost.push(c);
    placed += c;
  });

  // The payment plan: the contract in four instalments, each invoiced once the work is far enough along, and the
  // signed change orders. An instalment is invoiced in the month the work passed its point.
  const contractOre = kr(spec.contract);
  const monthAt = (point: number): number | null => {
    if (spec.done < point || (point >= 1 && spec.phase !== "aflevering" && spec.phase !== "afsluttet")) return null;
    if (recorded === 0) return first - 1;
    const share = spec.done === 0 ? 0 : point / spec.done;
    return first + Math.min(recorded - 1, Math.floor(share * (recorded - 1)));
  };
  const items: PaymentItem[] = [];
  const invoicedIn = new Map<number, bigint>();
  let invoices = 0;
  const invoice = (index: number | null, ore: bigint) => {
    if (index === null) return null;
    invoicedIn.set(index, (invoicedIn.get(index) ?? 0n) + ore);
    invoices += 1;
    invoiceNumber += 1;
    return { date: day(index, 8 + (invoiceNumber % 15)), number: String(invoiceNumber), amount: amount(ore) };
  };
  let instalments = 0n;
  MILESTONES.forEach((m, i) => {
    const ore = i === MILESTONES.length - 1 ? contractOre - instalments : pct(contractOre, m.share);
    instalments += ore;
    items.push({
      kind: "milestone",
      label: m.label,
      cell: `A${10 + i}`,
      inclVat: amount(pct(ore, 125)),
      exclVat: amount(ore),
      invoice: invoice(monthAt(m.at), ore),
    });
  });
  const changeOrders: ChangeOrder[] = [];
  spec.changes.forEach((c, i) => {
    const ore = kr(c.amount);
    const invoiced = c.signed && c.invoicedAt !== undefined ? monthAt(c.invoicedAt) : null;
    if (c.signed) {
      items.push({
        kind: "change-order",
        label: c.label,
        cell: `A${16 + i}`,
        inclVat: amount(pct(ore, 125)),
        exclVat: amount(ore),
        invoice: invoice(invoiced, ore),
      });
    }
    changeOrders.push({
      label: c.label,
      cell: `B${5 + i}`,
      signed: c.signed,
      amount: amount(ore),
      toDate: amount(invoiced === null ? 0n : ore),
    });
  });
  const signedChanges = sum(spec.changes.filter((c) => c.signed).map((c) => kr(c.amount)));
  const unsignedChanges = spec.changes.filter((c) => !c.signed);
  const total = sum(items.map((it) => (it.exclVat.state === "amount" ? toOre(it.exclVat.amount) : 0n)));
  const invoicedTotal = sum([...invoicedIn.values()]);
  const paymentPlan: PaymentPlan = {
    sheet: "Faktureringsskema",
    problem: null,
    contract: { label: "Kontraktsum, jf. entreprisekontrakt", cell: "A7", amount: amount(contractOre) },
    items,
    moreItems: 0,
    total: amount(total),
    invoiced: amount(invoicedTotal),
    notInvoiced: amount(total - invoicedTotal),
    invoicedWithoutAmount: 0,
    stated: { total: amount(total), invoiced: amount(invoicedTotal), notInvoiced: amount(total - invoicedTotal) },
    notes: ["Indekseres ikke jf. kontrakt", "Byggesagsgebyr er ikke indeholdt i kontrakten"],
    moreNotes: 0,
    withheld: 0,
    leftOut: false,
  };

  // The month columns: every month of the plan, recorded up to last month and blank after.
  const beforeStartRevenue = invoicedIn.get(first - 1) ?? 0n;
  let runningCost = beforeStartCost;
  let runningRevenue = beforeStartRevenue;
  const months: PlanMonth[] = Array.from({ length: spec.months }, (_, i) => {
    const index = first + i;
    const label = i === 0 || index % 12 === 0 ? `${MONTHS_DA[index % 12]} ${Math.floor(index / 12)}` : MONTHS_DA[index % 12];
    if (i >= recorded) {
      return {
        month: monthKey(index),
        label: label ?? monthKey(index),
        figures: { cost: BLANK, revenue: BLANK },
        running: { cost: amount(runningCost), revenue: amount(runningRevenue) },
      };
    }
    const cost = monthCost[i] ?? 0n;
    const revenue = invoicedIn.get(index) ?? 0n;
    runningCost += cost;
    runningRevenue += revenue;
    return {
      month: monthKey(index),
      label: label ?? monthKey(index),
      figures: { cost: amount(cost), revenue: revenue === 0n ? BLANK : amount(revenue) },
      running: { cost: amount(runningCost), revenue: amount(runningRevenue) },
    };
  });

  const plan: Plan = {
    number: spec.number,
    name: spec.name,
    file: `${spec.number} - ${spec.name}.xlsx`,
    revenue: money(contractOre + signedChanges),
    costBudgetProject: money(projectOre),
    unsigned: {
      count: unsignedChanges.length,
      revenue: unsignedChanges.length === 0 ? null : money(sum(unsignedChanges.map((c) => kr(c.amount)))),
      changes: unsignedChanges.map((c) => ({
        label: c.label,
        revenue: money(kr(c.amount)),
        cell: `B${5 + spec.changes.indexOf(c)}`,
      })),
    },
    costToDate: money(toDate),
    needsAttention: spec.problem !== undefined,
    problems: [],
    moreProblems: 0,
    finances: {
      groups,
      total: costFigures(budgetOre, toDate),
      totalSteps: steps(spec.sold ? sum(specs.map((l) => soldAt(l) ?? 0n)) : null, projectOre, budgetOre - projectOre),
      income: [
        {
          label: "Entreprisesum",
          cell: "B4",
          signed: true,
          steps: steps(spec.sold ? contractOre : null, contractOre, 0n),
          revised: amount(contractOre),
          toDate: amount(invoicedTotal - sum(changeOrders.map((c) => (c.toDate.state === "amount" ? toOre(c.toDate.amount) : 0n)))),
        },
        ...changeOrders.map((c) => ({
          label: c.label,
          cell: c.cell,
          signed: c.signed,
          steps: { project: c.amount },
          revised: c.amount,
          toDate: c.toDate,
        })),
      ],
      moreLines: 0,
      beforeStart: { cost: amount(beforeStartCost), revenue: beforeStartRevenue === 0n ? BLANK : amount(beforeStartRevenue) },
      months,
      moreMonths: 0,
      leftOut: false,
      monthProblem: false,
      unlabelledFigures: false,
    },
    paymentPlan,
    hours: spec.hours ? hoursFor(spec) : null,
    offer: spec.hours ? offerFor(spec) : null,
    changeOrders: { items: changeOrders, more: 0, rowsUnread: false, reconciliation: "reconciled" },
  };
  const economic =
    spec.economic === null
      ? null
      : {
          number: spec.economic,
          // e-conomic is a little ahead of the sheet: this month's bookings are there, and not yet in the sheet.
          cost: toDate + pct(budgetOre, spec.bookedThisMonth),
          invoiced: invoicedTotal,
          invoices,
        };
  const problems = spec.problem ? [{ ...spec.problem, cell: toDateCell(plan, spec.problem.params.label ?? "") }] : [];
  return { plan: { ...plan, problems }, invoiced: invoicedTotal, economic };
}

/** The offer a project was sold on (Tilbud), its lines adding up to the contract incl. VAT, and its calculation
 * (Budgetfordeling): the cost budget sold, and the hours Timeregistrering budgets. */
function offerFor(spec: ProjectSpec): Offer {
  const v = (x: string): SheetValue => ({ state: "amount", amount: x });
  const contractOre = kr(spec.contract);
  const inclOre = (contractOre * 125n) / 100n;
  // Items take what the shared costs leave, in whole kroner per balcony; Type A takes the øre left over.
  const [authority, site] = [120_000n, 160_000n];
  const [countA, countB, unitB] = [14n, 4n, 120_000n];
  const left = inclOre / 100n - authority - site;
  const unitA = (left - countB * unitB) / countA;
  const rest = left - countA * unitA - countB * unitB;
  const line = (kind: "item" | "shared", label: string, detail: string | null, cell: string, n: bigint, unit: bigint, total: bigint) => ({
    kind,
    label,
    detail,
    cell,
    quantity: v(String(n)),
    unit: v(String(unit)),
    total: v(String(total)),
  });
  const contribution = contractOre - kr(spec.costBudget);
  return {
    sheet: "Tilbud",
    problem: null,
    number: `${spec.number}-2025`,
    date: "2025-03-14",
    validDays: 60,
    exclVat: amount(contractOre),
    vat: amount(inclOre - contractOre),
    inclVat: amount(inclOre),
    lines: [
      line("item", "Type A ca. 1500 x 3000 mm - inkl. 2 fags dør", "korte indspændinger", "A54", countA, unitA, countA * unitA + rest),
      line("item", "Type B ca. 1300 x 3400 mm - inkl. 3 fags dør", "muranker / stag", "A56", countB, unitB, countB * unitB),
      line("item", "Type C ca. 1000 x 2000 mm - fransk altan", null, "A58", 0n, 0n, 0n),
      line("shared", "Myndighedsbehandling", null, "A61", 1n, authority, authority),
      line("shared", "Byggeplads", null, "A62", 1n, site, site),
    ],
    moreLines: 0,
    linesTotal: amount(inclOre),
    schedule: [
      { label: "Opmåling af ejendommen", duration: "2 - 3 uger" },
      { label: "Myndighedsbehandling", duration: "7 - 8 uger" },
      { label: "Produktion af altaner og døre", duration: "8 - 10 uger" },
      { label: "Montage", duration: "6 - 8 uger" },
    ],
    options: [
      { group: "Døre", label: "Ny trælysning fra gulv til loft", cell: "A90", price: v("4500") },
      { group: "Døre", label: "Indadgående dør, inkl. ny lysning", cell: "A91", price: v("4000") },
      { group: "Diverse", label: "Ny overligger over vindue (pr. stk.)", cell: "A95", price: v("8800") },
    ],
    moreOptions: 0,
    terms: [
      "Det forudsættes, at projektet kan godkendes af de lokale myndigheder.",
      "Indvendigt malerarbejde indgår ikke i tilbuddet.",
      "Tilbud er gældende 60 dage",
    ],
    moreTerms: 0,
    calculation: {
      sheet: "Budgetfordeling",
      cost: amount(kr(spec.costBudget)),
      contribution: amount(contribution),
      // The fraction to six places, exactly: 0.173913 for 320,000 of 1,840,000.
      margin: v(`0.${String((contribution * 1_000_000n) / contractOre).padStart(6, "0")}`),
      hours: v("1240"),
      gearing: v("1.6"),
    },
    withheld: 0,
    leftOut: false,
    also: [],
  };
}

/** Timeregistrering for a project well under way: hours budgeted, produced and used, by section. */
function hoursFor(spec: ProjectSpec): HoursPlan {
  const v = (x: string): SheetValue => ({ state: "amount", amount: x });
  const task = (label: string, cell: string, hours: string) => ({ label, cell, hours: v(hours), warning: null });
  const week = (previous: string, now: string) => ({ previous: v(previous), this: v(now), change: v(now) });
  return {
    sheet: "Timeregistrering",
    problem: null,
    budget: v("1240"),
    offerCheck: v("1240"),
    difference: v("0"),
    produced: v(String(Math.round(1240 * spec.done))),
    consumed: v(String(Math.round(1240 * spec.done * 1.17))),
    deviation: v(String(Math.round(1240 * spec.done) - Math.round(1240 * spec.done * 1.17))),
    siteManager: v("64"),
    waiting: v("18"),
    weather: v("26"),
    completionBudget: v("80"),
    completionActual: v(String(Math.round(spec.done * 100))),
    week: { produced: week("1024", "42"), consumed: week("1198", "47.5"), deviation: week("-174", "-5.5") },
    fitters: v("4"),
    sections: [
      {
        label: "Byggeplads/opstart",
        hours: v("60"),
        tasks: [task("Etablering af byggeplads", "A5", "40"), task("Stillads, op og ned", "A6", "20")],
      },
      {
        label: "Altaner",
        hours: v("820"),
        tasks: [
          task("Montage af altan inkl. trægulv og værn, 24 stk.", "A8", "576"),
          task("Montage af glasværn", "A9", "164"),
          task("Håndliste og afslutninger", "A10", "80"),
        ],
      },
      { label: "Stål", hours: v("290"), tasks: [task("Montage af konsoller", "A12", "216"), task("Bolte og forankring", "A13", "74")] },
      { label: "Døre", hours: v("70"), tasks: [task("Udskiftning af altandøre, 24 stk.", "A15", "70")] },
    ],
    moreTasks: 0,
    tasksTotal: v("1240"),
    leftOut: false,
  };
}

// ---- The portfolio ------------------------------------------------------------------------------------------------

export interface DemoCompany {
  readonly made: readonly Made[];
  readonly specs: readonly ProjectSpec[];
}

/** The invented company as of `now`: its Budgetarks and e-conomic's projects. */
export function company(now: Date): DemoCompany {
  invoiceNumber = 1043;
  const index = indexOf(now);
  return { made: PROJECTS.map((s) => makeProject(s, index)), specs: PROJECTS };
}

const difference = (a: Figure, b: Figure): Figure =>
  a.state === "known" && b.state === "known"
    ? known(toOre(a.amount) - toOre(b.amount), "calculated")
    : { state: "missing", reason: "incomplete" };

/** Parses one of this module's exact decimal strings back to øre. */
export function toOre(text: string): bigint {
  const negative = text.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? text.slice(1) : text).split(".");
  const ore = BigInt(whole) * 100n + BigInt(`${fraction}00`.slice(0, 2));
  return negative ? -ore : ore;
}

function status(row: Omit<ProjectRow, "status">): Status {
  if (!row.economic?.closed && row.budgetLeft.state === "known" && row.budgetLeft.amount.startsWith("-")) return "over-budget";
  if (row.plan?.needsAttention) return "needs-attention";
  if (row.plan === null) return row.economic?.closed ? "closed" : "no-budgetark";
  if (row.economic === null) return "not-in-economic";
  return row.economic.closed ? "closed" : "on-track";
}

/** Which e-conomic project each Budgetark is paired with: by number unless a person paired or unpaired it. */
export type Pairings = ReadonlyMap<string, string | null>;

/** The list as the Rust side assembles it (overview::portfolio), with e-conomic read `retrievedAt`. */
export function portfolio(c: DemoCompany, pairings: Pairings, retrievedAt: Date): Portfolio {
  const economic = [
    ...c.made.flatMap((m) =>
      m.economic
        ? [
            {
              number: m.economic.number,
              name: m.plan.name,
              cost: m.economic.cost,
              invoiced: m.economic.invoiced,
              agreed: null,
              closed: PROJECTS.some((p) => p.closed && p.number === m.plan.number),
            },
          ]
        : [],
    ),
    ...ECONOMIC_ONLY.map((e) => ({
      number: e.number,
      name: e.name,
      cost: toOre(e.cost),
      invoiced: toOre(e.invoiced),
      agreed: toOre(e.agreed),
      closed: false,
    })),
  ];
  const ref = (e: (typeof economic)[number], byNumber: boolean) => ({
    connectionId: CONNECTION_ID,
    connectionName: ORGANIZATION,
    sourceProjectId: e.number,
    number: e.number,
    name: e.name,
    closed: e.closed,
    byNumber,
  });
  const taken = new Set<string>();
  const rows: ProjectRow[] = c.made.map(({ plan, invoiced: sheetInvoiced }) => {
    const chosen = pairings.has(plan.number) ? pairings.get(plan.number) : String(Number(plan.number));
    const source = chosen === null || chosen === undefined ? undefined : economic.find((e) => e.number === chosen);
    if (source) taken.add(source.number);
    const revenue = known(toOre(plan.revenue ?? "0"), "budgetark");
    // Revideret projekt, as overview.rs takes it.
    const budget = plan.finances.total.budget;
    const costBudget = known(budget.state === "amount" ? toOre(budget.amount) : 0n, "budgetark");
    const costToDate = source ? known(source.cost, "economic") : known(toOre(plan.costToDate ?? "0"), "budgetark");
    const invoiced = source ? known(source.invoiced, "economic") : known(sheetInvoiced, "budgetark");
    const row = {
      key: `plan:${plan.number}`,
      number: plan.number,
      name: plan.name,
      plan,
      economic: source ? ref(source, !pairings.has(plan.number)) : null,
      revenue,
      costBudget,
      costToDate,
      invoiced,
      leftToInvoice: difference(revenue, invoiced),
      budgetLeft: difference(costBudget, costToDate),
    };
    return { ...row, status: status(row) };
  });
  const unpaired = economic.filter((e) => !taken.has(e.number));
  for (const e of unpaired) {
    const revenue: Figure = e.agreed === null ? { state: "missing", reason: "not-provided" } : known(e.agreed, "economic");
    const invoiced = known(e.invoiced, "economic");
    const row = {
      key: `economic:${CONNECTION_ID}/${e.number}`,
      number: e.number,
      name: e.name,
      plan: null,
      economic: ref(e, false),
      revenue,
      costBudget: { state: "missing", reason: "no-budgetark" } as Figure,
      costToDate: known(e.cost, "economic"),
      invoiced,
      leftToInvoice: difference(revenue, invoiced),
      budgetLeft: { state: "missing", reason: "incomplete" } as Figure,
    };
    rows.push({ ...row, status: status(row) });
  }
  return {
    liveProblem: null,
    readProblem: null,
    organizationName: ORGANIZATION,
    connections: [
      {
        id: CONNECTION_ID,
        name: ORGANIZATION,
        needsReconnect: false,
        problem: null,
        canReadCosts: true,
        canReadInvoiced: true,
        canReadInvoices: true,
      },
    ],
    retrievedAt: retrievedAt.toISOString(),
    projects: rows,
    stale: [],
    unpaired: unpaired.map((e) => ({ connectionId: CONNECTION_ID, sourceProjectId: e.number, number: e.number, name: e.name })),
    budgetFolder: BUDGET_FOLDER,
    files: { read: c.made.length, problems: [] },
    pairedByNumber: rows.filter((r) => r.economic?.byNumber && r.plan !== null).length,
    totals: totals(rows),
  };
}

/** overview::totals: each figure added up exactly over the rows where it is known, saying how many it covers. */
export function totals(rows: readonly ProjectRow[]): Portfolio["totals"] {
  const knownOre = (f: Figure) => (f.state === "known" ? toOre(f.amount) : null);
  const add = (values: (bigint | null)[]) => {
    const k = values.filter((v): v is bigint => v !== null);
    return { total: sum(k), count: k.length };
  };
  const revenue = add(rows.map((r) => knownOre(r.revenue)));
  const invoiced = add(rows.map((r) => knownOre(r.invoiced)));
  const both = rows.flatMap((r) => {
    const spent = knownOre(r.costToDate);
    const budget = knownOre(r.costBudget);
    return spent === null || budget === null ? [] : [[spent, budget] as const];
  });
  const costToDate = sum(both.map(([s]) => s));
  const costBudget = sum(both.map(([, b]) => b));
  return {
    projects: rows.length,
    revenue: known(revenue.total, "calculated"),
    revenueCounted: revenue.count,
    invoiced: known(invoiced.total, "calculated"),
    invoicedCounted: invoiced.count,
    costToDate: known(costToDate, "calculated"),
    costBudget: known(costBudget, "calculated"),
    budgetLeft: known(costBudget - costToDate, "calculated"),
    budgetCounted: both.length,
  };
}

// ---- e-conomic's own figures for one project ----------------------------------------------------------------------

/** e-conomic's cost types, and the share of a project's cost each carries, in thousandths. */
const COST_TYPES = [
  { number: "1010", name: "Materialer, stål og glas", share: 402 },
  { number: "1020", name: "Underleverandører", share: 118 },
  { number: "1030", name: "Timeløn, montage", share: 371 },
  { number: "1040", name: "Kran, container og transport", share: 64 },
  { number: "1090", name: "Øvrige omkostninger", share: 45 },
] as const;

/** Where the project has a Budgetark: its cost booked under cost types numbered as the sheet's lines, in proportion to
 * what each line says is spent, and a little under types the sheet has no number for (its in-house labour, and the
 * rest), so the comparison shows both. Null where the sheet says nothing is spent. */
function bySheet(row: ProjectRow, cost: bigint): EconomicCostLine[] | null {
  const spent = (row.plan?.finances.groups ?? [])
    .flatMap((g) => g.lines)
    .map((line) => ({ line, ore: line.figures.toDate.state === "amount" ? toOre(line.figures.toDate.amount) : 0n }))
    .filter((x) => x.ore > 0n);
  const all = spent.reduce((a, x) => a + x.ore, 0n);
  if (all === 0n) return null;
  const shared = (cost * 97n) / 100n;
  let placed = 0n;
  let labour = 0n;
  const lines: EconomicCostLine[] = [];
  for (const { line, ore: weight } of spent) {
    const ore = (shared * weight) / all;
    placed += ore;
    if (line.number) lines.push({ number: line.number, name: line.name, amount: money(ore) });
    else labour += ore;
  }
  if (labour > 0n) lines.push({ number: "1030", name: "Timeløn, montage", amount: money(labour) });
  lines.push({ number: "1090", name: "Øvrige omkostninger", amount: money(cost - placed) });
  return lines;
}

const plusDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * A paired project's invoices one by one, as Connect would answer project-invoices, to `to`: the Budgetark's invoiced
 * instalments, and where e-conomic has more invoiced than they add up to, one invoice more for the rest, so that they
 * add up to the net invoiced as Connect's do. Each falls due 8 days after its date; the newest is still to be paid in
 * full, the rest are paid.
 */
export function economicInvoices(row: ProjectRow, to: string): EconomicInvoice[] {
  const made: { number: string; date: string; net: bigint }[] = [];
  for (const it of row.plan?.paymentPlan?.items ?? []) {
    const inv = it.invoice;
    if (!inv?.number || !inv.date || !/^\d{4}-\d{2}-\d{2}$/.test(inv.date) || inv.date > to || inv.amount.state !== "amount") continue;
    made.push({ number: inv.number, date: inv.date, net: toOre(inv.amount.amount) });
  }
  made.sort((a, b) => Number(a.number) - Number(b.number));
  const net = row.invoiced.state === "known" ? toOre(row.invoiced.amount) : 0n;
  const rest = net - sum(made.map((m) => m.net));
  if (rest > 0n) {
    const last = made.at(-1);
    made.push({ number: String(Number(last?.number ?? 9000) + 1), date: last?.date ?? to, net: rest });
  }
  return made.map((m, i) => {
    const gross = pct(m.net, 125);
    return {
      number: m.number,
      date: m.date,
      dueDate: plusDays(m.date, 8),
      netAmount: money(m.net),
      grossAmount: money(gross),
      remainder: money(i === made.length - 1 ? gross : 0n),
    };
  });
}

/** A paired project's costs by type and net invoicing, as Connect would answer (economic.rs), to `to`; with `invoices`,
 * its invoices one by one too. */
export function economicProject(row: ProjectRow, to: string, retrievedAt: Date, invoices = false): EconomicProject {
  const cost = row.costToDate.state === "known" ? toOre(row.costToDate.amount) : 0n;
  let placed = 0n;
  const lines =
    bySheet(row, cost) ??
    COST_TYPES.map((t, i) => {
      const ore = i === COST_TYPES.length - 1 ? cost - placed : (cost * BigInt(t.share)) / 1000n;
      placed += ore;
      return { number: t.number, name: t.name, amount: money(ore) };
    });
  const count = row.plan?.paymentPlan?.items.filter((it) => it.invoice !== null).length ?? 2;
  return {
    // From the start of e-conomic's books, as the desktop reads it (economic.rs, closes.ts ECONOMIC_FROM).
    from: "2000-01-01",
    to,
    currency: "DKK",
    lines,
    total: money(cost),
    netInvoiced: row.invoiced.state === "known" ? row.invoiced.amount : null,
    invoiceCount: count,
    retrievedAt: retrievedAt.toISOString(),
    invoices: invoices ? economicInvoices(row, to) : null,
    invoicesError: null,
  };
}

// ---- What the person keeps: phases, the crew plan, commitments ------------------------------------------------------

const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);
const localDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function phases(now: Date) {
  const changes = PROJECTS.map((p, i) => {
    const from = daysBefore(now, p.phaseDays);
    return { id: i + 1, project: p.number, projectName: p.name, phase: p.phase, from: localDate(from), at: iso(from) };
  });
  return { changes, nextId: changes.length + 1 };
}

/** Monday of the week `weeks` from this one, as YYYY-MM-DD. */
function monday(now: Date, weeks: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + weeks * 7);
  return localDate(d);
}

export function crew(now: Date): CrewPlan {
  const person = (n: number, name: string, role: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, name, role });
  const people = [
    person(1, "Mads Kjær", "Montør"),
    person(2, "Sara Lind", "Montør"),
    person(3, "Jonas Dahl", "Smed"),
    person(4, "Emil Brandt", "Montør"),
    person(5, "Ida Holm", "Tømrer"),
    person(6, "Bo Krogh", "Byggeleder"),
  ];
  let n = 0;
  const on = (who: number, project: string, projectName: string, from: number, weeks: number) => {
    n += 1;
    return {
      id: `00000000-0000-4000-8000-0000000001${pad(n)}`,
      person: `00000000-0000-4000-8000-00000000000${who}`,
      project,
      projectName,
      from: monday(now, from),
      weeks,
    };
  };
  return {
    people,
    assignments: [
      on(1, "036", "Strandvejen 12", -2, 4),
      on(2, "036", "Strandvejen 12", -2, 4),
      on(3, "038", "Østerbrogade 88", -1, 5),
      on(4, "038", "Østerbrogade 88", 0, 6),
      on(5, "046", "Valby Langgade 60", -3, 5),
      on(1, "046", "Valby Langgade 60", 2, 4),
      on(2, "039", "Amagerbrogade 140", 2, 6),
      on(6, "039", "Amagerbrogade 140", 0, 8),
      // Bo is on two projects at once in his first week here: Bemanding names it.
      on(6, "041", "Frederiksberg Allé 3, bagbygning", 0, 1),
      on(3, "048", "Lyngby Hovedgade 22", 4, 6),
    ],
  };
}

export function commitments(now: Date) {
  const month = (ahead: number) => monthKey(indexOf(now) + ahead);
  return {
    revision: 1,
    projects: {
      "plan:036": [
        {
          id: "00000000-0000-4000-8000-000000000201",
          description: "Glas til etape 2, Eksempel Glas A/S",
          amount: "38500",
          line: { number: "14", name: "Glas" },
          month: month(1),
        },
      ],
      "plan:038": [
        {
          id: "00000000-0000-4000-8000-000000000202",
          description: "Stillads, 5 uger, Eksempel Stillads ApS",
          amount: "22000",
          line: { number: "4", name: "Stillads og platform" },
          // Expected last month: I dag asks whether its invoice is booked.
          month: month(-1),
        },
        {
          id: "00000000-0000-4000-8000-000000000203",
          description: "Konsoller, 2. levering",
          amount: "64250.5",
          line: { number: "2", name: "Stål" },
          month: month(1),
        },
      ],
    },
  };
}

/** The invented files, each changed some days ago. */
export function budgetFiles(c: DemoCompany, now: Date): BudgetFileAt[] {
  return c.made.map(({ plan }, i) => ({
    file: plan.file,
    size: 48_000 + i * 1_300,
    modified: new Date(now.getTime() - (1 + ((i * 5) % 17)) * 86_400_000).toISOString(),
  }));
}
