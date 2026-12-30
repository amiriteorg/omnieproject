import {
  type DesktopUi,
  fill,
  formatAgo,
  formatAmount,
  formatMoney,
  formatPercent,
  formatSignedAmount,
  type Lang,
} from "@omnie/localization";
import { Fragment, type KeyboardEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Folding } from "../components/fold.tsx";
import { FIELD, SELECT } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Ring } from "../components/shell/mark.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { amountForInput, editable, lineRef, parseTypedNumber, sheetFigure } from "../lib/adjust.ts";
import { bySheet } from "../lib/by-sheet.ts";
import { withoutUnsigned } from "../lib/change-orders.ts";
import type { CostTypes } from "../lib/cost-types.ts";
import { kalkyleSource } from "../lib/export.ts";
import { COST_LINES } from "../lib/folds.ts";
import { costRowId } from "../lib/forecast.ts";
import { capabilities, type EconomicCostLine, type LineRef, type ProjectId, type ProjectRow, type SheetValue } from "../lib/ipc.ts";
import {
  type ActualFrom,
  type Cells,
  type Kalkyle,
  type KalkyleLine,
  kalkyle,
  revisedBy,
  STEPS,
  type Step,
  share,
} from "../lib/kalkyle.ts";
import { recordsHere } from "../lib/records.ts";
import { recall, remember } from "../lib/remember.ts";
import { type FromRecords, soldFromRecords, soldOffer } from "../lib/sold.ts";
import { cn } from "../lib/utils.ts";
import type { BudgetEditing } from "./budget-edit.tsx";
import { EditedNote, EditForm, EditStatus, lineLabel, UnplacedEdits } from "./budget-edit-form.tsx";
import type { EconomicRead } from "./economic-read.ts";
import { groupName } from "./finances.tsx";
import type { ToBudgets } from "./project-budget.tsx";

// Kalkyle (the owner's request of 2026-12-25): the project as its Budgetark sets it out, in the sheet's own order, with what
// is realised read from e-conomic. Over the columns, the same figures as bars, so the eye has the answer before it reads a
// number. A press on a figure under Korrektion or Revideret changes it, as in a sheet: Enter saves it and goes a line down.
// On a phone, where seven columns have no room, each line is its bar, and pressed, its figures.

/** The two columns a person changes: the correction, or the revised budget itself. */
type Typed = "correction" | "revised";
interface At {
  readonly id: string;
  readonly step: Typed;
}

const NARROW = 720;
const ACTUAL_KEY = "omnie.kalkyle.actual";
const zero = (v: SheetValue) => v.state === "blank" || (v.state === "amount" && Number(v.amount) === 0);
const minus = (text: string) => text.replace(/^-/, "−");

/** Whether the element is wide enough for the table; true until it is measured, and while it is out of sight. */
function useWide() {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setWide(el.clientWidth >= NARROW);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [box, wide] as const;
}

/** What the project was sold on, and its budget in Omnie, from the organization's records, once Kalkyle is looked at. */
export function useFromRecords(project: string, look: boolean, budgets: Budgets | null): FromRecords | null {
  const [got, setGot] = useState<{ readonly project: string; readonly from: FromRecords | null } | null>(null);
  const orgId = budgets?.orgId ?? null;
  const ask = look && budgets !== null && !budgets.waiting;
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void recordsHere(orgId)
      .then((records) => (records ? soldFromRecords(records, project) : null))
      .then((from) => {
        if (live) setGot({ project, from });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ask, orgId, project]);
  return got?.project === project ? got.from : null;
}

export interface Budgets {
  readonly orgId: string | null;
  readonly waiting: boolean;
  readonly role: string | null;
  readonly toBudgets: ToBudgets;
  /** Says whether the office is done with a project's Budgetark, by its number, so its budget in Omnie counts; null where the
   * person may not. */
  readonly doneWith: ((project: string, done: boolean) => Promise<void>) | null;
}

