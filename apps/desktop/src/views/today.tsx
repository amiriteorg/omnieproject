import { type Dec, isCalendarMonths, parseDecimal, periodOf } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatMonth, type Lang } from "@omnie/localization";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Loaded } from "../app.tsx";
import { FreshButton } from "../components/fresh.tsx";
import { Answer, FIELD, LINK, PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { CountTile, LEAD } from "../components/record-tiles.tsx";
import { bringTo } from "../components/section-bar.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { tint } from "../components/tile.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { Icon, type IconName } from "../icons.tsx";
import type { addressOf } from "../lib/address.ts";
import { readBudgetsAlone } from "../lib/budget.ts";
import { usePhone } from "../lib/compact.ts";
import { currentMonth, headlineMoney } from "../lib/finances.ts";
import { glide } from "../lib/glide.ts";
import { type Handover, type HandoverRecords, handovers, isApproval } from "../lib/handovers.ts";
import type { Commitment } from "../lib/ipc.ts";
import { hoursOf, periodSpan, readOrgSettings } from "../lib/org-settings.ts";
import {
  cardInvoiced,
  invoiceKey,
  type KeptPlan,
  PAYMENT_PLAN_KIND,
  readPaymentPlans,
  type SoldCalculation,
  setMilestone,
  tidyPlan,
  waitingForPlan,
} from "../lib/payment-plan-record.ts";
import { localToday } from "../lib/phases.ts";
import { rateState } from "../lib/plan-rates.ts";
import { projectColours } from "../lib/project-colours.ts";
import { inStage, readSales, type Sale } from "../lib/quotes.ts";
import { mayApprove, mayWrite, type Records, type RecordsFailure, recordsHere } from "../lib/records.ts";
import { useRecordsNews } from "../lib/records-news.ts";
import { type KeptStade, knownInvoiced, readStades, stadeFlaws, stadeRows } from "../lib/stade-record.ts";
import { type Decision, type FirmRow, readSubcontracts, withMade } from "../lib/subcontracts.ts";
import { lateMonths, latePeriods, monthPeriod, readTeam } from "../lib/team-hours.ts";
import { perProject } from "../lib/tile-sums.ts";
import { byMonth, type OrderDue, ordersDue, type ToInvoice, toDecideNow, todaySays, toInvoiceNow } from "../lib/today.ts";
import { cn } from "../lib/utils.ts";
import { type Going, kr, onceAPress, TAKE_BACK, TakeBack, useApprovals } from "./approving.tsx";
import type { BudgetsTarget } from "./budgets.tsx";
import type { Committing } from "./commitments.tsx";
import type { PlansTarget } from "./payment-plans.tsx";
import { PlanBeside } from "./rate-track.tsx";
import { amount, failureText } from "./record-words.tsx";
import { dueText, flawText } from "./subcontracts.tsx";

// I dag: the first place in the morning (the owner, 2026-12-21: a premier, fast and functional tool for the small and
// medium-sized contractor). What needs the person now, from every module, and each thing done where it stands: an
// instalment whose date has come asks only for its invoice's number; a subcontractor's invoice is approved in one press;
// what has to be written or looked at has the way there. Only what the person's role may do. Everything has its few
// seconds of Fortryd, and nothing moves under the next press.

/** The ways from I dag to where a thing is written. */
export interface TodayWays {
  readonly toPaymentPlans: (target: PlansTarget | null) => void;
  readonly toBudgets: (target: BudgetsTarget | null) => void;
  readonly toStade: (project: string) => void;
  readonly toSubcontracts: (project: string) => void;
  /** To Timer, at the period with the day given. */
  readonly toHours: ((day: string) => void) | null;
  /** To a quote, by its calculation. */
  readonly toQuote: (calculation: string) => void;
  /** To Tilbud, for who has it. */
  readonly toQuotes: (() => void) | null;
  /** A project's address, from the app: imported here it would be a file more on the first screen. */
  readonly addressOf: typeof addressOf;
}

/** The three lists, by their headings' ids, in the page's order. */
type ListId = "today-invoice" | "today-decide" | "today-follow";

type LateHours = { readonly key: string; readonly from: string; readonly period: string; readonly month: boolean; readonly count: number };
type Read =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | {
      readonly state: "ready";
      readonly plans: readonly KeptPlan[];
      readonly sold: readonly SoldCalculation[];
      readonly firms: readonly FirmRow[];
      readonly stades: readonly KeptStade[];
      readonly late: readonly LateHours[];
      /** Quotes whose day to ask the customer again has come. */
      readonly quotes: readonly Sale[];
      /** What is handed on from one role to the next (lib/handovers.ts), but the plans, which are read again here. */
      readonly handed: Omit<HandoverRecords, "plans" | "sold">;
    };
/** An instalment marked invoiced here a moment ago. */
type Sent = { readonly number: string; readonly timer: number /** Past its Fortryd. */; readonly kept: boolean };

/** A thing to do: what it is, its amount, and its action, on one line where there is room. */
const ROW =
  "grid grid-cols-[minmax(0,1fr)_auto_var(--act,152px)] items-center gap-x-4 gap-y-2 border-border border-t px-5 py-3 motion-safe:transition-colors motion-safe:duration-200 @max-[500px]/work:grid-cols-[minmax(0,1fr)_auto]";
const ACTIONS = "relative flex min-h-8 items-center justify-end gap-2 @max-[500px]/work:col-span-2";
// A row done draws its amount away: what was done says it.
/** A row whose one way is to its place: all of it is the press, and the arrow stands beside the amount on a phone too. */
const OPENS = "relative grid-cols-[minmax(0,1fr)_auto_auto] hover:bg-hover @max-[500px]/work:grid-cols-[minmax(0,1fr)_auto_auto]";
const OPENS_BY = "static after:absolute after:inset-0 hover:bg-transparent";

/** A long list begins with its first few, those done just now among them; the rest are a press away. */
const FEW = 8;
function firstFew<T>(list: readonly T[], whole: boolean, done: (it: T) => boolean = () => false): readonly T[] {
  if (whole || list.length <= FEW + 2) return list;
  let waiting = 0;
  return list.filter((it) => done(it) || waiting++ < FEW);
}

export function TodayView({
  t,
  lang,
  loaded,
  orgId,
  waiting = false,
  role,
  ways,
  committing,
  counted,
  countOnly = false,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  /** The organization whose records are read; null in the demo. */
  orgId: string | null;
  /** Who is signed in isn't known yet: the records are asked for once it is. */
  waiting?: boolean;
  role: string | null;
  ways: TodayWays;
  /** What is ordered and not invoiced (Disponeret), kept on this computer. */
  committing: Committing;
  /** How many things wait, for the menu; it stands there until the page is next read. */
  counted?: (waiting: number) => void;
  /** Reads and counts, and draws nothing. */
  countOnly?: boolean;
}) {
  const y = t.today;
  const today = localToday();
  const projects = loaded.data?.projects;
  const [records, setRecords] = useState<Records | null>(null);
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [failed, setFailed] = useState<string | null>(null);
  const [heard, setHeard] = useState("");
  const [sent, setSent] = useState<ReadonlyMap<string, Sent>>(new Map());
  // Taken back, and its plan not read again yet: it stays in its place meanwhile, with what was typed.
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const mayInvoice = mayWrite(role, PAYMENT_PLAN_KIND);
  const mayQuote = mayWrite(role, "quote");
  const mayDecide = mayApprove(role, "subcontract-invoice");
  const mayBudget = mayWrite(role, "budget");
  const withHours = ways.toHours !== null && mayApprove(role, "timesheet");

  useEffect(() => {
    if (waiting) return;
    let live = true;
    void recordsHere(orgId).then((got) => {
      if (live) setRecords(got);
    });
    return () => {
      live = false;
    };
  }, [orgId, waiting]);

  const load = useCallback(async () => {
    if (!records) return;
    const day = localToday();
    const month = currentMonth(new Date());
    const hours = withHours ? hoursOf(await readOrgSettings(records)) : null;
    const months = hours === null || isCalendarMonths(hours.period);
    const [plans, firms, stades, sales, budgets, team] = await Promise.all([
      readPaymentPlans(records),
      readSubcontracts(records, day),
      readStades(records),
      mayQuote ? readSales(records, day) : null,
      mayBudget ? readBudgetsAlone(records) : null,
      hours ? readTeam(records, months ? monthPeriod(month) : periodOf(hours.period, day)) : null,
    ]);
    for (const part of [plans, firms, stades, sales, budgets, team])
      if (part?.state === "failed") return setRead({ state: "failed", failure: part.failure });
    if (plans.state === "failed" || firms.state === "failed" || stades.state === "failed") return;
    if (sales?.state === "failed" || budgets?.state === "failed" || team?.state === "failed") return;
    setRead({
      state: "ready",
      plans: plans.kept,
      sold: plans.sold,
      firms: firms.firms,
      stades: stades.kept,
      quotes: sales ? inStage(sales.sales, "sent").filter((s) => s.due) : [],
      handed: {
        sales: sales?.sales ?? [],
        budgets: budgets?.kept ?? [],
        calculations: budgets?.calculations ?? [],
        changeOrders: plans.changeOrders,
      },
      late:
        team && hours
          ? months
            ? lateMonths(team.drafts, month, day).map((l) => ({
                key: l.month,
                from: `${l.month}-01`,
                period: formatMonth(lang, l.month),
                month: true,
                count: l.names.length,
              }))
            : latePeriods(team, hours.period, hours.dueDays, team.period, day).map((l) => ({
                key: l.period.from,
                from: l.period.from,
                period: periodSpan(lang, l.period),
                month: false,
                count: l.names.length,
              }))
          : [],
    });
  }, [records, withHours, mayQuote, mayBudget, lang]);
  useEffect(() => {
    void load();
  }, [load]);
  useRecordsNews(load);

  const ready = read.state === "ready" ? read : null;
  /** The plans as last read, for a save made before the page has drawn the read after the one before it. */
  const newest = useRef<readonly KeptPlan[]>([]);
  if (ready) newest.current = ready.plans;
  const rereadPlans = useCallback(async () => {
    if (!records) return;
    const got = await readPaymentPlans(records);
    if (got.state !== "ready") return;
    newest.current = got.kept;
    setRead((r) => (r.state === "ready" ? { ...r, plans: got.kept, sold: got.sold } : r));
  }, [records]);

  const approvals = useApprovals({
    t,
    lang,
    records,
    reread: async () => {
      if (!records) return;
      const got = await readSubcontracts(records, localToday());
      if (got.state === "ready") glide(() => setRead((r) => (r.state === "ready" ? { ...r, firms: got.firms } : r)));
    },
    failed: setFailed,
  });

  // What was done last is what is heard, here or in an approval.
  useEffect(() => {
    if (approvals.heard) setHeard(approvals.heard);
  }, [approvals.heard]);

  const nameOf = useCallback(
    (number: string | null) => (number === null ? "–" : `${number} ${projects?.find((p) => p.number === number)?.name ?? ""}`.trim()),
    [projects],
  );
  const rateName = (x: ToInvoice) => x.milestone.name.trim() || t.paymentPlans.editor.columns.name;
  const colours = useMemo(() => projectColours((projects ?? []).map((p) => p.number)), [projects]);
  const invoicedOn = useCallback((number: string | null) => cardInvoiced(projects?.find((p) => p.number === number)), [projects]);
  const toInvoice = useMemo(
    () => (ready && mayInvoice ? toInvoiceNow(ready.plans, today, new Set([...sent.keys(), ...back]), invoicedOn) : []),
    [ready, mayInvoice, today, sent, back, invoicedOn],
  );
  // What was approved here keeps its place until the page is left, so the list never closes up under the next press.
  const toDecide = useMemo(
    () =>
      ready && mayDecide
        ? withMade(
            toDecideNow(ready.firms),
            [...approvals.going.values()].filter((g) => g.state === "frozen").map((g) => g.d),
          )
        : [],
    [ready, mayDecide, approvals.going],
  );
  const handed = useMemo(
    () => (ready ? handovers({ ...ready.handed, plans: ready.plans, sold: ready.sold }, role, projects ?? []) : []),
    [ready, role, projects],
  );
  const toSee = handed.filter(isApproval);
  // A job not among the projects yet is called what its quote or budget is.
  const jobOf = useCallback(
    (project: string | null, title: string) =>
      project === null ? title || "–" : projects?.some((p) => p.number === project) ? nameOf(project) : `${project} ${title}`.trim(),
    [projects, nameOf],
  );
  const follow = useMemo(() => {
    if (!ready) return [];
    const f = y.follow;
    const items: {
      key: string;
      icon: IconName;
      what: string;
      about: string;
      way: string;
      go: () => void;
      sum?: Dec;
      project?: string | null;
    }[] = [];
    // More than a couple sold with no budget are one thing to do, in Budgetter, not a list of them here.
    const unbudgeted = handed.filter((h) => h.kind === "make-budget");
    const together = unbudgeted.length > 2;
    if (together)
      items.push({
        key: "budgets",
        icon: "budget" as const,
        what: "",
        about: fill(f.budgets, { count: unbudgeted.length }),
        way: f.budgetsWay,
        go: () => ways.toBudgets(null),
      });
    for (const h of handed) {
      if (together && h.kind === "make-budget") continue;
      const it = handedRow(h);
      if (it) items.push(it);
    }
    if (mayWrite(role, "stade"))
      for (const kept of ready.stades) {
        const number = kept.head.project;
        if (number === null) continue;
        const project = projects?.find((p) => p.number === number);
        const rows = stadeRows(kept.stade, (month) => knownInvoiced(project, month));
        for (const flaw of stadeFlaws(kept.stade, rows, project, today))
          if (flaw.kind === "month-missing")
            items.push({
              key: `stade/${number}`,
              icon: "stade" as const,
              what: fill(f.stade, { month: formatMonth(lang, flaw.month) }),
              about: nameOf(number),
              project: number,
              way: f.stadeWay,
              go: () => ways.toStade(number),
            });
      }
    for (const s of ready.quotes)
      items.push({
        key: `quote/${s.head.id}`,
        icon: "quote" as const,
        what: f.quote,
        about: [s.head.title, s.customer].filter(Boolean).join(" · "),
        way: f.quoteWay,
        go: () => ways.toQuote(s.head.id),
      });
    for (const l of ready.late)
      items.push({
        key: `hours/${l.key}`,
        icon: "hours" as const,
        what: fill(l.month ? (l.count === 1 ? f.hoursOne : f.hours) : l.count === 1 ? f.hoursPersonOne : f.hoursPeople, {
          period: l.period,
          count: l.count,
        }),
        about: "",
        way: f.hoursWay,
        go: () => ways.toHours?.(l.from),
      });
    if (mayInvoice)
      for (const s of waitingForPlan(ready.sold, ready.plans)) {
        const number = s.head.project;
        if (number === null) continue;
        items.push({
          key: `plan/${s.head.id}`,
          icon: "paymentPlan" as const,
          what: f.plan,
          about: jobOf(number, s.head.title),
          project: number,
          ...(s.price && s.currency === "DKK" ? { sum: s.price } : {}),
          way: f.planWay,
          go: () => ways.toPaymentPlans({ kind: "make", project: number }),
        });
      }
    return items;
    function handedRow(h: Handover) {
      if (h.kind === "make-budget")
        return {
          key: `budget/${h.sold.id}`,
          icon: "budget" as const,
          what: f.budget,
          about: jobOf(h.sold.project, h.sold.title),
          project: h.sold.project,
          ...(h.price ? { sum: h.price } : {}),
          way: f.budgetWay,
          go: () => ways.toBudgets({ kind: "make", calculation: h.sold.id }),
        };
      if (h.kind === "orders-in-budget")
        return {
          key: `orders-in-budget/${h.project}`,
          icon: "budget" as const,
          what: ordersIn(h.orders, f.orderInBudget, f.ordersInBudget),
          about: nameOf(h.project),
          project: h.project,
          sum: h.cost,
          way: f.orderInWay,
          go: () => ways.toBudgets({ kind: "revise", project: h.project }),
        };
      if (h.kind === "orders-in-plan")
        return {
          key: `orders-in-plan/${h.plan.head.id}`,
          icon: "paymentPlan" as const,
          what: ordersIn(h.orders, f.orderInPlan, f.ordersInPlan),
          about: nameOf(h.plan.head.project),
          project: h.plan.head.project,
          sum: h.price,
          way: f.orderInWay,
          go: () => ways.toPaymentPlans({ kind: "plan", id: h.plan.head.id }),
        };
      return null;
    }
  }, [ready, handed, y, role, projects, today, lang, nameOf, jobOf, ways, mayInvoice]);

  // ── An order whose invoice is booked by now ──
  const [settled, setSettled] = useState<ReadonlyMap<string, OrderDue & { readonly at: number; readonly kept: boolean }>>(new Map());
  const orders = useMemo(() => {
    // Taken out by who may.
    const open = (committing.may ? ordersDue(projects ?? [], new Date()) : []).filter((o) => !settled.has(o.order.id));
    return [...open, ...settled.values()].sort(byMonth);
  }, [projects, settled, committing.may]);
  const openOrders = orders.filter((o) => !settled.has(o.order.id));
  const commitments = useRef(committing);
  commitments.current = committing;
  // One at a time, each from the list as the one before left it.
  const orderLine = useRef<Promise<unknown>>(Promise.resolve());
  const keepOrders = (o: OrderDue, next: (list: readonly Commitment[]) => readonly Commitment[]) => {
    orderLine.current = orderLine.current.then(async () => {
      const store = commitments.current;
      const wrong = await store.save(o.project.key, next(store.projects[o.project.key] ?? []));
      if (wrong === null) return;
      setFailed(errorText(t, wrong));
      setSettled((all) => new Map([...all].filter(([id]) => id !== o.order.id)));
    });
  };
  const orderWords = (o: OrderDue) => ({ description: o.order.description, project: nameOf(o.project.number) });
  const settle = (o: OrderDue) => {
    setFailed(null);
    const { id } = o.order;
    const at = (committing.projects[o.project.key] ?? []).findIndex((c) => c.id === id);
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setSettled((all) => {
        const was = all.get(id);
        return was ? new Map(all).set(id, { ...was, kept: true }) : all;
      });
    }, TAKE_BACK);
    timers.current.add(timer);
    setSettled((all) => new Map(all).set(id, { ...o, at, kept: false }));
    setHeard(fill(y.follow.orderHeard, orderWords(o)));
    keepOrders(o, (list) => list.filter((c) => c.id !== id));
  };
  const unsettle = (o: OrderDue) => {
    const was = settled.get(o.order.id);
    if (!was) return;
    keepOrders(o, (list) => (list.some((c) => c.id === o.order.id) ? list : [...list.slice(0, was.at), o.order, ...list.slice(was.at)]));
    // In its place until it is there again.
    orderLine.current = orderLine.current.then(() => setSettled((all) => new Map([...all].filter(([id]) => id !== o.order.id))));
    setHeard(fill(y.follow.orderBack, orderWords(o)));
    setLanding({ key: `order/${o.order.id}`, still: true });
  };

  // ── Marking an instalment invoiced ──
  // One at a time, each from the plan as the one before left it: two instalments of one plan pressed in a row both keep.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const keepInvoice = (x: ToInvoice, number: string | null): Promise<string | null> => {
    const next = line.current.then(async () => {
      const plan = newest.current.find((k) => k.head.id === x.plan.head.id);
      if (!records || !plan) return null;
      const got = await records.save(PAYMENT_PLAN_KIND, plan.head.id, plan.head.version, {
        title: plan.head.title,
        project: plan.head.project,
        body: tidyPlan(setMilestone(plan.plan, x.milestone.id, { invoice: number })),
        note: null,
      });
      await rereadPlans();
      return got.ok ? null : failureText(t, got.failure, PAYMENT_PLAN_KIND);
    });
    line.current = next.catch(() => undefined);
    return next;
  };
  /** The other project whose plan already has this invoice number: one invoice is one customer's. */
  const usedBy = (x: ToInvoice, number: string): string | null => {
    const key = invoiceKey(number) ?? number;
    const other = newest.current.find(
      (k) =>
        k.head.project !== x.plan.head.project &&
        k.plan.milestones.some((m) => m.invoice !== null && (invoiceKey(m.invoice) ?? m.invoice) === key),
    );
    return other ? nameOf(other.head.project) : null;
  };
  const drop = (key: string) => (all: ReadonlyMap<string, Sent>) => new Map([...all].filter(([k]) => k !== key));
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running) clearTimeout(timer);
    };
  }, []);
  const markSent = (x: ToInvoice, number: string) => {
    setFailed(null);
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setSent((all) => (all.has(x.key) ? new Map(all).set(x.key, { number, timer, kept: true }) : all));
    }, TAKE_BACK);
    timers.current.add(timer);
    setSent((all) => new Map(all).set(x.key, { number, timer, kept: false }));
    const words = { name: rateName(x), project: nameOf(x.plan.head.project), number };
    setHeard(fill(y.invoice.heard, words));
    void keepInvoice(x, number).then((wrong) => {
      if (wrong === null) return;
      clearTimeout(timer);
      setSent(drop(x.key));
      setFailed(wrong);
    });
    landAfterNumber(x.key);
  };
  const unsend = (x: ToInvoice) => {
    const was = sent.get(x.key);
    if (!was) return;
    clearTimeout(was.timer);
    setBack((all) => new Set(all).add(x.key));
    setSent(drop(x.key));
    setHeard(fill(y.invoice.undone, { name: rateName(x), project: nameOf(x.plan.head.project) }));
    void keepInvoice(x, null).then((wrong) => {
      setBack((all) => new Set([...all].filter((k) => k !== x.key)));
      if (wrong !== null) setFailed(wrong);
    });
    setLanding({ key: x.key, still: true });
  };

  // ── Where the keyboard goes on to: the next thing still to do, in the page's order; after a tap the page stays still ──
  /** The lists shown whole; a long one begins with its first few. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const [landing, setLanding] = useState<{ readonly key: string; readonly still: boolean } | null>(null);
  const land = (from: string, byKeys: boolean) => {
    const keys = [...document.querySelectorAll<HTMLElement>(".today [data-task]")]
      .filter((e) => e.dataset.done === undefined || e.dataset.task === from)
      .map((e) => e.dataset.task ?? "");
    const at = keys.indexOf(from);
    setLanding({ key: keys[at + 1] ?? keys[at - 1] ?? from, still: !byKeys });
  };
  /** After an invoice's number: to the next number to write, else to the heading of what comes after, never onto a button
   * that approves: Enter twice after a number approved an invoice nobody had looked at (the review of 2026-12-22). */
  const landAfterNumber = (from: string) => {
    const fields = [...document.querySelectorAll<HTMLElement>(".today-invoice [data-task]:not([data-done])")].map(
      (e) => e.dataset.task ?? "",
    );
    const next = fields[fields.indexOf(from) + 1] ?? fields.find((key) => key !== from);
    if (next) return setLanding({ key: next, still: false });
    // On a phone only its own list is there, and its heading.
    const heading = ["today-decide", "today-follow", "today-invoice"].map((id) => document.getElementById(id)).find((h) => h !== null);
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (landing === null) return;
    setLanding(null);
    document
      .querySelector<HTMLElement>(`.today [data-task="${CSS.escape(landing.key)}"] :is(input, button):not(:disabled)`)
      ?.focus({ preventScroll: landing.still });
  }, [landing]);

  // Of those e-conomic hasn't invoiced: the others lack their number alone.
  const now = toInvoice.filter((x) => x.days <= 0 && !x.booked && !sent.has(x.key));
  const inKroner = now.filter((x) => x.plan.plan.currency === "DKK");
  const due = inKroner.reduce<Dec>((a, x) => a.plus(x.amount), parseDecimal("0"));
  const decideNow = toDecide.filter((d) => !approvals.going.has(d.bill.head.id));
  const says = todaySays(t, lang, {
    due,
    dueCount: now.length,
    next: toInvoice.find((x) => x.days > 0 && !x.booked && !sent.has(x.key))?.milestone.due ?? null,
    decide: decideNow.length,
    approve: toSee.length,
    follow: follow.length + openOrders.length,
  });
  // Those with nothing to look at first are approved together; one with something found is only ever approved on its own row.
  const decideFew = firstFew(toDecide, whole.has("today-decide"), (d) => approvals.going.has(d.bill.head.id));
  // Only those on the page: none is approved unseen.
  const clean = decideNow.filter(
    (d) =>
      decideFew.includes(d) &&
      d.flaws.every((f) => flawText(t.subcontracts, lang, f) === null) &&
      d.figures.may !== null &&
      !d.figures.may.isZero(),
  );
  const waitingNow = ready === null ? null : now.length + toSee.length + decideNow.length + follow.length + openOrders.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: told when the count changes, whoever listens.
  useEffect(() => {
    if (waitingNow !== null) counted?.(waitingNow);
  }, [waitingNow]);
  // On a phone one list at a time, under its tile, which is on ink: the first that has something, until another is pressed.
  // What is done keeps its line, so a list never empties, and is never swapped for another, under the thumb.
  // On a phone one list at a time; a tablet held upright shows them all: what waits to be approved was behind a press there,
  // over an empty half page.
  const compact = usePhone();
  const [chosen, setChosen] = useState<ListId | null>(null);
  const has: Readonly<Record<ListId, boolean>> = {
    "today-invoice": toInvoice.length > 0,
    "today-decide": toSee.length + toDecide.length > 0,
    "today-follow": follow.length + orders.length > 0,
  };
  const open = chosen !== null && has[chosen] ? chosen : (["today-invoice", "today-decide", "today-follow"] as const).find((id) => has[id]);
  const shows = (id: ListId) => has[id] && (!compact || open === id);
  // What is to be invoiced now is all of one plan.
  const one = now[0] && now.every((x) => x.plan === now[0]?.plan) ? now[0] : null;
  const tile = (id: ListId) =>
    compact
      ? { dark: open === id, pressed: open === id, go: () => setChosen(id) }
      : { dark: id === "today-invoice" && now.length > 0, go: () => bringTo(document.getElementById(id), "start") };
  // Its tile says its name on a phone; the heading is there for a screen reader.
  const head = compact ? "sr-only" : "";
  if (countOnly) return null;
  // The small tiles fill what the large one leaves, so no half of the row stands empty.
  const beside = cn(
    "today-tile",
    has["today-decide"] !== has["today-follow"]
      ? toInvoice.length > 0
        ? "col-span-2"
        : "col-span-full"
      : toInvoice.length === 0 && "@min-[860px]/work:col-span-2",
  );
  const empty = ready !== null && toInvoice.length + toSee.length + toDecide.length + follow.length + orders.length === 0;

  const dayName = new Intl.DateTimeFormat(lang === "da" ? "da-DK" : "en-GB", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${today}T00:00:00Z`),
  );
  const invoiceFew = firstFew(toInvoice, whole.has("today-invoice"), (x) => sent.has(x.key));
  const followFew = firstFew(follow, whole.has("today-follow"));
  const ordersFew = firstFew(orders, whole.has("today-follow"), (o) => settled.has(o.order.id));
  return (
    <div className={cn(PAGE_BODY, "today")}>
      <PageHead
        title={t.app.today}
        summary={`${dayName.charAt(0).toUpperCase()}${dayName.slice(1)} ${formatDate(lang, today)}`}
        actions={<FreshButton t={t} lang={lang} also={load} />}
      />
      <p className="today-heard sr-only" role="status">
        {heard}
      </p>
      {read.state === "failed" ? (
        <p className="banner critical" role="alert">
          {failureText(t, read.failure)}{" "}
          <button type="button" className={LINK} onClick={() => void load()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : !ready ? (
        <Reading>{y.reading}</Reading>
      ) : (
        <div className="grid gap-4">
          {/* The same in a sentence, told to a screen reader as it changes: the tiles say it to the eye. */}
          <Answer live flush className="today-says sr-only">
            {says}
          </Answer>
          {empty ? null : (
            <div className={cn("tiles today-tiles", LEAD)}>
              {toInvoice.length > 0 ? (
                <CountTile
                  name={y.invoice.title}
                  icon="paymentPlan"
                  tone={now.some((x) => x.days < 0) ? "bad" : "out"}
                  {...tile("today-invoice")}
                  // What is due by project; with nothing due, what comes.
                  parts={perProject(
                    (now.length > 0 ? now : toInvoice.filter((x) => !sent.has(x.key)))
                      .filter((x) => x.plan.plan.currency === "DKK")
                      .map((x) => [x.plan.head.project ?? "", Number(x.amount)] as const),
                  ).map(([n, size]) => ({ colour: colours.get(n), size, name: projects?.find((x) => x.number === n)?.name }))}
                  // One plan's: the plan itself, with what is due in it.
                  beside={
                    one ? (
                      <PlanBeside
                        of={one.milestone.id}
                        says={formatDate(lang, one.milestone.due).replace(/\s?\d{4}$/, "")}
                        parts={one.plan.plan.milestones.map((m) => ({ key: m.id, amount: m.amount, state: rateState(m, today) }))}
                      />
                    ) : undefined
                  }
                  className="today-tile col-span-2"
                >
                  {now.length > 0 && !due.isZero() ? headlineMoney(lang, due) : String(toInvoice.length - sent.size)}
                </CountTile>
              ) : null}
              {has["today-decide"] ? (
                <CountTile
                  name={y.decide.title}
                  icon="check"
                  tone="out"
                  className={beside}
                  {...tile("today-decide")}
                  marks={[...toSee.map(projectOf), ...decideNow.map((d) => d.row.firm.head.project)].map((n) => colours.get(n ?? ""))}
                >
                  {String(toSee.length + decideNow.length)}
                </CountTile>
              ) : null}
              {has["today-follow"] ? (
                <CountTile className={beside} name={y.follow.title} icon="attention" tone="warn" {...tile("today-follow")}>
                  {String(follow.length + openOrders.length)}
                </CountTile>
              ) : null}
            </div>
          )}
          {failed ? (
            <p className="banner critical m-0" role="alert">
              {failed}
            </p>
          ) : null}
          {empty ? (
            <Panel className="grid justify-items-center gap-2 px-5 py-12 text-center">
              <Icon name="onTrack" size={28} className="text-good" />
              <p className="m-0 text-body text-ink-2">{y.calm}</p>
              {ways.toQuotes && mayQuote ? (
                // Nothing waits: who sells goes on to what they came for.
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={ways.toQuotes}>
                  <Icon name="quote" size={15} />
                  {t.app.quotes}
                </Button>
              ) : null}
            </Panel>
          ) : null}
          {/* On a wide window what to approve, the longest, has a column of its own, under its tile; read and tabbed in the
              order it is drawn on a phone. */}
          <div className="today-lists grid gap-4 empty:hidden @min-[1000px]/work:grid-cols-2 @min-[1000px]/work:grid-rows-[auto_1fr] @min-[1000px]/work:items-start">
            {shows("today-invoice") ? (
              <Panel aria-labelledby="today-invoice" className="today-invoice @container/work overflow-clip">
                <PanelHead
                  id="today-invoice"
                  title={y.invoice.title}
                  info={compact ? undefined : <p className="m-0">{y.invoice.info}</p>}
                  className={head}
                />
                <ul className={cn("m-0 list-none p-0", compact ? "[&>li:first-child]:border-t-0" : "mt-3")}>
                  {invoiceFew.map((x) => (
                    <InvoiceRow
                      key={x.key}
                      t={t}
                      lang={lang}
                      x={x}
                      name={rateName(x)}
                      project={nameOf(x.plan.head.project)}
                      colour={colours.get(x.plan.head.project ?? "")}
                      sent={sent.get(x.key) ?? null}
                      mark={(number) => markSent(x, number)}
                      usedBy={(number) => usedBy(x, number)}
                      undo={() => unsend(x)}
                      open={() => ways.toPaymentPlans({ kind: "plan", id: x.plan.head.id })}
                    />
                  ))}
                </ul>
                <ShowAll
                  t={t}
                  hidden={invoiceFew.length < toInvoice.length}
                  count={toInvoice.length}
                  show={() => setWhole(new Set([...whole, "today-invoice"]))}
                />
              </Panel>
            ) : null}
            {shows("today-decide") ? (
              <Panel
                aria-labelledby="today-decide"
                className={cn(
                  "today-decide @container/work overflow-clip",
                  toInvoice.length > 0 && "@min-[1000px]/work:col-start-2 @min-[1000px]/work:row-span-2 @min-[1000px]/work:row-start-1",
                )}
              >
                <PanelHead
                  id="today-decide"
                  title={y.decide.title}
                  info={compact || toDecide.length === 0 ? undefined : <p className="m-0">{y.decide.info}</p>}
                  className={cn(head, "min-h-12")}
                  actions={
                    clean.length > 1 && !compact ? (
                      <Button
                        size="sm"
                        variant="row"
                        title={y.decide.allTitle}
                        onKeyDown={onceAPress}
                        onClick={(e) => {
                          setFailed(null);
                          const first = clean[0]?.bill.head.id;
                          for (const d of clean) approvals.approve(d);
                          if (first) land(first, e.detail === 0);
                        }}
                      >
                        <Icon name="check" />
                        {fill(y.decide.all, { count: clean.length })}
                      </Button>
                    ) : undefined
                  }
                />
                <ul className={cn("m-0 list-none p-0", compact ? "[&>li:first-child]:border-t-0" : "mt-3")}>
                  {toSee.map((h) => {
                    const { head } = h.kind === "approve-quote" ? h.sale : h.budget;
                    const project = jobOf(projectOf(h), h.kind === "approve-quote" ? head.title : h.title);
                    const what =
                      h.kind === "approve-quote"
                        ? y.decide.quote
                        : h.budget.budget.stage === "revision"
                          ? y.decide.revision
                          : y.decide.budget;
                    const sum = h.kind === "approve-quote" ? h.sale.value : h.budget.figures.cost;
                    return (
                      <li key={head.id} data-task={`approve/${head.id}`} className={ROW}>
                        <Said
                          icon={h.kind === "approve-quote" ? "quote" : "budget"}
                          colour={colours.get(projectOf(h) ?? "")}
                          title={project}
                          sub={[what, h.kind === "approve-quote" ? h.sale.customer : null].filter(Boolean).join(" · ")}
                        />
                        <Sum lang={lang} of={sum} />
                        <div className={ACTIONS}>
                          <Button
                            size="sm"
                            variant="row"
                            aria-label={fill(y.decide.seeLabel, { what, project })}
                            onClick={() =>
                              h.kind === "approve-quote" ? ways.toQuote(head.id) : ways.toBudgets({ kind: "budget", id: head.id })
                            }
                          >
                            {y.decide.see}
                            <Icon name="forward" size={14} />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                  {decideFew.map((d) => (
                    <DecideRow
                      key={d.bill.head.id}
                      t={t}
                      lang={lang}
                      d={d}
                      today={today}
                      project={nameOf(d.row.firm.head.project)}
                      colour={colours.get(d.row.firm.head.project ?? "")}
                      going={approvals.going.get(d.bill.head.id) ?? null}
                      approve={(byKeys) => {
                        if (!approvals.approve(d)) return;
                        setFailed(null);
                        land(d.bill.head.id, byKeys);
                      }}
                      takeBack={() => {
                        if (approvals.takeBack(d)) setLanding({ key: d.bill.head.id, still: true });
                      }}
                      open={() => {
                        if (d.row.firm.head.project) ways.toSubcontracts(d.row.firm.head.project);
                      }}
                    />
                  ))}
                </ul>
                <ShowAll
                  t={t}
                  hidden={decideFew.length < toDecide.length}
                  count={toDecide.length}
                  show={() => setWhole(new Set([...whole, "today-decide"]))}
                />
              </Panel>
            ) : null}
            {shows("today-follow") ? (
              <Panel
                aria-labelledby="today-follow"
                className={cn(
                  "today-follow @container/work overflow-clip",
                  toInvoice.length > 0 && has["today-decide"] && "@min-[1000px]/work:col-start-1",
                )}
              >
                <PanelHead id="today-follow" title={y.follow.title} className={head} />
                <ul className={cn("m-0 list-none p-0", compact ? "[&>li:first-child]:border-t-0" : "mt-3")}>
                  {followFew.map((f) => (
                    <li key={f.key} data-task={f.key} className={cn(ROW, OPENS)}>
                      <Said icon={f.icon} colour={colours.get(f.project ?? "")} title={f.about || f.what} sub={f.about ? f.what : null} />
                      <Sum lang={lang} of={f.sum ?? null} />
                      <div className={cn(ACTIONS, "static @max-[500px]/work:col-span-1")}>
                        <QuietButton className={OPENS_BY} title={f.way} onClick={f.go}>
                          <span className="@max-[700px]/work:sr-only">{f.way}</span>
                          <Icon name="forward" size={14} />
                        </QuietButton>
                      </div>
                    </li>
                  ))}
                  {ordersFew.map((o) => (
                    <OrderRow
                      key={o.order.id}
                      t={t}
                      lang={lang}
                      o={o}
                      project={nameOf(o.project.number)}
                      colour={colours.get(o.project.number)}
                      href={ways.addressOf("projects", o.project.number, "costs")}
                      settled={settled.get(o.order.id) ?? null}
                      settle={(byKeys) => {
                        settle(o);
                        land(`order/${o.order.id}`, byKeys);
                      }}
                      undo={() => unsettle(o)}
                    />
                  ))}
                </ul>
                <ShowAll
                  t={t}
                  hidden={followFew.length + ordersFew.length < follow.length + orders.length}
                  count={follow.length + orders.length}
                  show={() => setWhole(new Set([...whole, "today-follow"]))}
                />
              </Panel>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** The rest of a long list, under its first few. */
function ShowAll({ t, hidden, count, show }: { t: DesktopUi; hidden: boolean; count: number; show: () => void }) {
  return hidden ? (
    <button
      type="button"
      onClick={show}
      className="today-all flex min-h-[44px] w-full cursor-pointer items-center border-0 border-border border-t border-solid bg-transparent px-5 text-left font-medium text-body text-ink-2 hover:bg-hover hover:text-ink"
    >
      {fill(t.today.showAll, { count })}
    </button>
  ) : null;
}

/** Signed change orders waiting to be taken in: the one by its number, several by how many. */
const ordersIn = (orders: Extract<Handover, { kind: "orders-in-budget" }>["orders"], one: string, more: string): string =>
  orders[0] && orders.length === 1 ? fill(one, { number: orders[0].order.number }) : fill(more, { count: orders.length });

const projectOf = (h: Extract<Handover, { kind: "approve-quote" | "approve-budget" }>): string | null =>
  h.kind === "approve-quote" ? h.sale.head.project : h.budget.head.project;

/** What a row is worth, in its own column; nothing where it has no amount. */
function Sum({ lang, of }: { lang: Lang; of: Dec | string | null }) {
  if (of === null) return <span />;
  return (
    <span className="whitespace-nowrap text-right font-semibold text-lead tabular-nums">
      {amount(lang, typeof of === "string" ? parseDecimal(of) : of)}
    </span>
  );
}

/** What a row is about: a picture of the kind of thing in its project's own colour, whose job it is, and what is wanted. */
function Said({ icon, title, sub, colour }: { icon: IconName; title: ReactNode; sub: ReactNode; colour?: number | undefined }) {
  return (
    <div className="tiles grid min-w-0 grid-cols-[34px_minmax(0,1fr)] items-center gap-3" style={tint(colour)}>
      <span
        aria-hidden="true"
        data-of={colour === undefined ? undefined : ""}
        className="grid size-[34px] place-items-center rounded-[12px] bg-surface-2 text-ink-2 data-[of]:bg-[color-mix(in_srgb,var(--tint)_14%,var(--surface))] data-[of]:text-[var(--tint)]"
      >
        <Icon name={icon} size={17} />
      </span>
      <div className="grid min-w-0 gap-0.5">
        <span className="min-w-0 font-medium text-body text-ink">{title}</span>
        {sub ? <span className="text-body text-ink-3 tabular-nums">{sub}</span> : null}
      </div>
    </div>
  );
}

/** An instalment to invoice: it asks for the invoice's number, and nothing else. */
function InvoiceRow({
  t,
  lang,
  x,
  name,
  project,
  colour,
  sent,
  mark,
  usedBy,
  undo,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  x: ToInvoice;
  name: string;
  project: string;
  colour: number | undefined;
  sent: Sent | null;
  mark: (number: string) => void;
  /** The other project an invoice number is already on, or null. */
  usedBy: (number: string) => string | null;
  undo: () => void;
  open: () => void;
}) {
  const i = t.today.invoice;
  const [number, setNumber] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const when =
    x.days < -1
      ? fill(i.late, { days: -x.days })
      : x.days === -1
        ? i.lateOne
        : x.days === 0
          ? i.today
          : x.days === 1
            ? i.tomorrow
            : fill(i.soon, { days: x.days });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (number.trim() === "") {
      setProblem(i.needed);
      field.current?.focus();
      return;
    }
    const other = usedBy(number.trim());
    if (other !== null) {
      setProblem(fill(i.used, { number: number.trim(), project: other }));
      field.current?.focus();
      return;
    }
    mark(number.trim());
  };
  const problemId = `needed-${x.key}`;
  return (
    <li
      data-glide={x.key}
      data-task={x.key}
      data-done={sent ? "" : undefined}
      className={cn(ROW, "[--act:232px] pointer-coarse:[--act:252px]", sent && "bg-good-soft")}
    >
      <Said
        icon="paymentPlan"
        colour={colour}
        title={
          <button
            type="button"
            className="row-link cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline"
            onClick={open}
          >
            {project}
          </button>
        }
        sub={
          <span className="flex min-w-0 flex-wrap gap-x-2.5">
            <span title={name} className="line-clamp-2 max-w-full">
              {name}
            </span>{" "}
            {x.booked && !sent ? (
              <StateChip tone="good" icon="check" className="mt-0.5">
                {i.booked}
              </StateChip>
            ) : x.days <= 1 ? (
              <StateChip tone={x.days < 0 ? "bad" : "warn"} icon="attention" className="mt-0.5">
                {when}
              </StateChip>
            ) : (
              <span>{when}</span>
            )}
          </span>
        }
      />
      <span className="whitespace-nowrap text-right font-semibold text-lead tabular-nums in-data-[done]:invisible">
        {amount(lang, x.amount)}
        {x.plan.plan.currency === "DKK" ? null : ` ${x.plan.plan.currency}`}
      </span>
      <div className={ACTIONS}>
        <form onSubmit={submit} className={cn("flex flex-wrap items-center justify-end gap-2", sent && "invisible")}>
          <input
            ref={field}
            className={cn(FIELD, "h-8 w-[104px] tabular-nums pointer-coarse:w-[124px]")}
            placeholder={i.number}
            aria-label={fill(i.numberLabel, { name, project })}
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem ? problemId : undefined}
            autoComplete="off"
            maxLength={40}
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
              setProblem(null);
            }}
          />
          <Button type="submit" size="sm" variant="row" aria-label={fill(i.doneLabel, { name, project })}>
            <Icon name="check" />
            {i.done}
          </Button>
          {problem ? (
            <span id={problemId} role="alert" className="basis-full text-right text-note text-bad">
              {problem}
            </span>
          ) : null}
        </form>
        {sent ? (
          <TakeBack
            className="absolute top-0 right-0"
            did={fill(i.did, { number: sent.number })}
            undo={t.subcontracts.said.undo}
            label={fill(i.undoLabel, { name, project })}
            done={sent.kept}
            onUndo={undo}
          />
        ) : null}
      </div>
    </li>
  );
}

/** An order whose invoice should be booked by now: taken out in one press, or looked at where the project's orders are. */
function OrderRow({
  t,
  lang,
  o,
  project,
  colour,
  href,
  settled,
  settle,
  undo,
}: {
  t: DesktopUi;
  lang: Lang;
  o: OrderDue;
  project: string;
  colour: number | undefined;
  /** Where the project's orders are. */
  href: string;
  settled: { readonly kept: boolean } | null;
  settle: (byKeys: boolean) => void;
  undo: () => void;
}) {
  const f = t.today.follow;
  const { description, month } = o.order;
  return (
    <li data-task={`order/${o.order.id}`} data-done={settled ? "" : undefined} className={cn(ROW, settled && "bg-good-soft")}>
      <Said
        icon="noBudgetark"
        colour={colour}
        title={
          // Its address, so Back comes here again.
          <a className="row-link text-ink decoration-[var(--line-strong)] underline-offset-[3px] hover:underline" href={href}>
            {project}
          </a>
        }
        sub={
          <span className="flex min-w-0 flex-wrap gap-x-2.5">
            <span title={description} className="line-clamp-2 max-w-full">
              {description}
            </span>{" "}
            <StateChip tone="warn" icon="attention" className="mt-0.5">
              {fill(f.order, { month: formatMonth(lang, month) })}
            </StateChip>
          </span>
        }
      />
      <span className="whitespace-nowrap text-right font-semibold text-lead tabular-nums in-data-[done]:invisible">
        {amount(lang, parseDecimal(o.order.amount))}
      </span>
      <div className={ACTIONS}>
        <Button
          type="button"
          size="sm"
          variant="row"
          className={cn(settled && "invisible")}
          title={f.orderTitle}
          aria-label={fill(f.orderLabel, { description, project })}
          onKeyDown={onceAPress}
          onClick={(e) => settle(e.detail === 0)}
        >
          <Icon name="check" />
          {f.orderDone}
        </Button>
        {settled ? (
          <TakeBack
            className="absolute top-0 right-0"
            did={f.orderDid}
            undo={t.subcontracts.said.undo}
            label={fill(f.orderUndo, { description })}
            done={settled.kept}
            onUndo={undo}
          />
        ) : null}
      </div>
    </li>
  );
}

/** A subcontractor's invoice to decide: approved for what the work justifies in one press, or looked at in its place. */
function DecideRow({
  t,
  lang,
  d,
  today,
  project,
  colour,
  going,
  approve,
  takeBack,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  d: Decision;
  today: string;
  project: string;
  colour: number | undefined;
  going: Going | null;
  approve: (byKeys: boolean) => void;
  takeBack: () => void;
  open: () => void;
}) {
  const u = t.subcontracts;
  const c = t.today.decide;
  const { bill, figures, row } = d;
  const labels = { number: bill.body.number, firm: row.firm.body.name };
  const due = bill.body.due ? dueText(u, lang, bill.body.due, today) : null;
  // Over what the work can bear is why the firm claims ahead of it: one of them is said.
  const beyond = d.flaws.some((f) => f.kind === "beyond-work");
  const found = d.flaws
    .filter((f) => !(beyond && f.kind === "claimed-ahead"))
    .map((f) => flawText(u, lang, f))
    .filter((x): x is string => x !== null);
  const may = figures.may;
  // Nothing can be approved here: the row is the way to it.
  const look = !going && (may === null || may.isZero());
  const part = may !== null && !may.eq(parseDecimal(bill.body.amount));
  return (
    <li
      data-glide={bill.head.id}
      data-task={bill.head.id}
      data-done={going ? "" : undefined}
      className={cn(ROW, look && OPENS, going && "bg-good-soft")}
    >
      <Said
        icon="subcontract"
        colour={colour}
        title={
          <span title={`${row.firm.body.name} · ${project}`} className="block break-words [text-wrap:pretty]">
            {row.firm.body.name} {/* On a phone its number is on the line under, and its colour on the picture. */}
            <span className="font-normal text-ink-3 @max-[700px]/work:sr-only">· {project}</span>
          </span>
        }
        sub={
          <>
            <span className="flex flex-wrap gap-x-2.5">
              <span>
                <span aria-hidden="true" className="@min-[700px]/work:hidden">
                  {project.split(" ", 1)} ·{" "}
                </span>
                {bill.body.number}
              </span>{" "}
              {due ? (
                due.tone === null ? (
                  <span>{due.text}</span>
                ) : (
                  <StateChip tone={due.tone} icon="attention">
                    {due.text}
                  </StateChip>
                )
              ) : null}
            </span>
            {found.map((text) => (
              <span key={text} title={text} className="mt-0.5 flex min-w-0 items-start gap-1.5 text-warn">
                <Icon name="attention" size={13} className="mt-[3px] shrink-0" />
                {/* Whole, always: it is why not to press the button beside it. */}
                <span className="min-w-0">{text}</span>
              </span>
            ))}
          </>
        }
      />
      <span className="grid justify-items-end whitespace-nowrap tabular-nums in-data-[done]:invisible">
        <span className="font-semibold text-lead">
          {amount(lang, may !== null && !may.isZero() ? may : parseDecimal(bill.body.amount))}
        </span>
        {part ? <span className="text-note text-ink-3">{fill(c.of, { amount: amount(lang, parseDecimal(bill.body.amount)) })}</span> : null}
      </span>
      <div className={cn(ACTIONS, look && "static @max-[500px]/work:col-span-1")}>
        <div className={cn("flex items-center justify-end gap-2", going && "invisible")}>
          {!look && may !== null && !may.isZero() ? (
            <>
              <Button
                size="sm"
                variant="row"
                aria-label={fill(u.approveLabel, { ...labels, amount: kr(lang, may), plain: amount(lang, may) })}
                onKeyDown={onceAPress}
                onClick={(e) => approve(e.detail === 0)}
              >
                <Icon name="check" />
                {/* For how much is the amount beside it. */}
                {u.approveDialog.confirm}
              </Button>
              <QuietButton
                className="px-1.5"
                aria-label={fill(c.more, labels)}
                title={fill(c.more, labels)}
                // The second click of a double-click on Fortryd, which was here a moment ago, goes nowhere.
                onClick={(e) => (e.detail > 1 ? undefined : open())}
              >
                <Icon name="forward" size={14} />
              </QuietButton>
            </>
          ) : (
            <QuietButton className={OPENS_BY} aria-label={fill(c.lookLabel, labels)} title={c.look} onClick={open}>
              <span className="@max-[700px]/work:sr-only">{c.look}</span>
              <Icon name="forward" size={14} />
            </QuietButton>
          )}
        </div>
        {going ? (
          <TakeBack
            className="absolute top-0 right-0"
            did={fill(u.approvedNow, { amount: amount(lang, going.given) })}
            undo={u.said.undo}
            label={fill(u.approvedUndo, labels)}
            busy={going.state === "freezing" ? u.freezing : null}
            done={going.state === "frozen"}
            onUndo={takeBack}
          />
        ) : null}
      </div>
    </li>
  );
}
