import {
  BUDGET_LIMITS,
  type BudgetComparison,
  budgetFigures,
  changeOrderTotals,
  compareBudgets,
  type Dec,
  parseDecimal,
  rebaseRevision,
  revisionOf,
  withChangeOrders,
  withoutChangeOrders,
} from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, formatPercent, type Lang } from "@omnie/localization";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { MoreMenu } from "../components/more-menu.tsx";
import { FIELD, FIELD_LABEL, H3, LINK, LOCKED_FIELDS, PageHead, QUIET_CELLS } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import {
  addLine,
  BUDGET_KIND,
  type BudgetWorking,
  budgetChains,
  budgetFlaws,
  budgetOf,
  type Chain,
  changeOrdersBeside,
  type KeptBudget,
  ratioPoints,
  reasonFor,
  removeLine,
  type Step,
  sameBudget,
  setLine,
  setReason,
  setRevenue,
  signedOf,
  stageName,
  tidyBudget,
} from "../lib/budget.ts";
import type { BudgetFile } from "../lib/budget-file.ts";
import { budgetNumber, calculate, calculationOf, newId, plain } from "../lib/calculation.ts";
import type { KeptChangeOrder } from "../lib/change-order.ts";
import { useHeldHeight } from "../lib/held-height.ts";
import { MAC } from "../lib/platform.ts";
import { mayApprove, mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, type VersionInfo } from "../lib/records.ts";
import { shortDay } from "../lib/short-day.ts";
import { useUndoKey } from "../lib/undo-key.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { SAME, SheetMessage, type SheetSaid, useKeepNext, useRecordSheet } from "./as-sheet.tsx";
import { Approve, History, RowButton } from "./calculation-editor.tsx";
import { fieldInError, NARROW, NameField, NumberField, TextArea } from "./calculation-fields.tsx";
import { Answer, amount, Beside, KIND as CALCULATION, FailureBanner, FIGURES, failureText, money } from "./record-words.tsx";

// One project budget (module 3): its revenue and the cost of each budget line, with DB and DG worked out by
// @omnie/finance as the portal does on saving. An original is made from the sold calculation; once approved it is frozen,
// and a change is a revision of it, which says why and is set beside the budget it revises, line by line. Each change is a
// step that Undo takes back. What is to be looked at before it is approved is said in place, each with its way to the fix:
// a revision made from a budget revised since is moved onto the newest in one step. The project's signed change orders
// are taken in, or out again, in a press (module 4); one a revision doesn't take in yet is said. Saved and approved as the
// calculation is (ADR-0010), whose parts it shares.

/** What the editor opens: a kept budget, or a new one not saved yet, `key` telling new ones apart. */
export type OpenedBudget =
  | { readonly kind: "stored"; readonly id: string }
  | { readonly kind: "new"; readonly key: string; readonly working: BudgetWorking };

/** Changes not saved yet, kept when the person goes back to the list or to another place: in this page's memory only,
 * one per budget, put back when it is opened again. Closing the page asks first. */
