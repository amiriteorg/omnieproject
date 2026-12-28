import type { ChangeOrderProblem, Dec, PaymentPlanProblem, QuoteProblem, SubcontractProblem } from "@omnie/finance";
import {
  CHANGE_ORDER_PROBLEMS,
  HOURS_PROBLEMS,
  type HoursProblem,
  PAYMENT_PLAN_PROBLEMS,
  QUOTE_PROBLEMS,
  SUBCONTRACT_PROBLEMS,
} from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatDateTime, type Lang } from "@omnie/localization";
import type { ReactNode } from "react";
import { LINK } from "../components/page.tsx";
import { KPI_NOTE, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import type { RecordKind, RecordsFailure } from "../lib/records.ts";

// What the records' pages say alike: an amount, a key figure, and why something wasn't kept. Apart from the editors, so a
// list or I dag doesn't fetch one of them for it.

export const KIND = "calculation" satisfies RecordKind;

export const money = (lang: Lang, d: Dec): ReactNode => <Money rolls lang={lang} amount={d.toDecimalPlaces(2).toFixed()} />;
/** An amount in a table or a sentence, to the krone where it is whole and to the øre where it isn't, with a true minus. */
export const amount = (lang: Lang, d: Dec): string =>
  formatAmount(lang, d.toDecimalPlaces(2).toFixed(), d.toDecimalPlaces(2).isInteger() ? 0 : 2).replace(/^-/, "\u2212");

/** A key figure: its label, the amount large, or a dash with why it isn't known; a line under it. */
export function Key({ label, value, note }: { label: string; value: ReactNode | null; note: ReactNode }) {
  return (
    <div className="kpi min-w-0 px-[18px] pt-[16px] pb-[17px]">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 mt-[6px] whitespace-nowrap font-medium text-lead leading-[1.2] tracking-[-0.015em] tabular-nums">
        {value ?? <span className="text-ink-3">–</span>}
      </dd>
      {note ? <dd className={KPI_NOTE}>{note}</dd> : null}
    </div>
  );
}

/** A record's figures in one row: the one it is opened for, and what explains it at the right, on the same line. */
export const FIGURES = "kpis record-figures m-0 flex flex-wrap items-baseline gap-x-8 gap-y-4 @max-[480px]/work:gap-x-5";

/** The one figure a page is opened for: its word small over it, the amount the largest thing there is. */
export function Answer({ label, value, note }: { label: string; value: ReactNode | null; note: ReactNode }) {
  return (
    <div className="kpi mr-auto min-w-0 @max-[480px]/work:w-full">
      <dt className="text-ink-3">{label}</dt>
      <dd className="m-0 mt-0.5 whitespace-nowrap font-semibold text-answer leading-[1.15] tracking-[-0.028em] tabular-nums @max-[420px]/work:text-[28px]">
        {value ?? <span className="text-ink-3">–</span>}
      </dd>
      {note ? <dd className={KPI_NOTE}>{note}</dd> : null}
    </div>
  );
}

/** What stands beside the answer and explains it: small, so it is second. */
export function Beside({
  label,
  short,
  value,
  note = null,
  tip,
}: {
  label: string;
  /** The trade's own shorthand (DB, DG) where the page is a phone's, so three figures keep to one row. */
  short?: string;
  value: ReactNode | null;
  note?: ReactNode;
  tip?: string | undefined;
}) {
  return (
    <div className="kpi min-w-0 pb-1" title={tip}>
      <dt className="text-ink-3 text-note">
        {short ? (
          <>
            <span className="@max-[480px]/work:hidden">{label}</span>
            <abbr title={label} className="hidden no-underline @max-[480px]/work:inline">
              {short}
            </abbr>
          </>
        ) : (
          label
        )}
      </dt>
      <dd className="m-0 mt-0.5 whitespace-nowrap font-medium text-title tabular-nums">{value ?? <span className="text-ink-3">–</span>}</dd>
      {note ? <dd className={KPI_NOTE}>{note}</dd> : null}
    </div>
  );
}

/** A figure at a loss: in the bad colour beside the attention icon, so the loss isn't said by colour alone. */
export function Lossy({ loss, children }: { loss: boolean; children: ReactNode }) {
  return loss ? (
    <span className="inline-flex items-center gap-1.5 text-bad">
      <Icon name="attention" size={18} className="shrink-0" />
      {children}
    </span>
  ) : (
    children
  );
}

export function FailureBanner({
  t,
  lang,
  kind = KIND,
  failure,
  nameOf,
  takeTheirs,
  saveOnTop,
  busy,
}: {
  t: DesktopUi;
  lang: Lang;
  kind?: RecordKind;
  failure: RecordsFailure;
  nameOf: (person: string | null) => string;
  takeTheirs: () => void;
  saveOnTop: (version: number) => void;
  busy: boolean;
}) {
  const c = t.calculation;
  if (failure.code === "conflict") {
    const theirs = failure.head;
    return (
      <div className="banner warning calc-conflict m-0" role="alert">
        <p className="m-0 min-w-0 flex-1 basis-[20rem]">
          {fill(c.conflict, {
            name: failure.names[theirs.updatedBy] ?? nameOf(theirs.updatedBy),
            version: theirs.version,
            when: formatDateTime(lang, theirs.updatedAt),
          })}
        </p>
        <p className="m-0 flex flex-none flex-wrap gap-x-4 gap-y-1">
          <button type="button" className={LINK} onClick={takeTheirs}>
            {c.takeTheirs}
          </button>
          <button type="button" className={LINK} disabled={busy} onClick={() => saveOnTop(theirs.version)}>
            {c.saveOnTop}
          </button>
        </p>
      </div>
    );
  }
  return (
    <div className="banner critical m-0" role="alert">
      {failureText(t, failure, kind)}
      {failure.code === "approved" ? (
        <>
          {" "}
          <button type="button" className={LINK} onClick={takeTheirs}>
            {c.takeTheirs}
          </button>
        </>
      ) : null}
    </div>
  );
}

const isChangeOrderRule = (rule: string): rule is ChangeOrderProblem => (CHANGE_ORDER_PROBLEMS as readonly string[]).includes(rule);
/** A rule of the hours kinds (module 7): a crew, a timesheet, the rates. */
const isQuoteRule = (rule: string): rule is QuoteProblem => (QUOTE_PROBLEMS as readonly string[]).includes(rule);
const isHoursRule = (rule: string): rule is HoursProblem => (HOURS_PROBLEMS as readonly string[]).includes(rule);
/** A rule of the subcontractor kinds (module 8). */
const isSubcontractRule = (rule: string): rule is SubcontractProblem => (SUBCONTRACT_PROBLEMS as readonly string[]).includes(rule);
/** A rule only a payment plan has. */
const isPlanRule = (rule: string): rule is (typeof PAYMENT_PLAN_PROBLEMS)[number] =>
  (PAYMENT_PLAN_PROBLEMS as readonly string[]).includes(rule);

/** What a failure says to the person; about a budget, a change order, a payment plan or a stade where `kind` is one. */
export function failureText(t: DesktopUi, failure: RecordsFailure, kind: RecordKind = KIND): string {
  const c = t.calculation;
  if (failure.code === "bad-record") {
    const fields = failure.problems
      .slice(0, 5)
      .map((p) => `${p.path} (${c.fieldProblem[p.problem as keyof DesktopUi["calculation"]["fieldProblem"]] ?? p.problem})`)
      .join(", ");
    const said =
      kind === "budget"
        ? t.budgets.failure["bad-record"]
        : kind === "change-order"
          ? t.changeOrderRecords.failure["bad-record"]
          : kind === "payment-plan"
            ? t.paymentPlans.failure["bad-record"]
            : kind === "stade"
              ? t.stade.failure["bad-record"]
              : kind === "timesheet"
                ? t.timesheets.failure["bad-record"]
                : kind === "crew"
                  ? t.fitters.failure["bad-record"]
                  : kind === "rates"
                    ? t.hourRates.failure["bad-record"]
                    : kind === "subcontract"
                      ? t.subcontracts.failure["bad-record"]
                      : kind === "subcontract-invoice"
                        ? t.subcontracts.failure["bad-invoice"]
                        : kind === "settings"
                          ? t.workflow.failure["bad-record"]
                          : kind === "quote"
                            ? t.quotes.failure["bad-record"]
                            : c.failure["bad-record"];
    return fill(said, { fields });
  }
  if (failure.code === "bad-basis") {
    const rule = failure.problem;
    if (isChangeOrderRule(rule)) return t.changeOrderRecords.rules[rule];
    if (rule === "stade-exists") return t.stade.rules[rule];
    if (rule === "settings-exist") return t.workflow.rules[rule];
    if (rule === "responsible-exists") return t.responsible.notKept;
    if (isQuoteRule(rule)) return t.quotes.rules[rule];
    if (isHoursRule(rule)) return t.timesheets.rules[rule];
    if (isSubcontractRule(rule)) return t.subcontracts.rules[rule];
    // A payment plan's rules in its own words: a budget's say "budget".
    if (kind === "payment-plan" || isPlanRule(rule)) return t.paymentPlans.rules[rule as PaymentPlanProblem] ?? c.failure.unexpected;
    return t.budgets.basis[rule];
  }
  if (failure.code === "not-found" && kind === "budget") return t.budgets.failure["not-found"];
  if (failure.code === "not-found" && kind === "change-order") return t.changeOrderRecords.failure["not-found"];
  if (failure.code === "not-found" && kind === "payment-plan") return t.paymentPlans.failure["not-found"];
  if (failure.code === "not-found" && kind === "stade") return t.stade.failure["not-found"];
  if (failure.code === "not-found" && kind === "timesheet") return t.timesheets.failure["not-found"];
  if (failure.code === "not-found" && (kind === "subcontract" || kind === "subcontract-invoice"))
    return t.subcontracts.failure["not-found"];
  // A subcontractor's invoice approved was decided, and is kept as it was.
  if (failure.code === "approved" && kind === "subcontract-invoice") return t.subcontracts.failure.approved;
  // A change order approved is one signed.
  if (failure.code === "approved" && kind === "change-order") return t.changeOrderRecords.failure.approved;
  return c.failure[failure.code];
}
