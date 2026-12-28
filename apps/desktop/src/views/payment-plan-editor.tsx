import {
  type Dec,
  PAYMENT_PLAN_LIMITS,
  type PaymentPlanContract,
  type ProjectPaymentPlan,
  parseDecimal,
  paymentPlanFigures,
  percentOf,
  shareOf,
} from "@omnie/finance";
import { type DesktopUi, fill, formatAgo, formatDate, formatDateShort, type Lang } from "@omnie/localization";
import { type ComponentProps, type FormEvent, Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MoreMenu } from "../components/more-menu.tsx";
import { FIELD, FIELD_LABEL, LINK, LOCKED_FIELDS, PageHead, QUIET_CELLS, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Ring } from "../components/shell/mark.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { plain } from "../lib/calculation.ts";
import type { KeptChangeOrder } from "../lib/change-order.ts";
import { api, errorCode } from "../lib/ipc.ts";
import { paidFromOf, useOrgSettings } from "../lib/org-settings.ts";
import type { PlanFile } from "../lib/payment-plan-file.ts";
import {
  addMilestones,
  balance,
  blankPlan,
  cardInvoiced,
  contractSum,
  defaultMilestones,
  type KeptPlan,
  markPaid,
  moveMilestone,
  newMilestone,
  newPlan,
  PAYMENT_PLAN_KIND,
  type PlanFlaw,
  type PlanInvoices,
  type PlanPaid,
  type Payments as PlanPayments,
  type PlanProject,
  type PlanWorking,
  paidSummary,
  payments,
  planFlaws,
  planOf,
  planPaid,
  type RowPaid,
  type RowPayment,
  removeMilestones,
  rowForInvoice,
  type SoldCalculation,
  STOPS,
  samePlan,
  setContract,
  setMilestone,
  setNote,
  setTerms,
  setVat,
  sheetRevenue,
  soldFor,
  takeChangeOrders,
  tidyPlan,
} from "../lib/payment-plan-record.ts";
import { localToday, PHASES, type Phase, phaseName } from "../lib/phases.ts";
import { MAC } from "../lib/platform.ts";
import { mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, type VersionInfo } from "../lib/records.ts";
import { shortDay } from "../lib/short-day.ts";
import { useUndoKey } from "../lib/undo-key.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { SAME, SheetMessage, type SheetSaid, useKeepNext, useRecordSheet } from "./as-sheet.tsx";
import { Look, projectLabel, type Said } from "./budget-editor.tsx";
import { History, RowButton } from "./calculation-editor.tsx";
import { fieldInError, NARROW, NumberField, TextArea, TextField } from "./calculation-fields.tsx";
import { Answer, amount, Beside, FailureBanner, FIGURES, failureText, money } from "./record-words.tsx";

// One project's payment plan (module 5): what it invoices (the sold calculation, or a sum agreed outside Omnie), and its
// instalments, each due as a phase of the project is reached or on a date, as a share of the contract or an amount, and
// the invoice that billed it by its number in e-conomic, where the invoicing itself is done (ADR-0002). Signed change
// orders are taken in as instalments of their own. Each change is a step Undo takes back; what is to be looked at is said
// in place, each with its way to the fix: instalments that don't add up to the contract have the difference put on the
// last one not invoiced in a press. Saved as a version each time, never approved: the invoicing it plans goes on.

/** What the editor opens: a kept plan, or a new one not saved yet, `key` telling new ones apart. */
export type OpenedPlan =
  | { readonly kind: "stored"; readonly id: string }
  | {
      readonly kind: "new";
      readonly key: string;
      readonly working: PlanWorking;
      /** Where its sum stated came from: the project's Budgetark, for a project without a sold calculation. */
      readonly started?: "budgetark";
    };

/** Changes not saved yet, kept when the person goes back to the list or to another place: in this page's memory only,
 * one per plan, put back when it is opened again. Closing the page asks first. */
