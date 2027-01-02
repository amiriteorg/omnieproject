import { bySheet } from "./by-sheet.ts";
import { addMonths, CALCULATION, commitmentsOf, type FingerprintSigner, movedSince, newestOf, units } from "./closes.ts";
import { currentMonth } from "./finances.ts";
import { type Forecast, forecast, forecastOf, isClosed, lineKey } from "./forecast.ts";
import type {
  Close,
  ClosedFigure,
  ClosedProject,
  Commitment,
  EconomicProject,
  Figure,
  Fingerprint,
  NewClose,
  Plan,
  Portfolio,
  ProjectRow,
} from "./ipc.ts";
import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

type Connection = Portfolio["connections"][number];

// Månedsafslutning (closes.rs; docs/plans/monthly-close.md): what a close of a month keeps of each project on the list, the
// fingerprint of e-conomic's figures for the month and those before it, and, later, the change since the last close and what
// Omnie can say it came from. Everything here is worked out in the webview and kept on this computer only.
//
// What a close keeps (ADR-0002 decision 6): Omnie's own figures, each known or missing with why (never a missing one as 0,
// FIN-011), and from e-conomic only a SHA-256 and how many values went in. Hvor ender vi?'s expected cost is e-conomic's booked
// cost where that set it (the job never ends below what is booked), so it, the result and the ratio are kept only where the
// forecast is the same without e-conomic's figure; elsewhere they are missing, "economic-figure", until e-conomic consents (D-5).

/** The first day e-conomic is asked about (omnie-core's project_figures::FROM): the sums are the project's up to the last day
 * of the month closed. */
export const ECONOMIC_FROM = "2000-01-01";
/** The months a close may be made for: this one and the one just ended. A close keeps the figures as they stand now, so a month
 * further back would keep today's figures under its name (the review of #50). */
export const PERIODS = 2;

/** The months a close may be made for, the newest first: this month in Copenhagen and the one just ended; never one still to come. */
export function closablePeriods(now: Date): string[] {
  const current = currentMonth(now);
  return Array.from({ length: PERIODS }, (_, i) => addMonths(current, -i));
}

/** The month a close is made for unless another is chosen: the one just ended. */
export const defaultPeriod = (now: Date): string => addMonths(currentMonth(now), -1);

/** The month's last day, "2026-11-30": what e-conomic is read up to for it. */
export function lastDay(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const day = new Date(Date.UTC(y ?? 2000, m ?? 1, 0)).getUTCDate();
  return `${period}-${String(day).padStart(2, "0")}`;
}

/** An id closes.rs takes: 1 to 64 of a–z, A–Z, 0–9 and '-', a new one each time. */
export function newCloseId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `k-${random}`;
}

const known = (u: bigint): ClosedFigure => ({ known: decimal(u) });
const missing = (why: string): ClosedFigure => ({ missing: why });
const fromFigure = (f: Figure): ClosedFigure => (f.state === "known" ? { known: f.amount } : { missing: f.reason });

/** A cell as units: blank is nothing (0), as the forecast reads it; an error or a figure too large is unknown. */
const cell = (v: { readonly state: string; readonly amount?: string }): bigint | null =>
  v.state === "blank" ? 0n : v.state === "amount" && v.amount !== undefined ? scaled(v.amount) : null;

/** A cost line as a close names it: a 16-hex hash (FNV-1a, 64 bits) of its number and name by the forecast's own key
 * (`lineKey`), all the split of a later change needs to match it, so a busy month's file stays small (the review of #50). Not a
 * secret: a line's name is the customer's own, and a project has tens of lines, so two never meet by chance. */
