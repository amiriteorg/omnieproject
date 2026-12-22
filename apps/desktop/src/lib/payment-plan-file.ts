import {
  decimalString,
  milestoneTotals,
  type PaymentMilestone,
  type ProjectPaymentPlan,
  parseDecimal,
  paymentPlanFigures,
  percentOf,
  planSums,
  readPaymentPlan,
} from "@omnie/finance";
import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { amount, cells, day, formula, input, number, text } from "./book-cells.ts";
import { FIELD_LIMITS, newId } from "./calculation.ts";
import type { Book, BookCell, BookRow } from "./export.ts";
import { isPhase, PHASES, phaseName } from "./phases.ts";
import { cellAt, idsOnce, keptAmount, keptText, longText, type Rows, type SheetRead, SheetReader } from "./sheet-back.ts";

// A payment plan as an Excel workbook (module 5), and back: one sheet that works as the page does. What a person decides is
// yellow (each instalment's name, phase, date, amount, change order, invoice and the day it was paid; the VAT, the days net,
// and the sum where it was agreed outside Omnie); its share, VAT and total, and what the instalments are short of the
// contract, are formulas. Read back, only the yellow fields are read, into the plan as it was.

/** What A1 holds: an Omnie payment plan, in this layout. */
export const PLAN_FILE_MARK = "omnie-payment-plan:1";

const KEY = 0;
const NAME = 1;
const PHASE = 2;
const DUE = 3;
const SHARE = 4;
const AMOUNT = 5;
const VAT = 6;
const TOTAL = 7;
const ORDER = 8;
const INVOICE = 9;
const PAID = 10;

// The rows at the top, numbered from 1 as Excel numbers them.
const OF_ROW = 3;
const SUM_ROW = 5;
const VAT_ROW = 6;
// The seventh: the terms. The eighth: what the instalments are short of the sum.
const HEAD_ROW = 10;

export interface PlanFile {
  /** The heading: the project's payment plan. */
  readonly title: string;
  /** The project's number, or null for a plan not given one yet. */
  readonly project: string | null;
  readonly plan: ProjectPaymentPlan;
  /** The contract sum excl. VAT, or null where it isn't known. */
  readonly contract: string | null;
  /** The change orders' numbers, by ID. */
  readonly orders: ReadonlyMap<string, string>;
  /** When it was made, as the page says it. */
  readonly when: string;
}

const ofKey = (project: string | null) => `of:${project ?? ""}`;