export interface UnsavedPlan {
  readonly opened: OpenedPlan;
  readonly from: { readonly id: string; readonly version: number } | null;
  readonly working: PlanWorking;
}
const drafts = new Map<string, UnsavedPlan>();
export const planDraftKey = (opened: OpenedPlan): string => (opened.kind === "stored" ? opened.id : `new:${opened.key}`);
export const keptPlanDrafts = (): ReadonlyMap<string, UnsavedPlan> => drafts;
let editing = false;
const ask = (e: BeforeUnloadEvent) => e.preventDefault();
function guard(): void {
  if (editing || drafts.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}
holdsUnsaved(() => editing || drafts.size > 0);
function keepDraft(key: string, draft: UnsavedPlan | null): void {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  guard();
}

const CELL = "px-2 py-1.5 align-top pointer-coarse:py-1.5 pointer-coarse:align-middle";
const HEAD = "px-2 pt-2 pb-1.5 text-left align-bottom font-medium text-note text-ink-3";
/** A day a plan keeps, as a date field gives it: 2000 to 2099. */
const PLAN_DAY = /^20\d{2}-\d{2}-\d{2}$/u;

/** A date field that can be typed into. As a year is typed the browser reports each step of it ("0002-12-15", then
 * "0020-…", "0202-…", "2026-…"), so what is typed is kept here, and the plan is given a day only once it is one it keeps
 * (2000–2099), or none when the field is cleared. Leaving it half typed shows the plan's day again. No `min`: the
 * arrow keys start an empty field at this year, not at 2000. */
function DayField({
  day,
  onDay,
  ...rest
}: { day: string | null; onDay: (day: string | null) => void } & Omit<ComponentProps<"input">, "type" | "value" | "onChange">) {
  const [typed, setTyped] = useState(day ?? "");
  const [kept, setKept] = useState(day);
  // The plan's day changed elsewhere (Undo, another row's fix): the field shows it.
  if (day !== kept) {
    setKept(day);
    setTyped(day ?? "");
  }
  return (
    <input
      type="date"
      max="2099-12-31"
      {...rest}
      value={typed}
      onChange={(ev) => {
        const v = ev.target.value;
        setTyped(v);
        if (v === "" || PLAN_DAY.test(v)) onDay(v === "" ? null : v);
      }}
      onBlur={(ev) => {
        setTyped(day ?? "");
        rest.onBlur?.(ev);
      }}
    />
  );
}

type Loaded = { readonly state: "loading" } | { readonly state: "failed"; readonly failure: RecordsFailure } | { readonly state: "ready" };

export function PaymentPlanEditor({
  t,
  lang,
  records,
  role,
  projects,
  connections = [],
  opened,
  kept,
  sold,
  changeOrders,
  openOther,
  close,
  changed,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  /** The projects, with what e-conomic says each has invoiced where the list read it. */
  projects: readonly PlanProject[];
  /** The e-conomic connections, and whether each gives a project's invoices one by one (module 5d). */
  connections?: readonly { readonly id: string; readonly canReadInvoices?: boolean }[];
  opened: OpenedPlan;
  /** The organization's plans, sold calculations and change orders as the list last read them. */
  kept: readonly KeptPlan[];
  sold: readonly SoldCalculation[];
  changeOrders: readonly KeptChangeOrder[];
  /** Opens another plan: the project's own, where this one would be a second. */
  openOther: (id: string) => void;
  close: () => void;
  /** Something was saved: the list is read again. The record's id: a new one is, from then on, itself where the place next opens it. */
  changed: (id: string) => void;
}) {
  const p = t.paymentPlans;
  const e = p.editor;
  const c = t.calculation;
  const [resumed] = useState(() => drafts.get(planDraftKey(opened)) ?? null);
  const [loaded, setLoaded] = useState<Loaded>(opened.kind === "new" ? { state: "ready" } : { state: "loading" });
  const [head, setHead] = useState<RecordHead | null>(null);
  const [names, setNames] = useState<Names>({});
  const [saved, setSaved] = useState<PlanWorking | null>(null);
  const [working, setWorking] = useState<PlanWorking | null>(resumed?.working ?? (opened.kind === "new" ? opened.working : null));
  const [undo, setUndo] = useState<{ readonly steps: readonly PlanWorking[]; readonly key: string | null }>({ steps: [], key: null });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<RecordsFailure | null>(null);
  // Whose word counts for "Betalt" where e-conomic and a mark made by hand disagree: the organization's (Arbejdsgang).
  const from = paidFromOf(useOrgSettings(records));
  const [message, setMessage] = useState<SheetSaid | null>(() => {
    if (resumed) return { text: c.resumed };
    if (opened.kind !== "new" || opened.working.plan.milestones.length === 0) return null;
    const contract = opened.working.plan.contract;
    if (contract.kind === "calculation") return { text: e.startedWith };
    return opened.started === "budgetark"
      ? { text: fill(e.startedFromSheet, { amount: amount(lang, parseDecimal(contract.amount)) }) }
      : { text: e.startedBlank };
  });
  const [note, setSaveNote] = useState("");
  const [viewing, setViewing] = useState<number | null>(null);
  const [versions, setVersions] = useState<readonly VersionInfo[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const projectId = useId();
  const contractId = useId();
  const termsNoteId = useId();

  const id = head?.id ?? (opened.kind === "stored" ? opened.id : null);
  const load = useCallback(
    async (recordId: string, version?: number, keep?: PlanWorking) => {
      setLoaded({ state: "loading" });
      const got = await records.get(PAYMENT_PLAN_KIND, recordId, version);
      if (!got.ok) {
        setLoaded({ state: "failed", failure: got.failure });
        return;
      }
      const read = planOf(got.value.body);
      if (!read) {
        setLoaded({ state: "failed", failure: { code: "unexpected" } });
        return;
      }
      const at: PlanWorking = { plan: read.plan, project: got.value.head.project };
      setHead(got.value.head);
      setNames((n) => ({ ...n, ...got.value.names }));
      setViewing(version !== undefined && version !== got.value.head.version ? version : null);
      if (version === undefined || version === got.value.head.version) setSaved(at);
      setWorking(keep ?? at);
      setUndo({ steps: [], key: null });
      setLoaded({ state: "ready" });
      return got.value;
    },
    [records],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when opened.
  useEffect(() => {
    if (opened.kind !== "stored") return;
    void load(opened.id, undefined, resumed?.working).then((got) => {
      if (got && resumed?.from && got.head.version !== resumed.from.version) {
        setFailure({ code: "conflict", head: got.head, names: got.names });
      }
    });
  }, []);

  const dirty = working !== null && (saved === null || !samePlan(working.plan, saved.plan) || working.project !== saved.project);
  const writes = mayWrite(role, PAYMENT_PLAN_KIND);
  const editable = writes && viewing === null && loaded.state === "ready";

  const keep = useRef<{ readonly key: string; readonly draft: UnsavedPlan | null }>({ key: planDraftKey(opened), draft: null });
  const stored: OpenedPlan = head ? { kind: "stored", id: head.id } : opened;
  keep.current = {
    key: planDraftKey(stored),
    draft:
      dirty && working && viewing === null ? { opened: stored, from: head ? { id: head.id, version: head.version } : null, working } : null,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept as it is when the editor goes.
  useEffect(() => {
    drafts.delete(planDraftKey(opened));
    return () => keepDraft(keep.current.key, keep.current.draft);
  }, []);
  useEffect(() => {
    editing = dirty;
    guard();
    return () => {
      editing = false;
      guard();
    };
  }, [dirty]);

  const project = working?.project ?? null;
  const name = (phase: Phase) => phaseName(lang, phase);
  const mine = useMemo(() => soldFor(sold, project), [sold, project]);
  const sum = useMemo(() => (working ? contractSum(working.plan, sold) : null), [working, sold]);
  const figures = useMemo(() => (working ? paymentPlanFigures(working.plan) : null), [working]);
  const ordersById = useMemo(() => new Map(changeOrders.map((k) => [k.head.id, k])), [changeOrders]);

  const step = (next: (w: PlanWorking) => PlanWorking, key: string | null = null) => {
    if (!working || !editable) return;
    const after = next(working);
    if (after === working) return;
    setUndo((u) => (key !== null && u.key === key ? u : { steps: [...u.steps.slice(-99), working], key }));
    setWorking(after);
    setMessage(null);
  };
  const change = (fn: (x: ProjectPaymentPlan) => ProjectPaymentPlan, key: string | null = null) =>
    step((w) => {
      const plan = fn(w.plan);
      return plan === w.plan ? w : { ...w, plan };
    }, key);
  const back = () => {
    const last = undo.steps.at(-1);
    if (!last) return;
    setWorking(last);
    setUndo((u) => ({ steps: u.steps.slice(0, -1), key: null }));
    setMessage(null);
  };
  useUndoKey(back, editable);
  const discard = () => {
    if (!saved) {
      keep.current = { key: keep.current.key, draft: null };
      close();
      return;
    }
    step(() => saved);
    setMessage({ text: c.discarded, undo: true });
  };
  /** A project chosen for a new plan: where nothing is written yet (a sum of 0, every row 0), the plan starts again from
   * the project's newest sold calculation, its rows that calculation's shares; without one, from its Budgetark's approved
   * revenue, and says so. */
  const chooseProject = (next: string | null) => {
    if (!working || next === working.project) return;
    const newest = soldFor(sold, next)[0] ?? null;
    const sheet = newest ? null : sheetRevenue(projects.find((x) => x.number === next));
    const fresh = blankPlan(working.plan) && (newest || sheet) ? newPlan(newest, name, sheet) : null;
    step((w) => (fresh ? { project: next, plan: { ...fresh, note: w.plan.note } } : { ...w, project: next }));
    if (fresh && sheet) setMessage({ text: fill(e.startedFromSheet, { amount: amount(lang, sheet) }) });
  };

  /** Puts the person in the field a fix is about, where it can be changed. */
  const goTo = (fix: string) => {
    const at = root.current?.querySelector<HTMLElement>(`[data-fix="${fix}"]`);
    const field = at?.matches("input, select, textarea") ? at : at?.querySelector<HTMLElement>("input, select, textarea");
    (field ?? at)?.scrollIntoView({ block: "center" });
    if (field && !(field as HTMLInputElement).disabled) field.focus();
  };

  const heading = project === null ? e.headingNew : fill(e.heading, { project: projectLabel(projects, project) });

  // The project's invoices one by one, read from e-conomic when the person asks (module 5d): held here only, and let go
  // when the plan's project changes, so a read is never shown on another project's plan.
  const [invoices, setInvoices] = useState<InvoicesRead>({ state: "idle" });
  const projectNow = useRef(project);
  projectNow.current = project;
  // biome-ignore lint/correctness/useExhaustiveDependencies: let go whenever the project changes, which is the point.
  useEffect(() => {
    setInvoices({ state: "idle" });
  }, [project]);
  const projectRow = projects.find((x) => x.number === project);
  const readable =
    projectRow?.key !== undefined &&
    !!projectRow.economic &&
    connections.some((x) => x.id === projectRow.economic?.connectionId && x.canReadInvoices === true);
  const readInvoices = async () => {
    const key = projectRow?.key;
    const asked = project;
    if (key === undefined || asked === null) return;
    setInvoices({ state: "reading" });
    try {
      const got = await api.economicProject(key, localToday(), true);
      if (projectNow.current !== asked) return;
      if (got.invoices) {
        setInvoices({
          state: "read",
          read: { project: asked, currency: got.currency, invoices: got.invoices, retrievedAt: got.retrievedAt },
        });
      } else setInvoices({ state: "failed", code: got.invoicesError ?? "economic-capability-missing" });
    } catch (error) {
      if (projectNow.current === asked) setInvoices({ state: "failed", code: errorCode(error) });
    }
  };

  /** Whether it was saved: what kept it from it is said on the page. */
  const save = async (on?: number): Promise<boolean> => {
    if (!working || busy) return false;
    const wrong = fieldInError();
    if (wrong !== null) {
      setMessage({ text: fill(c.fixFirst, { field: wrong }), alert: true });
      return false;
    }
    if (working.project === null) {
      setMessage({ text: e.flaw["no-project"], alert: true });
      goTo("project");
      return false;
    }
    const body = tidyPlan(working.plan);
    const title = plain(fill(e.recordTitle, { project: projectLabel(projects, working.project) }), 200);
    const draft = { title, project: working.project, body, note: note.trim() || null };
    setBusy(true);
    setFailure(null);
    const done = head
      ? await records.save(PAYMENT_PLAN_KIND, head.id, on ?? head.version, draft)
      : await records.create(PAYMENT_PLAN_KIND, draft);
    setBusy(false);
    if (!done.ok) {
      setFailure(done.failure);
      return false;
    }
    const now: PlanWorking = { plan: body, project: working.project };
    setHead(done.value.record);
    setNames((n) => ({ ...n, ...done.value.names }));
    setSaved(now);
    setWorking(now);
    setSaveNote("");
    setVersions(null);
    setMessage({ text: done.value.record.version === 1 ? c.created : fill(c.saved, { version: done.value.record.version }) });
    changed(done.value.record.id);
    return true;
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      const modifier = MAC ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
      if (!modifier || ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== "s") return;
      ev.preventDefault();
      if (editable && dirty) void saveRef.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editable, dirty]);

  const takeTheirs = () => {
    if (!id) return;
    setFailure(null);
    setMessage(null);
    void load(id);
  };
  const showVersion = (version: number | null) => {
    if (!id) return;
    setFailure(null);
    setMessage(null);
    void load(id, version ?? undefined);
  };
  const toggleHistory = async () => {
    const show = !historyOpen;
    setHistoryOpen(show);
    if (!show || !id || versions) return;
    const got = await records.history(PAYMENT_PLAN_KIND, id);
    if (got.ok) setVersions(got.value);
    else setFailure(got.failure);
  };

  /** The plan as the page shows it, saved or not, worked in as a spreadsheet. */
  const sheetFile = (w: PlanWorking, when: string): PlanFile => ({
    title: heading,
    project: w.project,
    plan: w.plan,
    contract: sum ? sum.toDecimalPlaces(2).toFixed() : null,
    orders: new Map(changeOrders.map((k) => [k.head.id, k.order.number])),
    when,
  });
  const keepNext = useKeepNext(editable && dirty, save, () => setMessage({ text: t.sheetBack.kept, undo: true }));
  const sheet = useRecordSheet({
    keep: keepNext,
    t,
    lang,
    returns: planDraftKey(stored),
    ready: loaded.state === "ready" && working !== null,
    editable,
    load: async () => {
      const { PLAN_FILE_MARK, paymentPlanBook, paymentPlanFromSheet } = await import("../lib/payment-plan-file.ts");
      if (!working) throw new Error("no plan");
      return {
        mark: PLAN_FILE_MARK,
        words: [t.export.paymentPlan, ...(project === null ? [] : [project])],
        book: (when) => paymentPlanBook(t, lang, sheetFile(working, when)),
        read: (rows) => {
          const got = paymentPlanFromSheet(t, lang, rows, sheetFile(working, ""));
          return got.ok ? { ok: true, value: got.value === working.plan ? SAME : () => change(() => got.value) } : got;
        },
      };
    },
    list: working
      ? async () => {
          const { paymentPlanReport } = await import("../lib/export.ts");
          const { contract, orders } = sheetFile(working, "");
          return paymentPlanReport(t, lang, tidyPlan(working.plan), heading, contract, orders);
        }
      : undefined,
    say: setMessage,
  });

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const nameOf = (person: string | null) => (person ? (names[person] ?? c.someone) : c.someone);
  const leave = (
    <button type="button" className={LINK} onClick={close}>
      {e.back}
    </button>
  );
  if (loaded.state === "loading" && !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <Reading>{p.reading}</Reading>
      </div>
    );
  }
  if (loaded.state === "failed" || !working || !figures) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <p className="banner critical" role="alert">
          {failureText(t, loaded.state === "failed" ? loaded.failure : { code: "unexpected" }, PAYMENT_PLAN_KIND)}
        </p>
      </div>
    );
  }

  const plan = working.plan;
  // A sum stated is Aftalt i alt, the contract with its tillæg (the owner's decision 16 of 2026-12-21).
  const stated = plan.contract.kind === "stated";
  const today = localToday();
  // What e-conomic says the project has invoiced, from its card as the list read it.
  const economic = cardInvoiced(projects.find((x) => x.number === project));
  const paid = invoices.state === "read" ? planPaid(plan, project, invoices.read, today) : null;
  // From both: e-conomic's invoices where read, and the marks made by hand, as the organization reads them.
  const pay = payments(plan, paid, from);
  const flaws = viewing === null ? planFlaws(working, id, kept, sold, changeOrders, today, economic, paid, from) : [];
  const off = flaws.find((f): f is Extract<PlanFlaw, { kind: "off-contract" }> => f.kind === "off-contract") ?? null;
  /** From the save bar to what there is to look at, which sits under the rows: its first fix, or the list itself. */
  const toLook = () => {
    const look = root.current?.querySelector<HTMLElement>(".payment-plan-look");
    if (!look) return;
    look.scrollIntoView({ block: "center" });
    const first = look.querySelector<HTMLElement>("li button");
    if (first) first.focus({ preventScroll: true });
    else {
      look.setAttribute("tabindex", "-1");
      look.focus({ preventScroll: true });
    }
  };
  const projectFree = editable && head === null;
  const rowName = (rowId: string) => {
    const i = plan.milestones.findIndex((m) => m.id === rowId);
    return plan.milestones[i]?.name.trim() || fill(e.rowLabel, { n: i + 1 });
  };
  const numbers = (orders: readonly KeptChangeOrder[]) => orders.map((k) => k.order.number).join(", ");
  const orderRowName = (k: KeptChangeOrder) => {
    const description = k.order.description.split("\n")[0]?.trim() ?? "";
    return plain(
      description === ""
        ? fill(e.changeOrderRow, { number: k.order.number })
        : fill(e.changeOrderRowNamed, { number: k.order.number, description }),
      PAYMENT_PLAN_LIMITS.name,
    );
  };
  /** The last row not invoiced of `of` (the contract's, null), which a difference is put on. */
  const lastOpen = (of: string | null) => plan.milestones.findLast((m) => m.changeOrder === of && m.invoice === null) ?? null;
  const balanceFix = (of: string | null, difference: Dec) => {
    const row = lastOpen(of);
    return {
      label: row ? fill(e.fix["off-contract"], { name: rowName(row.id) }) : e.fix["off-contract-new"],
      run: () => {
        change((x) => balance(x, of, difference, e.rest));
        setMessage({ text: fill(e.balanced, { amount: amount(lang, difference), name: row ? rowName(row.id) : e.rest }), undo: true });
      },
    };
  };
  const said = (f: PlanFlaw): Said => {
    const stop = STOPS.has(f.kind);
    switch (f.kind) {
      case "no-project":
        return { stop, text: e.flaw["no-project"], fix: projectFree ? { label: e.fix["no-project"], run: () => goTo("project") } : null };
      case "plan-exists":
        return { stop, text: e.flaw["plan-exists"], fix: { label: e.fix["plan-exists"], run: () => openOther(f.other.head.id) } };
      case "contract-not-sold": {
        const it = f.sold;
        return {
          stop,
          text: e.flaw["contract-not-sold"],
          fix:
            editable && it
              ? {
                  label: fill(e.fix["contract-not-sold"], { title: it.head.title }),
                  run: () =>
                    change((x) =>
                      setContract(x, { kind: "calculation", id: it.head.id, version: it.head.version }, it.currency ?? undefined),
                    ),
                }
              : null,
        };
      }
      case "contract-currency":
        return { stop, text: e.flaw["contract-currency"], fix: null };
      case "no-sum":
        // Only a sum stated can be 0: Aftalt i alt.
        return { stop, text: e.agreed.noSum, fix: editable ? { label: e.fix["no-sum"], run: () => goTo("stated") } : null };
      case "change-order-gone":
        return {
          stop,
          text: e.flaw["change-order-gone"],
          fix: editable
            ? {
                label: e.fix["change-order-gone"],
                run: () => {
                  const gone = plan.milestones.filter((m) => m.changeOrder !== null && f.ids.includes(m.changeOrder)).map((m) => m.id);
                  change((x) => removeMilestones(x, gone));
                  setMessage({ text: fill(c.removed, { name: gone.map(rowName).join(", ") }), undo: true });
                },
              }
            : null,
        };
      case "no-milestones":
        return {
          stop,
          text: e.flaw["no-milestones"],
          fix: editable
            ? { label: e.fix["no-milestones"], run: () => change((x) => addMilestones(x, defaultMilestones(sum, name))) }
            : null,
        };
      case "unnamed":
        return {
          stop,
          text: fill(e.flaw.unnamed, { n: f.n }),
          fix: editable ? { label: e.fix.unnamed, run: () => goTo(`name-${f.id}`) } : null,
        };
      case "negative-row":
        return {
          stop,
          text: fill(e.flaw["negative-row"], { name: f.name || rowName(f.id), amount: amount(lang, f.amount) }),
          fix: editable ? { label: e.fix["negative-row"], run: () => goTo(`amount-${f.id}`) } : null,
        };
      case "date-before-phase":
        return {
          stop,
          text: fill(e.flaw["date-before-phase"], {
            name: f.name || rowName(f.id),
            date: formatDateShort(lang, f.due),
            earlier: f.earlier.name || rowName(f.earlier.id),
            earlierDate: formatDateShort(lang, f.earlier.due),
          }),
          fix: editable ? { label: e.fix["date-before-phase"], run: () => goTo(`due-${f.id}`) } : null,
        };
      case "off-contract":
        return {
          stop,
          text: fill(
            f.difference.isNegative()
              ? stated
                ? e.agreed.offOver
                : e.flaw["off-contract-over"]
              : stated
                ? e.agreed.offShort
                : e.flaw["off-contract-short"],
            { amount: amount(lang, f.difference.abs()) },
          ),
          fix: editable ? balanceFix(null, f.difference) : null,
        };
      case "change-order-amount": {
        const revenue = f.order.figures.cost.plus(f.order.figures.margin);
        return {
          stop,
          text: fill(e.flaw["change-order-amount"], {
            number: f.order.order.number,
            revenue: amount(lang, revenue),
            amount: amount(lang, revenue.minus(f.difference)),
          }),
          fix: editable ? balanceFix(f.order.head.id, f.difference) : null,
        };
      }
      case "change-orders-waiting":
        return {
          stop,
          text: fill(e.flaw["change-orders-waiting"], { numbers: numbers(f.orders) }),
          fix: editable
            ? {
                label: f.orders.length === 1 ? e.fix["change-orders-waiting-one"] : e.fix["change-orders-waiting"],
                run: () => {
                  change((x) => takeChangeOrders(x, f.orders, orderRowName));
                  setMessage({ text: fill(e.taken, { numbers: numbers(f.orders) }), undo: true });
                },
              }
            : null,
        };
      case "change-orders-foreign":
        return { stop, text: fill(e.flaw["change-orders-foreign"], { numbers: numbers(f.orders) }), fix: null };
      case "invoice-elsewhere":
        return {
          stop,
          text: fill(e.flaw["invoice-elsewhere"], { number: f.invoice, project: f.project }),
          fix: editable ? { label: e.fix["invoice-elsewhere"], run: () => goTo(`invoice-${f.id}`) } : null,
        };
      case "overdue":
        return {
          stop,
          text: fill(e.flaw.overdue, { name: f.name || rowName(f.id), date: formatDate(lang, f.due) }),
          fix: editable ? { label: e.fix.overdue, run: () => goTo(`invoice-${f.id}`) } : null,
        };
      case "economic-invoiced": {
        const more = !f.difference.isNegative();
        const next = f.next;
        return {
          stop,
          text: fill(more ? e.flaw["economic-more"] : e.flaw["economic-less"], {
            economic: amount(lang, f.economic),
            difference: amount(lang, f.difference.abs()),
          }),
          fix:
            editable && more && next
              ? { label: fill(e.fix["economic-invoiced"], { name: rowName(next.id) }), run: () => goTo(`invoice-${next.id}`) }
              : null,
        };
      }
      case "invoice-overdue":
        return {
          stop,
          text: fill(f.count === 1 ? e.flaw["invoice-overdue-one"] : e.flaw["invoice-overdue"], {
            count: f.count,
            amount: amount(lang, f.amount),
            date: formatDate(lang, f.since),
            name: f.ids.map(rowName).join(", "),
          }),
          fix: null,
        };
      case "paid-disputed":
        return {
          stop,
          text: fill(e.flaw["paid-disputed"], { name: rowName(f.id), date: formatDate(lang, f.day) }),
          fix: editable
            ? {
                label: e.fix["paid-disputed"],
                run: () => {
                  change((x) => markPaid(x, f.id, null));
                  setMessage({ text: fill(p.paid.unmarked, { name: rowName(f.id) }), undo: true });
                },
              }
            : null,
        };
      case "invoice-not-found":
      case "invoice-credit-note":
        return {
          stop,
          text: fill(e.flaw[f.kind], { invoice: f.invoice, name: rowName(f.id) }),
          fix: editable ? { label: e.fix[f.kind], run: () => goTo(`invoice-${f.id}`) } : null,
        };
      case "invoice-amount": {
        const a = f.amount;
        const net = parseDecimal(a.invoice.netAmount);
        const names = a.ids.map(rowName).join(", ");
        const only = a.ids.length === 1 ? a.ids[0] : undefined;
        return {
          stop,
          text: fill(a.difference.isNegative() ? e.flaw["invoice-amount-less"] : e.flaw["invoice-amount-more"], {
            invoice: a.invoice.number,
            amount: amount(lang, net),
            difference: amount(lang, a.difference.abs()),
            name: names,
          }),
          fix:
            editable && only !== undefined
              ? {
                  label: fill(e.fix["invoice-amount"], { name: names, amount: amount(lang, net) }),
                  run: () => {
                    change((x) => setMilestone(x, only, { amount: a.invoice.netAmount }));
                    setMessage({ text: fill(p.paid.amountSet, { name: names, amount: amount(lang, net) }), undo: true });
                  },
                }
              : null,
        };
      }
      case "invoice-unplanned": {
        const inv = f.invoice;
        const credit = parseDecimal(inv.netAmount).isNegative();
        const next = credit ? null : f.next;
        const rowNameFor = fill(credit ? p.paid.rowCreditNote : p.paid.rowInvoice, { invoice: inv.number });
        return {
          stop,
          text: fill(credit ? e.flaw["invoice-unplanned-credit"] : e.flaw["invoice-unplanned"], {
            invoice: inv.number,
            date: formatDate(lang, inv.date),
            amount: amount(lang, parseDecimal(inv.netAmount).abs()),
          }),
          fix: !editable
            ? null
            : next
              ? {
                  label: fill(e.fix["invoice-unplanned"], { name: rowName(next.id) }),
                  run: () => {
                    change((x) => setMilestone(x, next.id, { invoice: inv.number }));
                    setMessage({ text: fill(p.paid.written, { invoice: inv.number, name: rowName(next.id) }), undo: true });
                  },
                }
              : {
                  label: e.fix["invoice-unplanned-new"],
                  run: () => {
                    change((x) => addMilestones(x, [rowForInvoice(inv, plain(rowNameFor, PAYMENT_PLAN_LIMITS.name))]));
                    setMessage({ text: fill(p.paid.added, { name: rowNameFor }), undo: true });
                  },
                },
        };
      }
    }
  };

  // What it invoices: one of the project's sold calculations, or a sum stated; one not among them (sold for another
  // project, say) is kept as an option of its own, said to be unknown, until it is changed.
  const contractKey = (x: PaymentPlanContract) => (x.kind === "stated" ? "stated" : `${x.id}:${x.version}`);
  const contractOptions = mine.map((s) => ({
    key: `${s.head.id}:${s.head.version}`,
    label: fill(p.contract.calculation, { title: s.head.title }),
    sold: s,
  }));
  const known = plan.contract.kind === "stated" || contractOptions.some((o) => o.key === contractKey(plan.contract));
  const chooseContract = (key: string) => {
    if (key === "stated") {
      change((x) => setContract(x, { kind: "stated", amount: sum && !sum.isNegative() ? sum.toDecimalPlaces(2).toFixed() : "0" }));
      return;
    }
    const it = contractOptions.find((o) => o.key === key)?.sold;
    if (it) change((x) => setContract(x, { kind: "calculation", id: it.head.id, version: it.head.version }, it.currency ?? undefined));
  };

  const parts = {
    terms: (
      <Panel className="grid gap-4 p-5 @min-[760px]/work:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-1.5">
          <label className={FIELD_LABEL} htmlFor={projectId}>
            {e.project}
          </label>
          {projectFree ? (
            <ProjectField t={t} id={projectId} projects={projects} value={project} none={e.chooseProject} onChange={chooseProject} />
          ) : (
            <input
              id={projectId}
              data-fix="project"
              type="text"
              className={FIELD}
              disabled
              value={project === null ? "" : projectLabel(projects, project)}
            />
          )}
        </div>
        <div className="grid content-start gap-1.5">
          <label className={FIELD_LABEL} htmlFor={contractId}>
            {e.contract}
          </label>
          <select
            id={contractId}
            data-fix="contract"
            className={SELECT}
            disabled={!editable}
            value={contractKey(plan.contract)}
            onChange={(ev) => chooseContract(ev.target.value)}
          >
            {known ? null : <option value={contractKey(plan.contract)}>{fill(p.contract.calculation, { title: p.unknown })}</option>}
            {contractOptions.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
            <option value="stated">{p.contract.stated}</option>
          </select>
          {plan.contract.kind === "stated" ? (
            <div className="grid gap-1" data-fix="stated">
              <NumberField
                t={t}
                lang={lang}
                field="amount"
                value={plan.contract.amount}
                label={e.stated}
                disabled={!editable}
                onValue={(v) => change((x) => setContract(x, { kind: "stated", amount: v }), "stated")}
              />
              <span className="text-note text-ink-3">{e.statedNote}</span>
            </div>
          ) : null}
        </div>
        <div className="grid content-start gap-1.5" data-fix="vat">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.vat}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field="vat"
            value={plan.vatPercent}
            label={e.vat}
            disabled={!editable}
            range={{ min: "0", max: "100" }}
            onValue={(v) => change((x) => setVat(x, v), "vat")}
          />
        </div>
        <div className="grid content-start gap-1.5" data-fix="terms">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.terms}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field="days"
            value={String(plan.termsDays)}
            label={e.terms}
            disabled={!editable}
            range={{ min: "0", max: String(PAYMENT_PLAN_LIMITS.termsDays) }}
            onValue={(v) => change((x) => setTerms(x, Number(v)), "terms")}
          />
          <span id={termsNoteId} className="text-note text-ink-3">
            {e.termsNote}
          </span>
        </div>
        <div className="grid content-start gap-1.5 @min-[760px]/work:col-span-4" data-fix="note">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.note}
          </span>
          <TextArea
            value={plan.note}
            label={e.note}
            max={PAYMENT_PLAN_LIMITS.note}
            disabled={!editable}
            rows={2}
            placeholder={e.noteHint}
            onValue={(v) => change((x) => setNote(x, v), "note")}
          />
        </div>
      </Panel>
    ),
    answer: (
      <dl aria-label={e.figures} className={FIGURES}>
        <Answer label={e.toInvoice} value={money(lang, figures.toInvoice)} note={p.exclVat} />
        <Beside
          label={stated ? e.agreed.sum : e.contractSum}
          value={sum ? money(lang, sum) : null}
          note={sum ? (stated ? e.agreed.note : null) : p.unknown}
        />
        <Beside
          label={e.planned}
          value={money(lang, figures.planned)}
          note={
            <>
              {fill(e.plannedNote, { total: amount(lang, figures.total) })}
              {off ? (
                <span className="payment-plan-off mt-1 flex items-center gap-1 font-medium text-warn">
                  <Icon name="attention" size={13} className="shrink-0" />
                  {fill(
                    off.difference.isNegative()
                      ? stated
                        ? e.agreed.plannedOver
                        : e.plannedOver
                      : stated
                        ? e.agreed.plannedShort
                        : e.plannedShort,
                    { amount: amount(lang, off.difference.abs()) },
                  )}
                </span>
              ) : null}
            </>
          }
        />
        <Beside label={e.invoiced} value={money(lang, figures.invoiced)} note={null} />
      </dl>
    ),
    payments:
      readable || invoices.state !== "idle" || plan.milestones.some((m) => m.paid !== undefined) ? (
        <Payments
          t={t}
          lang={lang}
          state={invoices}
          paid={paid}
          pay={pay}
          marked={plan.milestones.filter((m) => m.paid !== undefined).length}
          invoiced={plan.milestones.some((m) => m.invoice !== null)}
          readable={readable}
          read={() => void readInvoices()}
        />
      ) : null,
    rows: (
      <Rows
        t={t}
        lang={lang}
        plan={plan}
        sum={sum}
        orders={ordersById}
        editable={editable}
        change={change}
        rowName={rowName}
        setMessage={setMessage}
        paid={pay.rows}
        today={today}
      />
    ),
  };

  return (
    <div ref={root} className={cn("payment-plan-editor grid grid-cols-[minmax(0,1fr)] gap-4 pb-24", LOCKED_FIELDS, QUIET_CELLS)}>
      {sheet.parts}
      <PageHead
        parent={{ label: e.back, go: close }}
        className="mb-0"
        title={heading}
        summary={
          head
            ? fill(c.version, {
                version: viewing ?? head.version,
                when: shortDay(lang, head.updatedAt.slice(0, 10)),
                name: nameOf(head.updatedBy),
              })
            : c.notSavedYet
        }
        actions={
          <>
            {editable ? (
              <QuietButton onClick={back} disabled={undo.steps.length === 0}>
                <Icon name="undo" />
                {c.undo}
              </QuietButton>
            ) : null}
            <MoreMenu
              label={t.app.more}
              actions={[...sheet.actions, id !== null && { icon: "hours", label: c.history, run: () => void toggleHistory(), apart: true }]}
            />
          </>
        }
      />

      {failure ? (
        <FailureBanner
          t={t}
          lang={lang}
          kind={PAYMENT_PLAN_KIND}
          failure={failure}
          nameOf={nameOf}
          takeTheirs={takeTheirs}
          saveOnTop={(v) => void save(v)}
          busy={busy}
        />
      ) : null}
      {message ? <SheetMessage t={t} said={message} undo={undo.steps.length > 0 ? back : null} className="payment-plan-message" /> : null}
      {viewing !== null ? (
        <p className="banner note m-0" role="status">
          {fill(c.showing, { version: viewing })}{" "}
          <button type="button" className={LINK} onClick={() => showVersion(null)}>
            {c.showNewest}
          </button>
        </p>
      ) : !writes ? (
        <p className="banner note m-0" role="note">
          {e.readOnly}
        </p>
      ) : null}

      {historyOpen && id ? (
        <History t={t} lang={lang} versions={versions} current={viewing ?? head?.version ?? null} show={showVersion} />
      ) : null}

      {/* A plan kept opens on its answer and its instalments, what it is made from last (the audit of 2026-12-23); a new
          one starts with what is asked for. Keyed, so saving a new one moves its parts and keeps what is typed in them. */}
      {(id ? (["answer", "payments", "rows", "terms"] as const) : (["terms", "answer", "payments", "rows"] as const)).map((part) => (
        <Fragment key={part}>{parts[part]}</Fragment>
      ))}

      {/* One just begun has everything missing: nothing is found wrong before a word is written. */}
      {viewing === null && !(opened.kind === "new" && working === opened.working && working.project === null) ? (
        <Look
          t={t}
          flaws={flaws}
          ready={false}
          said={said}
          words={{ look: e.look, ready: e.ready, readyToApprove: e.ready }}
          className="payment-plan-look"
        />
      ) : null}

      {editable && dirty ? (
        <form
          className="save-bar liquid sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            void save();
          }}
        >
          <span className="font-medium text-body text-ink-2">{c.unsaved}</span>
          {flaws.length > 0 ? (
            <button type="button" className={cn(LINK, "payment-plan-look-count inline-flex items-center gap-1 text-body")} onClick={toLook}>
              <Icon
                name="attention"
                size={14}
                className={cn("shrink-0", flaws.some((f) => STOPS.has(f.kind)) ? "text-bad" : "text-warn")}
              />
              {fill(e.lookCount, { count: flaws.length })}
            </button>
          ) : null}
          <button type="button" className={cn(LINK, "text-body")} onClick={discard}>
            {c.discard}
          </button>
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[200px] flex-1")}
            aria-label={c.saveNote}
            placeholder={c.saveNote}
            maxLength={500}
            value={note}
            onChange={(ev) => setSaveNote(plain(ev.target.value, 500))}
          />
          <Button type="submit" size="sm" disabled={busy} aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}>
            {busy ? c.saving : c.save}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

