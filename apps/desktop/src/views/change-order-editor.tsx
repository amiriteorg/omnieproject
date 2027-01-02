import { CHANGE_ORDER_LIMITS, type ChangeOrderState, changeOrderFigures, type Dec } from "@omnie/finance";
import { type DesktopUi, fill, formatDateTime, formatPercent, type Lang } from "@omnie/localization";
import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FIELD, FIELD_LABEL, LINK, LOCKED_FIELDS, PageHead, QUIET_CELLS, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { ProjectField } from "../components/project-field.tsx";
import { SaveBar } from "../components/save-bar.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { afterSave, settleDraft } from "../lib/after-save.ts";
import { type Step, stageName } from "../lib/budget.ts";
import { budgetNumber, plain } from "../lib/calculation.ts";
import {
  addLine,
  CHANGE_ORDER_KIND,
  CHANGE_ORDER_STATES,
  type ChangeOrderFlaw,
  type ChangeOrderWorking,
  changeOrderFlaws,
  changeOrderOf,
  type KeptChangeOrder,
  nextNumber,
  removeLine,
  sameChangeOrder,
  setDescription,
  setLine,
  setNumber,
  setRevenue,
  setState,
  statusOf,
  tidyChangeOrder,
} from "../lib/change-order.ts";
import { canPrint, changeOrderDocument } from "../lib/change-order-document.ts";
import { api, errorCode } from "../lib/ipc.ts";
import { today } from "../lib/offer-document.ts";
import { companyOf, readOrgSettings, senderLines } from "../lib/org-settings.ts";
import { findProjects } from "../lib/palette.ts";
import { MAC } from "../lib/platform.ts";
import { mayApprove, mayWrite, type Names, type RecordHead, type Records, type RecordsFailure, type VersionInfo } from "../lib/records.ts";
import { shortDay } from "../lib/short-day.ts";
import { holdsUnsaved } from "../lib/unsaved.ts";
import { cn } from "../lib/utils.ts";
import { Look, projectLabel } from "./budget-editor.tsx";
import { Approve, type ApproveWords, History, RowButton } from "./calculation-editor.tsx";
import { fieldInError, NARROW, NameField, NumberField, TextArea } from "./calculation-fields.tsx";
import type { NamedLine } from "./change-order-records.tsx";
// A type only, gone from the built page: Budgetter's chunk loads when it is opened.
import type { ToBudgets } from "./project-budget.tsx";
import { Answer, amount, Beside, FailureBanner, FIGURES, failureText, Lossy, money } from "./record-words.tsx";

// One change order (module 4): its number, where it stands, what the customer pays for it and what it costs on each of the
// project's budget lines, with DB and DG worked out by @omnie/finance as the portal does on saving. Signing it is
// approving it, with how the customer signed as the note; once signed it is sold and frozen. Each change is a step that
// Undo takes back. What is to be looked at is said in place, each with its way to the fix: a number the project has is
// given the next free one in a press. Saved and signed as a calculation is approved (ADR-0010), whose parts it shares.

/** What the editor opens: a kept change order, or a new one not saved yet, `key` telling new ones apart. */
export type OpenedChangeOrder =
  | { readonly kind: "stored"; readonly id: string }
  | { readonly kind: "new"; readonly key: string; readonly working: ChangeOrderWorking };

/** Changes not saved yet, kept when the person goes back to the list or to another place: in this page's memory only,
 * one per change order, put back when it is opened again. Closing the page asks first. */