export interface UnsavedBudget {
  readonly opened: OpenedBudget;
  readonly from: { readonly id: string; readonly version: number } | null;
  readonly working: BudgetWorking;
}
const drafts = new Map<string, UnsavedBudget>();
export const budgetDraftKey = (opened: OpenedBudget): string => (opened.kind === "stored" ? opened.id : `new:${opened.key}`);
export const keptBudgetDrafts = (): ReadonlyMap<string, UnsavedBudget> => drafts;
let editing = false;
const ask = (e: BeforeUnloadEvent) => e.preventDefault();
function guard(): void {
  if (editing || drafts.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}
holdsUnsaved(() => editing || drafts.size > 0);
function keepDraft(key: string, draft: UnsavedBudget | null): void {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  guard();
}

/** A project as the page names it: its number and name, or its number where the list doesn't have it. */
export const projectLabel = (projects: readonly { readonly number: string; readonly name: string }[], number: string): string => {
  const p = projects.find((x) => x.number === number);
  return p ? `${p.number} ${p.name}`.trim() : number;
};

/** The step a budget being worked on is, or would be, in its project's chain. */
export function stepOf(working: BudgetWorking, id: string | null, approved: boolean, chain: Chain | null): number {
  // An approved one in the chain is its step; one beside it (forked) is the step it would have been.
  const at = approved && id ? chain?.approved.find((s) => s.head.id === id) : undefined;
  if (at) return at.step;
  if (working.budget.stage === "original") return 0;
  const basis = chain?.approved.find((s) => s.head.id === working.budget.basis.id);
  return basis ? basis.step + 1 : Math.max(1, chain?.approved.length ?? 1);
}

const percent = (lang: Lang, d: Dec): string => formatPercent(lang, d.toDecimalPlaces(4).toFixed(), 1);
/** A change in an amount, with its sign. */
const signed = (lang: Lang, d: Dec): string => (d.isPositive() && !d.isZero() ? `+${amount(lang, d)}` : amount(lang, d));

const CELL = "px-2 py-1.5 align-top pointer-coarse:py-1.5 pointer-coarse:align-middle";
const HEAD = "px-2 pt-2 pb-1.5 text-left align-bottom font-medium text-note text-ink-3";

type Loaded = { readonly state: "loading" } | { readonly state: "failed"; readonly failure: RecordsFailure } | { readonly state: "ready" };

export function BudgetEditor({
  t,
  lang,
  records,
  role,
  projects,
  opened,
  kept,
  calculations,
  changeOrders = [],
  close,
  open,
  changed,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  opened: OpenedBudget;
  /** The organization's budgets as the list last read them: the chain, and what a revision is set beside. */
  kept: readonly KeptBudget[];
  /** The organization's calculations: the one an original is made from, by name. */
  calculations: readonly RecordHead[];
  /** The organization's change orders as the list last read them: the project's signed ones, taken in (module 4). */
  changeOrders?: readonly KeptChangeOrder[];
  close: () => void;
  open: (opened: OpenedBudget) => void;
  /** Something was saved or approved: the list is read again. The record's id: a new one is, from then on, itself where the place next opens it. */
  changed: (id: string) => void;
}) {
  const b = t.budgets;
  const e = b.editor;
  const c = t.calculation;
  const [resumed] = useState(() => drafts.get(budgetDraftKey(opened)) ?? null);
  const [loaded, setLoaded] = useState<Loaded>(opened.kind === "new" ? { state: "ready" } : { state: "loading" });
  const [head, setHead] = useState<RecordHead | null>(null);
  const [names, setNames] = useState<Names>({});
  const [saved, setSaved] = useState<BudgetWorking | null>(null);
  const [working, setWorking] = useState<BudgetWorking | null>(resumed?.working ?? (opened.kind === "new" ? opened.working : null));
  // For an original, the price of the sold calculation it is made from, read at that version: a revenue that differs
  // from it is something to look at (the audit of 2026-12-21).
  const soldBasis = working?.budget.stage === "original" && working.budget.basis.kind === "calculation" ? working.budget.basis : null;
  const soldId = soldBasis?.id ?? null;
  const soldVersion = soldBasis?.version ?? 0;
  const soldKey = soldId === null ? null : `${soldId}:${soldVersion}`;
  const [sold, setSold] = useState<{ readonly key: string; readonly price: Dec | null } | null>(null);
  useEffect(() => {
    if (soldId === null || soldKey === null) return;
    let live = true;
    void records.get(CALCULATION, soldId, soldVersion).then((got) => {
      const read = got.ok ? calculationOf(got.value.body) : null;
      const price = read ? calculate(read.calculation).price : null;
      if (live) setSold({ key: soldKey, price: price?.known ? price.value : null });
    });
    return () => {
      live = false;
    };
  }, [soldId, soldVersion, soldKey, records]);
  const [undo, setUndo] = useState<{ readonly steps: readonly BudgetWorking[]; readonly key: string | null }>({ steps: [], key: null });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<RecordsFailure | null>(null);
  const [message, setMessage] = useState<SheetSaid | null>(resumed ? { text: c.resumed } : null);
  const [note, setNote] = useState("");
  const [viewing, setViewing] = useState<number | null>(null);
  const [versions, setVersions] = useState<readonly VersionInfo[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const projectId = useId();

  const id = head?.id ?? (opened.kind === "stored" ? opened.id : null);
  const load = useCallback(
    async (recordId: string, version?: number, keep?: BudgetWorking) => {
      setLoaded({ state: "loading" });
      const got = await records.get(BUDGET_KIND, recordId, version);
      if (!got.ok) {
        setLoaded({ state: "failed", failure: got.failure });
        return;
      }
      const read = budgetOf(got.value.body);
      if (!read) {
        setLoaded({ state: "failed", failure: { code: "unexpected" } });
        return;
      }
      const at: BudgetWorking = { budget: read.budget, project: got.value.head.project };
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
        setFailure({ code: got.head.state === "approved" ? "approved" : "conflict", head: got.head, names: got.names });
      }
    });
  }, []);

  const dirty = working !== null && (saved === null || !sameBudget(working.budget, saved.budget) || working.project !== saved.project);
  const approved = head?.state === "approved";
  const editable = mayWrite(role, "budget") && !approved && viewing === null && loaded.state === "ready";

  const keep = useRef<{ readonly key: string; readonly draft: UnsavedBudget | null }>({ key: budgetDraftKey(opened), draft: null });
  const stored: OpenedBudget = head ? { kind: "stored", id: head.id } : opened;
  keep.current = {
    key: budgetDraftKey(stored),
    draft:
      dirty && working && viewing === null ? { opened: stored, from: head ? { id: head.id, version: head.version } : null, working } : null,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept as it is when the editor goes.
  useEffect(() => {
    drafts.delete(budgetDraftKey(opened));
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
  const chain = useMemo(() => (project === null ? null : (budgetChains(kept).get(project) ?? null)), [kept, project]);
  const basisKept = working?.budget.stage === "revision" ? (kept.find((k) => k.head.id === working.budget.basis.id) ?? null) : null;
  const figures = useMemo(() => (working ? budgetFigures(working.budget) : null), [working]);
  const comparison: BudgetComparison | null = useMemo(
    () => (working && basisKept ? compareBudgets(basisKept.budget, working.budget) : null),
    [working, basisKept],
  );

  const step = (next: (w: BudgetWorking) => BudgetWorking, key: string | null = null) => {
    if (!working || !editable) return;
    const after = next(working);
    if (after === working) return;
    setUndo((u) => (key !== null && u.key === key ? u : { steps: [...u.steps.slice(-99), working], key }));
    setWorking(after);
    setMessage(null);
  };
  const change = (fn: (x: BudgetWorking["budget"]) => BudgetWorking["budget"], key: string | null = null) =>
    step((w) => {
      const budget = fn(w.budget);
      return budget === w.budget ? w : { ...w, budget };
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

  /** Puts the person in the field a fix is about, where it can be changed. */
  const goTo = (fix: string) => {
    const at = root.current?.querySelector<HTMLElement>(`[data-fix="${fix}"]`);
    const field = at?.matches("input, select, textarea") ? at : at?.querySelector<HTMLElement>("input, select, textarea");
    (field ?? at)?.scrollIntoView({ block: "center" });
    if (field && !(field as HTMLInputElement).disabled) field.focus();
  };

  const stepNow = working ? stepOf(working, id, approved, chain) : 0;
  const stage = stageName(t, stepNow);
  const heading = fill(e.heading, { project: project === null ? e.chooseProject : projectLabel(projects, project), stage });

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
    if (working.budget.stage === "revision" && working.budget.reason.trim() === "") {
      setMessage({ text: e.flaw["no-reason"], alert: true });
      goTo("reason");
      return false;
    }
    const body = tidyBudget(working.budget);
    const title = plain(fill(e.recordTitle, { project: projectLabel(projects, working.project), stage }), 200);
    const draft = { title, project: working.project, body, note: note.trim() || null };
    setBusy(true);
    setFailure(null);
    const done = head ? await records.save(BUDGET_KIND, head.id, on ?? head.version, draft) : await records.create(BUDGET_KIND, draft);
    setBusy(false);
    if (!done.ok) {
      setFailure(done.failure);
      return false;
    }
    const now: BudgetWorking = { budget: body, project: working.project };
    setHead(done.value.record);
    setNames((n) => ({ ...n, ...done.value.names }));
    setSaved(now);
    setWorking(now);
    setNote("");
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
    const got = await records.history(BUDGET_KIND, id);
    if (got.ok) setVersions(got.value);
    else setFailure(got.failure);
  };
  /** A revision made from a budget revised since: its changes moved onto the budget in force, in one step. */
  const moveOnto = (current: Step) => {
    if (!basisKept) return;
    step((w) => ({
      ...w,
      // A change order both took in is counted once: the content of each is given.
      budget: rebaseRevision(
        basisKept.budget,
        w.budget,
        current.budget,
        { id: current.head.id, version: current.head.version },
        new Map(changeOrders.map((k) => [k.head.id, k.order])),
      ),
    }));
    setMessage({ text: fill(e.moved, { stage: stageName(t, current.step) }), undo: true });
  };

  const basisCalculation =
    working?.budget.basis.kind === "calculation" ? calculations.find((x) => x.id === working.budget.basis.id) : undefined;
  const basisStep = basisKept ? chain?.approved.find((s) => s.head.id === basisKept.head.id) : undefined;
  const basisStage = stageName(t, basisStep?.step ?? Math.max(0, stepNow - 1));
  const madeFrom =
    working?.budget.basis.kind === "calculation"
      ? fill(e.fromCalculation, { title: basisCalculation?.title ?? "…", version: working.budget.basis.version })
      : fill(e.fromBudget, {
          stage: basisStage,
          when: basisKept ? formatDateTime(lang, basisKept.head.approvedAt ?? basisKept.head.updatedAt) : "–",
        });
  /** The budget as the page shows it, saved or not, worked in as a spreadsheet: named by the project's number and the step,
   * never by the project's name. */
  const sheetFile = (w: BudgetWorking, when: string): BudgetFile => ({
    title: heading,
    madeFrom,
    stage,
    beforeStage: basisKept ? basisStage : null,
    budget: w.budget,
    before: basisKept?.budget ?? null,
    when,
  });
  const keepNext = useKeepNext(editable && dirty, save, () => setMessage({ text: t.sheetBack.kept, undo: true }));
  const sheet = useRecordSheet({
    keep: keepNext,
    t,
    lang,
    returns: budgetDraftKey(stored),
    // A revision's sheet is set beside the budget it revises: read with the list.
    ready: loaded.state === "ready" && working !== null && (working.budget.stage !== "revision" || basisKept !== null),
    editable,
    load: async () => {
      const { BUDGET_FILE_MARK, budgetBook, budgetFromSheet } = await import("../lib/budget-file.ts");
      if (!working) throw new Error("no budget");
      return {
        mark: BUDGET_FILE_MARK,
        words: [b.file.name, ...(project === null ? [] : [project]), stage],
        book: (when) => budgetBook(t, sheetFile(working, when)),
        read: (rows) => {
          const got = budgetFromSheet(t, lang, rows, sheetFile(working, ""));
          return got.ok ? { ok: true, value: got.value === working.budget ? SAME : () => change(() => got.value) } : got;
        },
      };
    },
    say: setMessage,
  });

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  // Kept, it waits for who approves: said to who can't do it.
  const writes = mayWrite(role, "budget");
  const approves = mayApprove(role, "budget");
  const nameOf = (person: string | null) => (person ? (names[person] ?? c.someone) : c.someone);
  const roleName = (r: string | null) => (r ? (t.portal.roles[r as keyof DesktopUi["portal"]["roles"]] ?? r) : "");
  const leave = (
    <button type="button" className={LINK} onClick={close}>
      {b.back}
    </button>
  );
  if (loaded.state === "loading" && !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <Reading>{b.reading}</Reading>
      </div>
    );
  }
  if (loaded.state === "failed" || !working || !figures) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <p className="banner critical" role="alert">
          {failureText(t, loaded.state === "failed" ? loaded.failure : { code: "unexpected" }, "budget")}
        </p>
      </div>
    );
  }

  const budget = working.budget;
  const current = chain?.current ?? null;
  const isCurrent = approved && current?.head.id === head?.id;
  // A revision of this one already begun, saved or in this page's memory: opened rather than a second one started.
  const begun = head
    ? ([...drafts.values()].find((d) => d.opened.kind === "new" && d.working.budget.basis.id === head.id)?.opened ??
      chain?.drafts.find((d) => d.budget.basis.id === head.id && !d.stale)?.head.id ??
      null)
    : null;
  const beside = project === null ? null : changeOrdersBeside(project, changeOrders, budget);
  const flaws =
    !approved && viewing === null
      ? budgetFlaws(working, basisKept?.budget ?? null, chain, beside?.waiting.length ?? 0, sold?.key === soldKey ? sold.price : null)
      : [];
  const ce = b.changeOrders;
  /** Signed change orders taken in, in one step: the reason, where none is written yet, says which. */
  const takeIn = (orders: readonly KeptChangeOrder[]) => {
    if (orders.length === 0) return;
    change((x) => {
      const y = withChangeOrders(x, orders.map(signedOf));
      return y.reason.trim() === "" ? setReason(y, reasonFor(t, orders)) : y;
    });
    const numbers = orders.map((k) => k.order.number).join(", ");
    setMessage({ text: fill(orders.length === 1 ? ce.taken1 : ce.takenMany, { numbers }), undo: true });
  };
  const takeOut = (order: KeptChangeOrder) => {
    change((x) => withoutChangeOrders(x, [signedOf(order)], basisKept?.budget ?? null));
    setMessage({ text: fill(ce.takenOut, { number: order.order.number }), undo: true });
  };
  // The project is chosen only for a new original whose calculation was sold before the project had a number.
  const projectFree = editable && head === null && opened.kind === "new" && opened.working.project === null;
  return (
    <div ref={root} className={cn("budget-editor grid grid-cols-[minmax(0,1fr)] gap-4 pb-24", LOCKED_FIELDS, QUIET_CELLS)}>
      {sheet.parts}
      <PageHead
        parent={{ label: b.back, go: close }}
        className="mb-0"
        title={heading}
        beside={
          <span
            className={cn("budget-state inline-flex items-center gap-1.5 font-medium text-body", approved ? "text-good" : "text-ink-2")}
          >
            {approved ? <Icon name="check" size={15} /> : null}
            {approved
              ? isCurrent
                ? e.current
                : c.state.approved
              : dirty && head
                ? c.unsaved
                : head && writes && !approves
                  ? e.waits
                  : c.state.draft}
          </span>
        }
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
            {isCurrent && head && mayWrite(role, "budget") && viewing === null ? (
              begun ? (
                <Button type="button" size="sm" onClick={() => open(typeof begun === "string" ? { kind: "stored", id: begun } : begun)}>
                  {e.openRevision}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    open({
                      kind: "new",
                      key: newId(),
                      working: { budget: revisionOf(budget, { id: head.id, version: head.version }), project: head.project },
                    })
                  }
                >
                  <Icon name="plus" />
                  {e.revise}
                </Button>
              )
            ) : null}
            {head && !approved && viewing === null && approves ? (
              <Approve
                t={t}
                records={records}
                kind="budget"
                head={head}
                dirty={dirty}
                title={heading}
                done={(h, n) => {
                  setHead(h);
                  setNames((all) => ({ ...all, ...n }));
                  setVersions(null);
                  setMessage(null);
                  changed(h.id);
                }}
                unsavedFirst={() => setMessage({ text: c.approveUnsaved })}
              />
            ) : null}
          </>
        }
      />

      {failure ? (
        <FailureBanner
          t={t}
          lang={lang}
          kind="budget"
          failure={failure}
          nameOf={nameOf}
          takeTheirs={takeTheirs}
          saveOnTop={(v) => void save(v)}
          busy={busy}
        />
      ) : null}
      {message ? <SheetMessage t={t} said={message} undo={undo.steps.length > 0 ? back : null} className="budget-message" /> : null}
      {viewing !== null ? (
        <p className="banner note m-0" role="status">
          {fill(c.showing, { version: viewing })}{" "}
          <button type="button" className={LINK} onClick={() => showVersion(null)}>
            {c.showNewest}
          </button>
        </p>
      ) : approved && head ? (
        <p className="banner note m-0 budget-approved" role="note">
          {fill(c.approved, {
            when: formatDateTime(lang, head.approvedAt ?? head.updatedAt),
            name: nameOf(head.approvedBy),
            role: roleName(head.approvedRole),
            note: head.approvedNote ?? "",
          })}{" "}
          {isCurrent || !current ? e.approvedReadOnly : fill(e.approvedOlder, { stage: stageName(t, current.step) })}
        </p>
      ) : !mayWrite(role, "budget") ? (
        <p className="banner note m-0" role="note">
          {e.readOnly}
        </p>
      ) : null}
      {chain?.current
        ? chain.forked.map((k) => (
            <Forked key={k.head.id} t={t} chain={chain} forked={k} kept={kept} writes={mayWrite(role, "budget")} open={open} />
          ))
        : null}

      {historyOpen && id ? (
        <History t={t} lang={lang} versions={versions} current={viewing ?? head?.version ?? null} show={showVersion} />
      ) : null}

      <Panel className="grid gap-4 p-5 @min-[760px]/work:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <p className="m-0 text-body text-ink-2 @min-[760px]/work:col-span-2 budget-basis">{madeFrom}</p>
        <div className="grid content-start gap-1.5">
          <label className={FIELD_LABEL} htmlFor={projectId}>
            {e.project}
          </label>
          {projectFree ? (
            <ProjectField
              t={t}
              id={projectId}
              projects={projects}
              value={project}
              none={e.chooseProject}
              onChange={(next) => step((w) => ({ ...w, project: next }))}
            />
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
        <div className="grid content-start gap-1.5" data-fix="revenue">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.revenue}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field="amount"
            value={budget.revenue}
            label={e.revenue}
            disabled={!editable}
            onValue={(v) => change((x) => setRevenue(x, v), "revenue")}
          />
          <span className="text-note text-ink-3">{e.revenueNote}</span>
        </div>
      </Panel>

      <dl aria-label={e.figures} className={FIGURES}>
        <Answer label={e.revenue} value={money(lang, figures.cost.plus(figures.margin))} note={null} />
        <Beside label={e.cost} value={money(lang, figures.cost)} />
        <Beside label={e.margin} short="DB" value={money(lang, figures.margin)} />
        <Beside
          label={e.ratio}
          short="DG"
          value={figures.ratio.known ? percent(lang, figures.ratio.value) : null}
          note={
            comparison?.ratio.change && basisKept
              ? fill(e.ratioChange, { change: ratioPoints(lang, comparison.ratio.change), stage: stageName(t, basisStep?.step ?? 0) })
              : figures.ratio.known
                ? null
                : e.noRatio
          }
        />
      </dl>

      <Lines t={t} lang={lang} budget={budget} comparison={comparison} editable={editable} change={change} setMessage={setMessage} />

      {beside && (beside.taken.length > 0 || beside.waiting.length > 0 || beside.pending.length > 0 || beside.foreign.length > 0) ? (
        <ChangeOrdersPanel
          t={t}
          lang={lang}
          beside={beside}
          currency={budget.currency}
          basis={basisKept?.budget ?? null}
          revision={budget.stage === "revision"}
          editable={editable}
          takeIn={takeIn}
          takeOut={takeOut}
        />
      ) : null}

      <Panel aria-labelledby="budget-reason" className="grid gap-2 px-5 pt-1 pb-4">
        <PanelHead
          id="budget-reason"
          className="px-0"
          title={budget.stage === "revision" ? e.reason : e.note}
          description={budget.stage === "revision" ? e.reasonHint : e.noteHint}
        />
        <div data-fix="reason">
          <TextArea
            value={budget.reason}
            label={budget.stage === "revision" ? e.reason : e.note}
            max={BUDGET_LIMITS.reason}
            disabled={!editable}
            rows={3}
            onValue={(v) => change((x) => setReason(x, v), "reason")}
          />
        </div>
      </Panel>

      {!approved && viewing === null ? (
        <Look
          t={t}
          flaws={flaws}
          ready={head !== null && !dirty && mayApprove(role, "budget")}
          said={(f) => {
            switch (f.kind) {
              case "exists":
                return {
                  stop: true,
                  text: fill(e.flaw.exists, { stage: stageName(t, f.current.step) }),
                  fix: {
                    label: fill(e.fix.exists, { stage: stageName(t, f.current.step) }),
                    run: () => open({ kind: "stored", id: f.current.head.id }),
                  },
                };
              case "stale":
                return {
                  stop: true,
                  text: fill(e.flaw.stale, { stage: stageName(t, f.current.step) }),
                  fix:
                    basisKept && editable
                      ? { label: fill(e.fix.stale, { stage: stageName(t, f.current.step) }), run: () => moveOnto(f.current) }
                      : null,
                };
              case "no-project":
                return {
                  stop: true,
                  text: e.flaw["no-project"],
                  fix: projectFree ? { label: e.fix["no-project"], run: () => goTo("project") } : null,
                };
              case "no-reason":
                return {
                  stop: true,
                  text: e.flaw["no-reason"],
                  fix: editable ? { label: e.fix["no-reason"], run: () => goTo("reason") } : null,
                };
              case "negative-revenue":
                return {
                  stop: true,
                  text: e.flaw["negative-revenue"],
                  fix: editable ? { label: e.fix["negative-revenue"], run: () => goTo("revenue") } : null,
                };
              case "unnamed":
                return {
                  stop: false,
                  text: fill(e.flaw.unnamed, { number: f.number }),
                  fix: editable ? { label: e.fix.unnamed, run: () => goTo(`line-${f.number}`) } : null,
                };
              case "loss":
                return { stop: false, warn: true, text: fill(e.flaw.loss, { amount: amount(lang, figures.margin.negated()) }), fix: null };
              case "off-calculation": {
                const by = parseDecimal(f.by);
                return {
                  stop: false,
                  warn: true,
                  text: fill(by.isNegative() ? e.flaw["off-calculation-under"] : e.flaw["off-calculation-over"], {
                    amount: amount(lang, by.abs()),
                    price: amount(lang, parseDecimal(f.price)),
                  }),
                  fix: editable ? { label: e.fix["off-calculation"], run: () => change((x) => setRevenue(x, f.price), "revenue") } : null,
                };
              }
              case "unchanged":
                return { stop: false, text: fill(e.flaw.unchanged, { stage: stageName(t, basisStep?.step ?? 0) }), fix: null };
              case "change-orders-waiting":
                return {
                  stop: false,
                  text: f.count === 1 ? e.flaw["change-order-waiting"] : fill(e.flaw["change-orders-waiting"], { count: f.count }),
                  fix:
                    editable && beside
                      ? {
                          label: f.count === 1 ? e.fix["change-order-waiting"] : e.fix["change-orders-waiting"],
                          run: () => takeIn(beside.waiting),
                        }
                      : null,
                };
            }
          }}
        />
      ) : null}

      {chain ? <ChainPanel t={t} lang={lang} chain={chain} shown={id} open={open} /> : null}

      {editable && dirty ? (
        <form
          className="save-bar liquid sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
          onSubmit={(ev: FormEvent) => {
            ev.preventDefault();
            void save();
          }}
        >
          <span className="font-medium text-body text-ink-2">{c.unsaved}</span>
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
            onChange={(ev) => setNote(plain(ev.target.value, 500))}
          />
          <Button type="submit" size="sm" disabled={busy} aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}>
            {busy ? c.saving : c.save}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

// ── The lines, beside the budget a revision revises ─────────────────────────────────────────────────────────────────────

function Lines({
  t,
  lang,
  budget,
  comparison,
  editable,
  change,
  setMessage,
}: {
  t: DesktopUi;
  lang: Lang;
  budget: BudgetWorking["budget"];
  comparison: BudgetComparison | null;
  editable: boolean;
  change: (fn: (x: BudgetWorking["budget"]) => BudgetWorking["budget"], key?: string | null) => void;
  setMessage: (m: { readonly text: string; readonly undo?: boolean; readonly alert?: boolean } | null) => void;
}) {
  const e = t.budgets.editor;
  const c = t.calculation;
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const byNumber = new Map((comparison?.lines ?? []).map((l) => [l.number, l]));
  const removed = (comparison?.lines ?? []).filter((l) => l.after === null);
  const add = (ev: FormEvent) => {
    ev.preventDefault();
    const n = budgetNumber(number);
    if (n === null) {
      setProblem(c.budgetNumberBad);
      return;
    }
    if (budget.lines.some((l) => l.number === n)) {
      setProblem(fill(c.budgetNumberTaken, { number: n }));
      return;
    }
    change((x) => addLine(x, n, name));
    setNumber("");
    setName("");
    setProblem(null);
  };
  // Which way a line's cost moved, by the arrow and in words (the audit of 2026-12-20), in plain ink: a cost up can come
  // with a revenue up by more (a signed aftaleseddel taken in), so a line alone can't say good or bad. The DG's change,
  // beside the figures, says what it did to the margin (the audit of 2026-12-21, sales 12: red "+15.000" as DG rose).
  const changeCell = (d: Dec | null): ReactNode =>
    d === null || d.isZero() ? (
      <span className="text-ink-3">–</span>
    ) : (
      <span className="budget-change inline-flex items-center justify-end gap-1 text-ink-2">
        <Icon name={d.isNegative() ? "down" : "up"} size={13} className="shrink-0" />
        {signed(lang, d)}
        <span className="sr-only">{d.isNegative() ? e.less : e.more}</span>
      </span>
    );
  const total = budgetFigures(budget).cost;
  return (
    <Panel aria-labelledby="budget-lines">
      <PanelHead id="budget-lines" title={e.lines} info={e.linesNote} />
      <ScrollX className="px-3 pb-2">
        <table className={cn("budget-lines w-full min-w-[620px] border-collapse text-body", comparison && "compared")}>
          <thead>
            <tr>
              <th className={cn(HEAD, "w-[10%]")}>{e.number}</th>
              <th className={HEAD}>{e.name}</th>
              {comparison ? <th className={cn(HEAD, "text-right")}>{e.before}</th> : null}
              <th className={cn(HEAD, "w-[22%] text-right")}>{comparison ? e.now : e.lineCost}</th>
              {comparison ? <th className={cn(HEAD, "text-right")}>{e.change}</th> : null}
              {editable ? <th className={HEAD} /> : null}
            </tr>
          </thead>
          <tbody>
            {budget.lines.map((l) => {
              const was = byNumber.get(l.number);
              return (
                <tr key={l.number} className="border-border border-t" data-line={l.number}>
                  <td className={cn(CELL, "budget-no pt-3 tabular-nums")}>{l.number}</td>
                  <td className={cn(CELL, "budget-name")} data-fix={`line-${l.number}`}>
                    <NameField
                      value={l.name}
                      label={`${e.name}, ${l.number}`}
                      max={BUDGET_LIMITS.name}
                      disabled={!editable}
                      onValue={(v) => change((x) => setLine(x, l.number, { name: v }), `line-name:${l.number}`)}
                    />
                  </td>
                  {comparison ? (
                    <td className={cn(CELL, "budget-before pt-3 text-right text-ink-2 tabular-nums")} data-label={e.before}>
                      {was?.before ? amount(lang, was.before) : <span className="text-ink-3">{e.added}</span>}
                    </td>
                  ) : null}
                  <td className={cn(CELL, "budget-cost")}>
                    <NumberField
                      t={t}
                      lang={lang}
                      field="budgetCost"
                      value={l.cost}
                      label={`${e.lineCost}, ${l.number}`}
                      disabled={!editable}
                      onValue={(v) => change((x) => setLine(x, l.number, { cost: v }), `line-cost:${l.number}`)}
                    />
                  </td>
                  {comparison ? (
                    <td className={cn(CELL, "budget-moved pt-3 text-right tabular-nums")}>{changeCell(was?.change ?? null)}</td>
                  ) : null}
                  {editable ? (
                    <td className={cn(CELL, "budget-act w-0")}>
                      <RowButton
                        aria-label={fill(e.removeLine, { number: l.number })}
                        onClick={() => {
                          change((x) => removeLine(x, l.number));
                          setMessage({ text: fill(c.removed, { name: `${l.number} ${l.name}`.trim() }), undo: true });
                        }}
                      >
                        <Icon name="remove" />
                      </RowButton>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            {removed.map((l) => (
              <tr key={`removed:${l.number}`} className="budget-removed border-border border-t text-ink-3">
                <td className={cn(CELL, "budget-no pt-3 tabular-nums")}>{l.number}</td>
                <td className={cn(CELL, "budget-name pt-3")}>
                  <s>{l.name}</s>
                </td>
                <td className={cn(CELL, "budget-before pt-3 text-right tabular-nums")} data-label={e.before}>
                  {l.before ? amount(lang, l.before) : "–"}
                </td>
                <td className={cn(CELL, "budget-cost pt-3 text-right")}>{e.removed}</td>
                <td className={cn(CELL, "budget-moved pt-3 text-right tabular-nums")}>{changeCell(l.change)}</td>
                {editable ? <td className={cn(CELL, "budget-act")} /> : null}
              </tr>
            ))}
            <tr className="budget-total border-border border-t font-medium">
              <td className={cn(CELL, "budget-name pt-3")} colSpan={2}>
                {e.total}
              </td>
              {comparison ? (
                <td className={cn(CELL, "budget-before pt-3 text-right tabular-nums")} data-label={e.before}>
                  {comparison.cost.before ? amount(lang, comparison.cost.before) : "–"}
                </td>
              ) : null}
              <td className={cn(CELL, "budget-cost pt-3 pr-[9px] text-right tabular-nums")}>{amount(lang, total)}</td>
              {comparison ? (
                <td className={cn(CELL, "budget-moved pt-3 text-right tabular-nums")}>{changeCell(comparison.cost.change)}</td>
              ) : null}
              {editable ? <td className={cn(CELL, "budget-act")} /> : null}
            </tr>
          </tbody>
        </table>
      </ScrollX>
      {editable ? (
        <form className="flex flex-wrap items-start gap-2 border-border border-t px-5 py-3" onSubmit={add}>
          <input
            type="text"
            className={cn(FIELD, NARROW, "w-[90px]")}
            aria-label={e.number}
            placeholder={e.number}
            maxLength={12}
            value={number}
            aria-invalid={problem ? true : undefined}
            onChange={(ev) => setNumber(ev.target.value)}
          />
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[180px] flex-1")}
            aria-label={e.name}
            placeholder={e.name}
            maxLength={BUDGET_LIMITS.name}
            value={name}
            onChange={(ev) => setName(ev.target.value)}
          />
          <QuietButton type="submit">
            <Icon name="plus" />
            {e.addLine}
          </QuietButton>
          {problem ? (
            <p className="m-0 basis-full text-note text-bad" role="alert">
              {problem}
            </p>
          ) : null}
        </form>
      ) : null}
    </Panel>
  );
}

// ── The project's signed change orders, taken in (module 4) ───────────────────────────────────────────────────────────────

function ChangeOrdersPanel({
  t,
  lang,
  beside,
  currency,
  basis,
  revision,
  editable,
  takeIn,
  takeOut,
}: {
  t: DesktopUi;
  lang: Lang;
  beside: ReturnType<typeof changeOrdersBeside>;
  /** The budget's: one signed in another is said, never taken in. */
  currency: string;
  /** The budget a revision revises: what it took in already isn't this revision's to take out. */
  basis: BudgetWorking["budget"] | null;
  revision: boolean;
  editable: boolean;
  takeIn: (orders: readonly KeptChangeOrder[]) => void;
  takeOut: (order: KeptChangeOrder) => void;
}) {
  const ce = t.budgets.changeOrders;
  const before = new Set((basis?.changeOrders ?? []).map((x) => x.id));
  const mine = beside.taken.filter((k) => !before.has(k.head.id));
  const earlier = beside.taken.filter((k) => before.has(k.head.id));
  const pendingRevenue = changeOrderTotals(beside.pending.map((k) => ({ record: k.head.state, order: k.order }))).pending.revenue;
  const row = (k: KeptChangeOrder, action: ReactNode) => (
    <li
      key={k.head.id}
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-border border-t py-2 text-body"
      data-change-order={k.order.number}
    >
      <span className="font-medium text-ink">{fill(ce.number, { number: k.order.number })}</span>
      <span className="min-w-0 flex-1 truncate text-ink-2">{k.order.description.split("\n")[0]}</span>
      <span className="tabular-nums">{amount(lang, k.figures.cost.plus(k.figures.margin))}</span>
      <span className="text-ink-3 tabular-nums">{`${t.changeOrderRecords.columns.margin} ${amount(lang, k.figures.margin)}`}</span>
      {action}
    </li>
  );
  return (
    <Panel aria-labelledby="budget-change-orders" className="budget-change-orders px-5 pt-1 pb-3">
      <PanelHead
        id="budget-change-orders"
        className="px-0"
        title={ce.title}
        info={revision ? ce.note : ce.noteOriginal}
        actions={
          editable && revision && beside.waiting.length > 1 ? (
            <QuietButton onClick={() => takeIn(beside.waiting)}>
              <Icon name="plus" />
              {ce.takeAll}
            </QuietButton>
          ) : null
        }
      />
      {mine.length > 0 ? (
        <section className="mt-2">
          <h3 className={H3}>{revision ? ce.taken : ce.inBudget}</h3>
          <ul className="m-0 list-none p-0">
            {mine.map((k) =>
              row(
                k,
                editable ? (
                  <QuietButton aria-label={fill(ce.takeOutLabel, { number: k.order.number })} onClick={() => takeOut(k)}>
                    {ce.takeOut}
                  </QuietButton>
                ) : null,
              ),
            )}
          </ul>
        </section>
      ) : null}
      {beside.waiting.length > 0 ? (
        <section className="mt-2">
          <h3 className={H3}>{ce.waiting}</h3>
          <ul className="m-0 list-none p-0">
            {beside.waiting.map((k) =>
              row(
                k,
                editable && revision ? (
                  <QuietButton aria-label={fill(ce.takeLabel, { number: k.order.number })} onClick={() => takeIn([k])}>
                    <Icon name="plus" />
                    {ce.take}
                  </QuietButton>
                ) : null,
              ),
            )}
          </ul>
        </section>
      ) : null}
      {beside.foreign.length > 0 ? (
        <p className="m-0 mt-2 text-body text-warn" role="status">
          {fill(ce.foreign, { numbers: beside.foreign.map((k) => k.order.number).join(", "), currency })}
        </p>
      ) : null}
      {earlier.length > 0 ? (
        <p className="m-0 mt-2 text-body text-ink-3">
          {ce.inBudget}: {earlier.map((k) => k.order.number).join(", ")}
        </p>
      ) : null}
      {beside.pending.length > 0 ? (
        <p className="m-0 mt-2 text-body text-ink-3">
          {fill(beside.pending.length === 1 ? ce.pendingOne : ce.pending, {
            count: beside.pending.length,
            revenue: amount(lang, pendingRevenue),
          })}
        </p>
      ) : null}
    </Panel>
  );
}

// ── What to look at ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Said {
  /** The portal would refuse it: it can't be approved as it is. */
  readonly stop: boolean;
  /** Allowed, but a warning all the same (a loss): said in the warning colour. */
  readonly warn?: boolean;
  readonly text: string;
  readonly fix: { readonly label: string; readonly run: () => void } | null;
}

/** What to look at before a record is approved, each said with its way to the fix: a budget's, or (with its `words`) a
 * change order's. */
export function Look<F extends { readonly kind: string }>({
  t,
  flaws,
  ready,
  said,
  words,
  className = "budget-look",
}: {
  t: DesktopUi;
  flaws: readonly F[];
  ready: boolean;
  said: (f: F) => Said;
  words?: { readonly look: string; readonly ready: string; readonly readyToApprove: string };
  className?: string;
}) {
  const e = words ?? t.budgets.editor;
  const id = useId();
  const held = useHeldHeight<HTMLDivElement>();
  // Nothing found is one quiet line: no panel, and no heading over an empty one.
  const quiet =
    flaws.length > 0 ? null : (
      <p className={cn(className, "m-0 flex items-center gap-1.5 px-5 text-body text-good")} role="status">
        <Icon name="check" size={15} />
        {ready ? e.readyToApprove : e.ready}
      </p>
    );
  return (
    <div ref={held} className="grid min-w-0 content-start">
      {quiet ?? (
        <Panel aria-labelledby={id} className={cn(className, "px-5 pt-1 pb-4")}>
          <PanelHead id={id} className="px-0" title={e.look} />
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {flaws.map((f, i) => {
              const s = said(f);
              return (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: the flaws have no ids, and are said again each time.
                  key={`${f.kind}:${i}`}
                  data-flaw={f.kind}
                  className={cn("flex items-start gap-1.5 text-body leading-snug", s.stop ? "text-bad" : s.warn ? "text-warn" : "text-ink")}
                >
                  <Icon name="attention" size={15} className="mt-[1px] shrink-0" />
                  <span>
                    {s.text}
                    {s.fix ? (
                      <>
                        {" "}
                        <button type="button" className={LINK} onClick={s.fix.run}>
                          {s.fix.label}
                        </button>
                      </>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </div>
  );
}

/** An approved budget beside the chain (a second revision of one budget, approved at the same moment as the one in
 * force): said, with its fix, a revision of the budget in force that takes in its changes too. */
function Forked({
  t,
  chain,
  forked,
  kept,
  writes,
  open,
}: {
  t: DesktopUi;
  chain: Chain;
  forked: KeptBudget;
  kept: readonly KeptBudget[];
  writes: boolean;
  open: (opened: OpenedBudget) => void;
}) {
  const e = t.budgets.editor;
  const current = chain.current;
  if (!current) return null;
  const base = forked.budget.stage === "revision" ? kept.find((k) => k.head.id === forked.budget.basis.id) : undefined;
  const baseStep = chain.approved.find((s) => s.head.id === base?.head.id)?.step;
  const other = forked.budget.stage === "original" ? 0 : (baseStep ?? 0) + 1;
  const stage = stageName(t, current.step);
  return (
    <p className="banner warning m-0 budget-forked" role="alert">
      {fill(e.forked, { other: stageName(t, other), stage })}
      {writes && base ? (
        <>
          {" "}
          <button
            type="button"
            className={LINK}
            onClick={() =>
              open({
                kind: "new",
                key: newId(),
                working: {
                  budget: rebaseRevision(base.budget, forked.budget, current.budget, {
                    id: current.head.id,
                    version: current.head.version,
                  }),
                  project: chain.project,
                },
              })
            }
          >
            {fill(e.fix.forked, { stage })}
          </button>
        </>
      ) : null}
    </p>
  );
}

// ── The project's chain ─────────────────────────────────────────────────────────────────────────────────────────────────

function ChainPanel({
  t,
  lang,
  chain,
  shown,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  chain: Chain;
  shown: string | null;
  open: (opened: OpenedBudget) => void;
}) {
  const b = t.budgets;
  const e = b.editor;
  const unsaved = [...drafts.values()].filter(
    (d) => d.opened.kind === "new" && d.working.project === chain.project && d.working.budget.stage === "revision",
  );
  const rows: {
    readonly key: string;
    readonly stage: string;
    readonly state: string;
    readonly budget: BudgetWorking["budget"];
    readonly current: boolean;
    readonly opened: OpenedBudget;
  }[] = [
    ...chain.approved.map((s) => ({
      key: s.head.id,
      stage: stageName(t, s.step),
      state: fill(e.approvedWhen, { when: formatDateTime(lang, s.head.approvedAt ?? s.head.updatedAt) }),
      budget: s.budget,
      current: s.head.id === chain.current?.head.id,
      opened: { kind: "stored", id: s.head.id } as const,
    })),
    ...chain.drafts.map((d) => ({
      key: d.head.id,
      stage: stageName(t, d.step),
      state: e.draft,
      budget: drafts.get(d.head.id)?.working.budget ?? d.budget,
      current: false,
      opened: { kind: "stored", id: d.head.id } as const,
    })),
    ...unsaved.map((d) => ({
      key: budgetDraftKey(d.opened),
      stage: stageName(t, (chain.approved.find((s) => s.head.id === d.working.budget.basis.id)?.step ?? chain.approved.length - 1) + 1),
      state: e.notSaved,
      budget: d.working.budget,
      current: false,
      opened: d.opened,
    })),
  ];
  let before: BudgetWorking["budget"] | null = null;
  return (
    <Panel aria-labelledby="budget-chain">
      <PanelHead id="budget-chain" title={e.chain} info={e.chainNote} />
      <ScrollX className="px-3 pb-2">
        <table className="budget-chain w-full min-w-[620px] border-collapse text-body">
          <thead>
            <tr>
              <th className={HEAD}>{e.chainStage}</th>
              <th className={HEAD}>{t.calculation.columns.state}</th>
              <th className={cn(HEAD, "text-right")}>{b.columns.revenue}</th>
              <th className={cn(HEAD, "text-right")}>{b.columns.cost}</th>
              <th className={cn(HEAD, "text-right")}>{b.columns.ratio}</th>
              <th className={cn(HEAD, "text-right")}>{e.change}</th>
              <th className={HEAD} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const f = budgetFigures(r.budget);
              const was = before ? budgetFigures(before) : null;
              const moved = was?.ratio.known && f.ratio.known ? f.ratio.value.minus(was.ratio.value) : null;
              if (r.state !== e.draft && r.state !== e.notSaved) before = r.budget;
              const here = (r.opened.kind === "stored" ? r.opened.id : null) === shown;
              return (
                <tr key={r.key} className={cn("border-border border-t", here && "bg-hover")} aria-current={here ? "true" : undefined}>
                  <td className={cn(CELL, "pt-2.5 font-medium")}>
                    {r.stage}
                    {r.current ? (
                      <>
                        {" "}
                        <span className="ml-1 font-normal text-good">· {e.current}</span>
                      </>
                    ) : null}
                  </td>
                  <td className={cn(CELL, "pt-2.5 text-ink-2")}>{r.state}</td>
                  <td className={cn(CELL, "pt-2.5 text-right tabular-nums")}>{amount(lang, f.cost.plus(f.margin))}</td>
                  <td className={cn(CELL, "pt-2.5 text-right tabular-nums")}>{amount(lang, f.cost)}</td>
                  <td className={cn(CELL, "pt-2.5 text-right tabular-nums")}>{f.ratio.known ? percent(lang, f.ratio.value) : "–"}</td>
                  <td className={cn(CELL, "pt-2.5 text-right tabular-nums")}>{moved ? ratioPoints(lang, moved) : "–"}</td>
                  <td className={cn(CELL, "pt-2.5 text-right")}>
                    {here ? null : (
                      <button type="button" className={LINK} onClick={() => open(r.opened)}>
                        {e.open}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollX>
    </Panel>
  );
}