export function lineHash(line: { readonly number: string | null; readonly name: string }): string {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(lineKey(line))) {
    h ^= BigInt(byte);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

/** What is ordered, by line (none: on no line), each line once, in the order first met. */
function onOrderOf(list: readonly Commitment[]): ClosedProject["onOrder"] | null {
  const by = new Map<string, { line: string | null; sum: bigint }>();
  for (const c of list) {
    const u = scaled(c.amount);
    if (u === null || u <= 0n) return null;
    const line = c.line === null ? null : lineHash(c.line);
    const at = by.get(line ?? "");
    if (at) at.sum += u;
    else by.set(line ?? "", { line, sum: u });
  }
  return [...by.values()].map(({ line, sum }) => ({ line, amount: decimal(sum) }));
}

/** What is expected of a project, as a close keeps it: not where it is e-conomic's cost that sets it (`full`, against `own`
 * without it), which would keep e-conomic's amount. */
function expectedKept(row: ProjectRow, full: Forecast, own: Forecast): Pick<ClosedProject, "expectedCost" | "expectedResult" | "ratio"> {
  const fromEconomic =
    row.costToDate.state === "known" &&
    row.costToDate.source === "economic" &&
    full.cost.state === "known" &&
    (own.cost.state !== "known" || scaled(own.cost.amount) !== scaled(full.cost.amount));
  if (fromEconomic) {
    const why = missing("economic-figure");
    return { expectedCost: why, expectedResult: why, ratio: why };
  }
  return {
    expectedCost: fromFigure(full.cost),
    expectedResult: fromFigure(full.result),
    ratio:
      full.ratio !== null
        ? { known: full.ratio }
        : full.result.state === "known"
          ? missing("no-ratio")
          : missing(full.result.state === "missing" ? full.result.reason : "incomplete"),
  };
}

/** The same of a project counted by its budget in Omnie, with that budget. */
function ownExpected(row: ProjectRow) {
  const unspent: ProjectRow = { ...row, costToDate: { state: "missing", reason: "not-provided" } };
  const none: Figure = { state: "missing", reason: "incomplete" };
  return {
    ...expectedKept(row, forecastOf(row), forecastOf(unspent)),
    budget: fromFigure(row.budget?.cost ?? none),
    revenue: fromFigure(row.budget?.revenue ?? none),
  };
}

/** Everything a close keeps of a project, but e-conomic's fingerprint (`makeClose` adds that). */
export function snapshot(shown: ProjectRow, read: { readonly edits?: string | null } = {}): Omit<ClosedProject, "economic"> {
  // By the Budgetark's own figures: a line e-conomic has booked on would be e-conomic's figure, kept.
  const row = bySheet(shown);
  const given = commitmentsOf(row);
  const list = "unknown" in given ? null : given;
  const onOrder = list === null ? null : onOrderOf(list);
  const ordered: ClosedFigure =
    "unknown" in given
      ? missing(given.unknown)
      : onOrder === null
        ? missing("incomplete")
        : known(onOrder.reduce((s, o) => s + (scaled(o.amount) ?? 0n), 0n));
  // No status: the list works it out from e-conomic's cost to date, and beside the budget kept it would bound that amount
  // (ADR-0002 decision 6; the review of #50). Nothing set against a close needs it.
  const base = { key: row.key, number: row.number, ordered, onOrder: onOrder ?? [] };
  const plan = row.plan;
  if (!plan && row.budget) return { ...base, ...ownExpected(row), edited: known(0n), lines: [] };
  if (!plan) {
    const none = missing("no-budgetark");
    return { ...base, expectedCost: none, expectedResult: none, ratio: none, budget: none, edited: none, revenue: none, lines: [] };
  }
  const revenue: ClosedFigure = plan.revenue === null ? missing(plan.revenueUnknown ?? "unreadable") : { known: plan.revenue };
  // The cost lines' budgets as the forecast uses them (the edits made in Omnie in place of the sheet's own), and of their sum,
  // the edits. A sheet whose lines weren't all read has no budget to keep.
  const f = plan.finances;
  const all = f.groups.flatMap((g) => g.lines);
  let budget: bigint | null = f.leftOut || f.moreLines > 0 || all.length === 0 ? null : 0n;
  let edited: bigint | null = budget;
  const lines = all.map((l) => {
    const b = cell(l.figures.budget);
    const own = l.figures.sheetBudget === undefined ? b : cell(l.figures.sheetBudget);
    budget = budget === null || b === null ? null : budget + b;
    edited = edited === null || b === null || own === null ? null : edited + b - own;
    return [lineHash(l), b === null ? "" : decimal(b)] as const;
  });
  // Hvor ender vi?, and again without e-conomic's booked cost: where they differ, that figure set the forecast, which would then
  // keep e-conomic's amount. Not kept until e-conomic consents (ADR-0002 decision 6, D-5).
  // A project closed there ends at what it cost: the sheet's own cost to date is then what it is set against.
  const closed = isClosed(row);
  const sheets: Figure | undefined =
    closed && plan.costToDate !== null ? { state: "known", amount: plan.costToDate, source: "budgetark" } : undefined;
  const expected = expectedKept(row, forecast(plan, row.costToDate, given, closed), forecast(plan, sheets, given, closed));
  // The budget edits not read (`read.edits`, why): the budget, the edits and the forecast they go into are missing, never kept
  // as the sheet's alone with the edits as 0 (FIN-011; the review of #50).
  if (read.edits) {
    const why = missing(read.edits);
    return { ...base, expectedCost: why, expectedResult: why, ratio: why, budget: why, edited: why, revenue, lines: [] };
  }
  return {
    ...base,
    ...expected,
    budget: budget === null ? missing("incomplete") : known(budget),
    edited: edited === null ? missing("incomplete") : known(edited),
    revenue,
    lines: budget === null ? [] : lines,
  };
}

// ---- the fingerprint

/** Why e-conomic's figures weren't fingerprinted: a read short of costs or invoicing, one for another span, or an amount that
 * isn't one; or the read's own code. */
export type NotRead = "economic-partial" | "economic-period" | "economic-unreadable" | "economic-not-hashed" | (string & {});

/** The values a fingerprint is made of, in a stable order, from a read of e-conomic up to the month's last day: each cost type's
 * amount (by its number, never its name, which a person may rename; one at 0 left out), the total, what is invoiced net and in how
 * many invoices.
 * Each amount exactly, as a plain decimal ("1200.50" and "1200.5" are one value). Null, with why, where the read isn't whole. */
export function fingerprintValues(read: EconomicProject, period: string): { readonly values: string[] } | { readonly notRead: NotRead } {
  if (read.from !== ECONOMIC_FROM || read.to !== lastDay(period)) return { notRead: "economic-period" };
  if (read.lines === null || read.total === null || read.netInvoiced === null || read.invoiceCount === null) {
    return { notRead: "economic-partial" };
  }
  const exact = (a: string): string | null => {
    const u = scaled(a);
    return u === null ? null : decimal(u);
  };
  const lines = read.lines.map((l) => {
    const a = exact(l.amount);
    return a === null ? null : `cost-type:${l.number ?? ""}=${a}`;
  });
  const total = exact(read.total);
  const invoiced = exact(read.netInvoiced);
  if (lines.some((l) => l === null) || total === null || invoiced === null) return { notRead: "economic-unreadable" };
  // A cost type at 0 (a posting and its reversal, which a source may or may not list) adds nothing to any figure: left out, so its
  // coming or going never reads as a change.
  const sorted = (lines as string[]).filter((l) => !l.endsWith("=0")).sort();
  return { values: [...sorted, `total=${total}`, `invoiced=${invoiced}`, `invoices=${read.invoiceCount}`] };
}

/** The values rule of each calculation version a close may have been made with. Version 1 is the rule as it is now: nothing was
 * released before it (the zero rule came within it). A change to the rule is a new version, added here beside the old, so a close
 * is always rechecked by the rule it was made with (the second review of #50). */
const VALUES_BY_VERSION: Readonly<Record<number, typeof fingerprintValues>> = { 1: fingerprintValues, 2: fingerprintValues };

/** Whether this app knows a calculation version's rule: a close from a newer version isn't rechecked here. */
export const knowsCalculation = (version: number): boolean => Object.hasOwn(VALUES_BY_VERSION, version);

/** The fingerprint's scheme (closes.rs SCHEME): an HMAC-SHA256 under this installation's own key. Keyed, because a plain hash over
 * a few amounts could be worked back to them by trying amounts, which would in effect keep e-conomic's figures (ADR-0002 decision
 * 6); without the key, which is kept apart from the closes, it can't. */
export const SCHEME = "hmac-sha256/1";

/** A close's e-conomic part for a read: the fingerprint under the signer's key, or why there is none. */
export async function fingerprint(
  read: EconomicProject,
  period: string,
  key: FingerprintSigner,
  version = CALCULATION,
): Promise<NonNullable<ClosedProject["economic"]>> {
  // By the version's own rule; one this app doesn't know (a close made by a newer Omnie) isn't made or rechecked.
  const rule = Object.hasOwn(VALUES_BY_VERSION, version) ? VALUES_BY_VERSION[version] : undefined;
  if (rule === undefined) return { notRead: "calculation-newer" };
  const got = rule(read, period);
  if ("notRead" in got) return got;
  const mac = await key.mac(period, read.currency, got.values, version);
  return mac === null
    ? { notRead: "economic-not-hashed" }
    : { fingerprint: { scheme: SCHEME, keyId: key.id, mac, count: got.values.length } };
}

/** Whether a fingerprint kept can be set against one made now: only one made with this scheme under the key this computer has.
 * One made under a key that isn't here (a new computer, a cleared keychain) can't: never "changed". */
export const comparable = (kept: Fingerprint, key: { readonly id: string } | null): boolean =>
  kept.scheme === SCHEME && key !== null && kept.keyId === key.id;

/** A recheck's result where it was made against this close (`close`, its id), else none: a result made before another tab added a
 * restatement is never said of the new close (the review of #50). */
export const resultFor = <T extends { readonly close: string }>(made: T | null, close: string): T | null =>
  made?.close === close ? made : null;

/** Whether the figures read now are the ones the close fingerprinted, for a fingerprint that is `comparable`. */
export const sameFingerprint = (kept: Fingerprint, now: Fingerprint): boolean =>
  now.scheme === kept.scheme && now.keyId === kept.keyId && now.mac === kept.mac && now.count === kept.count;

/** A read's error as a code closes.rs takes (a–z, 0–9, '-'); anything else is e-conomic not being available. */
export const readCode = (code: string): string => (/^[a-z0-9-]{1,48}$/.test(code) ? code : "economic-unavailable");

/** Whether a project's connection gives both halves the fingerprint needs: its costs and its invoicing. */
export function canFingerprint(row: ProjectRow, connections: readonly Connection[]): boolean {
  const c = connections.find((c) => c.id === row.economic?.connectionId);
  return row.economic !== null && c?.canReadCosts === true && c.canReadInvoiced;
}

/** How many projects a close reads in e-conomic at once, as the list does (booked.ts): one after another, 96 took over a minute. */
const AT_ONCE = 3;

/** What `makeClose` rejects with where e-conomic answers for none of the projects: a close can't be changed afterwards, and one made then
 * keeps the month without a single fingerprint, where a few minutes later it would have had them all (a full case, 2027-01-02). */
export const ECONOMIC_AWAY = "economic-away";
/** The read codes of e-conomic being away for now (crates/omnie-wasm project.rs): any other is an answer, and is kept as one. */
const AWAY = ["economic-unavailable", "economic-rate-limited"];
/** After this many in a row from the first, e-conomic is away, and the rest isn't asked for. */
const ENOUGH = 6;

/** The close of `period` for every project on the list: Omnie's own figures, and for each paired project e-conomic's
 * fingerprint, read now, `AT_ONCE` projects at a time, up to the month's last day, and kept in the rows' order. A restatement where the month
 * has a close: it names the newest. */
export async function makeClose(input: {
  readonly rows: readonly ProjectRow[];
  readonly period: string;
  readonly closes: readonly Close[];
  readonly connections: readonly Connection[];
  readonly read: (key: string, to: string) => Promise<EconomicProject>;
  readonly code: (error: unknown) => string;
  /** Why the budget edits couldn't be read (their code), or null where they were: the figures they go into are then missing. */
  readonly edits?: string | null;
  /** What makes the fingerprints under this installation's key, or why there is none now (its code): then no fingerprint is
   * made, and e-conomic isn't read. */
  readonly key: FingerprintSigner | string;
  readonly progress?: (done: number, of: number) => void;
}): Promise<NewClose> {
  const { rows, period, closes, connections } = input;
  const paired = rows.filter((r) => r.economic !== null);
  let done = 0;
  // Of those asked for: how many e-conomic was away for, and whether it has answered any.
  let away = 0;
  let answered = false;
  const said = new Map<ProjectRow, NonNullable<ClosedProject["economic"]>>();
  const one = async (row: ProjectRow): Promise<NonNullable<ClosedProject["economic"]>> => {
    if (!canFingerprint(row, connections)) return { notRead: "economic-partial" };
    if (typeof input.key === "string") return { notRead: readCode(input.key) };
    try {
      const read = await input.read(row.key, lastDay(period));
      answered = true;
      return await fingerprint(read, period, input.key);
    } catch (e) {
      const code = readCode(input.code(e));
      if (AWAY.includes(code)) away++;
      else answered = true;
      return { notRead: code };
    }
  };
  const left = [...paired];
  const next = async (): Promise<void> => {
    for (let row = left.shift(); row && (answered || away < ENOUGH); row = left.shift()) {
      said.set(row, await one(row));
      done++;
      input.progress?.(done, paired.length);
    }
  };
  input.progress?.(0, paired.length);
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, paired.length) }, next));
  if (away > 0 && !answered) throw ECONOMIC_AWAY;
  const projects = rows.map(
    (row): ClosedProject => ({ ...snapshot(row, { edits: input.edits ?? null }), economic: said.get(row) ?? null }),
  );
  return { id: newCloseId(), period, calculation: CALCULATION, restates: newestOf(closes, period)?.id ?? null, projects };
}