export interface UnsavedChangeOrder {
  readonly opened: OpenedChangeOrder;
  readonly from: { readonly id: string; readonly version: number } | null;
  readonly working: ChangeOrderWorking;
}
const drafts = new Map<string, UnsavedChangeOrder>();
export const changeOrderDraftKey = (opened: OpenedChangeOrder): string => (opened.kind === "stored" ? opened.id : `new:${opened.key}`);
export const keptChangeOrderDrafts = (): ReadonlyMap<string, UnsavedChangeOrder> => drafts;
let editing = false;
const ask = (e: BeforeUnloadEvent) => e.preventDefault();
function guard(): void {
  if (editing || drafts.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}
holdsUnsaved(() => editing || drafts.size > 0);
function keepDraft(key: string, draft: UnsavedChangeOrder | null): void {
  if (draft) drafts.set(key, draft);
  else drafts.delete(key);
  guard();
}

const percent = (lang: Lang, d: Dec): string => formatPercent(lang, d.toDecimalPlaces(4).toFixed(), 1);

const CELL = "px-2 py-1.5 align-top pointer-coarse:py-1.5 pointer-coarse:align-middle";
const HEAD = "px-2 pt-2 pb-1.5 text-left align-bottom font-medium text-note text-ink-3";

type Loaded = { readonly state: "loading" } | { readonly state: "failed"; readonly failure: RecordsFailure } | { readonly state: "ready" };
/** The project's budget in force, its lines offered as a change order's: none where it has no approved budget. */
type InForce = { readonly stage: string; readonly lines: readonly { readonly number: string; readonly name: string }[] } | null;

export function ChangeOrderEditor({
  t,
  lang,
  records,
  role,
  projects,
  opened,
  kept,
  listed,
  sheet,
  sheetLines,
  sender,
  inForce: budgets,
  toBudgets,
  close,
  changed,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  role: string | null;
  projects: readonly { readonly number: string; readonly name: string }[];
  opened: OpenedChangeOrder;
  /** The organization's change orders as the list last read them: the project's numbers. */
  kept: readonly KeptChangeOrder[];
  /** `kept` is read: the next number can be told. */
  listed: boolean;
  /** The numbers each project's Budgetark has given its own, by project: a new one goes on from them. */
  sheet: ReadonlyMap<string, readonly string[]>;
  /** The lines each project's Budgetark has: offered where the project has no budget in Omnie. */
  sheetLines: ReadonlyMap<string, readonly NamedLine[]>;
  /** The organization's name: who a change order is from. */
  sender: string;
  /** Each project's budget in force, as the list last read them: its lines are offered, and a signed change order is said
   * to be in it or not. Null where they can't be read: nothing is offered or said. */
  inForce: ReadonlyMap<string, Step> | null;
  /** The way to Budgetter, for a revision that takes a signed change order in; null where there is none. */
  toBudgets: ToBudgets | null;
  close: () => void;
  /** Something was saved or signed: the list is read again. The record's id: a new one is, from then on, itself where the place next opens it. */
  changed: (id: string) => void;
}) {
  const r = t.changeOrderRecords;
  const e = r.editor;
  const c = t.calculation;
  const [resumed] = useState(() => drafts.get(changeOrderDraftKey(opened)) ?? null);
  const [loaded, setLoaded] = useState<Loaded>(opened.kind === "new" ? { state: "ready" } : { state: "loading" });
  const [head, setHead] = useState<RecordHead | null>(null);
  const [names, setNames] = useState<Names>({});
  const [saved, setSaved] = useState<ChangeOrderWorking | null>(null);
  const [working, setWorking] = useState<ChangeOrderWorking | null>(resumed?.working ?? (opened.kind === "new" ? opened.working : null));
  /** What a new one opened as, before anything is written in it. */
  const [blank, setBlank] = useState<ChangeOrderWorking | null>(opened.kind === "new" ? opened.working : null);
  const [undo, setUndo] = useState<{ readonly steps: readonly ChangeOrderWorking[]; readonly key: string | null }>({
    steps: [],
    key: null,
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<RecordsFailure | null>(null);
  const [message, setMessage] = useState<{ readonly text: string; readonly undo?: boolean; readonly alert?: boolean } | null>(
    resumed ? { text: c.resumed } : null,
  );
  const [note, setNote] = useState("");
  const [viewing, setViewing] = useState<number | null>(null);
  const [versions, setVersions] = useState<readonly VersionInfo[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const projectId = useId();
  const numberId = useId();
  const stateId = useId();
  const numberNoteId = useId();

  const id = head?.id ?? (opened.kind === "stored" ? opened.id : null);
  const load = useCallback(
    async (recordId: string, version?: number, keep?: ChangeOrderWorking) => {
      setLoaded({ state: "loading" });
      const got = await records.get(CHANGE_ORDER_KIND, recordId, version);
      if (!got.ok) {
        setLoaded({ state: "failed", failure: got.failure });
        return;
      }
      const read = changeOrderOf(got.value.body);
      if (!read) {
        setLoaded({ state: "failed", failure: { code: "unexpected" } });
        return;
      }
      const at: ChangeOrderWorking = { order: read.order, project: got.value.head.project };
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

  const dirty = working !== null && (saved === null || !sameChangeOrder(working.order, saved.order) || working.project !== saved.project);
  /** Opened blank and nothing written yet: nothing to keep, or to ask about. */
  const untouched = saved === null && working !== null && working === blank;
  const signed = head?.state === "approved";
  const writes = mayWrite(role, CHANGE_ORDER_KIND);
  const editable = writes && !signed && viewing === null && loaded.state === "ready";

  const keep = useRef<{ readonly key: string; readonly draft: UnsavedChangeOrder | null }>({
    key: changeOrderDraftKey(opened),
    draft: null,
  });
  const stored: OpenedChangeOrder = head ? { kind: "stored", id: head.id } : opened;
  keep.current = {
    key: changeOrderDraftKey(stored),
    draft:
      dirty && !untouched && working && viewing === null
        ? { opened: stored, from: head ? { id: head.id, version: head.version } : null, working }
        : null,
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: kept as it is when the editor goes.
  useEffect(() => {
    drafts.delete(changeOrderDraftKey(opened));
    return () => keepDraft(keep.current.key, keep.current.draft);
  }, []);
  useEffect(() => {
    editing = dirty && !untouched;
    guard();
    return () => {
      editing = false;
      guard();
    };
  }, [dirty, untouched]);

  const project = working?.project ?? null;
  // The project's budget in force: its lines are offered, and a line it doesn't have is said.
  const current = project === null ? null : (budgets?.get(project) ?? null);
  const inForce = useMemo<InForce>(
    () => (current ? { stage: stageName(t, current.step), lines: current.budget.lines } : null),
    [current, t],
  );

  /** The project's other change orders, its own left out. */
  const others = useMemo(() => kept.filter((k) => k.head.project === project && k.head.id !== id), [kept, project, id]);
  const figures = useMemo(() => (working ? changeOrderFigures(working.order) : null), [working]);

  const step = (next: (w: ChangeOrderWorking) => ChangeOrderWorking, key: string | null = null) => {
    if (!working || !editable) return;
    const after = next(working);
    if (after === working) return;
    setUndo((u) => (key !== null && u.key === key ? u : { steps: [...u.steps.slice(-99), working], key }));
    setWorking(after);
    setMessage(null);
  };
  const change = (fn: (x: ChangeOrderWorking["order"]) => ChangeOrderWorking["order"], key: string | null = null) =>
    step((w) => {
      const order = fn(w.order);
      return order === w.order ? w : { ...w, order };
    }, key);
  const back = () => {
    const last = undo.steps.at(-1);
    if (!last) return;
    setWorking(last);
    setUndo((u) => ({ steps: u.steps.slice(0, -1), key: null }));
    setMessage(null);
  };
  const discard = () => {
    if (!saved) {
      keep.current = { key: keep.current.key, draft: null };
      close();
      return;
    }
    step(() => saved);
    setMessage({ text: c.discarded, undo: true });
  };
  /** A project chosen for a new change order: its number, where none is typed yet, the project's next. */
  const numbered = (w: ChangeOrderWorking, next: string): ChangeOrderWorking => {
    const numbers = kept.filter((k) => k.head.project === next && k.head.id !== id).map((k) => k.order.number);
    numbers.push(...(sheet.get(next) ?? []));
    return { project: next, order: w.order.number.trim() === "" ? setNumber(w.order, nextNumber(numbers)) : w.order };
  };
  const chooseProject = (next: string | null) =>
    step((w) => (next === w.project ? w : next === null ? { ...w, project: null } : numbered(w, next)));
  // Begun from a project's page: its number is the project's next one, once the others are read.
  const begunFor = untouched && listed && project !== null && working?.order.number.trim() === "" ? project : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the others are read.
  useEffect(() => {
    if (begunFor === null || !working) return;
    const first = numbered(working, begunFor);
    setBlank(first);
    setWorking(first);
  }, [begunFor]);

  /** Puts the person in the field a fix is about, where it can be changed. */
  const goTo = (fix: string) => {
    const at = root.current?.querySelector<HTMLElement>(`[data-fix="${fix}"]`);
    const field = at?.matches("input, select, textarea") ? at : at?.querySelector<HTMLElement>("input, select, textarea");
    (field ?? at)?.scrollIntoView({ block: "center" });
    if (field && !(field as HTMLInputElement).disabled) field.focus();
  };

  /** The change order as the customer signs it: what is agreed and its price, never its cost. */
  const print = async () => {
    if (!working || project === null) return;
    const day = (at: string) => today(new Date(at));
    const company = companyOf(await readOrgSettings(records));
    const { document, name } = changeOrderDocument(e.paper, lang, {
      order: working.order,
      project: { number: project, label: projectLabel(projects, project) },
      sender,
      senderLines: senderLines(company),
      saved: head !== null && !dirty,
      signedOn: signed && head ? day(head.approvedAt ?? head.updatedAt) : null,
      today: today(),
    });
    try {
      const done = await api.saveDocument(name, document);
      if (typeof done === "string") setMessage({ text: fill(t.export.saved, { name: done }) });
      else if (done) setMessage({ text: fill(t.export.downloaded, { name: done.downloaded }) });
    } catch (error) {
      setMessage({ text: errorText(t, errorCode(error)), alert: true });
    }
  };

  const number = working?.order.number.trim() ?? "";
  const heading =
    project === null || number === ""
      ? e.headingNew
      : fill(e.heading, { project: projectLabel(projects, project), number: working?.order.number.trim() ?? "" });

  const save = async (on?: number) => {
    if (!working || busy) return;
    const wrong = fieldInError();
    if (wrong !== null) {
      setMessage({ text: fill(c.fixFirst, { field: wrong }), alert: true });
      return;
    }
    if (working.project === null) {
      setMessage({ text: e.flaw["no-project"], alert: true });
      goTo("project");
      return;
    }
    const body = tidyChangeOrder(working.order);
    const title = plain(fill(e.recordTitle, { number: body.number, project: projectLabel(projects, working.project) }), 200);
    const draft = { title, project: working.project, body, note: note.trim() || null };
    setBusy(true);
    setFailure(null);
    const done = head
      ? await records.save(CHANGE_ORDER_KIND, head.id, on ?? head.version, draft)
      : await records.create(CHANGE_ORDER_KIND, draft);
    setBusy(false);
    if (!done.ok) {
      setFailure(done.failure);
      return;
    }
    const now: ChangeOrderWorking = { order: body, project: working.project };
    setHead(done.value.record);
    setNames((n) => ({ ...n, ...done.value.names }));
    setSaved(now);
    setWorking((w) => afterSave(w, working, now));
    setNote((n) => (n === note ? "" : n));
    settleDraft(drafts, changeOrderDraftKey(stored), working, now, (left) => {
      const at = done.value.record;
      const opened: OpenedChangeOrder = { kind: "stored", id: at.id };
      return [changeOrderDraftKey(opened), { opened, from: { id: at.id, version: at.version }, working: left }];
    });
    guard();
    setVersions(null);
    setMessage({ text: done.value.record.version === 1 ? c.created : fill(c.saved, { version: done.value.record.version }) });
    changed(done.value.record.id);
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
    const got = await records.history(CHANGE_ORDER_KIND, id);
    if (got.ok) setVersions(got.value);
    else setFailure(got.failure);
  };

  // ── Drawing ───────────────────────────────────────────────────────────────────────────────────────────────────────

  const nameOf = (person: string | null) => (person ? (names[person] ?? c.someone) : c.someone);
  const roleName = (x: string | null) => (x ? (t.portal.roles[x as keyof DesktopUi["portal"]["roles"]] ?? x) : "");
  const leave = (
    <button type="button" className={LINK} onClick={close}>
      {e.back}
    </button>
  );
  if (loaded.state === "loading" && !working) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <Reading>{r.reading}</Reading>
      </div>
    );
  }
  if (loaded.state === "failed" || !working || !figures) {
    return (
      <div>
        <p className="m-0 mb-3">{leave}</p>
        <p className="banner critical" role="alert">
          {failureText(t, loaded.state === "failed" ? loaded.failure : { code: "unexpected" }, CHANGE_ORDER_KIND)}
        </p>
      </div>
    );
  }

  const order = working.order;
  const status = head && signed ? statusOf({ head, order }) : order.state;
  const mayStillSign = head !== null && !signed && viewing === null && mayApprove(role, CHANGE_ORDER_KIND);
  const flaws =
    !signed && viewing === null
      ? changeOrderFlaws(
          working,
          id,
          others,
          inForce?.lines.map((l) => l.number) ?? null,
          project === null ? [] : (sheet.get(project) ?? []),
        )
      : [];
  // Rejected or withdrawn is a choice, not a fault: it is said only to whoever might sign it.
  const shownFlaws = flaws.filter((f) => f.kind !== "closed" || mayStillSign);
  // One just begun has everything missing: nothing is found wrong before a word is written.
  // At a loss (as its flaw says: a price that doesn't pay its cost; a deduction lowers DB by its nature), DB and DG are in
  // the bad colour with the icon and say so, signed or not (the audit of 2026-12-20 found them in plain ink).
  const loss = figures?.margin.isNegative() === true && !figures.cost.plus(figures.margin).isNegative();
  // The project is chosen only for one not saved yet.
  const projectFree = editable && head === null;
  const signWords: ApproveWords = {
    approve: e.sign,
    approveTitle: e.signTitle,
    approveBody: e.signBody,
    approveNote: e.signNote,
    approveNeedsNote: e.signNeedsNote,
    approving: e.signing,
    cancel: c.cancel,
    newTitle: e.headingNew,
  };
  const said = (f: ChangeOrderFlaw) => {
    switch (f.kind) {
      case "no-project":
        return {
          stop: true,
          text: e.flaw["no-project"],
          fix: projectFree ? { label: e.fix["no-project"], run: () => goTo("project") } : null,
        };
      case "no-number": {
        const next = project === null ? "" : nextNumber([...others.map((k) => k.order.number), ...(sheet.get(project) ?? [])]);
        return {
          stop: true,
          text: e.flaw["no-number"],
          fix: editable && next !== "" ? { label: fill(e.fix["no-number"], { next }), run: () => change((x) => setNumber(x, next)) } : null,
        };
      }
      case "number-in-sheet":
      case "number-taken":
        return {
          stop: f.kind === "number-taken",
          text: fill(e.flaw[f.kind], { number: order.number.trim() }),
          fix:
            editable && f.next !== ""
              ? {
                  label: fill(e.fix["number-taken"], { next: f.next }),
                  run: () => {
                    change((x) => setNumber(x, f.next));
                    setMessage({ text: fill(e.numbered, { number: f.next }), undo: true });
                  },
                }
              : null,
        };
      case "closed":
        return {
          stop: false,
          text: e.flaw.closed,
          fix: editable ? { label: e.fix.closed, run: () => change((x) => setState(x, "submitted")) } : null,
        };
      case "unnamed":
        return {
          stop: false,
          text: fill(e.flaw.unnamed, { number: f.number }),
          fix: editable ? { label: e.fix.unnamed, run: () => goTo(`line-${f.number}`) } : null,
        };
      case "no-cost":
        return { stop: false, text: e.flaw["no-cost"], fix: editable ? { label: e.fix["no-cost"], run: () => goTo("add-line") } : null };
      case "zero-cost":
        return {
          stop: false,
          text: fill(e.flaw["zero-cost"], { number: f.number }),
          fix: editable ? { label: e.fix["zero-cost"], run: () => goTo(`cost-${f.number}`) } : null,
        };
      case "loss":
        return { stop: false, warn: true, text: fill(e.flaw.loss, { amount: amount(lang, figures.margin.negated()) }), fix: null };
      case "not-in-budget":
        return { stop: false, text: fill(e.flaw["not-in-budget"], { number: f.number, stage: inForce?.stage ?? "" }), fix: null };
    }
  };

  return (
    <div ref={root} className={cn("change-order-editor grid grid-cols-[minmax(0,1fr)] gap-4 pb-24", LOCKED_FIELDS, QUIET_CELLS)}>
      <PageHead
        parent={{ label: e.back, go: close }}
        className="mb-0"
        title={heading}
        beside={
          <span
            className={cn("change-order-state inline-flex items-center gap-1.5 font-medium text-body", signed ? "text-good" : "text-ink-2")}
          >
            {signed ? <Icon name="check" size={15} /> : null}
            {dirty && head && !signed ? c.unsaved : r.status[status]}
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
            {id ? (
              <QuietButton aria-pressed={historyOpen} onClick={() => void toggleHistory()}>
                {c.history}
              </QuietButton>
            ) : null}
            {canPrint(order, project) ? (
              <QuietButton onClick={() => void print()}>
                <Icon name="export" />
                {e.paper.make}
              </QuietButton>
            ) : null}
            {head && mayStillSign ? (
              <Approve
                t={t}
                records={records}
                kind={CHANGE_ORDER_KIND}
                head={head}
                dirty={dirty}
                title={heading}
                words={signWords}
                done={(h, n) => {
                  setHead(h);
                  setNames((all) => ({ ...all, ...n }));
                  setVersions(null);
                  setMessage(null);
                  changed(h.id);
                }}
                unsavedFirst={() => setMessage({ text: e.signUnsaved })}
              />
            ) : null}
          </>
        }
      />

      {failure ? (
        <FailureBanner
          t={t}
          lang={lang}
          kind={CHANGE_ORDER_KIND}
          failure={failure}
          nameOf={nameOf}
          takeTheirs={takeTheirs}
          saveOnTop={(v) => void save(v)}
          busy={busy}
        />
      ) : null}
      {message ? (
        <p className={cn("banner m-0 change-order-message", message.alert ? "critical" : "note")} role={message.alert ? "alert" : "status"}>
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
      ) : signed && head ? (
        <p className="banner note m-0 change-order-signed" role="note">
          {fill(e.signed, {
            when: formatDateTime(lang, head.approvedAt ?? head.updatedAt),
            name: nameOf(head.approvedBy),
            role: roleName(head.approvedRole),
            note: head.approvedNote ?? "",
          })}{" "}
          {e.signedReadOnly}
        </p>
      ) : !writes ? (
        <p className="banner note m-0" role="note">
          {e.readOnly}
        </p>
      ) : null}
      {/* Signed: whether the project's budget in force takes it in yet, and the way to a revision that does. */}
      {signed && head && working && project !== null && viewing === null && budgets !== null ? (
        current?.budget.changeOrders?.some((x) => x.id === head.id) ? (
          <p className="banner note m-0 change-order-budget" role="status">
            {fill(e.inBudget, { stage: stageName(t, current.step) })}
          </p>
        ) : current === null ? (
          <p className="banner note m-0 change-order-budget" role="status">
            {e.notInBudgetNone}
          </p>
        ) : working.order.currency !== current.budget.currency ? (
          <p className="banner warning m-0 change-order-budget" role="status">
            {fill(t.budgets.changeOrders.foreign, { numbers: working.order.number, currency: current.budget.currency })}
          </p>
        ) : (
          <div className="banner warning m-0 change-order-budget" role="status">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <span className="min-w-0 flex-1">{e.notInBudget}</span>
              {toBudgets && mayWrite(role, "budget") ? (
                <Button type="button" size="sm" onClick={() => toBudgets({ kind: "revise", project, changeOrder: head.id })}>
                  <Icon name="budget" />
                  {e.revise}
                </Button>
              ) : null}
            </div>
          </div>
        )
      ) : null}

      {historyOpen && id ? (
        <History t={t} lang={lang} versions={versions} current={viewing ?? head?.version ?? null} show={showVersion} />
      ) : null}

      <Panel className="grid gap-4 p-5 @min-[760px]/work:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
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
          <label className={FIELD_LABEL} htmlFor={numberId}>
            {e.number}
          </label>
          <input
            id={numberId}
            data-fix="number"
            type="text"
            autoComplete="off"
            className={FIELD}
            maxLength={CHANGE_ORDER_LIMITS.number}
            disabled={!editable}
            aria-describedby={numberNoteId}
            aria-invalid={!untouched && flaws.some((f) => f.kind === "number-taken" || f.kind === "no-number") ? true : undefined}
            value={order.number}
            onChange={(ev) => change((x) => setNumber(x, ev.target.value), "number")}
          />
          <span id={numberNoteId} className="text-note text-ink-3">
            {e.numberNote}
          </span>
        </div>
        <div className="grid content-start gap-1.5">
          <label className={FIELD_LABEL} htmlFor={stateId}>
            {e.state}
          </label>
          {signed ? (
            <input id={stateId} type="text" className={FIELD} disabled value={r.status.signed} />
          ) : (
            <select
              id={stateId}
              data-fix="state"
              className={SELECT}
              disabled={!editable}
              value={order.state}
              onChange={(ev) => change((x) => setState(x, ev.target.value as ChangeOrderState))}
            >
              {CHANGE_ORDER_STATES.map((s) => (
                <option key={s} value={s}>
                  {r.status[s]}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="grid content-start gap-1.5 @min-[760px]/work:col-span-2" data-fix="description">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.description}
          </span>
          <TextArea
            value={order.description}
            label={e.description}
            max={CHANGE_ORDER_LIMITS.description}
            disabled={!editable}
            rows={3}
            placeholder={e.descriptionHint}
            onValue={(v) => change((x) => setDescription(x, v), "description")}
          />
        </div>
        <div className="grid content-start gap-1.5" data-fix="revenue">
          <span className={FIELD_LABEL} aria-hidden="true">
            {e.revenue}
          </span>
          <NumberField
            t={t}
            lang={lang}
            field="budgetCost"
            value={order.revenue}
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
        <Beside label={e.margin} short="DB" value={<Lossy loss={loss}>{money(lang, figures.margin)}</Lossy>} note={loss ? e.loss : null} />
        <Beside
          label={e.ratio}
          short="DG"
          value={figures.ratio.known ? <Lossy loss={loss}>{percent(lang, figures.ratio.value)}</Lossy> : null}
          note={figures.ratio.known ? (loss ? e.loss : null) : e.noRatio}
        />
      </dl>

      <Lines
        t={t}
        lang={lang}
        working={working}
        inForce={inForce}
        known={inForce?.lines ?? (project === null ? [] : (sheetLines.get(project) ?? []))}
        editable={editable}
        change={change}
        setMessage={setMessage}
      />

      {!signed && viewing === null && !untouched ? (
        <Look
          t={t}
          flaws={shownFlaws}
          ready={mayStillSign && !dirty && !shownFlaws.some((f) => said(f).stop)}
          said={said}
          words={{ look: e.look, ready: e.ready, readyToApprove: e.readyToSign }}
          className="change-order-look"
        />
      ) : null}

      {editable && dirty ? <SaveBar t={t} busy={busy} note={note} setNote={setNote} save={() => void save()} discard={discard} /> : null}
    </div>
  );
}

// ── Its cost, by budget line ──────────────────────────────────────────────────────────────────────────────────────────

function Lines({
  t,
  lang,
  working,
  inForce,
  known,
  editable,
  change,
  setMessage,
}: {
  t: DesktopUi;
  lang: Lang;
  working: ChangeOrderWorking;
  inForce: InForce;
  /** The lines the project's budget has, in Omnie or else in its Budgetark. */
  known: readonly NamedLine[];
  editable: boolean;
  change: (fn: (x: ChangeOrderWorking["order"]) => ChangeOrderWorking["order"], key?: string | null) => void;
  setMessage: (m: { readonly text: string; readonly undo?: boolean; readonly alert?: boolean } | null) => void;
}) {
  const e = t.changeOrderRecords.editor;
  const c = t.calculation;
  const order = working.order;
  const [number, setNumberText] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const listId = useId();
  const total = changeOrderFigures(order).cost;
  // The budget's lines not on the change order yet, offered as the number is typed.
  const offered = known.filter((l) => !order.lines.some((x) => x.number === l.number));
  const add = (ev: FormEvent) => {
    ev.preventDefault();
    // A line is known by its name as well as its number: "stål" is the budget's 2 Stål.
    const byName = findProjects(offered, number);
    const n = offered.some((l) => l.number === number.trim())
      ? number.trim()
      : byName.length === 1 && byName[0]
        ? byName[0].number
        : budgetNumber(number);
    if (n === null) {
      setProblem(c.budgetNumberBad);
      return;
    }
    if (order.lines.some((l) => l.number === n)) {
      setProblem(fill(c.budgetNumberTaken, { number: n }));
      return;
    }
    // A line the budget has is named as the budget names it, unless another name is typed.
    const named = name.trim() !== "" ? name : (known.find((l) => l.number === n)?.name ?? "");
    change((x) => addLine(x, n, named));
    setNumberText("");
    setName("");
    setProblem(null);
    toAmount.current = n;
  };
  /** The line just put on: what it costs is written next, so no line is left at 0 by a slip. */
  const toAmount = useRef<string | null>(null);
  const rows = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (toAmount.current === null) return;
    const cost = rows.current?.querySelector<HTMLInputElement>(`[data-fix="cost-${CSS.escape(toAmount.current)}"] input`);
    if (!cost) return;
    toAmount.current = null;
    cost.focus();
    cost.select();
  });
  return (
    <Panel aria-labelledby="change-order-lines">
      <PanelHead
        id="change-order-lines"
        title={e.lines}
        info={inForce && editable ? `${e.linesNote} ${fill(e.linesFromBudget, { stage: inForce.stage })}` : e.linesNote}
      />
      <ScrollX className="px-3 pb-2">
        <table className="change-order-lines w-full min-w-[520px] border-collapse text-body">
          <thead>
            <tr>
              <th className={cn(HEAD, "w-[12%]")}>{e.lineNumber}</th>
              <th className={HEAD}>{e.lineName}</th>
              <th className={cn(HEAD, "w-[26%] text-right")}>{e.lineCost}</th>
              {editable ? <th className={HEAD} /> : null}
            </tr>
          </thead>
          <tbody ref={rows}>
            {order.lines.length === 0 ? (
              <tr className="border-border border-t">
                <td className={cn(CELL, "pt-3 text-ink-3")} colSpan={editable ? 4 : 3}>
                  {e.noLines}
                </td>
              </tr>
            ) : null}
            {order.lines.map((l) => (
              <tr key={l.number} className="border-border border-t" data-line={l.number}>
                <td className={cn(CELL, "pt-3 tabular-nums")}>{l.number}</td>
                <td className={CELL} data-fix={`line-${l.number}`}>
                  <NameField
                    value={l.name}
                    label={`${e.lineName}, ${l.number}`}
                    max={CHANGE_ORDER_LIMITS.name}
                    disabled={!editable}
                    onValue={(v) => change((x) => setLine(x, l.number, { name: v }), `line-name:${l.number}`)}
                  />
                </td>
                <td className={CELL} data-fix={`cost-${l.number}`}>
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
                {editable ? (
                  <td className={cn(CELL, "w-0")}>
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
            ))}
            <tr className="change-order-total border-border border-t font-medium">
              <td className={cn(CELL, "pt-3")} colSpan={2}>
                {e.total}
              </td>
              <td className={cn(CELL, "pt-3 pr-[9px] text-right tabular-nums")}>{amount(lang, total)}</td>
              {editable ? <td className={CELL} /> : null}
            </tr>
          </tbody>
        </table>
      </ScrollX>
      {editable ? (
        <form className="flex flex-wrap items-start gap-2 border-border border-t px-5 py-3" onSubmit={add} data-fix="add-line">
          <input
            type="text"
            className={cn(FIELD, NARROW, "w-[150px]")}
            aria-label={e.lineNumber}
            placeholder={offered.length > 0 ? e.lineNumberOrName : e.lineNumber}
            maxLength={CHANGE_ORDER_LIMITS.name}
            list={offered.length > 0 ? listId : undefined}
            value={number}
            aria-invalid={problem ? true : undefined}
            onChange={(ev) => setNumberText(ev.target.value)}
          />
          {offered.length > 0 ? (
            <datalist id={listId}>
              {offered.map((l) => (
                <option key={l.number} value={l.number}>
                  {l.name}
                </option>
              ))}
            </datalist>
          ) : null}
          <input
            type="text"
            className={cn(FIELD, NARROW, "min-w-[180px] flex-1")}
            aria-label={e.lineName}
            placeholder={known.find((l) => l.number === number.trim())?.name ?? e.lineName}
            maxLength={CHANGE_ORDER_LIMITS.name}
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
