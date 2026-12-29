import {
  type Dec,
  type InvoiceFigures,
  type InvoiceFlaw,
  invoiceFlaws,
  type ProjectStade,
  parseDecimal,
  progressOf,
  readStade,
  readSubcontract,
  readSubcontractInvoice,
  type Subcontract,
  type SubcontractFigures,
  type SubcontractInvoice,
  stadeProgress,
  subcontractFigures,
} from "@omnie/finance";
import type { DesktopUi } from "@omnie/localization";
import type { ExportCell, ExportRow, Report } from "./export.ts";
import type { RecordHead, RecordKind, Records, RecordsFailure } from "./records.ts";

// Underentreprenører (module 8): every firm's subcontract with its invoices, each judged by how far the firm's work has
// got (the project's stade part, or what the office says), what Omnie finds on the ones waiting, and the decisions to
// make, the most urgent first. The figures are @omnie/finance's (subcontract.ts); this file reads the records and lays
// them out for the place, the project's page and the export.

export interface KeptFirm {
  readonly head: RecordHead;
  readonly body: Subcontract;
}

export interface KeptBill {
  readonly head: RecordHead;
  readonly body: SubcontractInvoice;
}

/** A firm on a project: its contract, its invoices and their figures, and what Omnie finds on each invoice. */
export interface FirmRow {
  readonly firm: KeptFirm;
  readonly bills: readonly KeptBill[];
  readonly figures: SubcontractFigures;
  /** The project's stade, where it has one. */
  readonly stade: ProjectStade | null;
  /** The name of the stade part the work is measured by, or null. */
  readonly partName: string | null;
  /** What Omnie finds on each invoice, by its record's ID. */
  readonly flaws: ReadonlyMap<string, readonly InvoiceFlaw[]>;
}

export type SubcontractsRead =
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly firms: readonly FirmRow[];
      /** The projects' stades, by project: a new subcontract's parts to measure by. */
      readonly stades: ReadonlyMap<string, ProjectStade>;
      /** Records this version of Omnie can't read. */
      readonly unreadable: number;
    };

type Body = { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly failure: RecordsFailure };

/** These records' bodies, in their order: all asked for at once, so the portal gives them in one answer. */
const bodiesOf = (records: Records, kind: RecordKind, heads: readonly RecordHead[]): Promise<Body[]> =>
  Promise.all(
    heads.map(async (head) => {
      const got = await records.get(kind, head.id);
      return got.ok ? { ok: true, body: got.value.body } : { ok: false, failure: got.failure };
    }),
  );

/** The progress a firm's work is at today: the stade part's newest month, or the newest its invoices were judged by. */
function progressNow(s: Subcontract, stade: ProjectStade | null, today: string) {
  return s.part !== null && stade ? stadeProgress(stade, s.part, today.slice(0, 7)) : null;
}

/** A firm's row from its contract, its invoices as kept and the project's stade. */
export function firmRow(firm: KeptFirm, bills: readonly KeptBill[], stade: ProjectStade | null, today: string): FirmRow {
  const figures = subcontractFigures(
    firm.body,
    bills.map((b) => ({ id: b.head.id, invoice: b.body, approved: b.head.state === "approved" })),
    (inv) => progressOf(firm.body, inv, stade),
    progressNow(firm.body, stade, today),
  );
  const flaws = new Map<string, readonly InvoiceFlaw[]>();
  for (const f of figures.invoices) {
    const bill = bills.find((b) => b.head.id === f.id);
    if (bill) flaws.set(f.id, invoiceFlaws(bill.body, f, figures.contract, today));
  }
  const partName = firm.body.part ? (stade?.parts.find((p) => p.id === firm.body.part)?.name ?? null) : null;
  return { firm, bills, figures, stade, partName, flaws };
}