// ---- against the last close

/** A plan with the cost lines' budgets as a close kept them (matched by number and name, the n-th of a name to the n-th), a line
 * the close didn't have at none, and no edits: what Hvor ender vi? would say had no budget been revised since. Null where a
 * budget the close kept is missing. */
export function withBudgetsOf(plan: Plan, kept: ClosedProject["lines"]): Plan | null {
  const pool = new Map<string, string[]>();
  for (const [line, budget] of kept) pool.set(line, [...(pool.get(line) ?? []), budget]);
  let sum = 0n;
  let fine = true;
  const groups = plan.finances.groups.map((g) => ({
    ...g,
    lines: g.lines.map((l) => {
      const b = pool.get(lineHash(l))?.shift();
      const u = b === undefined ? 0n : scaled(b);
      if (u === null) fine = false;
      sum += u ?? 0n;
      const budget = { state: "amount", amount: decimal(u ?? 0n) } as const;
      const { sheetBudget: _, ...figures } = l.figures;
      const { edit: _edit, ...line } = l;
      return { ...line, figures: { ...figures, budget } };
    }),
  }));
  if (!fine) return null;
  const { sheetBudget: _, ...total } = plan.finances.total;
  return { ...plan, finances: { ...plan.finances, groups, total: { ...total, budget: { state: "amount", amount: decimal(sum) } } } };
}