export function paymentPlanBook(t: DesktopUi, lang: Lang, file: PlanFile): Book {
  const p = t.paymentPlans;
  const x = p.export;
  const c = p.editor.columns;
  const { plan, contract, orders } = file;
  const figures = paymentPlanFigures(plan);
  const first = HEAD_ROW + 1;
  // An empty last row the sums reach, so an instalment put in above it is counted.
  const end = first + plan.milestones.length;
  const whole = cellAt(AMOUNT, SUM_ROW).replace(/([A-Z]+)(\d+)/, "$$$1$$$2");
  const vat = cellAt(AMOUNT, VAT_ROW).replace(/([A-Z]+)(\d+)/, "$$$1$$$2");
  const down = (column: number) => `${cellAt(column, first)}:${cellAt(column, end)}`;
  const shareOf = (row: number) => `IF(${cellAt(ORDER, row)}="",IF(${whole}>0,${cellAt(AMOUNT, row)}/${whole}*100,""),"")`;
  const rest = contract === null ? null : decimalString(parseDecimal(contract).minus(planSums(plan).contract));

  const rows: BookRow[] = [];
  const add = (look: BookRow["look"], row: BookCell[]) => rows.push({ cells: row, look });
  add("title", cells(PLAN_FILE_MARK, { [NAME]: text(file.title) }));
  add("note", cells(`currency:${plan.currency}`, { [NAME]: text(fill(t.sheetBack.note, { when: file.when })) }));
  add("note", cells(ofKey(file.project), { [NAME]: text(p.exclVat) }));
  add("plain", []);
  add(
    "plain",
    cells("contract", {
      [NAME]: text(plan.contract.kind === "stated" ? p.editor.agreed.sum : p.editor.contractSum),
      [AMOUNT]:
        plan.contract.kind === "stated" ? amount(plan.contract.amount) : contract === null ? text(p.unknown) : amount(contract, false),
    }),
  );
  add("plain", cells("vat", { [NAME]: text(p.editor.vat), [AMOUNT]: number(plan.vatPercent) }));
  add("plain", cells("terms", { [NAME]: text(p.editor.terms), [AMOUNT]: number(String(plan.termsDays)) }));
  add(
    "strong",
    cells("short", {
      [NAME]: text(x.short),
      [AMOUNT]: contract === null ? text(p.unknown) : formula(`${whole}-SUMPRODUCT((${down(ORDER)}="")*${down(AMOUNT)})`, rest),
    }),
  );
  add("plain", []);
  add(
    "header",
    cells("head", {
      [NAME]: text(c.name),
      [PHASE]: text(c.phase),
      [DUE]: text(c.due),
      [SHARE]: text(`${c.share} %`),
      [AMOUNT]: text(x.exclVat),
      [VAT]: text(x.vatAmount),
      [TOTAL]: text(x.inclVat),
      [ORDER]: text(x.changeOrder),
      [INVOICE]: text(c.invoice),
      [PAID]: text(x.paid),
    }),
  );
  plan.milestones.forEach((m, i) => {
    const row = first + i;
    const totals = milestoneTotals(m.amount, plan.vatPercent);
    const share = m.changeOrder === null && contract !== null ? percentOf(m.amount, contract) : null;
    add(
      "plain",
      cells(`row:${m.id}`, {
        [NAME]: input(m.name),
        [PHASE]: input(m.phase === null ? "" : isPhase(m.phase) ? phaseName(lang, m.phase) : m.phase),
        [DUE]: day(m.due),
        [SHARE]: formula(shareOf(row), share),
        [AMOUNT]: amount(m.amount),
        [VAT]: formula(`ROUND(${cellAt(AMOUNT, row)}*${vat}/100,2)`, decimalString(totals.vat)),
        [TOTAL]: formula(`${cellAt(AMOUNT, row)}+${cellAt(VAT, row)}`, decimalString(totals.total)),
        [ORDER]: input(m.changeOrder === null ? "" : (orders.get(m.changeOrder) ?? p.unknown)),
        [INVOICE]: input(m.invoice ?? ""),
        [PAID]: day(m.paid ?? null),
      }),
    );
  });
  // Nothing while it is empty; an instalment written in it is worked out as the others.
  const written = (f: string) => formula(`IF(${cellAt(AMOUNT, end)}="","",${f})`, null);
  add(
    "plain",
    cells("end", {
      [SHARE]: written(shareOf(end)),
      [VAT]: written(`ROUND(${cellAt(AMOUNT, end)}*${vat}/100,2)`),
      [TOTAL]: written(`${cellAt(AMOUNT, end)}+${cellAt(VAT, end)}`),
    }),
  );
  const sum = (column: number, figure: string) => formula(`SUM(${down(column)})`, figure);
  add(
    "strong",
    cells("total", {
      [NAME]: text(p.editor.total),
      [AMOUNT]: sum(AMOUNT, decimalString(figures.planned)),
      [VAT]: sum(VAT, decimalString(figures.vat)),
      [TOTAL]: sum(TOTAL, decimalString(figures.total)),
    }),
  );
  add("plain", []);
  add("section", cells("note", { [NAME]: text(p.editor.note) }));
  add("plain", cells("note-text", { [NAME]: input(plan.note) }));
  return {
    sheets: [
      {
        name: x.sheet,
        rows,
        freezeRows: HEAD_ROW,
        freezeColumns: 0,
        hiddenColumns: [KEY],
        reads: { lead: [NAME], quiet: [PHASE, ORDER, INVOICE] },
      },
    ],
  };
}

/** A phase by its name in either language, or its key; null where it is none. */
function phaseIn(said: string): string | null {
  const s = said.toLowerCase();
  return PHASES.find((p) => p === s || phaseName("da", p).toLowerCase() === s || phaseName("en", p).toLowerCase() === s) ?? null;
}

