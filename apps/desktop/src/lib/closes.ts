import { currentMonth } from "./finances.ts";
import { forecast, lineKey } from "./forecast.ts";
import type {
  Close,
  ClosedFigure,
  ClosedProject,
  Closes,
  Commitment,
  CommitmentsUnknown,
  EconomicProject,
  Figure,
  Fingerprint,
  FingerprintKey,
  NewClose,
  Plan,
  Portfolio,
  ProjectRow,
} from "./ipc.ts";

type Connection = Portfolio["connections"][number];

import { decimal } from "./portfolio-months.ts";
import { scaled } from "./sort.ts";

// Månedsafslutning (closes.rs; docs/plans/monthly-close.md): what a close of a month keeps of each project on the list, the
// fingerprint of e-conomic's figures for the month and those before it, and, later, the change since the last close and what
// Omnie can say it came from. Everything here is worked out in the webview and kept on this computer only.
//
// What a close keeps (ADR-0002 decision 6): Omnie's own figures, each known or missing with why (never a missing one as 0,
// FIN-011), and from e-conomic only a SHA-256 and how many values went in. Hvor ender vi?'s expected cost is e-conomic's booked
// cost where that set it (the job never ends below what is booked), so it, the result and the ratio are kept only where the
// forecast is the same without e-conomic's figure; elsewhere they are missing, "economic-figure", until e-conomic consents (D-5).

/** The version of the calculation a close was made with: Hvor ender vi?'s rule (lib/forecast.ts), the figures kept and the
 * fingerprint's serialization. A change to any of them is a new version, so an old close is never read by a new rule unawares. */
export const CALCULATION = 1;
/** The first day e-conomic is asked about (omnie-core's project_figures::FROM): the sums are the project's up to the last day
 * of the month closed. */
export const ECONOMIC_FROM = "2000-01-01";
/** The months a close may be made for: this one and the one just ended. A close keeps the figures as they stand now, so a month
 * further back would keep today's figures under its name (the review of #50). */
export const PERIODS = 2;