export function KalkylePanel({
  t,
  lang,
  row,
  editing,
  economic,
  budgets,
  costTypes,
  looked,
  main,
  toSources,
  actions,
}: {
  t: DesktopUi;
  lang: Lang;
  row: ProjectRow;
  editing: BudgetEditing;
  economic: EconomicRead;
  budgets: Budgets | null;
  /** The lines the cost types are on. */
  costTypes: CostTypes;
  /** The person has opened this part of the project: e-conomic is read for it, once. */
  looked: boolean;
  /** The page's one cost table: what leads to a cost line leads here. Not on Alt, where that is the sheet's own table. */
  main: boolean;
  toSources: () => void;
  /** What can be done with it, as it is set out. */
  actions?: (k: Kalkyle | null) => ReactNode;
}) {
  const w = t.kalkyle;
  const id = main ? COST_LINES : "kalkyle-title";
  const folds = useContext(Folding);
  const shown = looked || (folds?.only === null && folds.open.has(id));
  const from = useFromRecords(row.number, shown, budgets);
  const [actual, setActual] = useState<ActualFrom>(() => recall(ACTUAL_KEY, ["economic", "sheet"], "economic"));
  const { placing } = costTypes;
  /** Why a cost type wasn't put on a line. */
  const [notPlaced, setNotPlaced] = useState<string | null>(null);
  const { read, reading, error, gives, fetchNow } = economic;
  // Opened, its realised costs are read in e-conomic, line by line: the one read opening the page is (ADR-0002).
  const asked = useRef(false);
  const may = gives?.costs === true;
  useEffect(() => {
    if (!looked || !may || asked.current) return;
    asked.current = true;
    void fetchNow();
  }, [looked, may, fetchNow]);

  const sold = from?.sold ?? soldOffer(row);
  const k = useMemo(
    () => kalkyle({ row: bySheet(row), own: from?.budget ?? null, sold, booked: read, actual, placing }),
    [row, from, sold, read, actual, placing],
  );
  const [box, wide] = useWide();
  const [at, setAt] = useState<At | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const who: ProjectId = { project: row.plan?.number ?? row.number, projectName: row.plan?.name ?? row.name, file: row.plan?.file ?? "" };
  const canEdit = capabilities.editing && row.plan !== null && editing.ready && editing.problem === null && editing.may;
  // A read of the edits that failed is tried again when this is opened (a file moved aside since, say).
  const { problem, retry } = editing;
  useEffect(() => {
    if (problem !== null) retry();
  }, [problem, retry]);

  const lines = k?.groups.flatMap((g) => g.lines) ?? [];
  const empty = lines.filter((l) => STEPS.every((s) => zero(l.cells[s])));
  const visible = showEmpty ? lines : lines.filter((l) => !empty.includes(l));
  const most = k ? mostUsed(k) : 100;
  const idOf = (l: KalkyleLine) => (main ? costRowId(l.group, l.line) : `kalkyle-line-${l.group}-${l.line}`);
  const groups = row.plan?.finances.groups ?? [];
  const mayEdit = (l: KalkyleLine) => canEdit && editable(groups, l.source);
  const editables = visible.filter(mayEdit);
  /** After Fortryd: back to the cell of the line last written in. */
  const lastStep = useRef<Typed>("revised");
  const undone = (ref: LineRef) => {
    const line = lines.find((l) => l.source.number === ref.number && l.source.name === ref.name);
    if (line) document.getElementById(`${idOf(line)}-${lastStep.current}`)?.focus();
  };
  // What is typed in a cell is saved while the person is on their way to the next, as in a sheet: it stands in its cell from
  // the first, and one that couldn't be saved stays there and says why.
  const [sent, setSent] = useState<ReadonlyMap<string, Sent>>(NONE_SENT);
  const send = (key: string, ...[now, save]: Parameters<Send>) => {
    if (!now || !save) return setSent((was) => new Map([...was].filter(([k]) => k !== key)));
    setSent((was) => new Map(was).set(key, now));
    void save().then((why) =>
      setSent((was) => {
        // Written again since: that one answers for itself.
        if (was.get(key) !== now) return was;
        const all = new Map(was);
        if (why) all.set(key, { ...now, why });
        else all.delete(key);
        return all;
      }),
    );
  };
  const cell = (line: KalkyleLine, step: Typed, more?: string): ReactNode => (
    <EditCell
      sent={sent.get(`${idOf(line)}-${step}`)}
      send={(now, save) => send(`${idOf(line)}-${step}`, now, save)}
      t={t}
      lang={lang}
      line={line}
      step={step}
      id={idOf(line)}
      open={at?.id === idOf(line) && at.step === step}
      openIt={mayEdit(line) ? () => setAt({ id: idOf(line), step }) : null}
      done={(move) => {
        lastStep.current = step;
        const next = move === 0 ? undefined : editables[editables.indexOf(line) + move];
        setAt(next ? { id: idOf(next), step } : null);
        if (move === 0) requestAnimationFrame(() => document.getElementById(`${idOf(line)}-${step}`)?.focus());
      }}
      away={() => setAt((was) => (was?.id === idOf(line) && was.step === step ? null : was))}
      who={who}
      editing={editing}
      className={more}
    />
  );
  const place = (type: EconomicCostLine, line: KalkyleLine | null) => {
    if (type.number) void costTypes.place(type.number, line?.source ?? null).then(setNotPlaced);
  };
  const parts = { t, lang, k, most, row, groups, visible, idOf, cell, who, editing, place: costTypes.may ? place : null, lines } as const;
  const both = k !== null && row.plan !== null && row.costToDate.state === "known" && row.costToDate.source === "economic";

  return (
    <Panel className="kalkyle pb-2" aria-labelledby={id} {...(main ? { "data-fold": COST_LINES } : {})} aria-busy={reading}>
      <PanelHead
        id={id}
        title={w.title}
        info={<p>{w.info}</p>}
        says={k && k.dg.revised !== null ? `${w.dg} ${minus(formatPercent(lang, k.dg.revised, 1))}` : undefined}
        actions={
          <>
            {both ? (
              <span aria-hidden="true" className="text-body text-ink-3 @max-[700px]/work:hidden">
                {w.short.actual}
              </span>
            ) : null}
            {both ? (
              <Segmented label={w.source}>
                {(["economic", "sheet"] as const).map((s) => (
                  <Segment
                    key={s}
                    pressed={k.actualFrom === s}
                    onClick={() => {
                      setActual(s);
                      remember(ACTUAL_KEY, s);
                    }}
                  >
                    {s === "economic" ? t.project.economic : w.excel}
                  </Segment>
                ))}
              </Segmented>
            ) : null}
            {actions?.(k)}
          </>
        }
      />
      {error || notPlaced ? (
        <p className="banner critical mx-5 mt-3 mb-0" role="alert">
          {errorText(t, error ?? notPlaced ?? "")}
        </p>
      ) : null}
      <div className="mt-3 grid gap-2 empty:hidden">
        {/* On Alt the cost table over it says them. */}
        {main ? <UnplacedEdits t={t} lang={lang} who={who} unplaced={row.adjusted?.unplaced ?? []} editing={editing} /> : null}
        <EditStatus t={t} lang={lang} project={who.project} editing={editing} undone={undone} />
      </div>
      <div ref={box} className="min-w-0">
        {k === null ? (
          <NoBudget t={t} leftOut={row.plan?.finances.leftOut === true} toSources={toSources} budgets={budgets} />
        ) : wide ? (
          <Sheet {...parts} k={k} reading={reading} readAt={read?.retrievedAt ?? null} />
        ) : (
          <Rows {...parts} k={k} />
        )}
      </div>
      {k !== null && empty.length > 0 ? (
        <div className="px-5 pt-1 pb-2">
          <QuietButton className="-ml-3" aria-expanded={showEmpty} onClick={() => setShowEmpty((v) => !v)}>
            {showEmpty ? w.hideEmpty : empty.length === 1 ? w.showEmptyOne : fill(w.showEmpty, { count: empty.length })}
          </QuietButton>
        </div>
      ) : null}
    </Panel>
  );
}