// ── Payments, from e-conomic (module 5d) ─────────────────────────────────────────────────────────────────────────────

/** The project's invoices as read for the plan: not yet asked for, on their way, read, or why they couldn't be. */
type InvoicesRead =
  | { readonly state: "idle" }
  | { readonly state: "reading" }
  | { readonly state: "read"; readonly read: PlanInvoices }
  | { readonly state: "failed"; readonly code: string };

function Payments({
  t,
  lang,
  state,
  paid,
  pay,
  marked,
  invoiced,
  readable,
  read,
}: {
  t: DesktopUi;
  lang: Lang;
  state: InvoicesRead;
  /** The plan beside the invoices; null where they aren't read, or can't be set beside it (another currency). */
  paid: PlanPaid | null;
  /** The payments from both, e-conomic's and the marks made by hand, as the organization reads them. */
  pay: PlanPayments;
  /** How many rows are marked paid by hand. */
  marked: number;
  /** Whether any row has an invoice. */
  invoiced: boolean;
  readable: boolean;
  read: () => void;
}) {
  const w = t.paymentPlans.paid;
  const reading = state.state === "reading";
  const said = paid === null ? null : paidSummary(t, pay, invoiced, (d) => amount(lang, d));
  return (
    <Panel className="payment-plan-payments pb-4" aria-labelledby="payment-plan-payments" aria-busy={reading}>
      <PanelHead
        id="payment-plan-payments"
        title={w.title}
        info={w.note}
        actions={
          readable ? (
            <QuietButton disabled={reading} onClick={read}>
              {reading ? <Ring className="size-4 motion-safe:animate-spin" /> : <Icon name="refresh" size={15} />}
              {reading ? w.reading : state.state === "read" ? w.readAgain : w.read}
            </QuietButton>
          ) : null
        }
      />
      <div className="grid gap-1 px-5 pt-2 text-body" role="status">
        {state.state === "failed" ? (
          <p className="banner critical m-0" role="alert">
            {errorText(t, state.code)}
          </p>
        ) : null}
        {state.state === "read" && paid === null ? (
          <p className="m-0 text-ink-2">{fill(w.notCompared, { currency: state.read.currency })}</p>
        ) : null}
        {state.state === "read" && said !== null ? (
          <>
            <p className="payment-plan-paid-summary m-0 flex flex-wrap items-center gap-x-3 gap-y-1">
              {said.counts ? <span className={cn("font-medium", said.tone === "bad" ? "text-bad" : "text-ink")}>{said.counts}</span> : null}
              <span className={said.tone === "bad" ? "text-bad" : said.tone === "good" ? "text-good" : "text-ink-2"}>{said.rest}</span>
            </p>
            <p className="m-0 text-note text-ink-3">{fill(w.readAt, { ago: formatAgo(lang, state.read.retrievedAt, new Date()) })}</p>
          </>
        ) : marked > 0 ? (
          // Not read from e-conomic: what is marked by hand is what is known.
          <p className="payment-plan-paid-summary m-0 flex items-center gap-1.5 font-medium text-ink">
            <Icon name="check" size={14} className="text-good" />
            {marked === 1 ? w.markedCountOne : fill(w.markedCount, { count: marked })}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

/** A row's invoice as e-conomic has it, in a few words: what it says, its colour and its icon (none for open). */
function paidWords(t: DesktopUi, lang: Lang, paid: RowPaid): readonly [string, string, "check" | "attention" | null] {
  const s = t.paymentPlans.paid.state;
  const missing = (r: { readonly remainder: Dec; readonly partly: boolean }) =>
    r.partly ? ` · ${fill(s.missing, { amount: amount(lang, r.remainder) })}` : "";
  return paid.state === "paid"
    ? [s.paid, "text-good", "check"]
    : paid.state === "open"
      ? [
          (paid.found.dueDate === null ? s.openUndated : fill(s.open, { date: formatDateShort(lang, paid.found.dueDate) })) + missing(paid),
          "text-ink-2",
          null,
        ]
      : paid.state === "overdue"
        ? [fill(s.overdue, { date: formatDateShort(lang, paid.found.dueDate ?? "") }) + missing(paid), "text-bad", "attention"]
        : [s[paid.state], "text-warn", "attention"];
}

/** A row's invoice as e-conomic has it, in a few words under the number. */
function PaidLine({ t, lang, id, paid }: { t: DesktopUi; lang: Lang; id: string; paid: RowPaid }) {
  const [text, tone, icon] = paidWords(t, lang, paid);
  return (
    <span id={id} className={cn("payment-plan-paid mt-1 flex items-center gap-1 text-note", tone)} data-paid={paid.state}>
      {icon ? <Icon name={icon} size={13} /> : null}
      {text}
    </span>
  );
}

/** A row's payment from both, under its invoice: e-conomic's word, with a mark made by hand it says isn't so; or paid as
 * marked by hand, on a day that can be changed where the plan can be, with what e-conomic says beside it. */
function PaymentLine({
  t,
  lang,
  id,
  payment,
  label,
  editable,
  setDay,
}: {
  t: DesktopUi;
  lang: Lang;
  id: string;
  payment: RowPayment;
  /** The row's name, for the day's field. */
  label: string;
  editable: boolean;
  setDay: (day: string) => void;
}) {
  const w = t.paymentPlans.paid;
  if (payment.from === "economic") {
    return (
      <>
        <PaidLine t={t} lang={lang} id={id} paid={payment.row} />
        {payment.disputed !== null ? (
          <span className="payment-plan-disputed mt-0.5 flex items-center gap-1 text-note text-warn" data-paid="disputed">
            <Icon name="attention" size={13} />
            {fill(w.disputed, { date: formatDateShort(lang, payment.disputed) })}
          </span>
        ) : null}
      </>
    );
  }
  const beside = payment.economic ? paidWords(t, lang, payment.economic)[0] : null;
  return (
    <span id={id} className="payment-plan-paid mt-1 grid gap-0.5 text-note" data-paid="hand">
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-good">
        <Icon name="check" size={13} />
        {w.hand}
        {editable ? (
          <DayField
            className="h-6 rounded-[4px] border border-input bg-transparent px-1 text-note text-ink tabular-nums"
            aria-label={fill(w.handDay, { name: label })}
            day={payment.day}
            onDay={(day) => {
              if (day !== null) setDay(day);
            }}
          />
        ) : (
          <span className="text-ink-2 tabular-nums">{formatDateShort(lang, payment.day)}</span>
        )}
      </span>
      {beside ? <span className="text-ink-3">{fill(w.beside, { state: beside })}</span> : null}
    </span>
  );
}

// ── The instalments ───────────────────────────────────────────────────────────────────────────────────────────────────

function Rows({
  t,
  lang,
  plan,
  sum,
  orders,
  editable,
  change,
  rowName,
  setMessage,
  paid,
  today,
}: {
  t: DesktopUi;
  lang: Lang;
  plan: ProjectPaymentPlan;
  /** The contract sum, a share is of; null where it isn't known (no share is offered then). */
  sum: Dec | null;
  orders: ReadonlyMap<string, KeptChangeOrder>;
  editable: boolean;
  change: (fn: (x: ProjectPaymentPlan) => ProjectPaymentPlan, key?: string | null) => void;
  rowName: (id: string) => string;
  setMessage: (m: SheetSaid | null) => void;
  /** Each row's payment, from e-conomic's invoices where read and the marks made by hand. */
  paid: ReadonlyMap<string, RowPayment>;
  /** "YYYY-MM-DD": the day a row marked paid in a press is paid. */
  today: string;
}) {
  const w = t.paymentPlans.paid;
  const e = t.paymentPlans.editor;
  const c = t.calculation;
  const whole = sum !== null && !sum.isZero() ? sum.toFixed() : null;
  // A sum stated is Aftalt i alt, the contract with its tillæg (the owner's decision 16 of 2026-12-21).
  const stated = plan.contract.kind === "stated";
  const columns = editable ? 7 : 6;
  return (
    <Panel aria-labelledby="payment-plan-rows">
      <PanelHead
        id="payment-plan-rows"
        title={e.rows}
        info={`${e.rowsNote} ${stated ? e.agreed.share : e.contractShare} ${e.invoiceNote}`}
      />
      <ScrollX className="px-3 pb-2">
        <table className="payment-plan-rows w-full min-w-[900px] border-collapse text-body">
          <thead>
            <tr>
              <th className={HEAD}>{e.columns.name}</th>
              <th className={cn(HEAD, "w-[150px]")}>{e.columns.phase}</th>
              <th className={cn(HEAD, "w-[150px]")}>{e.columns.due}</th>
              <th className={cn(HEAD, "w-[96px] text-right")}>{e.columns.share}</th>
              <th className={cn(HEAD, "w-[150px] text-right")}>{e.columns.amount}</th>
              <th className={cn(HEAD, "w-[160px]")}>{e.columns.invoice}</th>
              {editable ? <th className={cn(HEAD, "w-0")} /> : null}
            </tr>
          </thead>
          <tbody>
            {plan.milestones.length === 0 ? (
              <tr className="border-border border-t">
                <td className={cn(CELL, "pt-3 text-ink-3")} colSpan={columns}>
                  {e.noRows}
                </td>
              </tr>
            ) : null}
            {plan.milestones.map((m, i) => {
              const label = rowName(m.id);
              const order = m.changeOrder === null ? null : (orders.get(m.changeOrder) ?? null);
              const share = m.changeOrder === null && whole !== null ? percentOf(m.amount, whole) : null;
              const payment = paid.get(m.id) ?? null;
              // Paid in e-conomic: a mark would add nothing, so none is offered.
              const paidThere = payment?.from === "economic" && payment.row.state === "paid";
              return (
                <tr key={m.id} className="border-border border-t" data-row={m.id} data-invoiced={m.invoice === null ? undefined : ""}>
                  <td className={CELL} data-fix={`name-${m.id}`} data-label={e.columns.name}>
                    <TextField
                      value={m.name}
                      label={`${e.columns.name}, ${fill(e.rowLabel, { n: i + 1 })}`}
                      max={PAYMENT_PLAN_LIMITS.name}
                      disabled={!editable}
                      onValue={(v) => change((x) => setMilestone(x, m.id, { name: v }), `name:${m.id}`)}
                    />
                    {m.changeOrder !== null ? (
                      <span className="mt-1 block text-note text-ink-3">
                        {fill(e.changeOrder, { number: order?.order.number ?? t.paymentPlans.unknown })}
                      </span>
                    ) : null}
                  </td>
                  <td className={CELL} data-label={e.columns.phase}>
                    <select
                      className={cn(SELECT, NARROW)}
                      aria-label={`${e.columns.phase}, ${label}`}
                      disabled={!editable}
                      value={m.phase ?? ""}
                      onChange={(ev) => change((x) => setMilestone(x, m.id, { phase: ev.target.value === "" ? null : ev.target.value }))}
                    >
                      <option value="">{e.noPhase}</option>
                      {/* A phase the lifecycle doesn't have (an organization's own, or one since taken out) stays, by its key. */}
                      {m.phase !== null && !(PHASES as readonly string[]).includes(m.phase) ? (
                        <option value={m.phase}>{m.phase}</option>
                      ) : null}
                      {PHASES.map((phase) => (
                        <option key={phase} value={phase}>
                          {phaseName(lang, phase)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className={CELL} data-fix={`due-${m.id}`} data-label={e.columns.due}>
                    <DayField
                      className={cn(FIELD, NARROW)}
                      aria-label={`${e.columns.due}, ${label}`}
                      disabled={!editable}
                      day={m.due}
                      onDay={(due) => change((x) => setMilestone(x, m.id, { due }), `due:${m.id}`)}
                    />
                  </td>
                  <td className={cn(CELL, "text-right")} data-label={e.columns.share}>
                    {share !== null && whole !== null ? (
                      <NumberField
                        t={t}
                        lang={lang}
                        field="percent"
                        value={share}
                        label={fill(stated ? e.agreed.shareLabel : e.shareLabel, { name: label })}
                        disabled={!editable || m.invoice !== null}
                        onValue={(v) => change((x) => setMilestone(x, m.id, { amount: shareOf(whole, v) }), `share:${m.id}`)}
                      />
                    ) : (
                      <span className="inline-block pt-1.5 text-ink-3">–</span>
                    )}
                  </td>
                  <td className={cn(CELL, "text-right")} data-fix={`amount-${m.id}`} data-label={e.columns.amount}>
                    <NumberField
                      t={t}
                      lang={lang}
                      field="budgetCost"
                      value={m.amount}
                      label={`${e.columns.amount}, ${label}`}
                      disabled={!editable}
                      onValue={(v) => change((x) => setMilestone(x, m.id, { amount: v }), `amount:${m.id}`)}
                    />
                  </td>
                  <td className={CELL} data-fix={`invoice-${m.id}`} data-label={e.columns.invoice}>
                    <TextField
                      value={m.invoice ?? ""}
                      label={`${e.columns.invoice}, ${label}`}
                      max={PAYMENT_PLAN_LIMITS.invoice}
                      disabled={!editable}
                      describedBy={paid.has(m.id) ? `paid-${m.id}` : undefined}
                      onValue={(v) => change((x) => setMilestone(x, m.id, { invoice: v === "" ? null : v }), `invoice:${m.id}`)}
                    />
                    {payment ? (
                      <PaymentLine
                        t={t}
                        lang={lang}
                        id={`paid-${m.id}`}
                        payment={payment}
                        label={label}
                        editable={editable}
                        setDay={(day) => change((x) => markPaid(x, m.id, day), `paid:${m.id}`)}
                      />
                    ) : null}
                  </td>
                  {editable ? (
                    <td className={cn(CELL, "payment-plan-row-actions whitespace-nowrap")}>
                      {paidThere ? null : (
                        <RowButton
                          aria-label={fill(w.mark, { name: label })}
                          aria-pressed={m.paid !== undefined}
                          className="aria-pressed:text-good aria-pressed:hover:text-good"
                          onClick={() => {
                            if (m.paid !== undefined) {
                              change((x) => markPaid(x, m.id, null));
                              setMessage({ text: fill(w.unmarked, { name: label }), undo: true });
                            } else {
                              change((x) => markPaid(x, m.id, today));
                              setMessage({ text: fill(w.marked, { name: label, date: formatDate(lang, today) }), undo: true });
                            }
                          }}
                        >
                          <Icon name="check" />
                        </RowButton>
                      )}
                      <RowButton
                        aria-label={fill(e.up, { name: label })}
                        disabled={i === 0}
                        onClick={() => change((x) => moveMilestone(x, m.id, -1))}
                      >
                        <Icon name="up" />
                      </RowButton>
                      <RowButton
                        aria-label={fill(e.down, { name: label })}
                        disabled={i === plan.milestones.length - 1}
                        onClick={() => change((x) => moveMilestone(x, m.id, 1))}
                      >
                        <Icon name="down" />
                      </RowButton>
                      <RowButton
                        aria-label={fill(e.remove, { name: label })}
                        onClick={() => {
                          change((x) => removeMilestones(x, [m.id]));
                          setMessage({ text: fill(c.removed, { name: label }), undo: true });
                        }}
                      >
                        <Icon name="remove" />
                      </RowButton>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            <tr className="payment-plan-total border-border border-t font-medium">
              <td className={cn(CELL, "pt-3")} colSpan={4}>
                {e.total}
              </td>
              <td className={cn(CELL, "pt-3 pr-[9px] text-right tabular-nums")}>{amount(lang, paymentPlanFigures(plan).planned)}</td>
              <td className={CELL} colSpan={editable ? 2 : 1} />
            </tr>
          </tbody>
        </table>
      </ScrollX>
      {editable ? (
        <div className="border-border border-t px-5 py-3">
          <QuietButton
            onClick={() => change((x) => addMilestones(x, [newMilestone({ name: fill(e.newRow, { n: x.milestones.length + 1 }) })]))}
            disabled={plan.milestones.length >= PAYMENT_PLAN_LIMITS.milestones}
          >
            <Icon name="plus" />
            {e.add}
          </QuietButton>
        </div>
      ) : null}
    </Panel>
  );
}