/** Every subcontract, its invoices and its project's stade, read from the organization's records. */
export async function readSubcontracts(records: Records, today: string): Promise<SubcontractsRead> {
  const [firms, bills, stades] = await Promise.all([
    records.list("subcontract"),
    records.list("subcontract-invoice"),
    records.list("stade"),
  ]);
  if (!firms.ok) return { state: "failed", failure: firms.failure };
  if (!bills.ok) return { state: "failed", failure: bills.failure };
  const [firmBodies, billBodies, stadeBodies] = await Promise.all([
    bodiesOf(records, "subcontract", firms.value.records),
    bodiesOf(records, "subcontract-invoice", bills.value.records),
    stades.ok ? bodiesOf(records, "stade", stades.value.records) : [],
  ]);
  let unreadable = 0;
  const stadeByProject = new Map<string, ProjectStade>();
  if (stades.ok) {
    for (const [i, head] of stades.value.records.entries()) {
      const got = stadeBodies[i];
      const read = got?.ok ? readStade(got.body) : null;
      if (read?.ok && head.project) stadeByProject.set(head.project, read.stade);
    }
  }
  const keptBills: KeptBill[] = [];
  for (const [i, head] of bills.value.records.entries()) {
    const got = billBodies[i];
    if (!got) continue;
    if (!got.ok) return { state: "failed", failure: got.failure };
    const read = readSubcontractInvoice(got.body);
    if (read.ok) keptBills.push({ head, body: read.invoice });
    else unreadable += 1;
  }
  const rows: FirmRow[] = [];
  for (const [i, head] of firms.value.records.entries()) {
    const got = firmBodies[i];
    if (!got) continue;
    if (!got.ok) return { state: "failed", failure: got.failure };
    const read = readSubcontract(got.body);
    if (!read.ok) {
      unreadable += 1;
      continue;
    }
    const stade = head.project ? (stadeByProject.get(head.project) ?? null) : null;
    rows.push(
      firmRow(
        { head, body: read.subcontract },
        keptBills.filter((b) => b.body.subcontract === head.id),
        stade,
        today,
      ),
    );
  }
  rows.sort(
    (a, b) =>
      (a.firm.head.project ?? "").localeCompare(b.firm.head.project ?? "", "da", { numeric: true }) ||
      a.firm.body.name.localeCompare(b.firm.body.name, "da"),
  );
  return { state: "ready", firms: rows, stades: stadeByProject, unreadable };
}

// ── The decisions ────────────────────────────────────────────────────────────────────────────────────────────────────

/** An invoice waiting for a decision, or held: its firm, its figures and what Omnie finds on it. */
export interface Decision {
  readonly row: FirmRow;
  readonly bill: KeptBill;
  readonly figures: InvoiceFigures;
  readonly flaws: readonly InvoiceFlaw[];
}

/** The invoices to decide: those waiting, the overdue first, then by due date (one without last); then those held. */
export function decisions(rows: readonly FirmRow[]): Decision[] {
  const all: Decision[] = rows.flatMap((row) =>
    row.figures.invoices.flatMap((f) => {
      const bill = row.bills.find((b) => b.head.id === f.id);
      return bill && f.state !== "approved" ? [{ row, bill, figures: f, flaws: row.flaws.get(f.id) ?? [] }] : [];
    }),
  );
  return all.sort(inOrder);
}

/** The order decisions are listed in: those held last, then by due date, date and number. */
const inOrder = (a: Decision, b: Decision): number => {
  const rank = (d: Decision) => (d.figures.state === "held" ? 1 : 0);
  return (
    rank(a) - rank(b) ||
    (a.bill.body.due ?? "9999").localeCompare(b.bill.body.due ?? "9999") ||
    a.bill.body.date.localeCompare(b.bill.body.date) ||
    a.bill.body.number.localeCompare(b.bill.body.number)
  );
};

/** `now` with the decisions made here a moment ago still in their places: a list that closed up under the pointer had the
 * next press approve another invoice (the review of 2026-12-22). */
export function withMade(now: readonly Decision[], made: readonly Decision[]): Decision[] {
  const there = new Set(now.map((d) => d.bill.head.id));
  return [...now, ...made.filter((d) => !there.has(d.bill.head.id))].sort(inOrder);
}

/** Whether an invoice can be approved for what Omnie says in one press: there is a progress to judge it by, and nothing
 * but its due date to look at. */
export const ready = (d: Decision): boolean =>
  d.figures.state === "waiting" && d.figures.may !== null && d.flaws.every((f) => f.kind === "due");

/** The place's key figures: what waits and for how much, how much of it goes beyond the work, what is held, what is held
 * back until handover, and what has been approved. */
export interface Totals {
  readonly waiting: Dec;
  readonly waitingCount: number;
  readonly beyond: Dec;
  readonly beyondCount: number;
  readonly held: Dec;
  readonly heldCount: number;
  readonly retained: Dec;
  readonly approved: Dec;
  readonly overdue: number;
}

export function totals(rows: readonly FirmRow[], today: string): Totals {
  const zero = parseDecimal("0");
  let t: Totals = {
    waiting: zero,
    waitingCount: 0,
    beyond: zero,
    beyondCount: 0,
    held: zero,
    heldCount: 0,
    retained: zero,
    approved: zero,
    overdue: 0,
  };
  for (const row of rows) {
    t = { ...t, retained: t.retained.plus(row.figures.retained), approved: t.approved.plus(row.figures.approved) };
    for (const f of row.figures.invoices) {
      const bill = row.bills.find((b) => b.head.id === f.id);
      if (!bill) continue;
      const amount = parseDecimal(bill.body.amount);
      if (f.state === "held") t = { ...t, held: t.held.plus(amount), heldCount: t.heldCount + 1 };
      if (f.state !== "waiting") continue;
      t = { ...t, waiting: t.waiting.plus(amount), waitingCount: t.waitingCount + 1 };
      if (f.beyond) t = { ...t, beyond: t.beyond.plus(f.beyond), beyondCount: t.beyondCount + 1 };
      if (bill.body.due && bill.body.due < today) t = { ...t, overdue: t.overdue + 1 };
    }
  }
  return t;
}