/** What a close had on order, as commitments the forecast counts: a line by its hash, as the plan's line of that hash (the first
 * one; the forecast then finds it there once, or twice and counts it in full on top, as it would have), or, where the plan no longer
 * has it, as a line it can't find, which it adds in full on top. */
function orderedAsCommitments(plan: Plan, onOrder: ClosedProject["onOrder"]): Commitment[] {
  const lines = new Map<string, { number: string | null; name: string }>();
  for (const l of plan.finances.groups.flatMap((g) => g.lines)) {
    const h = lineHash(l);
    if (!lines.has(h)) lines.set(h, { number: l.number, name: l.name });
  }
  return onOrder.map((o, i) => ({
    id: `o${i}`,
    description: "-",
    amount: o.amount,
    line: o.line === null ? null : (lines.get(o.line) ?? { number: null, name: `\u0000${o.line}` }),
    month: null,
  }));
}

export interface Comparison {
  /** As the close kept them, and as Hvor ender vi? says now. */
  readonly atClose: { readonly cost: ClosedFigure; readonly result: ClosedFigure; readonly ratio: ClosedFigure };
  readonly now: { readonly cost: Figure; readonly result: Figure; readonly ratio: string | null };
  /** Now less then; null where either isn't known. The ratio in percentage points. */
  readonly costChange: string | null;
  readonly resultChange: string | null;
  readonly ratioChange: string | null;
  /** Of the expected cost's change, what came of the budget revised since (the sheet's or Omnie's edits), of what is on order,
   * and the rest: cost booked since, in e-conomic or the sheet, and anything else. Each null where it can't be worked out; the
   * three add up to `costChange` where all are known. */
  readonly budget: string | null;
  readonly ordered: string | null;
  readonly rest: string | null;
  /** The approved revenue now less then, where both are known and it moved. */
  readonly revenue: string | null;
  /** The calculation has changed for this project since the version the close was made with (`movedSince`): part of the change may be the calculation's. */
  readonly olderCalculation: boolean;
  /** The close was made with a newer version than this app knows: its figures were worked out by a rule this one doesn't have. */
  readonly newerCalculation: boolean;
}