/** "2026-11" and how many months later: "2027-01" for 2. */
export function addMonths(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const index = (y ?? 0) * 12 + (m ?? 1) - 1 + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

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

/** How many months' files the app reads, this one included. */
export const MONTHS_READ = 24;

/** The months whose files the app reads: this one (in Copenhagen) and the 23 before it. A close is made of last month or this one,
 * and the last close is the newest of them; earlier months' files stay kept, unread until a view of the history needs them. */
export const monthsRead = (now: Date): readonly string[] => Array.from({ length: MONTHS_READ }, (_, i) => addMonths(currentMonth(now), -i));

/** The months' files as read, one result each: the closes of every month that could be read, earlier months first, each file's
 * revision, and the name of each that couldn't (closes.rs `closes-2026-11.json`). One that can't be read hides no other (the
 * third review of #50). */
export function readMonths(
  months: readonly string[],
  got: readonly PromiseSettledResult<Partial<Closes> | null | undefined>[],
): { readonly closes: readonly Close[]; readonly revisions: ReadonlyMap<string, number>; readonly unreadable: readonly string[] } {
  const closes: Close[] = [];
  const revisions = new Map<string, number>();
  const unreadable: string[] = [];
  months.forEach((month, i) => {
    const result = got[i];
    if (result?.status !== "fulfilled") {
      unreadable.push(`closes-${month}.json`);
      return;
    }
    revisions.set(month, typeof result.value?.revision === "number" ? result.value.revision : 0);
    if (Array.isArray(result.value?.closes)) closes.push(...result.value.closes);
  });
  closes.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
  return { closes, revisions, unreadable };
}

/** The newest month whose file can't be read (`unreadable`, by name) and is later than the close compared against: that month's
 * close may be the real last one, so what is compared against isn't (the fourth review of #50). Null where none is later. */
export function laterUnreadable(close: Close | null, unreadable: readonly string[]): string | null {
  if (close === null) return null;
  const later = unreadable
    .map((file) => /^closes-(\d{4}-\d{2})\.json$/.exec(file)?.[1])
    .filter((month): month is string => month !== undefined && month > close.period)
    .sort();
  return later.at(-1) ?? null;
}

/** The month's newest close (the end of its chain of restatements), which a later look compares against; null for none. */
export function newestOf(closes: readonly Close[], period: string): Close | null {
  return closes.findLast((c) => c.period === period) ?? null;
}

/** The last close: the newest one of the latest month closed. Null where no month is. */
export function lastClose(closes: readonly Close[]): Close | null {
  const latest = closes.reduce<string | null>((at, c) => (at === null || c.period > at ? c.period : at), null);
  return latest === null ? null : newestOf(closes, latest);
}

const units = (f: ClosedFigure): bigint | null => ("known" in f ? scaled(f.known) : null);
const known = (u: bigint): ClosedFigure => ({ known: decimal(u) });
const missing = (why: string): ClosedFigure => ({ missing: why });
const fromFigure = (f: Figure): ClosedFigure => (f.state === "known" ? { known: f.amount } : { missing: f.reason });

/** A cell as units: blank is nothing (0), as the forecast reads it; an error or a figure too large is unknown. */
const cell = (v: { readonly state: string; readonly amount?: string }): bigint | null =>
  v.state === "blank" ? 0n : v.state === "amount" && v.amount !== undefined ? scaled(v.amount) : null;

/** A project's open commitments as its row carries them: none for a row without any recorded. */
const commitmentsOf = (row: ProjectRow): readonly Commitment[] | CommitmentsUnknown => row.commitments ?? [];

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

/** Everything a close keeps of a project, but e-conomic's fingerprint (`makeClose` adds that). */
export function snapshot(row: ProjectRow, read: { readonly edits?: string | null } = {}): Omit<ClosedProject, "economic"> {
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
  const full = forecast(plan, row.costToDate, given);
  const own = forecast(plan, undefined, given);
  const fromEconomic =
    row.costToDate.state === "known" &&
    row.costToDate.source === "economic" &&
    full.cost.state === "known" &&
    (own.cost.state !== "known" || scaled(own.cost.amount) !== scaled(full.cost.amount));
  const expected = fromEconomic
    ? { expectedCost: missing("economic-figure"), expectedResult: missing("economic-figure"), ratio: missing("economic-figure") }
    : {
        expectedCost: fromFigure(full.cost),
        expectedResult: fromFigure(full.result),
        ratio:
          full.ratio !== null
            ? { known: full.ratio }
            : full.result.state === "known"
              ? missing("no-ratio")
              : missing(full.result.state === "missing" ? full.result.reason : "incomplete"),
      };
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
const VALUES_BY_VERSION: Readonly<Record<number, typeof fingerprintValues>> = { 1: fingerprintValues };

/** Whether this app knows a calculation version's rule: a close from a newer version isn't rechecked here. */
export const knowsCalculation = (version: number): boolean => Object.hasOwn(VALUES_BY_VERSION, version);

/** The text hashed: the calculation's version, the month, the currency and the values, as JSON. A close is rechecked by its own
 * version (`Close.calculation`), so a later one never makes an earlier close look changed. */
export const fingerprintText = (period: string, currency: string, values: readonly string[], version = CALCULATION): string =>
  JSON.stringify([`omnie-close-fingerprint/${version}`, period, currency, ...values]);

/** The fingerprint's scheme (closes.rs SCHEME): an HMAC-SHA256 under this installation's own key. Keyed, because a plain hash over
 * a few amounts could be worked back to them by trying amounts, which would in effect keep e-conomic's figures (ADR-0002 decision
 * 6); without the key, which is kept apart from the closes, it can't. */
export const SCHEME = "hmac-sha256/1";

const hex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

/** A new key for this installation, from this browser's random bytes: 32 for the key and 8 for its id, which names it in each
 * fingerprint (never derived from the key). Offered to the store, which keeps it only where none is kept yet. */
export function newFingerprintKey(): FingerprintKey {
  const take = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  return { id: hex(take(8)), key: hex(take(32)) };
}

/** HMAC-SHA256 of a text under a key, as 64 lowercase hex characters; null where this browser has no Web Crypto. */
export async function hmacSha256(key: FingerprintKey, text: string): Promise<string | null> {
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (!subtle) return null;
  const k = await subtle.importKey("raw", fromHex(key.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await subtle.sign("HMAC", k, new TextEncoder().encode(text))));
}

/** What makes the fingerprints' MACs under this installation's key: its id, and a MAC of a month's values under it. On the desktop
 * the key stays in Rust, which makes the MAC (`closes_fingerprint`); in the web build it is the key itself, through Web Crypto
 * (`webSigner`). Both over the same text, so a close compares wherever it was made. */
export interface FingerprintSigner {
  readonly id: string;
  readonly mac: (period: string, currency: string, values: readonly string[], version: number) => Promise<string | null>;
}

/** The web build's signer: the key read from its storage, and Web Crypto. */
export const webSigner = (key: FingerprintKey): FingerprintSigner => ({
  id: key.id,
  mac: (period, currency, values, version) => hmacSha256(key, fingerprintText(period, currency, values, version)),
});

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

/** Whether a close can be made now: once what it reads besides the list is read, or known not to be readable (then those figures
 * are kept as missing, with why): the budget edits, and the commitments (their `unknown`). Never while one is still being read,
 * which a close would otherwise keep as nothing (the review of #50). */
export const canClose = (edits: { readonly ready: boolean; readonly problem: string | null }, commitments: string | null): boolean =>
  (edits.ready || edits.problem !== null) && commitments !== "commitments-not-read";

/** A read's error as a code closes.rs takes (a–z, 0–9, '-'); anything else is e-conomic not being available. */
export const readCode = (code: string): string => (/^[a-z0-9-]{1,48}$/.test(code) ? code : "economic-unavailable");

/** Whether a project's connection gives both halves the fingerprint needs: its costs and its invoicing. */
export function canFingerprint(row: ProjectRow, connections: readonly Connection[]): boolean {
  const c = connections.find((c) => c.id === row.economic?.connectionId);
  return row.economic !== null && c?.canReadCosts === true && c.canReadInvoiced;
}

/** The close of `period` for every project on the list: Omnie's own figures, and for each paired project e-conomic's
 * fingerprint, read now, one project after another (the rate limit), up to the month's last day. A restatement where the month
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
  const projects: ClosedProject[] = [];
  for (const row of rows) {
    let economic: ClosedProject["economic"] = null;
    if (row.economic !== null) {
      if (!canFingerprint(row, connections)) economic = { notRead: "economic-partial" };
      else if (typeof input.key === "string") economic = { notRead: readCode(input.key) };
      else {
        input.progress?.(done, paired.length);
        try {
          economic = await fingerprint(await input.read(row.key, lastDay(period)), period, input.key);
        } catch (e) {
          economic = { notRead: readCode(input.code(e)) };
        }
      }
      done++;
    }
    projects.push({ ...snapshot(row, { edits: input.edits ?? null }), economic });
  }
  input.progress?.(done, paired.length);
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
  /** The close was made with an older version of the calculation than the app's: part of the change may be the calculation's. */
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
export function compare(closed: ClosedProject, row: ProjectRow, calculation = CALCULATION): Comparison {
  const given = commitmentsOf(row);
  const now = row.plan
    ? forecast(row.plan, row.costToDate, given)
    : {
        cost: { state: "missing", reason: "no-budgetark" } as Figure,
        result: { state: "missing", reason: "no-budgetark" } as Figure,
        ratio: null,
      };
  const atClose = { cost: closed.expectedCost, result: closed.expectedResult, ratio: closed.ratio };
  const eNow = costOf(now);
  const asThen = row.plan && closed.lines.length > 0 ? withBudgetsOf(row.plan, closed.lines) : null;
  const eBudget = asThen ? costOf(forecast(asThen, row.costToDate, given)) : null;
  const eOrdered =
    asThen && "known" in closed.ordered ? costOf(forecast(asThen, row.costToDate, orderedAsCommitments(asThen, closed.onOrder))) : null;
  const revenueNow = row.plan?.revenue == null ? null : scaled(row.plan.revenue);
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
    olderCalculation: calculation < CALCULATION,
    newerCalculation: calculation > CALCULATION,
  };
}

/** Half an øre in 10⁻¹² units: a change under it reads 0,00. */
const HALF_ORE = 5_000_000_000n;

/** How much worse the expected result is than at the close, as a positive amount, where it is worse by an øre or more; null
 * where it isn't, or either isn't known. The list's marker. */
export function worsened(closed: ClosedProject, row: ProjectRow): string | null {
  if (!row.plan) return null;
  const then = units(closed.expectedResult);
  const result = forecast(row.plan, row.costToDate, commitmentsOf(row)).result;
  const now = result.state === "known" ? scaled(result.amount) : null;
  if (then === null || now === null || then - now < HALF_ORE) return null;
  return decimal(then - now);
}

/** Each project of the last close by its key. */
export function closedByKey(close: Close | null): ReadonlyMap<string, ClosedProject> {
  return new Map((close?.projects ?? []).map((p) => [p.key, p]));
}
