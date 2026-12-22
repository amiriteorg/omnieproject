import type {
  BudgetLine,
  Calculation,
  CalculationFigures,
  CalculationLine,
  ChangeOrderProblem,
  Dec,
  Figure,
  PaymentPlanProblem,
  QuoteProblem,
  RoundingStep,
  SubcontractProblem,
} from "@omnie/finance";
import {
  CALCULATION_LIMITS,
  CHANGE_ORDER_PROBLEMS,
  HOURS_PROBLEMS,
  type HoursProblem,
  PAYMENT_PLAN_PROBLEMS,
  QUOTE_PROBLEMS,
  ROUNDING_STEPS,
  SUBCONTRACT_PROBLEMS,
} from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatDateTime, formatPercent, type Lang } from "@omnie/localization";
import {
  type ComponentProps,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { FIELD, FIELD_LABEL, LINK, LOCKED_FIELDS, PageHead, SELECT } from "../components/page.tsx";
import { KpiStrip, Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText, KPI_NOTE, Money } from "../components.tsx";
import { Icon } from "../icons.tsx";
import {
  addGroup,
  addLine,
  budgetNumber,
  CALCULATION_TEXT,
  CALCULATION_UNIT,
  calculate,
  calculationOf,
  copyGroup,
  describeLine,
  type Field,
  itemKey,
  type KnownItem,
  knownItems,
  moveGroup,
  moveLine,
  newPercent,
  nextGroupName,
  nextItem,
  plain,
  removeGroup,
  removeLine,
  sameCalculation,
  setBudgetLines,
  switchRule,
  tidy,
  updateGroup,
  updateLine,
} from "../lib/calculation.ts";
import { withOfferWords } from "../lib/calculation-file.ts";
import { capabilities, errorCode } from "../lib/ipc.ts";
import { MAC } from "../lib/platform.ts";
import {
  mayApprove,
  mayWrite,
  type Names,
  type RecordHead,
  type RecordKind,
  type Records,
  type RecordsFailure,
  type VersionInfo,
} from "../lib/records.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { cameBack, hasSheets, openAsSheet } from "../lib/workbooks/handoff.ts";
import { fieldInError, NARROW, NumberField, TextArea, TextField } from "./calculation-fields.tsx";
import {
  calculationSheet,
  DropHint,
  ImportButton,
  readCalculationFile,
  saveCalculationFile,
  useFileDrop,
} from "./calculation-file-actions.tsx";
import { OfferPanel, type SavedOffer } from "./offer-panel.tsx";
import { QuoteStrip } from "./quote-card.tsx";

// One sales calculation (module 1): its types and their lines, the price by a rule, the key figures and the cost and price
// per budget line, worked out by @omnie/finance as the portal does on saving, so what the page shows is what is kept. Each
// change is a step that Undo takes back. Saved as a new version of the record (ADR-0010): one saved from a version that
// isn't the newest any more says who saved in between and lets the person open theirs or save on top. Approving it, with
// a reason, freezes it; an approved one is read, and copied to work from.

export const KIND = "calculation" satisfies RecordKind;

/** What the person is working on: the calculation, and the record's title and project. */
export interface Working {
  readonly calculation: Calculation;
  readonly title: string;
  readonly project: string | null;
}

/** What the editor opens: a kept record, or a new one not saved yet (blank, a copy, or read from a file named `file`),
 * `key` telling new ones apart. */
export type Opened =
  | { readonly kind: "stored"; readonly id: string }
  | { readonly kind: "new"; readonly key: string; readonly working: Working; readonly copied: boolean; readonly file?: string };

/** Changes not saved yet, kept when the person goes back to the list or to another place: in this page's memory only,
 * never anywhere else, one per calculation, and put back when it is opened again. Closing the page asks first. */
export interface Unsaved {
  readonly opened: Opened;
  /** The record and version the changes were made from; null for a new one. */
  readonly from: { readonly id: string; readonly version: number } | null;
  readonly working: Working;
}
const drafts = new Map<string, Unsaved>();
export const draftKey = (opened: Opened): string => (opened.kind === "stored" ? opened.id : `new:${opened.key}`);
export const keptDrafts = (): ReadonlyMap<string, Unsaved> => drafts;
let editing = false;
const ask = (e: BeforeUnloadEvent) => e.preventDefault();
/** The page asks before it is closed while anything is unsaved, open or kept. */
function guard(): void {
  if (editing || drafts.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}
holdsUnsaved(() => editing || drafts.size > 0);
function keepDraft(key: string, draft: Unsaved | null): void {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  guard();
}

/** The calculations this page has read, by record, newest read last: what their lines suggest when typed again. */
const seen = new Map<string, Calculation>();

const sameWorking = (a: Working, b: Working): boolean =>
  a.title.trim() === b.title.trim() && a.project === b.project && sameCalculation(a.calculation, b.calculation);

export const money = (lang: Lang, d: Dec): ReactNode => <Money rolls lang={lang} amount={d.toDecimalPlaces(2).toFixed()} />;
/** An amount in a table or a sentence, to the krone where it is whole and to the øre where it isn't, with a true minus. */
export const amount = (lang: Lang, d: Dec): string =>
  formatAmount(lang, d.toDecimalPlaces(2).toFixed(), d.toDecimalPlaces(2).isInteger() ? 0 : 2).replace(/^-/, "\u2212");

const CELL = "px-2 py-1.5 align-top";
const HEAD = "px-2 pt-2 pb-1.5 text-left align-bottom font-medium text-[12.5px] text-ink-3";
const ITEMS_LIST = "calc-known-items";

/** A key figure: its label, the amount large, or a dash with why it isn't known; a line under it. */
export function Key({ label, value, note }: { label: string; value: ReactNode | null; note: ReactNode }) {
  return (
    <div className="kpi min-w-0 px-[18px] pt-[16px] pb-[17px]">
      <dt className="text-[13px] text-ink-2">{label}</dt>
      <dd className="m-0 mt-[10px] whitespace-nowrap font-semibold text-[22px] leading-[1.2] tracking-[-0.02em] tabular-nums">
        {value ?? <span className="text-ink-3">–</span>}
      </dd>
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

const why = (t: DesktopUi, figure: Figure<Dec>): string | null =>
  figure.known
    ? null
    : (t.calculation.unknown[figure.reason as keyof DesktopUi["calculation"]["unknown"]] ?? t.calculation.unknown.incomplete);

// ── The editor ──────────────────────────────────────────────────────────────────────────────────────────────────────

type Loaded = { readonly state: "loading" } | { readonly state: "failed"; readonly failure: RecordsFailure } | { readonly state: "ready" };

export function CalculationEditor({
  t,
  lang,
  records,
  role,
  projects,
  opened,
  close,
  backLabel,
  changed,
  openNew,
  sender,
  toBudgets,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  opened: Opened;
  close: () => void;
  /** Where closing it goes, where that isn't the list of calculations. */
  backLabel?: string | undefined;
  /** Saved: the record's id. A new one is, from then on, itself where the place next opens it. */
  changed: (id: string) => void;
  openNew: (working: Working, copied: boolean) => void;
  /** The organization's name: who its offers are from. */
  sender: string;
  /** Budgetter, told to make this calculation, once approved, into a budget. */
  toBudgets?: ((target: { readonly kind: "make"; readonly calculation: string }) => void) | undefined;
}) {
  const c = t.calculation;
  // Changes kept from before (the list, another place) are put back over what is read.
  const [resumed] = useState(() => drafts.get(draftKey(opened)) ?? null);
  const fresh = opened.kind === "new" ? opened.working : null;
  const [loaded, setLoaded] = useState<Loaded>(opened.kind === "new" ? { state: "ready" } : { state: "loading" });
  const [head, setHead] = useState<RecordHead | null>(null);
  const [names, setNames] = useState<Names>({});
  /** What is kept at the version the page is from; null for a new one not saved yet. */
  const [saved, setSaved] = useState<Working | null>(null);
  const [working, setWorking] = useState<Working | null>(resumed?.working ?? fresh);
  const [undo, setUndo] = useState<{ readonly steps: readonly Working[]; readonly key: string | null }>({ steps: [], key: null });
  const [busy, setBusy] = useState<"save" | "approve" | null>(null);
  const [failure, setFailure] = useState<RecordsFailure | null>(null);
  /** What was just done, said; with Undo beside it where that is the way back (a type removed, changes discarded, a file
   * read in), or as an alert where it couldn't be done. */
  const [message, setMessage] = useState<{ readonly text: string; readonly undo?: boolean; readonly alert?: boolean } | null>(
    resumed
      ? { text: c.resumed }
      : opened.kind === "new" && opened.file
        ? { text: fill(c.file.importedNew, { name: opened.file }) }
        : opened.kind === "new" && opened.copied
          ? { text: c.copied }
          : null,
  );
  const projectId = useId();
  const [exporting, setExporting] = useState(false);
  const [note, setNote] = useState("");
  /** An older version being looked at: read only. */
  const [viewing, setViewing] = useState<number | null>(null);
  const [versions, setVersions] = useState<readonly VersionInfo[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const id = head?.id ?? (opened.kind === "stored" ? opened.id : null);
  const load = useCallback(
    async (recordId: string, version?: number, keep?: Working) => {
      setLoaded({ state: "loading" });
      const got = await records.get(KIND, recordId, version);
      if (!got.ok) {
        setLoaded({ state: "failed", failure: got.failure });
        return;
      }
      const read = calculationOf(got.value.body);
      if (!read) {
        setLoaded({ state: "failed", failure: { code: "unexpected" } });
        return;
      }
      const at: Working = { calculation: read.calculation, title: got.value.head.title, project: got.value.head.project };
      if (version === undefined) seen.set(recordId, read.calculation);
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

  // Opened: read it, and put back changes kept from before over it, saying if it has been saved since.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once, when opened.
  useEffect(() => {
    if (opened.kind !== "stored") return;
    void load(opened.id, undefined, resumed?.working).then((got) => {
      if (got && resumed?.from && got.head.version !== resumed.from.version) {
        setFailure({ code: got.head.state === "approved" ? "approved" : "conflict", head: got.head, names: got.names });
      }
    });
  }, []);

  const figures = useMemo(() => (working ? calculate(working.calculation) : null), [working]);
  // Priced under its cost, DB and DG are marked a loss, as an aftaleseddel's are (the audit of 2026-12-21: a DG of -50
  // showed a DB of -91.904,90 in plain ink).
  const loss = figures?.margin.known === true && figures.margin.value.isNegative();
  const dirty = working !== null && (saved === null || !sameWorking(working, saved));
  const approved = head?.state === "approved";
  const editable = mayWrite(role) && !approved && viewing === null && loaded.state === "ready";
  // A new calculation, or a copy, opens in its title, selected, ready to be named: not three Tabs from the heading (the
  // audit of 2026-12-20, Sales 5; the QC the same day). Once, so a later change doesn't take the focus back.
  const titleField = useRef<HTMLInputElement>(null);
  const named = useRef(false);
  useEffect(() => {
    const field = titleField.current;
    if (named.current || opened.kind !== "new" || !editable || !field) return;
    named.current = true;
    field.focus();
    field.select();
  }, [opened.kind, editable]);

  // Unsaved changes: kept in this page's memory when the person goes to the list or another place, and the page asks
  // before it is closed. Kept under the record once it has one (a new one saved).
  const keep = useRef<{ readonly key: string; readonly draft: Unsaved | null }>({ key: draftKey(opened), draft: null });
  const stored: Opened = head ? { kind: "stored", id: head.id } : opened;
  keep.current = {
    key: draftKey(stored),
    draft:
      dirty && working && viewing === null ? { opened: stored, from: head ? { id: head.id, version: head.version } : null, working } : null,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept as it is when the editor goes.
  useEffect(() => {
    drafts.delete(draftKey(opened));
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
  // What has been typed before, in this calculation and the others this page has read: offered as a line is described.
  const known = useMemo(
    () => (working ? knownItems([...[...seen.entries()].filter(([k]) => k !== id).map(([, v]) => v), working.calculation]) : new Map()),
    [working, id],
  );

  /** A step: the calculation or the record's title or project changed. Typing in one field is one step until another is
   * changed, so Undo takes back a word, not a letter. */
  const step = (next: (w: Working) => Working, key: string | null = null) => {
    if (!working || !editable) return;
    const after = next(working);
    if (after === working) return;
    setUndo((u) => (key !== null && u.key === key ? u : { steps: [...u.steps.slice(-99), working], key }));
    setWorking(after);
    setMessage(null);
  };
  const change = (fn: (calc: Calculation) => Calculation, key: string | null = null) =>
    step((w) => {
      const calculation = fn(w.calculation);
      return calculation === w.calculation ? w : { ...w, calculation };
    }, key);
  const back = () => {
    const last = undo.steps.at(-1);
    if (!last) return;
    setWorking(last);
    setUndo((u) => ({ steps: u.steps.slice(0, -1), key: null }));
    setMessage(null);
  };
  /** Back to what is saved, in one step that Undo takes back. A new one not saved yet is let go of. */
  const discard = () => {
    if (!saved) {
      keep.current = { key: keep.current.key, draft: null };
      close();
      return;
    }
    step(() => saved);
    setMessage({ text: c.discarded, undo: true });
  };

  /** Saves what the page shows: answers with what was saved, or why it wasn't (said at the top too). */
  const save = async (on?: number, project?: string): Promise<SavedOffer | { readonly failed: string }> => {
    if (!working || busy) return { failed: failureText(t, { code: "unexpected" }) };
    const wrong = fieldInError();
    if (wrong !== null) {
      const text = fill(c.fixFirst, { field: wrong });
      setMessage({ text, alert: true });
      return { failed: text };
    }
    const body = tidy(working.calculation);
    const draft = { title: working.title.trim() || c.newTitle, project: project ?? working.project, body, note: note.trim() || null };
    setBusy("save");
    setFailure(null);
    const done = head ? await records.save(KIND, head.id, on ?? head.version, draft) : await records.create(KIND, draft);
    setBusy(null);
    if (!done.ok) {
      setFailure(done.failure);
      return { failed: failureText(t, done.failure) };
    }
    const now: Working = { calculation: body, title: draft.title, project: draft.project };
    setHead(done.value.record);
    setNames((n) => ({ ...n, ...done.value.names }));
    setSaved(now);
    setWorking(now);
    setNote("");
    setVersions(null);
    seen.set(done.value.record.id, body);
    changed(done.value.record.id);
    setMessage({ text: done.value.record.version === 1 ? c.created : fill(c.saved, { version: done.value.record.version }) });
    return { saved: { id: done.value.record.id, version: done.value.record.version }, calculation: body, title: draft.title };
  };

  // ⌘S saves, as anywhere.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const modifier = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!modifier || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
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
  const copyAsNew = () => {
    if (!working) return;
    openNew({ ...working, title: plain(fill(c.copyTitle, { title: working.title.trim() }), CALCULATION_TEXT) }, true);
  };
  /** The calculation as the page shows it, saved or not, as an Excel workbook with live formulas. */
  const exportFile = async () => {
    if (!working || exporting) return;
    setExporting(true);
    const said = await saveCalculationFile(t, lang, working.title.trim() || c.newTitle, working.calculation);
    setExporting(false);
    if (said) setMessage({ text: said });
  };
  /** A workbook read back: its calculation in place of this one's, in one step Undo takes back. Title and project stay. */
  const importFile = async (file: File) => {
    if (!editable) return;
    setMessage({ text: fill(c.file.reading, { name: file.name }) });
    const read = await readCalculationFile(t, lang, file);
    if (!read.ok) {
      setMessage({ text: read.text, alert: true });
      return;
    }
    // The offer's words and the types' descriptions aren't in the workbook: kept, never lost on the way back.
    const next = working ? withOfferWords(working.calculation, read.calculation) : read.calculation;
    if (working && sameCalculation(next, working.calculation)) {
      setMessage({ text: fill(c.file.same, { name: read.name }) });
      return;
    }
    change(() => next);
    setMessage({ text: fill(c.file.imported, { name: read.name }), undo: true });
  };
  /** The calculation as the page shows it, worked in as a spreadsheet; what is changed there comes back as a file read in. */
  const asSheet = async () => {
    if (!working || exporting) return;
    setExporting(true);
    try {
      const { name, bytes } = await calculationSheet(t, lang, working.title.trim() || c.newTitle, working.calculation);
      openAsSheet(name, bytes, editable ? draftKey(stored) : null);
    } catch (error) {
      setMessage({ text: errorText(t, errorCode(error)), alert: true });
    } finally {
      setExporting(false);
    }
  };
  // Come back from Regneark: read in as a file is, in one step Undo takes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the calculation is here.
  useEffect(() => {
    if (!editable) return;
    const file = cameBack(draftKey(stored));
    if (file) void importFile(file);
  }, [editable]);
  const dropping = useFileDrop(editable, (file) => void importFile(file));
  const showVersion = (version: number | null) => {
    if (!id) return;
    setFailure(null);
    setMessage(null);
    void load(id, version ?? undefined);
  };
  const toggleHistory = async () => {
    const open = !historyOpen;
    setHistoryOpen(open);
    if (!open || !id || versions) return;
    const got = await records.history(KIND, id);
    if (got.ok) setVersions(got.value);
    else setFailure(got.failure);
  };

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const nameOf = (person: string | null) => (person ? (names[person] ?? c.someone) : c.someone);
  const roleName = (r: string | null) => (r ? (t.portal.roles[r as keyof DesktopUi["portal"]["roles"]] ?? r) : "");
  const leave = (
    <button type="button" className={LINK} onClick={close}>
      {backLabel ?? c.back}
    </button>
  );

  if (loaded.state === "loading" && !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <Reading>{c.reading}</Reading>
      </div>
    );
  }
  if (loaded.state === "failed" || !working || !figures) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <p className="banner critical" role="alert">
          {failureText(t, loaded.state === "failed" ? loaded.failure : { code: "unexpected" })}
        </p>
      </div>
    );
  }

  const calc = working.calculation;
  // The saved version the page shows unchanged, which an offer made now is numbered by; none while changes aren't saved.
  const shown =
    head && viewing !== null ? { id: head.id, version: viewing } : head && !dirty ? { id: head.id, version: head.version } : null;
  const summary = head
    ? fill(c.version, { version: viewing ?? head.version, when: formatDateTime(lang, head.updatedAt), name: nameOf(head.updatedBy) })
    : c.notSavedYet;

  return (
    <div className={cn("calculation-editor grid gap-4 pb-24", LOCKED_FIELDS)}>
      {dropping ? <DropHint text={c.file.drop} /> : null}
      <p className="m-0 -mb-2">{leave}</p>
      <PageHead
        className="mb-0"
        title={working.title.trim() || c.newTitle}
        beside={
          // A saved draft says nothing here: how far its quote has come is said right under it.
          head && !approved && !dirty ? null : (
            <span
              className={cn("calc-state inline-flex items-center gap-1.5 font-medium text-[13px]", approved ? "text-good" : "text-ink-2")}
            >
              {approved ? <Icon name="check" size={15} /> : null}
              {approved ? c.state.approved : c.unsaved}
            </span>
          )
        }
        summary={summary}
        actions={
          <>
            {editable ? (
              <QuietButton onClick={back} disabled={undo.steps.length === 0}>
                <Icon name="undo" />
                {c.undo}
              </QuietButton>
            ) : null}
            {id ? (
              <QuietButton aria-pressed={historyOpen} onClick={() => void toggleHistory()}>
                {c.history}
              </QuietButton>
            ) : null}
            {hasSheets(capabilities) ? (
              <QuietButton onClick={() => void asSheet()} aria-disabled={exporting}>
                <Icon name="sheet" />
                {t.export.asSheet}
              </QuietButton>
            ) : null}
            <QuietButton onClick={() => void exportFile()} aria-disabled={exporting}>
              <Icon name="export" />
              {c.file.export}
            </QuietButton>
            {editable ? <ImportButton label={c.file.import} onFile={(file) => void importFile(file)} /> : null}
            {mayWrite(role) && head ? (
              <QuietButton onClick={copyAsNew}>
                <Icon name="copy" />
                {c.copyAsNew}
              </QuietButton>
            ) : null}
            {/* Sold, it is ready to be a budget: one press, rather than the way round by Budgetter's list. */}
            {approved && head && toBudgets && mayWrite(role, "budget") ? (
              <QuietButton onClick={() => toBudgets({ kind: "make", calculation: head.id })}>
                <Icon name="budget" />
                {t.budgets.ready.make}
              </QuietButton>
            ) : null}
            {head && !approved && viewing === null && mayApprove(role) ? (
              <Approve
                t={t}
                records={records}
                head={head}
                dirty={dirty}
                title={working.title}
                project={{
                  projects,
                  // Sold, it is frozen, and its payment plan needs its project: put on it first, as a version of its own.
                  put: async (number) => {
                    const got = await save(undefined, number);
                    return "failed" in got ? got : { version: got.saved.version };
                  },
                }}
                done={(h, n) => {
                  setHead(h);
                  setNames((all) => ({ ...all, ...n }));
                  setVersions(null);
                  setMessage(null);
                }}
                unsavedFirst={() => setMessage({ text: c.approveUnsaved })}
              />
            ) : null}
          </>
        }
      />
      {head && viewing === null ? (
        <QuoteStrip
          t={t}
          lang={lang}
          records={records}
          id={head.id}
          version={head.version}
          state={head.state}
          writes={mayWrite(role, "quote")}
        />
      ) : null}

      {failure ? (
        <FailureBanner
          t={t}
          lang={lang}
          failure={failure}
          nameOf={nameOf}
          takeTheirs={takeTheirs}
          saveOnTop={(v) => void save(v)}
          busy={busy !== null}
        />
      ) : null}
      {message ? (
        <p className={cn("banner m-0 calc-message", message.alert ? "critical" : "note")} role={message.alert ? "alert" : "status"}>
          {message.text}
          {message.undo && undo.steps.length > 0 ? (
            <>
              {" "}
              <button type="button" className={LINK} onClick={back}>
                {c.undo}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {viewing !== null ? (
        <p className="banner note m-0" role="status">
          {fill(c.showing, { version: viewing })}{" "}
          <button type="button" className={LINK} onClick={() => showVersion(null)}>
            {c.showNewest}
          </button>
        </p>
      ) : approved && head ? (
        <p className="banner note m-0 calc-approved" role="note">
          {fill(c.approved, {
            when: formatDateTime(lang, head.approvedAt ?? head.updatedAt),
            name: nameOf(head.approvedBy),
            role: roleName(head.approvedRole),
            note: head.approvedNote ?? "",
          })}{" "}
          {c.approvedReadOnly}
        </p>
      ) : !mayWrite(role) ? (
        <p className="banner note m-0" role="note">
          {c.readOnly}
        </p>
      ) : null}

      {historyOpen && id ? (
        <History t={t} lang={lang} versions={versions} current={viewing ?? head?.version ?? null} show={showVersion} />
      ) : null}

      <Panel className="grid gap-4 p-5 @min-[760px]/work:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className="grid content-start gap-1.5">
          <span className={FIELD_LABEL}>{c.titleLabel}</span>
          <input
            ref={titleField}
            type="text"
            className={FIELD}
            maxLength={200}
            disabled={!editable}
            value={working.title}
            onChange={(e) => step((w) => ({ ...w, title: plain(e.target.value, 200) }), "title")}
          />
        </label>
        <div className="grid content-start gap-1.5">
          <label className={FIELD_LABEL} htmlFor={projectId}>
            {c.projectLabel}
          </label>
          <ProjectField
            t={t}
            id={projectId}
            projects={projects}
            value={working.project}
            none={c.noProject}
            disabled={!editable}
            onChange={(next) => step((w) => ({ ...w, project: next }))}
          />
        </div>
      </Panel>

      <Pricing t={t} lang={lang} calc={calc} figures={figures} editable={editable} change={change} />

      <KpiStrip label={c.figures} className="mb-0">
        <Key label={c.cost} value={money(lang, figures.cost)} note={null} />
        <Key
          label={c.price}
          value={figures.price.known ? money(lang, figures.price.value) : null}
          note={
            figures.price.known
              ? figures.rounding.known && !figures.rounding.value.isZero()
                ? fill(c.rounding, { amount: amount(lang, figures.rounding.value) })
                : null
              : why(t, figures.price)
          }
        />
        <Key
          label={c.margin}
          value={figures.margin.known ? <Lossy loss={loss}>{money(lang, figures.margin.value)}</Lossy> : null}
          note={loss ? c.loss : why(t, figures.margin)}
        />
        <Key
          label={c.ratio}
          value={
            figures.ratio.known ? (
              <Lossy loss={loss}>{formatPercent(lang, figures.ratio.value.toDecimalPlaces(4).toFixed(), 1)}</Lossy>
            ) : null
          }
          note={
            loss
              ? c.loss
              : figures.ratio.known
                ? figures.markup.known
                  ? fill(c.markup, { factor: formatAmount(lang, figures.markup.value.toDecimalPlaces(3).toFixed(), 3) })
                  : null
                : why(t, figures.ratio)
          }
        />
      </KpiStrip>

      {calc.groups.map((group, g) => {
        const gf = figures.groups[g];
        return (
          <Group
            key={group.id}
            t={t}
            lang={lang}
            calc={calc}
            index={g}
            figures={gf}
            editable={editable}
            change={change}
            known={known}
            removed={(name) => setMessage({ text: fill(c.removed, { name }), undo: true })}
          />
        );
      })}
      {editable ? (
        <div>
          <QuietButton onClick={() => change((x) => addGroup(x, nextGroupName(x, c.groupDefault)))}>
            <Icon name="plus" />
            {c.addGroup}
          </QuietButton>
        </div>
      ) : null}

      <Budget t={t} lang={lang} calc={calc} figures={figures} editable={editable} change={change} />
      <OfferPanel
        t={t}
        lang={lang}
        calc={calc}
        title={working.title.trim() || c.newTitle}
        figures={figures}
        editable={editable}
        change={change}
        shown={shown}
        sender={sender}
        customer={{ records, place: draftKey(opened), id: head?.id ?? null, writes: mayWrite(role), erases: role === "organization-admin" }}
        saveFirst={editable && dirty ? () => save() : null}
      />
      {editable ? (
        <datalist id={ITEMS_LIST}>
          {[...known.values()].map((k) => (
            <option key={itemKey(k.text)} value={k.text} />
          ))}
        </datalist>
      ) : null}

      {editable && dirty ? (
        <form
          className="save-bar liquid sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void save();
          }}
        >
          <span className="font-medium text-[13px] text-ink-2">{c.unsaved}</span>
          <button type="button" className={cn(LINK, "text-[13px]")} onClick={discard}>
            {c.discard}
          </button>
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[200px] flex-1")}
            aria-label={c.saveNote}
            placeholder={c.saveNote}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(plain(e.target.value, 500))}
          />
          <Button type="submit" size="sm" disabled={busy !== null} aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}>
            {busy === "save" ? c.saving : c.save}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** A row's own action (move, remove): a quiet icon, so a table of lines reads as its figures, not as its buttons. */
export function RowButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn("text-ink-3 hover:text-ink disabled:opacity-30", className)}
      {...props}
    />
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The DG a margin price may have: what @omnie/finance's reader keeps (below 100 %, from -900 %), at two decimals. */
const MARGIN_RANGE = { min: "-900", max: "99.99" } as const;

function Pricing({
  t,
  lang,
  calc,
  figures,
  editable,
  change,
}: {
  t: DesktopUi;
  lang: Lang;
  calc: Calculation;
  figures: CalculationFigures;
  editable: boolean;
  change: (fn: (c: Calculation) => Calculation, key?: string | null) => void;
}) {
  const c = t.calculation;
  const p = calc.pricing;
  const field: Field = p.rule === "markup" ? "factor" : p.rule === "margin" ? "margin" : "amount";
  const value = p.rule === "markup" ? p.factor : p.rule === "margin" ? p.percent : p.amount;
  return (
    <Panel aria-labelledby="calc-pricing">
      <PanelHead id="calc-pricing" title={c.pricing} info={c.pricingNote} />
      <div className="grid gap-4 px-5 pt-1 pb-5 @min-[760px]/work:grid-cols-3">
        <label className="grid gap-1.5">
          <span className={FIELD_LABEL}>{c.rule}</span>
          <select
            className={SELECT}
            disabled={!editable}
            value={p.rule}
            onChange={(e) => change((x) => switchRule(x, e.target.value as typeof p.rule, figures))}
          >
            {(["margin", "markup", "fixed"] as const).map((r) => (
              <option key={r} value={r}>
                {c.rules[r]}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-1.5">
          <span className={FIELD_LABEL} aria-hidden="true">
            {c.ruleValue[p.rule]}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field={field}
            value={value}
            label={c.ruleValue[p.rule]}
            disabled={!editable}
            className="calc-price-rule h-9 text-[14px]"
            // A DG has a price only below 100 % (the price is the cost over 1 - DG), and the record keeps one from -900 %
            // (@omnie/finance's readPricing): outside that it is said in the field, never worked out.
            {...(p.rule === "margin" ? { range: MARGIN_RANGE } : {})}
            onValue={(v) =>
              change(
                (x) =>
                  x.pricing.rule === "markup"
                    ? { ...x, pricing: { ...x.pricing, factor: v } }
                    : x.pricing.rule === "margin"
                      ? { ...x, pricing: { ...x.pricing, percent: v } }
                      : { ...x, pricing: { ...x.pricing, amount: v } },
                "pricing",
              )
            }
          />
        </div>
        <label className="grid gap-1.5">
          <span className={FIELD_LABEL}>{c.roundTo}</span>
          <select
            className={cn(SELECT, "calc-round-to")}
            disabled={!editable}
            value={p.roundTo}
            onChange={(e) => change((x) => ({ ...x, pricing: { ...x.pricing, roundTo: e.target.value as RoundingStep } }))}
          >
            {ROUNDING_STEPS.map((s) => (
              <option key={s} value={s}>
                {c.steps[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Panel>
  );
}

function Group({
  t,
  lang,
  calc,
  index,
  figures,
  editable,
  change,
  known,
  removed,
}: {
  t: DesktopUi;
  lang: Lang;
  calc: Calculation;
  index: number;
  figures: CalculationFigures["groups"][number] | undefined;
  editable: boolean;
  change: (fn: (c: Calculation) => Calculation, key?: string | null) => void;
  known: ReadonlyMap<string, KnownItem>;
  removed: (name: string) => void;
}) {
  const c = t.calculation;
  const group = calc.groups[index];
  // A line added from the keyboard (Enter on the last line) takes the focus, at its description.
  const body = useRef<HTMLTableSectionElement>(null);
  const focusLine = useRef<string | null>(null);
  useEffect(() => {
    if (!focusLine.current) return;
    body.current?.querySelector<HTMLInputElement>(`tr[data-line="${focusLine.current}"] input`)?.focus();
    focusLine.current = null;
  });
  if (!group) return null;
  const addItem = (fromKeyboard: boolean) => {
    const line = nextItem(calc, group.id);
    if (fromKeyboard) focusLine.current = line.id;
    change((x) => addLine(x, group.id, line));
  };
  /** Enter goes down a column as in a spreadsheet, Shift+Enter up; Enter on the last line starts a new one, as the one
   * above it. In a field's own list (a select open, a suggestion chosen) the key is the field's. */
  const onKey = (e: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (e.key !== "Enter" || e.altKey || e.metaKey || e.ctrlKey || !editable) return;
    const target = e.target as HTMLElement;
    const cell = target.closest("td");
    const row = cell?.parentElement as HTMLTableRowElement | null;
    if (!cell || !row || !(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    e.preventDefault();
    const rows = body.current?.rows;
    const to = rows?.[row.sectionRowIndex + (e.shiftKey ? -1 : 1)];
    if (to) {
      const field = to.cells[cell.cellIndex]?.querySelector<HTMLElement>("input, select") ?? to.querySelector<HTMLElement>("input");
      field?.focus();
      if (field instanceof HTMLInputElement) field.select();
    } else if (!e.shiftKey) {
      addItem(true);
    }
  };
  const headingId = `calc-group-${group.id}`;
  const name = group.name.trim() || fill(c.groupDefault, { letter: String(index + 1) });
  const budgetSelect = (line: CalculationLine, n: number) => (
    <select
      className={cn(SELECT, NARROW, "min-w-[150px]")}
      aria-label={`${c.budgetLine}, ${fill(c.lineActions, { n, group: name })}`}
      disabled={!editable}
      value={line.budgetLine !== null && calc.budgetLines.some((b) => b.number === line.budgetLine) ? line.budgetLine : ""}
      onChange={(e) => change((x) => updateLine(x, group.id, line.id, { budgetLine: e.target.value === "" ? null : e.target.value }))}
    >
      <option value="">{c.noBudgetLine}</option>
      {calc.budgetLines.map((b) => (
        <option key={b.number} value={b.number}>
          {`${b.number} ${b.name}`}
        </option>
      ))}
    </select>
  );
  return (
    <Panel aria-labelledby={headingId} className="calc-group">
      <div className="flex flex-wrap items-end gap-3 px-5 pt-4 pb-3">
        <h2 id={headingId} className="sr-only">
          {fill(c.groupActions, { name })}
        </h2>
        <div className="grid min-w-[180px] flex-1 gap-1.5">
          <span className={FIELD_LABEL} aria-hidden="true">
            {c.groupName}
          </span>
          <TextField
            value={group.name}
            label={c.groupName}
            max={CALCULATION_TEXT}
            disabled={!editable}
            className="h-9 font-semibold text-[15px]"
            onValue={(v) => change((x) => updateGroup(x, group.id, { name: v }), `group-name:${group.id}`)}
          />
        </div>
        <div className="grid w-[96px] gap-1.5">
          <span className={FIELD_LABEL} aria-hidden="true">
            {c.units}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field="count"
            value={group.count}
            label={`${c.units}, ${name}`}
            disabled={!editable}
            className="h-9"
            onValue={(v) => change((x) => updateGroup(x, group.id, { count: v }), `group-count:${group.id}`)}
          />
        </div>
        <div className="grid w-[84px] gap-1.5">
          <span className={FIELD_LABEL} aria-hidden="true">
            {c.groupUnit}
          </span>
          {/* What one unit is, for any trade (m², lbm, sæt); empty, a piece. */}
          <TextField
            value={group.unit ?? ""}
            label={`${c.groupUnit}, ${name}`}
            max={CALCULATION_UNIT}
            disabled={!editable}
            placeholder={c.file.countUnit}
            className="h-9"
            onValue={(v) => change((x) => updateGroup(x, group.id, { unit: v }), `group-unit:${group.id}`)}
          />
        </div>
        <p className="m-0 min-w-[200px] flex-[2] pb-2 text-[13px] text-ink-2 tabular-nums">
          {figures?.unitPrice.known
            ? fill(c.groupTotal, {
                count: formatAmount(lang, group.count),
                price: amount(lang, figures.unitPrice.value),
                total: figures.price.known ? amount(lang, figures.price.value) : "–",
              })
            : null}
          {figures ? (
            <span className="block text-ink-3">
              {fill(c.perUnit, {
                cost: amount(lang, figures.unitCost),
                price: figures.unitPrice.known ? amount(lang, figures.unitPrice.value) : "–",
              })}
            </span>
          ) : null}
        </p>
        {editable ? (
          <div className="flex items-center gap-1 pb-0.5">
            <QuietButton
              size="icon-sm"
              aria-label={`${c.moveUp}: ${name}`}
              disabled={index === 0}
              onClick={() => change((x) => moveGroup(x, group.id, -1))}
            >
              <Icon name="up" />
            </QuietButton>
            <QuietButton
              size="icon-sm"
              aria-label={`${c.moveDown}: ${name}`}
              disabled={index === calc.groups.length - 1}
              onClick={() => change((x) => moveGroup(x, group.id, 1))}
            >
              <Icon name="down" />
            </QuietButton>
            <QuietButton
              aria-label={`${c.copyGroup}: ${name}`}
              onClick={() => change((x) => copyGroup(x, group.id, plain(fill(c.copyOf, { name }), CALCULATION_TEXT)))}
            >
              <Icon name="copy" />
              {c.copyGroup}
            </QuietButton>
            {/* Removed at once, said, with Undo beside it: no question first. */}
            <QuietButton
              aria-label={`${c.removeGroup}: ${name}`}
              onClick={() => {
                change((x) => removeGroup(x, group.id));
                removed(name);
              }}
            >
              <Icon name="remove" />
              {c.removeGroup}
            </QuietButton>
          </div>
        ) : null}
      </div>
      {editable || group.description ? (
        <div className="px-5 pb-3">
          {/* What the offer says under the type's name: what the customer gets (module 2). */}
          <TextArea
            value={group.description ?? ""}
            label={`${c.groupDescription}, ${name}`}
            max={CALCULATION_LIMITS.description}
            disabled={!editable}
            rows={1}
            placeholder={c.groupDescriptionHint}
            className="calc-group-description"
            onValue={(v) => change((x) => updateGroup(x, group.id, { description: v }), `group-description:${group.id}`)}
          />
        </div>
      ) : null}
      <ScrollX className="px-3 pb-3">
        <table className="w-full min-w-[760px] table-fixed border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th className={HEAD}>{c.lineText}</th>
              <th className={cn(HEAD, "w-[10%] text-right")}>{c.quantity}</th>
              <th className={cn(HEAD, "w-[8%]")}>{c.unit}</th>
              <th className={cn(HEAD, "w-[11%] text-right")}>{c.unitCost}</th>
              <th className={cn(HEAD, "w-[19%]")}>{c.budgetLine}</th>
              <th className={cn(HEAD, "w-[10%] text-right")}>{c.lineCost}</th>
              {editable ? (
                // Relative, so the hidden name is placed inside the scrolling table, not beyond it: placed against the page,
                // it widened a phone's page by 299px (the QC of 2026-12-20).
                <th className={cn(HEAD, "relative w-[100px]")}>
                  <span className="sr-only">{c.actions}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={onKey}>
            {group.lines.map((line, i) => {
              const n = i + 1;
              const label = (what: string) => `${what}, ${fill(c.lineActions, { n, group: name })}`;
              const cost = figures?.lines[i];
              return (
                <tr key={line.id} data-line={line.id} className="border-border border-t">
                  <td className={CELL}>
                    <TextField
                      value={line.text}
                      label={label(c.lineText)}
                      max={CALCULATION_TEXT}
                      disabled={!editable}
                      list={line.kind === "item" ? ITEMS_LIST : undefined}
                      onValue={(v) => change((x) => updateLine(x, group.id, line.id, describeLine(x, line, v, known)), `text:${line.id}`)}
                    />
                  </td>
                  {line.kind === "item" ? (
                    <>
                      <td className={CELL}>
                        <NumberField
                          t={t}
                          lang={lang}
                          field="quantity"
                          value={line.quantity}
                          label={label(c.quantity)}
                          disabled={!editable}
                          onValue={(v) => change((x) => updateLine(x, group.id, line.id, { quantity: v }), `quantity:${line.id}`)}
                        />
                      </td>
                      <td className={CELL}>
                        <TextField
                          value={line.unit}
                          label={label(c.unit)}
                          max={CALCULATION_UNIT}
                          disabled={!editable}
                          onValue={(v) => change((x) => updateLine(x, group.id, line.id, { unit: v }), `unit:${line.id}`)}
                        />
                      </td>
                      <td className={CELL}>
                        <NumberField
                          t={t}
                          lang={lang}
                          field="unitCost"
                          value={line.unitCost}
                          label={label(c.unitCost)}
                          disabled={!editable}
                          onValue={(v) => change((x) => updateLine(x, group.id, line.id, { unitCost: v }), `unitCost:${line.id}`)}
                        />
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={CELL}>
                        <NumberField
                          t={t}
                          lang={lang}
                          field="percent"
                          value={line.percent}
                          label={label(c.percent)}
                          disabled={!editable}
                          onValue={(v) => change((x) => updateLine(x, group.id, line.id, { percent: v }), `percent:${line.id}`)}
                        />
                      </td>
                      <td className={cn(CELL, "pt-3 text-[12.5px] text-ink-3")} colSpan={2}>
                        {c.percentOf}
                      </td>
                    </>
                  )}
                  <td className={CELL}>{budgetSelect(line, n)}</td>
                  <td className={cn(CELL, "pt-3 text-right tabular-nums")}>{cost ? amount(lang, cost) : "–"}</td>
                  {editable ? (
                    <td className={cn(CELL, "whitespace-nowrap")}>
                      <RowButton
                        aria-label={label(c.moveUp)}
                        disabled={i === 0}
                        onClick={() => change((x) => moveLine(x, group.id, line.id, -1))}
                      >
                        <Icon name="up" />
                      </RowButton>
                      <RowButton
                        aria-label={label(c.moveDown)}
                        disabled={i === group.lines.length - 1}
                        onClick={() => change((x) => moveLine(x, group.id, line.id, 1))}
                      >
                        <Icon name="down" />
                      </RowButton>
                      <RowButton aria-label={label(c.removeLine)} onClick={() => change((x) => removeLine(x, group.id, line.id))}>
                        <Icon name="remove" />
                      </RowButton>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollX>
      {editable ? (
        <div className="flex flex-wrap items-center gap-2 border-border border-t px-5 py-3">
          <QuietButton onClick={() => addItem(false)}>
            <Icon name="plus" />
            {c.addLine}
          </QuietButton>
          <QuietButton
            onClick={() =>
              change((x) => addLine(x, group.id, { ...newPercent(x.budgetLines), budgetLine: nextItem(x, group.id).budgetLine }))
            }
          >
            <Icon name="plus" />
            {c.addPercent}
          </QuietButton>
          {/* Said once, under the first type: it is the same in every one (the audit of 2026-12-21). */}
          {index === 0 ? <span className="calc-enter-hint ml-auto text-[12.5px] text-ink-3">{c.enterHint}</span> : null}
        </div>
      ) : null}
    </Panel>
  );
}

function Budget({
  t,
  lang,
  calc,
  figures,
  editable,
  change,
}: {
  t: DesktopUi;
  lang: Lang;
  calc: Calculation;
  figures: CalculationFigures;
  editable: boolean;
  change: (fn: (c: Calculation) => Calculation, key?: string | null) => void;
}) {
  const c = t.calculation;
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const add = (e: FormEvent) => {
    e.preventDefault();
    const n = budgetNumber(number);
    if (n === null) {
      setProblem(c.budgetNumberBad);
      return;
    }
    if (calc.budgetLines.some((b) => b.number === n)) {
      setProblem(fill(c.budgetNumberTaken, { number: n }));
      return;
    }
    const line: BudgetLine = { number: n, name: plain(name, CALCULATION_TEXT).trim() };
    change((x) => setBudgetLines(x, [...x.budgetLines, line]));
    setNumber("");
    setName("");
    setProblem(null);
  };
  const off = !figures.undistributed.isZero();
  return (
    <Panel aria-labelledby="calc-budget">
      <PanelHead id="calc-budget" title={c.budget} info={c.budgetNote} />
      <ScrollX className="px-3 pb-2">
        <table className="w-full min-w-[560px] border-collapse text-[13.5px]">
          <thead>
            <tr>
              <th className={cn(HEAD, "w-[12%]")}>{c.budgetNumber}</th>
              <th className={HEAD}>{c.budgetName}</th>
              <th className={cn(HEAD, "text-right")}>{c.budgetCost}</th>
              <th className={cn(HEAD, "text-right")}>{c.budgetPrice}</th>
              {editable ? <th className={HEAD} /> : null}
            </tr>
          </thead>
          <tbody>
            {calc.budgetLines.map((b, i) => {
              const f = figures.budget[i];
              return (
                <tr key={b.number} className="border-border border-t">
                  <td className={cn(CELL, "pt-3 tabular-nums")}>{b.number}</td>
                  <td className={CELL}>
                    <TextField
                      value={b.name}
                      label={`${c.budgetName}, ${b.number}`}
                      max={CALCULATION_TEXT}
                      disabled={!editable}
                      onValue={(v) =>
                        change(
                          (x) =>
                            setBudgetLines(
                              x,
                              x.budgetLines.map((y) => (y.number === b.number ? { ...y, name: v } : y)),
                            ),
                          `budget-name:${b.number}`,
                        )
                      }
                    />
                  </td>
                  <td className={cn(CELL, "pt-3 text-right tabular-nums")}>{f ? amount(lang, f.cost) : "–"}</td>
                  <td className={cn(CELL, "pt-3 text-right tabular-nums")}>{f?.price.known ? amount(lang, f.price.value) : "–"}</td>
                  {editable ? (
                    <td className={cn(CELL, "w-0")}>
                      <RowButton
                        aria-label={fill(c.removeBudgetLine, { number: b.number })}
                        onClick={() =>
                          change((x) =>
                            setBudgetLines(
                              x,
                              x.budgetLines.filter((y) => y.number !== b.number),
                            ),
                          )
                        }
                      >
                        <Icon name="remove" />
                      </RowButton>
                    </td>
                  ) : null}
                </tr>
              );
            })}
            <tr className={cn("border-border border-t", off && "text-bad")}>
              <td className={cn(CELL, "pt-3")} colSpan={2}>
                {c.undistributed}
              </td>
              <td className={cn(CELL, "pt-3 text-right tabular-nums")}>{amount(lang, figures.undistributed)}</td>
              <td className={CELL} colSpan={editable ? 2 : 1} />
            </tr>
          </tbody>
        </table>
      </ScrollX>
      <p className={cn("m-0 px-5 pb-3 text-[13px]", off ? "text-bad" : "text-ink-3")} role="status">
        {off ? fill(c.undistributedNote, { amount: amount(lang, figures.undistributed) }) : c.distributed}
      </p>
      {editable ? (
        <form className="flex flex-wrap items-start gap-2 border-border border-t px-5 py-3" onSubmit={add}>
          <input
            type="text"
            className={cn(FIELD, NARROW, "w-[90px]")}
            aria-label={c.budgetNumber}
            placeholder={c.budgetNumber}
            maxLength={12}
            value={number}
            aria-invalid={problem ? true : undefined}
            onChange={(e) => setNumber(e.target.value)}
          />
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[180px] flex-1")}
            aria-label={c.budgetName}
            placeholder={c.budgetName}
            maxLength={CALCULATION_TEXT}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <QuietButton type="submit">
            <Icon name="plus" />
            {c.addBudgetLine}
          </QuietButton>
          {problem ? (
            <p className="m-0 basis-full text-[12.5px] text-bad" role="alert">
              {problem}
            </p>
          ) : null}
        </form>
      ) : null}
    </Panel>
  );
}

export function History({
  t,
  lang,
  versions,
  current,
  show,
}: {
  t: DesktopUi;
  lang: Lang;
  versions: readonly VersionInfo[] | null;
  current: number | null;
  show: (version: number | null) => void;
}) {
  const c = t.calculation;
  const newest = versions?.[0]?.version ?? null;
  return (
    <Panel aria-labelledby="calc-history">
      <PanelHead id="calc-history" title={c.history} />
      {versions === null ? (
        <Reading className="px-5 pb-4">{c.reading}</Reading>
      ) : (
        <ol className="m-0 grid list-none gap-0 px-5 pb-3">
          {versions.map((v) => (
            <li key={v.version} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-border border-t py-2 text-[13.5px]">
              <span className="font-medium">{fill(c.historyItem, { version: v.version })}</span>
              <span className="text-ink-3">{fill(c.historyBy, { when: formatDateTime(lang, v.at), name: v.byName })}</span>
              {v.note ? <span className="text-ink-2">“{v.note}”</span> : null}
              {v.version === current ? null : (
                <button type="button" className={cn(LINK, "ml-auto")} onClick={() => show(v.version === newest ? null : v.version)}>
                  {c.show}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/** What approving is called, and what its dialog asks: a calculation's and a budget's words, or a change order's
 * (approving one records that the customer signed it). */
export type ApproveWords = Pick<
  DesktopUi["calculation"],
  "approve" | "approveTitle" | "approveBody" | "approveNote" | "approveNeedsNote" | "approving" | "cancel" | "newTitle"
>;

export function Approve({
  t,
  records,
  kind = KIND,
  head,
  dirty,
  title,
  done,
  unsavedFirst,
  words,
  project,
}: {
  t: DesktopUi;
  records: Records;
  kind?: RecordKind;
  head: RecordHead;
  dirty: boolean;
  title: string;
  done: (head: RecordHead, names: Names) => void;
  unsavedFirst: () => void;
  words?: ApproveWords;
  /** For what may be on no project yet, and is frozen without one once approved: asked for here, and put on it first. */
  project?: {
    readonly projects: readonly { readonly number: string; readonly name: string }[];
    readonly put: (number: string) => Promise<{ readonly version: number } | { readonly failed: string }>;
  };
}) {
  const c = words ?? t.calculation;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const noteId = useId();
  const numberId = useId();
  const asks = project !== undefined && head.project === null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (note.trim() === "") {
      setProblem(c.approveNeedsNote);
      return;
    }
    setBusy(true);
    let version = head.version;
    if (asks && number !== null) {
      const put = await project.put(number);
      if ("failed" in put) {
        setBusy(false);
        setProblem(put.failed);
        return;
      }
      version = put.version;
    }
    const got = await records.approve(kind, head.id, version, note.trim());
    setBusy(false);
    if (!got.ok) {
      setProblem(failureText(t, got.failure, kind));
      return;
    }
    setOpen(false);
    setNote("");
    done(got.value.record, got.value.names);
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => {
          if (dirty) {
            unsavedFirst();
            return;
          }
          setProblem(null);
          setOpen(true);
        }}
      >
        <Icon name="check" />
        {c.approve}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent
          className="approve-dialog sm:max-w-md"
          onEscapeKeyDown={(e) => {
            // The dialog hears Escape before its fields do: from a number being typed, it goes back to the list only.
            if (e.target instanceof HTMLInputElement && e.target.id === numberId) e.preventDefault();
          }}
        >
          <form onSubmit={(e) => void submit(e)} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-[17px] text-ink">
                {fill(c.approveTitle, { title: title.trim() || c.newTitle })}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-[13.5px] text-ink-2">
                {fill(c.approveBody, { version: head.version + (asks && number !== null ? 1 : 0) })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <label className="grid gap-1.5" htmlFor={noteId}>
              <span className={FIELD_LABEL}>{c.approveNote}</span>
              <textarea
                id={noteId}
                className={cn(FIELD, "h-auto min-h-[84px] py-2")}
                maxLength={500}
                value={note}
                aria-invalid={problem ? true : undefined}
                onChange={(e) => setNote(noteOf(e.target.value))}
              />
            </label>
            {asks || (busy && number !== null) ? (
              <div className="grid gap-1.5">
                <label className={FIELD_LABEL} htmlFor={numberId}>
                  {t.projectField.label}
                </label>
                <ProjectField
                  t={t}
                  id={numberId}
                  projects={project?.projects ?? []}
                  value={number}
                  none={t.projectField.later}
                  disabled={busy}
                  onChange={setNumber}
                />
              </div>
            ) : null}
            {problem ? (
              <p className="m-0 text-[13px] text-bad" role="alert">
                {problem}
              </p>
            ) : null}
            <AlertDialogFooter>
              <Button
                type="button"
                variant="outline"
                className="border-input bg-surface-2 text-ink hover:bg-hover"
                onClick={() => setOpen(false)}
              >
                {c.cancel}
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? c.approving : c.approve}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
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
      <div className="banner warning m-0 calc-conflict" role="alert">
        <p className="m-0">
          {fill(c.conflict, {
            name: failure.names[theirs.updatedBy] ?? nameOf(theirs.updatedBy),
            version: theirs.version,
            when: formatDateTime(lang, theirs.updatedAt),
          })}
        </p>
        <p className="m-0 mt-2 flex flex-wrap gap-3">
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

/** An approval's reason as the portal takes it: a line break kept, any other control character a space. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is taken out
const noteOf = (text: string): string => text.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ").slice(0, 500);