// ── Making and changing ──────────────────────────────────────────────────────────────────────────────────────────────

/** A day `days` after `date` ("YYYY-MM-DD"). */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** An invoice's usual due date: 30 days on, as Danish trade has it unless agreed otherwise. */
export const dueOf = (date: string): string => addDays(date, 30);

/** A new subcontract for a project: measured by the stade's one part, where it has only one. */
export function newSubcontract(stade: ProjectStade | null): Subcontract {
  return {
    format: 1,
    currency: "DKK",
    name: "",
    trade: "",
    value: "0",
    extras: [],
    retention: "10",
    part: stade?.parts.length === 1 ? (stade.parts[0]?.id ?? null) : null,
    note: "",
  };
}

/** A new invoice on `firm`, dated `today`, due 30 days on. */
export function newInvoice(firm: string, today: string): SubcontractInvoice {
  return {
    format: 1,
    subcontract: firm,
    number: "",
    date: today,
    due: dueOf(today),
    amount: "0",
    claimed: null,
    assessed: null,
    approved: null,
    hold: "",
    note: "",
  };
}

// ── The export ───────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (s: string): ExportCell => ({ kind: "text", text: s });
const amount = (d: Dec | string | null): ExportCell =>
  d === null ? null : { kind: "amount", amount: typeof d === "string" ? d : d.toDecimalPlaces(2).toFixed() };
const percent = (p: Dec | null): ExportCell => (p === null ? null : { kind: "percent", percent: p.toDecimalPlaces(2).toFixed() });
const day = (date: string): ExportCell => ({ kind: "date", date });
const row = (cells: readonly ExportCell[], look: ExportRow["look"] = "plain"): ExportRow => ({ cells, look });

/** Every firm and every invoice as two tables: a workbook's two sheets, or CSV. */
export function subcontractsReport(u: DesktopUi["subcontracts"], rows: readonly FirmRow[], names: ReadonlyMap<string, string>): Report {
  const x = u.export;
  const state = (s: InvoiceFigures["state"]) => (s === "approved" ? x.approved : s === "held" ? x.held : x.waiting);
  const firms = rows.map((r) =>
    row([
      text(r.firm.head.project ?? ""),
      text(names.get(r.firm.head.project ?? "") ?? ""),
      text(r.firm.body.name),
      r.firm.body.trade ? text(r.firm.body.trade) : null,
      amount(r.figures.contract),
      percent(r.figures.progress?.percent ?? null),
      amount(r.figures.earned),
      amount(r.figures.invoiced),
      amount(r.figures.approved),
      percent(parseDecimal(r.firm.body.retention)),
      amount(r.figures.retained),
      amount(r.figures.left),
    ]),
  );
  const invoices = rows.flatMap((r) =>
    r.figures.invoices.flatMap((f) => {
      const b = r.bills.find((x2) => x2.head.id === f.id);
      if (!b) return [];
      return [
        row([
          text(r.firm.head.project ?? ""),
          text(r.firm.body.name),
          text(b.body.number),
          day(b.body.date),
          b.body.due ? day(b.body.due) : null,
          amount(b.body.amount),
          // As Stade (%) beside it: a percentage, not a plain number.
          percent(b.body.claimed === null ? null : parseDecimal(b.body.claimed)),
          percent(f.progress?.percent ?? null),
          f.progress ? text(f.progress.from === "stade" ? x.fromStade : x.fromOffice) : null,
          amount(f.justified),
          amount(f.may),
          text(state(f.state)),
          amount(b.head.state === "approved" ? b.body.approved : null),
          b.body.hold ? text(b.body.hold) : null,
          b.head.approvedNote ? text(b.head.approvedNote) : null,
        ]),
      ];
    }),
  );
  return {
    heading: [u.title],
    tables: [
      {
        sheet: x.sheetFirms,
        title: null,
        header: [
          x.project,
          x.projectName,
          x.firm,
          x.trade,
          x.contract,
          x.progress,
          x.earned,
          x.invoiced,
          x.approvedAmount,
          x.retention,
          x.retained,
          x.left,
        ],
        rows: firms,
        notes: [x.exclVat],
        freezeColumns: 3,
        reads: { lead: [2], quiet: [0, 3], bars: [5], total: { label: x.total, columns: [4, 6, 7, 8, 10, 11] } },
      },
      {
        sheet: x.sheetInvoices,
        title: null,
        header: [
          x.project,
          x.firm,
          x.number,
          x.date,
          x.due,
          x.amount,
          x.claimed,
          x.progress,
          x.progressFrom,
          x.justified,
          x.may,
          x.state,
          x.approvedAmount,
          x.hold,
          x.approvedNote,
        ],
        rows: invoices,
        notes: [x.exclVat],
        freezeColumns: 3,
        reads: { lead: [1], quiet: [0, 2, 8, 13, 14], bars: [7], total: { label: x.total, columns: [5] } },
      },
    ],
  };
}