/** Nothing to set out: the two ways to a budget. */
function NoBudget({ t, leftOut, toSources, budgets }: { t: DesktopUi; leftOut: boolean; toSources: () => void; budgets: Budgets | null }) {
  const w = t.kalkyle;
  if (leftOut) return <p className="m-0 px-5 pb-4 text-body text-ink-2">{t.finances.leftOut}</p>;
  return (
    <div className="kalkyle-none grid justify-items-center gap-1.5 px-5 py-10 text-center">
      <Icon name="sheet" size={28} className="text-ink-3" />
      <p className="m-0 mt-1 font-semibold text-title text-ink">{w.none}</p>
      <p className="m-0 text-body text-ink-2">{w.noneHow}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <Button type="button" size="sm" onClick={toSources}>
          {w.addExcel}
        </Button>
        {budgets ? <QuietButton onClick={() => budgets.toBudgets(null)}>{w.makeBudget}</QuietButton> : null}
      </div>
    </div>
  );
}

// ── A figure ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One figure in whole kroner; nothing where there is none, and a question mark with why where it can't be read. */
function Figure({ t, lang, value, signed = false }: { t: DesktopUi; lang: Lang; value: SheetValue; signed?: boolean }) {
  if (value.state === "error" || value.state === "too-large") {
    const why = value.state === "error" ? t.finances.error : t.missing.overflow;
    return (
      <span className="text-warn" title={why}>
        <span aria-hidden="true">?</span>
        <span className="sr-only">{why}</span>
      </span>
    );
  }
  if (value.state === "blank" || (signed && zero(value))) {
    return (
      <span className="text-ink-3">
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t.finances.blank}</span>
      </span>
    );
  }
  return <>{minus(signed ? formatSignedAmount(lang, value.amount) : formatAmount(lang, value.amount))}</>;
}

/** A name that may break after a slash, before it breaks in the middle of a word: "Container/Byggeplads/Skurvogn". */
function Slashed({ name }: { name: string }) {
  return name.split(/(?<=\/)/).map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one name, in its own order
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ));
}

/** The cell of a line's correction or revised budget: a press opens it as a field, as in a sheet. Enter saves and goes a
 * line down (with Shift, up), Escape leaves it as it was, and emptied, the line has the sheet's own figure again. */
function EditCell({
  t,
  lang,
  line,
  step,
  sent,
  send,
  id,
  open,
  openIt,
  done,
  away,
  who,
  editing,
  className,
}: {
  t: DesktopUi;
  lang: Lang;
  line: KalkyleLine;
  step: Typed;
  sent: Sent | undefined;
  send: Send;
  id: string;
  open: boolean;
  /** Opens it; null where the line can't be edited. */
  openIt: (() => void) | null;
  /** Closed, and on to the line `move` down (0: here). */
  done: (move: -1 | 0 | 1) => void;
  /** Closed because the focus went elsewhere. */
  away: () => void;
  who: ProjectId;
  editing: BudgetEditing;
  className?: string | undefined;
}) {
  const w = t.kalkyle;
  const value: SheetValue = sent?.amount ? { state: "amount", amount: sent.amount } : line.cells[step];
  const shown = <Figure t={t} lang={lang} value={value} signed={step === "correction"} />;
  if (openIt === null) return <span className={cn("tabular-nums", className)}>{shown}</span>;
  const label = lineLabel(line.source);
  if (open) {
    return (
      <EditField
        t={t}
        lang={lang}
        line={line}
        step={step}
        label={label}
        sent={sent}
        send={send}
        done={done}
        away={away}
        who={who}
        editing={editing}
      />
    );
  }
  const button = (
    <button
      type="button"
      id={`${id}-${step}`}
      onClick={openIt}
      className={cn(
        "edit-cell -my-1 -mr-2 min-h-[32px] cursor-text rounded-[8px] border-0 bg-transparent px-2 py-1 text-right font-[inherit] text-[length:inherit] text-inherit tabular-nums hover:bg-[var(--accent-soft)] pointer-coarse:min-h-[44px]",
        className,
      )}
    >
      <span className="sr-only">{fill(w.edit, { column: w.short[step], line: label })}: </span>
      {shown}
    </button>
  );
  if (!sent?.why) return button;
  return (
    <span className="inline-grid justify-items-end text-bad">
      {button}
      <Refused>{errorText(t, sent.why)}</Refused>
    </span>
  );
}

/** Why a cell isn't saved, under it. */
function Refused({ children }: { children: ReactNode }) {
  return (
    <span role="alert" className="mt-2 max-w-[180px] whitespace-normal text-note text-bad">
      {children}
    </span>
  );
}

/** What was typed in a cell and is on its way, or couldn't be saved (`why`): its amount, null where it was emptied. */
interface Sent {
  readonly text: string;
  readonly amount: string | null;
  readonly why: string | null;
}
/** Sends it to be saved; null lets go of one that couldn't be. */
type Send = (now: Sent | null, save?: () => Promise<string | null>) => void;
const NONE_SENT: ReadonlyMap<string, Sent> = new Map();

function EditField({
  t,
  lang,
  line,
  step,
  label,
  sent,
  send,
  done,
  away,
  who,
  editing,
}: {
  t: DesktopUi;
  lang: Lang;
  line: KalkyleLine;
  step: Typed;
  label: string;
  sent: Sent | undefined;
  send: Send;
  done: (move: -1 | 0 | 1) => void;
  away: () => void;
  who: ProjectId;
  editing: BudgetEditing;
}) {
  const w = t.kalkyle;
  const value = line.cells[step];
  const [first] = useState(() =>
    value.state === "amount" && !(step === "correction" && zero(value)) ? amountForInput(value.amount, lang) : "",
  );
  // One that couldn't be saved is opened as it was typed.
  const [text, setText] = useState(sent?.text ?? first);
  const [problem, setProblem] = useState<string | null>(sent?.why ? errorText(t, sent.why) : null);
  const field = useRef<HTMLInputElement>(null);
  // Said once: the blur after Enter is no second save.
  const closed = useRef(false);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
    field.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  const commit = (finish: () => void) => {
    if (closed.current) return;
    const { source } = line;
    const own = sheetFigure(source) ?? null;
    const back = async () => (source.edit ? editing.remove(who.project, lineRef(source), label) : null);
    if (text.trim() === "" && (first !== "" || sent?.why)) send({ text: "", amount: null, why: null }, back);
    else if (text.trim() !== first || sent?.why) {
      const typed = parseTypedNumber(text.replace(/^\s*\+/, ""), lang, { whole: 12, decimals: 2, negative: step === "correction" });
      if (!typed.ok) return setProblem(t.adjust.problems[typed.problem]);
      const revised = revisedBy(step, typed.amount, line.cells.project);
      if (revised === null) return setProblem(w.belowZero);
      send({ text: text.trim(), amount: typed.amount, why: null }, () =>
        revised === own ? back() : editing.set(who, lineRef(source), revised, source.edit?.edit.note ?? "", own, label),
      );
    }
    closed.current = true;
    finish();
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closed.current = true;
      if (sent?.why) send(null);
      done(0);
    } else if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const move = e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1;
      commit(() => done(move));
    }
  };
  return (
    <span className="edit-field relative inline-grid justify-items-end">
      <input
        ref={field}
        aria-label={fill(w.edit, { column: w.columns[step], line: label })}
        aria-invalid={problem !== null}
        title={w.keys}
        inputMode={step === "correction" ? "text" : "decimal"}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(null);
        }}
        onKeyDown={key}
        onBlur={() => commit(away)}
        className={cn(FIELD, "-my-1 -mr-2 h-[32px] w-[116px] px-2 text-right tabular-nums pointer-coarse:h-[44px]")}
      />
      {problem ? <Refused>{problem}</Refused> : null}
    </span>
  );
}