/** The plan with what was changed in its sheet, or why not; `file.plan` itself where nothing was. */
export function paymentPlanFromSheet(t: DesktopUi, lang: Lang, rows: Rows, file: PlanFile): SheetRead<ProjectPaymentPlan> {
  const p = t.paymentPlans;
  const c = p.editor.columns;
  const { plan: now, orders } = file;
  const read = new SheetReader(rows, lang);
  if (read.text(1, KEY) !== PLAN_FILE_MARK) return { ok: false, reason: "not-ours" };
  if (read.text(OF_ROW, KEY) !== ofKey(file.project)) return { ok: false, reason: "other" };
  const head = read.find("head");
  const at = read.columns(head, {
    name: [c.name, NAME],
    phase: [c.phase, PHASE],
    due: [c.due, DUE],
    amount: [p.export.exclVat, AMOUNT],
    order: [p.export.changeOrder, ORDER],
    invoice: [c.invoice, INVOICE],
    paid: [p.export.paid, PAID],
  });
  const [sumRow, vatRow, termsRow] = [read.find("contract"), read.find("vat"), read.find("terms")];
  if (head === 0 || sumRow === 0 || vatRow === 0 || termsRow === 0) read.fail(0, 0, "missing");
  read.from("contract", sumRow, at.amount);
  read.from("vatPercent", vatRow, at.amount);
  read.from("termsDays", termsRow, at.amount);
  const contract =
    now.contract.kind === "stated"
      ? { ...now.contract, amount: keptAmount(now.contract.amount, read.number(sumRow, at.amount, FIELD_LIMITS.amount, null)) }
      : now.contract;
  const vatPercent = keptAmount(now.vatPercent, read.number(vatRow, at.amount, FIELD_LIMITS.vat, null));
  // 25 % typed with its sign is 0.25 to Excel: said, never kept as a quarter of a percent.
  if (vatPercent !== now.vatPercent && Number(vatPercent) > 0 && Number(vatPercent) < 1) read.fail(vatRow, at.amount, "share");
  const termsDays = Number(read.number(termsRow, at.amount, FIELD_LIMITS.days, null));

  const was = new Map(now.milestones.map((m) => [m.id, m]));
  const own = idsOnce(newId);
  const milestones: PaymentMilestone[] = [];
  const end = read.find("total") || rows.length + 1;
  const fields = [at.name, at.phase, at.due, at.amount, at.order, at.invoice, at.paid];
  for (let r = head + 1; r < end; r += 1) {
    if (fields.every((f) => read.blank(r, f))) continue;
    const key = read.key(r);
    const id = own(key.kind === "row" ? key.rest : "");
    const before = was.get(id);
    const path = `milestones.${milestones.length}`;
    read.from(path, r, at.name);
    for (const [field, column] of [
      ["name", at.name],
      ["phase", at.phase],
      ["due", at.due],
      ["amount", at.amount],
      ["changeOrder", at.order],
      ["invoice", at.invoice],
      ["paid", at.paid],
    ] as const)
      read.from(`${path}.${field}`, r, column);
    const saidPhase = read.text(r, at.phase);
    // A phase the lifecycle doesn't have is kept where it already was.
    const phase = saidPhase === "" ? null : before?.phase === saidPhase ? saidPhase : phaseIn(saidPhase);
    if (saidPhase !== "" && phase === null) read.fail(r, at.phase, "not-a-phase");
    const saidOrder = read.text(r, at.order);
    const orderNow = before?.changeOrder ?? null;
    const changeOrder =
      saidOrder === ""
        ? null
        : orderNow !== null && (orders.get(orderNow) ?? p.unknown) === saidOrder
          ? orderNow
          : ([...orders].find(([, n]) => n.toLowerCase() === saidOrder.toLowerCase())?.[0] ?? null);
    if (saidOrder !== "" && changeOrder === null) read.fail(r, at.order, "not-a-change-order");
    const invoice = read.text(r, at.invoice);
    const paid = read.day(r, at.paid);
    milestones.push({
      id,
      name: keptText(before?.name, read.text(r, at.name)),
      phase,
      due: read.day(r, at.due),
      amount: keptAmount(before?.amount, read.number(r, at.amount, FIELD_LIMITS.budgetCost)),
      changeOrder,
      invoice: invoice === "" ? null : keptText(before?.invoice ?? undefined, invoice),
      ...(paid === null ? {} : { paid }),
    });
  }
  const noteRow = read.find("note-text");
  read.from("note", noteRow, NAME);
  const note = noteRow === 0 ? now.note : longText(read.at(noteRow, NAME), now.note);
  if (read.problems.length > 0) return { ok: false, reason: "problems", problems: read.problems };

  const next: ProjectPaymentPlan = { ...now, contract, vatPercent, termsDays, milestones, note };
  const checked = readPaymentPlan(next);
  if (!checked.ok) {
    read.refused(checked.problems);
    return { ok: false, reason: "problems", problems: read.problems };
  }
  return { ok: true, value: JSON.stringify(next) === JSON.stringify(now) ? now : next };
}