const diff = (a: bigint | null, b: bigint | null): string | null => (a === null || b === null ? null : decimal(a - b));
const costOf = (f: { readonly cost: Figure }): bigint | null => (f.cost.state === "known" ? scaled(f.cost.amount) : null);

/** A project now against the close: the change in its expected cost, result and ratio, and of the cost's change, what Omnie can
 * say it came from. In turn: the forecast now; the same with the budgets as the close kept them (the difference is the budget
 * revised); then with what was on order then too (the difference is what is on order); and the rest, from that to the close's own
 * figure, is cost booked since and anything else. Worked out live, never kept. */
export function compare(closed: ClosedProject, shown: ProjectRow, calculation = CALCULATION): Comparison {
  const row = bySheet(shown);
  const given = commitmentsOf(row);
  const now =
    row.plan || row.budget
      ? forecastOf(row)
      : {
          cost: { state: "missing", reason: "no-budgetark" } as Figure,
          result: { state: "missing", reason: "no-budgetark" } as Figure,
          ratio: null,
        };
  const atClose = { cost: closed.expectedCost, result: closed.expectedResult, ratio: closed.ratio };
  const eNow = costOf(now);
  const ended = isClosed(row);
  const asThen = row.plan && closed.lines.length > 0 ? withBudgetsOf(row.plan, closed.lines) : null;
  const eBudget = asThen ? costOf(forecast(asThen, row.costToDate, given, ended)) : null;
  const eOrdered =
    asThen && "known" in closed.ordered
      ? costOf(forecast(asThen, row.costToDate, orderedAsCommitments(asThen, closed.onOrder), ended))
      : null;
  const sold = row.budget?.revenue.state === "known" ? row.budget.revenue.amount : (row.plan?.revenue ?? null);
  const revenueNow = sold === null ? null : scaled(sold);
  const revenueThen = units(closed.revenue);
  const revenue = revenueNow === null || revenueThen === null || revenueNow === revenueThen ? null : decimal(revenueNow - revenueThen);
  return {
    atClose,
    now: { cost: now.cost, result: now.result, ratio: now.ratio },
    costChange: diff(eNow, units(atClose.cost)),
    resultChange: diff(now.result.state === "known" ? scaled(now.result.amount) : null, units(atClose.result)),
    ratioChange: diff(now.ratio === null ? null : scaled(now.ratio), units(atClose.ratio)),
    budget: diff(eNow, eBudget),
    ordered: diff(eBudget, eOrdered),
    rest: diff(eOrdered, units(atClose.cost)),
    revenue,
    olderCalculation: movedSince(calculation, row),
    newerCalculation: calculation > CALCULATION,
  };
}