// ── The picture ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The columns that are a price and a cost, drawn on one scale. The correction is a move, said beside them. */
export const DRAWN = ["sold", "project", "revised", "actual"] as const;
const number = (v: SheetValue) => (v.state === "amount" ? Number(v.amount) : null);

/** The tallest of the bars, in kroner; 0 where nothing can be drawn. */
export function tallest(k: Kalkyle): number {
  return Math.max(0, ...DRAWN.flatMap((s) => [number(k.revenue[s]) ?? 0, number(k.cost[s]) ?? 0]));
}

/** One column as a bar in the height it is given: its cost, and what is left of the price over it; past the price, the loss
 * in red. */
export function ColumnBar({ k, step, top, className }: { k: Kalkyle; step: (typeof DRAWN)[number]; top: number; className: string }) {
  const cost = number(k.cost[step]);
  const revenue = number(k.revenue[step]);
  const of = (v: number) => `${top === 0 ? 0 : Math.max(0, (v / top) * 100)}%`;
  if (cost === null && revenue === null) return <span className="block h-[3px] w-full rounded-full bg-[var(--line-strong)]" />;
  const db = (revenue ?? 0) - (cost ?? 0);
  const even = revenue === null || Math.round(db) === 0;
  return (
    <span className={cn("flex w-full flex-col justify-end", className)}>
      {even ? null : (
        <span
          className={cn(
            "block min-h-[4px] w-full shrink-0 rounded-t-[8px]",
            db < 0 ? "bg-bad forced-colors:bg-[Highlight]" : "bg-gain forced-colors:bg-[GrayText]",
          )}
          style={{ height: of(Math.abs(db)) }}
        />
      )}
      <span
        className={cn(
          "block min-h-0 w-full rounded-b-[8px] border-0 border-[var(--surface)] border-solid bg-[var(--tint)] forced-colors:bg-[CanvasText]",
          even ? "rounded-t-[8px]" : "border-t-2",
        )}
        style={{ height: of(Math.min(cost ?? 0, revenue ?? cost ?? 0)) }}
      />
    </span>
  );
}

/** What the two parts of a bar are. */
export function Key({ t, className }: { t: DesktopUi; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("text-note text-ink-2", className)}>
      <span className="flex items-center gap-2">
        <span className="size-[10px] rounded-[4px] bg-gain forced-colors:bg-[GrayText]" />
        {t.kalkyle.db}
      </span>
      <span className="flex items-center gap-2">
        <span className="size-[10px] rounded-[4px] bg-[var(--tint)] forced-colors:bg-[CanvasText]" />
        {t.kalkyle.costs}
      </span>
    </span>
  );
}

export function Dg({ lang, ratio, className }: { lang: Lang; ratio: string | null; className?: string | undefined }) {
  return ratio === null ? null : (
    <span className={cn("font-semibold text-body tabular-nums", ratio.startsWith("-") ? "text-bad" : cn("text-ink", className))}>
      {formatPercent(lang, ratio, 1).replace(/^-/, "−")}
    </span>
  );
}

/** How the budget has moved since the project started: up in amber, since it costs, or down in green. */
function Move({ lang, value }: { lang: Lang; value: SheetValue }) {
  const n = number(value);
  if (n === null || n === 0) return null;
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-semibold text-body tabular-nums", n > 0 ? "text-warn" : "text-gain")}>
      <span aria-hidden="true" className={cn("text-note", n > 0 && "rotate-180")}>
        ▼
      </span>
      {minus(formatSignedAmount(lang, (value as { amount: string }).amount))}
    </span>
  );
}

// ── The sheet ──────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Parts {
  readonly t: DesktopUi;
  readonly lang: Lang;
  readonly k: Kalkyle;
  /** What the longest track goes to, in percent of its budget. */
  readonly most: number;
  readonly row: ProjectRow;
  readonly groups: NonNullable<ProjectRow["plan"]>["finances"]["groups"];
  readonly visible: readonly KalkyleLine[];
  readonly lines: readonly KalkyleLine[];
  readonly idOf: (l: KalkyleLine) => string;
  readonly cell: (line: KalkyleLine, step: Typed, className?: string) => ReactNode;
  readonly who: ProjectId;
  readonly editing: BudgetEditing;
  /** Puts a cost type on a line, for who may. */
  readonly place: ((type: EconomicCostLine, line: KalkyleLine | null) => void) | null;
}

const TD = "h-[38px] px-3 py-1.5 text-right align-middle tabular-nums whitespace-nowrap";
const NAME = "min-w-[180px] py-1.5 pr-3 pl-5 text-left align-middle font-normal whitespace-normal";
/** Realiseret stands out down the whole table: what has happened, beside what was planned. */
const ACTUAL = "bg-[var(--surface-2)]";
/** How much of it is used is left out on a tablet held upright: what is left, beside it, says the same. */
const USED = "@max-[880px]/work:hidden";
const RULE = "[&>*]:border-line-strong [&>*]:border-t";

function Sheet({
  t,
  lang,
  k,
  most,
  row,
  visible,
  lines,
  idOf,
  cell,
  who,
  editing,
  place,
  reading,
  readAt,
}: Parts & { reading: boolean; readAt: string | null }) {
  const w = t.kalkyle;
  const top = tallest(k);
  const own = row.plan === null;
  const [note, setNote] = useState<string | null>(null);
  const total = (step: Step, cells: Cells) => (
    <td key={step} className={cn(TD, step === "actual" && ACTUAL)}>
      <Figure t={t} lang={lang} value={cells[step]} signed={step === "correction"} />
    </td>
  );
  const rest = (value: SheetValue) => {
    const over = value.state === "amount" && value.amount.startsWith("-");
    return (
      <td className={cn(TD, over && "text-bad")}>
        <Figure t={t} lang={lang} value={value} />
        {over ? <span className="sr-only">, {w.over}</span> : null}
      </td>
    );
  };
  return (
    <ScrollX className="relative">
      <table className="kalkyle-sheet w-full border-collapse text-body [&_tbody_tr]:hover:bg-hover">
        <caption className="sr-only">{w.title}</caption>
        <thead>
          {/* The same figures as bars, each over its own column. */}
          <tr className="kalkyle-picture">
            <td className="pl-5 align-bottom">
              <Key t={t} className="grid gap-1.5 pb-3" />
            </td>
            {STEPS.map((step) => (
              <td key={step} className={cn("px-3 pt-4 pb-3 align-bottom", step === "actual" && cn(ACTUAL, "rounded-t-[12px]"))}>
                <span aria-hidden="true" className="ml-auto grid w-[72px] justify-items-center gap-1.5">
                  {step === "correction" ? (
                    <span className="grid h-[120px] place-items-center whitespace-nowrap">
                      <Move lang={lang} value={k.cost.correction} />
                    </span>
                  ) : (
                    <>
                      <SoFar t={t} step={step} />
                      <Dg lang={lang} ratio={k.dg[step]} className={step === "actual" ? "text-ink-2" : undefined} />
                      <ColumnBar k={k} step={step} top={top} className={cn("h-[120px]", step === "actual" && FAINT)} />
                    </>
                  )}
                </span>
              </td>
            ))}
            <td />
            <td className={USED} />
          </tr>
          <tr className="[&>*]:border-line-strong [&>*]:border-b">
            <th scope="col" className={cn(NAME, "align-bottom font-medium text-note text-ink-3")}>
              {w.line}
            </th>
            {STEPS.map((step) => (
              <th
                key={step}
                scope="col"
                className={cn(
                  TD,
                  "w-[13%] min-w-[104px] whitespace-normal align-bottom font-semibold text-ink",
                  step === "actual" && ACTUAL,
                )}
              >
                <span className="block leading-tight">{w.columns[step]}</span>
                <span className="mt-0.5 flex items-center justify-end gap-1.5 font-normal text-note text-ink-3">
                  {step === "actual" && reading ? <Ring className="size-3 motion-safe:animate-spin" /> : null}
                  {step === "actual" && !reading && readAt && k.actualFrom === "economic" ? (
                    <time dateTime={readAt} title={formatAgo(lang, readAt, new Date())}>
                      {kalkyleSource(t, k, step, own)}
                    </time>
                  ) : (
                    kalkyleSource(t, k, step, own)
                  )}
                </span>
              </th>
            ))}
            <th scope="col" className={cn(TD, "align-bottom font-medium text-note text-ink-3")}>
              {w.rest}
            </th>
            <th scope="col" className={cn(TD, USED, "w-[1%] pr-5 align-bottom font-medium text-note text-ink-3")}>
              {w.used}
            </th>
          </tr>
        </thead>
        <tbody className="kalkyle-income">
          {k.income.map((l) => (
            <tr key={`${l.label} ${l.signed}`} className={l.signed ? undefined : "text-ink-3"}>
              <th scope="row" className={NAME}>
                {(l.signed ? l.label : withoutUnsigned(l.label)) || w.contract}
                {l.signed ? null : (
                  <span className="mt-0.5 flex items-center gap-1.5 text-note text-warn">
                    <Icon name="signature" size={13} />
                    {w.unsigned}
                  </span>
                )}
              </th>
              {STEPS.map((step) => total(step, l.cells))}
              <td />
              <td className={USED} />
            </tr>
          ))}
          <tr className={cn("font-semibold", k.income.length > 0 && RULE)}>
            <th scope="row" className={cn(NAME, "font-semibold")}>
              {w.revenue}
            </th>
            {STEPS.map((step) => total(step, k.revenue))}
            <td />
            <td className={USED} />
          </tr>
        </tbody>
        {k.groups.map((g, i) => {
          const shown = g.lines.filter((l) => visible.includes(l));
          if (shown.length === 0) return null;
          const headed = g.lines.length > 1;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the sheet's blocks never reorder, and two may share a name
            <tbody key={i} className="[&>tr:first-child>*]:pt-4">
              {headed ? (
                <tr className="font-semibold">
                  <th scope="row" className={cn(NAME, "font-semibold")}>
                    {groupName(t, g)}
                  </th>
                  {STEPS.map((step) => total(step, g.cells))}
                  {rest(g.rest)}
                  <td className={cn(TD, USED, "pr-5")}>
                    <Used lang={lang} cells={g.cells} most={most} />
                  </td>
                </tr>
              ) : null}
              {shown.map((l) => (
                <Fragment key={idOf(l)}>
                  <tr
                    id={idOf(l)}
                    className={cn(
                      "scroll-mt-[64px] focus:outline-2 focus:outline-[var(--accent)] focus:outline-solid focus:-outline-offset-2",
                      !headed && "font-semibold",
                    )}
                  >
                    <th scope="row" className={cn(NAME, headed ? "pl-9" : "font-semibold")}>
                      <span className="[overflow-wrap:anywhere]">
                        <Slashed name={l.source.name.trim()} />
                      </span>
                      <LineNotes
                        t={t}
                        lang={lang}
                        line={l}
                        lines={lines}
                        place={place}
                        edit={() => setNote((was) => (was === idOf(l) ? null : idOf(l)))}
                        open={note === idOf(l)}
                      />
                    </th>
                    {STEPS.map((step) => (
                      <td key={step} className={cn(TD, step === "actual" && ACTUAL)}>
                        {step === "correction" || step === "revised" ? cell(l, step) : <Figure t={t} lang={lang} value={l.cells[step]} />}
                      </td>
                    ))}
                    {rest(l.rest)}
                    <td className={cn(TD, USED, "pr-5")}>
                      <Used lang={lang} cells={l.cells} most={most} />
                    </td>
                  </tr>
                  {note === idOf(l) ? (
                    <EditForm
                      first="note"
                      t={t}
                      lang={lang}
                      who={who}
                      line={l.source}
                      editing={editing}
                      colSpan={8}
                      close={() => setNote(null)}
                    />
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          );
        })}
        {k.unplaced ? (
          <tbody>
            <tr>
              <th scope="row" colSpan={5} className={cn(NAME, "pt-4")}>
                <span className="font-semibold">{w.elsewhere}</span>
                {k.actualFrom === "economic" ? <Place t={t} k={k} lines={lines} place={place} /> : null}
              </th>
              <td className={cn(TD, ACTUAL, "pt-4 align-top font-semibold")}>{minus(formatAmount(lang, k.unplaced.amount))}</td>
              <td />
              <td className={USED} />
            </tr>
          </tbody>
        ) : null}
        <tfoot>
          <tr className={cn("font-semibold", RULE)}>
            <th scope="row" className={cn(NAME, "font-semibold")}>
              {w.cost}
            </th>
            {STEPS.map((step) => total(step, k.cost))}
            {rest(k.rest)}
            <td className={cn(TD, USED, "pr-5")}>
              <Used lang={lang} cells={k.cost} most={most} />
            </td>
          </tr>
          <tr className="font-semibold">
            <th scope="row" className={cn(NAME, "font-semibold")}>
              {w.db}
            </th>
            {STEPS.map((step) => {
              const v = k.db[step];
              const down = v.state === "amount" && v.amount.startsWith("-");
              return (
                <td key={step} className={cn(TD, step === "actual" && ACTUAL, down ? "text-bad" : "text-gain")}>
                  <Figure t={t} lang={lang} value={v} signed={step === "correction"} />
                </td>
              );
            })}
            <td />
            <td className={USED} />
          </tr>
          <tr className="font-semibold">
            <th scope="row" className={cn(NAME, "font-semibold")}>
              {w.dg}
            </th>
            {STEPS.map((step) => (
              <td key={step} className={cn(TD, step === "actual" && cn(ACTUAL, "rounded-b-[12px]"))}>
                {step === "correction" ? null : k.dg[step] === null ? (
                  <Figure t={t} lang={lang} value={{ state: "blank" }} />
                ) : (
                  <span className="inline-flex items-baseline gap-1.5">
                    <SoFar t={t} step={step} />
                    <Dg lang={lang} ratio={k.dg[step]} className={step === "actual" ? "text-ink-2" : undefined} />
                  </span>
                )}
              </td>
            ))}
            <td />
            <td className={USED} />
          </tr>
        </tfoot>
      </table>
    </ScrollX>
  );
}

/** What is realised so far is no plan for all of it: its bar lighter and its DG said to be so far, so neither is read as where the job ends. */
const FAINT = "opacity-50 forced-colors:opacity-100";
function SoFar({ t, step }: { t: DesktopUi; step: Step }) {
  return step === "actual" ? <span className="so-far font-normal text-note text-ink-3">{t.kalkyle.soFar}</span> : null;
}

/** What every track on the page goes to: the budget, or, where a line is over it, a quarter past it or as far as the line furthest
 * over (twice it at most), so 108 % is seen to be longer than 101 %. */
function mostUsed(k: Kalkyle): number {
  const all = [k.cost, ...k.groups.flatMap((g) => [g.cells, ...g.lines.map((l) => l.cells)])].map((c) => share(c) ?? 0);
  const most = Math.max(...all);
  return most > 100 ? Math.min(200, Math.max(125, most)) : 100;
}

/** How far through its revised budget a line is: a thin bar, and the percent; past it, in red. */
function Used({ lang, cells, most }: { lang: Lang; cells: Cells; most: number }) {
  const used = share(cells);
  if (used === null) return null;
  return (
    <span className="inline-flex items-center gap-2 font-normal">
      <Track used={used} most={most} className="w-[88px]" />
      <span className={cn("w-[3.2em] text-note", used > 100 ? "text-bad" : "text-ink-2")}>{formatPercent(lang, String(used), 0)}</span>
    </span>
  );
}

/** The budget is the grey track, with a line across it at its end where any line is past its own; what is over runs on in red. */
function Track({ used, most, gain = false, className }: { used: number; most: number; gain?: boolean; className?: string }) {
  const at = (v: number) => `${(Math.min(most, Math.max(0, v)) / most) * 100}%`;
  return (
    <span aria-hidden="true" data-used={used} className={cn("used-track relative block h-[6px] shrink-0", className)}>
      <span className="absolute inset-y-0 left-0 overflow-hidden rounded-full bg-[var(--line-strong)]" style={{ width: at(100) }}>
        <span
          className={cn("block h-full forced-colors:bg-[CanvasText]", gain ? "bg-gain" : "bg-[var(--tint)]")}
          style={{ width: `${Math.min(100, Math.max(0, used))}%` }}
        />
      </span>
      {used > 100 ? (
        <span
          className="used-over -inset-y-[2px] absolute ml-px min-w-[2px] rounded-r-[2px] bg-bad forced-colors:bg-[Highlight]"
          style={{ left: at(100), width: `calc(${at(used)} - ${at(100)})` }}
        />
      ) : null}
      {most > 100 ? (
        <span className="used-budget absolute -inset-y-[3px] w-[2px] -translate-x-1/2 rounded-full bg-ink" style={{ left: at(100) }} />
      ) : null}
    </span>
  );
}

const SMALL =
  "cursor-pointer border-0 bg-transparent p-0 text-note text-ink-2 underline underline-offset-2 hover:text-ink pointer-coarse:min-h-[24px]";

/** Under a line's name: that it was changed in Omnie, and when, with the way to its note; and the cost types counted on it
 * that have another number. */
function LineNotes({
  t,
  lang,
  line,
  lines,
  place,
  edit,
  open,
}: PlaceProps & { lang: Lang; line: KalkyleLine; edit: () => void; open: boolean }) {
  const { source } = line;
  return (
    <>
      {source.edit ? (
        <span className="flex flex-wrap items-baseline gap-x-2 font-normal">
          <EditedNote t={t} lang={lang} line={source} />
          <button type="button" aria-expanded={open} onClick={edit} className={SMALL}>
            {t.kalkyle.note}
            <span className="sr-only">: {lineLabel(source)}</span>
          </button>
        </span>
      ) : null}
      {line.placed.map((type) => (
        <Placed key={typeName(t, type)} t={t} type={type} lines={lines} place={place} />
      ))}
    </>
  );
}

/** The lines a cost type can be put on and be remembered: one with a number of its own, or the only one for labour. */
const placeable = (lines: readonly KalkyleLine[]) =>
  lines.filter((l, i) =>
    l.source.number
      ? lines.findIndex((x) => x.source.number === l.source.number) === i
      : l.source.labour && lines.filter((x) => x.source.labour).length === 1,
  );
const typeName = (t: DesktopUi, type: EconomicCostLine) => `${type.number ?? ""} ${type.name ?? t.economic.noType}`.trim();

/** Chooses the line a cost type is counted on; `back`: by its own number again, where a line has been chosen. */
function PlaceSelect({ t, type, lines, place, back = false }: PlaceProps & { type: EconomicCostLine; back?: boolean }) {
  const w = t.kalkyle;
  const to = placeable(lines);
  return (
    <select
      aria-label={fill(w.placeOn, { type: typeName(t, type) })}
      title={w.elsewhereHint}
      className={cn(SELECT, "h-[32px] w-[210px] max-w-full font-normal text-body pointer-coarse:h-[44px]")}
      value=""
      onChange={(e) => place?.(type, to[Number(e.target.value)] ?? null)}
    >
      <option value="" disabled>
        {w.choose}
      </option>
      {back ? <option value="-1">{w.byNumber}</option> : null}
      {to.map((l, i) => (
        <option key={lineLabel(l.source)} value={i}>
          {lineLabel(l.source)}
        </option>
      ))}
    </select>
  );
}

interface PlaceProps {
  readonly t: DesktopUi;
  readonly lines: readonly KalkyleLine[];
  readonly place: Parts["place"];
}

/** What e-conomic has booked on no line: each cost type, and the line to put it on. */
function Place({ t, k, lines, place }: PlaceProps & { k: Kalkyle }) {
  const types = k.unplaced?.types ?? [];
  if (types.length === 0) return null;
  return (
    <span className="kalkyle-place mt-1.5 grid gap-1.5 font-normal">
      {types.map((type) => (
        <span key={typeName(t, type)} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-2">
          <span className="min-w-[180px]">{typeName(t, type)}</span>
          {type.number && place ? <PlaceSelect t={t} type={type} lines={lines} place={place} /> : null}
        </span>
      ))}
    </span>
  );
}

/** A cost type counted on a line of another number: named under the line, and moved from there. */
function Placed({ t, type, lines, place }: PlaceProps & { type: EconomicCostLine }) {
  const [moving, setMoving] = useState(false);
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-normal text-note text-ink-3">
      <span>{typeName(t, type)}</span>
      {place ? (
        <button type="button" aria-expanded={moving} onClick={() => setMoving((m) => !m)} className={SMALL}>
          {t.kalkyle.move}
          <span className="sr-only"> {typeName(t, type)}</span>
        </button>
      ) : null}
      {moving ? <PlaceSelect t={t} type={type} lines={lines} place={place} back /> : null}
    </span>
  );
}

// ── On a phone ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function Rows({ t, lang, k, most, row, visible, lines, idOf, cell, who, editing, place }: Parts) {
  const w = t.kalkyle;
  const top = tallest(k);
  const own = row.plan === null;
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Each block is its sum and its bar, and only a line over its budget stands under it: the rest are a press away.
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  const totals = (name: string, cells: Cells, tone = false) => (
    <Entry
      id={name}
      name={name}
      strong
      open={open === name}
      toggle={() => setOpen(open === name ? null : name)}
      lang={lang}
      cells={cells}
      t={t}
      mayPass={name !== w.cost}
      most={most}
      gain={tone}
    >
      <Five t={t} lang={lang} cells={cells} tone={tone} />
    </Entry>
  );
  return (
    <div className="kalkyle-rows">
      <div className="px-5 pt-1 pb-4">
        <div role="img" aria-label={w.picture} className="flex items-end gap-3">
          {DRAWN.map((step) => (
            <span key={step} className="grid min-w-0 flex-1 justify-items-center gap-1.5">
              <SoFar t={t} step={step} />
              <Dg lang={lang} ratio={k.dg[step]} className={step === "actual" ? "text-ink-2" : undefined} />
              <ColumnBar k={k} step={step} top={top} className={cn("h-[128px]", step === "actual" && FAINT)} />
              <span className="max-w-full truncate font-medium text-note text-ink">{w.short[step]}</span>
              <span className="-mt-1.5 max-w-full truncate text-note text-ink-3">{kalkyleSource(t, k, step, own)}</span>
            </span>
          ))}
        </div>
        <Key t={t} className="mt-3 flex gap-4" />
      </div>
      {totals(w.revenue, k.revenue)}
      {k.groups.map((g, i) => {
        const shown = g.lines.filter((l) => visible.includes(l));
        if (shown.length === 0) return null;
        const alone = g.lines.length < 2;
        const all = alone || unfolded.has(i);
        // A line being looked at stays, whatever its block does.
        const seen = all ? shown : shown.filter((l) => (share(l.cells) ?? 0) > 100 || open === idOf(l) || l.source.edit !== undefined);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: the sheet's blocks never reorder, and two may share a name
          <section key={i} className="border-line-strong border-t" aria-label={groupName(t, g)}>
            {alone ? null : (
              // The block's own sum, as the sheet has it on the block's line.
              <Entry
                id={`kalkyle-block-${i}`}
                className="kalkyle-block"
                t={t}
                lang={lang}
                name={groupName(t, g)}
                strong
                fold
                cells={g.cells}
                most={most}
                open={all}
                toggle={() =>
                  setUnfolded((was) => {
                    const now = new Set(was);
                    if (!now.delete(i)) now.add(i);
                    return now;
                  })
                }
              />
            )}
            {seen.map((l) => (
              <Entry
                key={idOf(l)}
                id={idOf(l)}
                t={t}
                lang={lang}
                name={l.source.name.trim()}
                under={!alone}
                cells={l.cells}
                most={most}
                open={open === idOf(l)}
                toggle={() => setOpen(open === idOf(l) ? null : idOf(l))}
                edited={l.source.edit !== undefined}
              >
                <Five t={t} lang={lang} cells={l.cells} cell={(step) => cell(l, step)} />
                <LineNotes
                  t={t}
                  lang={lang}
                  line={l}
                  lines={lines}
                  place={place}
                  edit={() => setNote(note === idOf(l) ? null : idOf(l))}
                  open={note === idOf(l)}
                />
                {note === idOf(l) ? (
                  <table className="mt-2 w-full">
                    <tbody>
                      <EditForm
                        first="note"
                        t={t}
                        lang={lang}
                        who={who}
                        line={l.source}
                        editing={editing}
                        colSpan={1}
                        close={() => setNote(null)}
                      />
                    </tbody>
                  </table>
                ) : null}
              </Entry>
            ))}
          </section>
        );
      })}
      {k.unplaced ? (
        <section className="border-line-strong border-t px-5 py-3.5" aria-label={w.elsewhere}>
          <p className="m-0 flex justify-between gap-3 text-body">
            <span className="font-semibold">{w.elsewhere}</span>
            <span className="font-semibold tabular-nums">{minus(formatAmount(lang, k.unplaced.amount))}</span>
          </p>
          <Place t={t} k={k} lines={lines} place={place} />
        </section>
      ) : null}
      <div className="border-line-strong border-t">
        {totals(w.cost, k.cost)}
        {totals(w.db, k.db, true)}
      </div>
    </div>
  );
}

/** One line on a phone: its name, what is realised of what it may cost, and the bar; pressed, its five figures. */
function Entry({
  t,
  lang,
  id,
  name,
  cells,
  open,
  toggle,
  strong = false,
  edited = false,
  mayPass = false,
  most,
  gain = false,
  fold = false,
  under = false,
  className,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  id: string;
  name: string;
  cells: Cells;
  open: boolean;
  toggle: () => void;
  strong?: boolean;
  edited?: boolean;
  /** Past its budget is as good as it gets: income and DB, not a cost. */
  mayPass?: boolean;
  /** What the page's longest track goes to, in percent. */
  most: number;
  /** DB, green as wherever it is drawn. */
  gain?: boolean;
  /** A block, whose lines it opens under it. */
  fold?: boolean;
  /** A line of a block: its name is set in under it, and its bar isn't, or 108 % of one would be shorter than 107 % of another. */
  under?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const used = share(cells);
  const over = mayPass ? cells.actual.state === "amount" && cells.actual.amount.startsWith("-") : used !== null && used > 100;
  return (
    <div id={strong ? undefined : id} className={cn("border-border border-b last:border-b-0", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={cn("grid w-full cursor-pointer gap-1.5 border-0 bg-transparent px-5 py-3 text-left text-body text-ink hover:bg-hover")}
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className={cn("min-w-0 [overflow-wrap:anywhere]", strong ? "font-semibold" : "font-medium", under && "pl-[17px]")}>
            {fold ? (
              <Icon
                name="down"
                size={13}
                className={cn(
                  "mr-1.5 -ml-0.5 inline-block align-[-1px] text-ink-3 transition-transform duration-200 motion-reduce:transition-none",
                  open && "rotate-180",
                )}
              />
            ) : null}
            <Slashed name={name} />
            {edited ? (
              <span aria-hidden="true" className="ml-1.5 inline-block size-[7px] rounded-full bg-[var(--accent)] align-middle" />
            ) : null}
            {edited ? <span className="sr-only">, {t.adjust.tag}</span> : null}
          </span>
          <span className={cn("shrink-0 font-semibold tabular-nums", over && "text-bad")}>
            <Figure t={t} lang={lang} value={cells.actual} />
          </span>
        </span>
        <span className="flex items-center gap-3">
          <Track used={mayPass ? Math.min(used ?? 0, 100) : (used ?? 0)} most={most} gain={gain} className="flex-1" />
          {/* As wide on every line, so every budget ends at the same place. */}
          <span className="min-w-[4.6rem] shrink-0 text-right text-note text-ink-3 tabular-nums">
            <span aria-hidden="true">/ </span>
            <Figure t={t} lang={lang} value={cells.revised} />
          </span>
        </span>
      </button>
      {open && children ? <div className={cn("px-5 pb-4")}>{children}</div> : null}
    </div>
  );
}

function Five({
  t,
  lang,
  cells,
  cell,
  tone = false,
}: {
  t: DesktopUi;
  lang: Lang;
  cells: Cells;
  cell?: (step: Typed) => ReactNode;
  /** Its figures are DB: below 0 in red. */
  tone?: boolean;
}) {
  return (
    <dl className="m-0 grid gap-0 rounded-[12px] bg-surface-2 px-3.5 py-1.5 text-body">
      {STEPS.map((step) => {
        const v = cells[step];
        return (
          <div key={step} className="flex min-h-[40px] items-center justify-between gap-3">
            <dt className="text-ink-2">{t.kalkyle.columns[step]}</dt>
            <dd className={cn("m-0 font-medium tabular-nums", tone && v.state === "amount" && v.amount.startsWith("-") && "text-bad")}>
              {cell && (step === "correction" || step === "revised") ? (
                cell(step)
              ) : (
                <Figure t={t} lang={lang} value={v} signed={step === "correction"} />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
