import { type FirstUi, fill, formatAmount, formatMoneyParts, formatPercent, type Lang } from "@omnie/localization";
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { QuietButton } from "./components/panel.tsx";
import { Roll } from "./components/roll.tsx";
import { Icon, type IconName } from "./icons.tsx";
import type { ExportKind, PdfDocument, Report } from "./lib/export.ts";
import { api, capabilities, errorCode, type Figure, type Saved, type Source, type Status } from "./lib/ipc.ts";
import { PRINTS, printPage } from "./lib/print.ts";
import { cn } from "./lib/utils.ts";
import { hasSheets, openAsSheet } from "./lib/workbooks/handoff.ts";

// Small pieces every view uses. A figure that is missing shows a dash and says why; status always shows
// a drawn icon and words, never colour alone.

/// An error code from the app, in words: a known one says what to do, any other is shown with its code.
export function errorText(t: FirstUi, code: string): string {
  // Where the files are the browser's own (the web build), a few codes are said for that: not about a settings folder.
  const known: Readonly<Record<string, string>> = capabilities.browserStorage ? { ...t.app.errors, ...t.app.errorsWeb } : t.app.errors;
  return Object.hasOwn(known, code) ? (known[code] ?? code) : fill(t.app.failed, { code });
}

/// A failed read's sentence without its closing "Try again.", where a "Try again" button follows it: said once.
export function withoutTryAgain(text: string, tryAgain: string): string {
  const said = ` ${tryAgain}.`;
  return text.endsWith(said) ? text.slice(0, -said.length) : text;
}

/// "e-conomic" with a non-breaking hyphen, so a line never breaks inside the name.
export function unbroken(text: string): string {
  return text.replaceAll("e-conomic", "e\u2011conomic");
}

export const STATUS_ICON: Readonly<Record<Status, IconName>> = {
  "over-budget": "over",
  "needs-attention": "attention",
  "economic-not-read": "notRead",
  "no-budgetark": "noBudgetark",
  "not-in-economic": "unpaired",
  "budget-only": "noBudgetark",
  closed: "closed",
  "on-track": "onTrack",
};

/** Each status's colour: red, amber and green for over budget, needs attention and on track; Ink 2 for the rest, which
 * say what is missing rather than how it goes. Always beside its icon and its word. */
export const STATUS_TONE: Readonly<Record<Status, string>> = {
  "over-budget": "text-bad",
  "needs-attention": "text-warn",
  "on-track": "text-good",
  "economic-not-read": "text-ink-2",
  "no-budgetark": "text-ink-2",
  "not-in-economic": "text-ink-2",
  "budget-only": "text-ink-2",
  closed: "text-ink-2",
};

/** A project's status: its 16px icon and its word, 13px/500, in its colour, never wrapping. */
export function StatusBadge({
  t,
  status,
  press,
}: {
  t: FirstUi;
  status: Status;
  /** Where the status has its fix on the page (a project's Datakilder): the badge leads there (the audit of 2026-12-21,
   * shell 5), named by `press.label` as well as the status. */
  press?: { readonly label: string; readonly run: () => void } | undefined;
}) {
  const look = cn("status inline-flex items-center gap-[7px] whitespace-nowrap font-medium text-body", STATUS_TONE[status]);
  return press ? (
    <button
      type="button"
      title={press.label}
      aria-label={`${t.status[status]}: ${press.label}`}
      className={cn(
        look,
        "cursor-pointer rounded-[8px] border-0 bg-transparent p-0 underline decoration-current/40 underline-offset-[3px] hover:decoration-current",
      )}
      onClick={press.run}
    >
      <Icon name={STATUS_ICON[status]} size={16} />
      {unbroken(t.status[status])}
    </button>
  ) : (
    <span className={look}>
      <Icon name={STATUS_ICON[status]} size={16} />
      {unbroken(t.status[status])}
    </span>
  );
}

// Not zero, but under one krone: shown in whole kroner it would read "0".
function belowOneKrone(amount: string): boolean {
  const n = Math.abs(Number(amount));
  return n > 0 && n < 1;
}

/** A source named inline, before an amount from somewhere else than its column's usual source ("Budgetark"), and the
 * forecast's "Prognose": 10.5px/600 Ink 3 in a strong hairline. */
export const TAG = "tag mr-[6px] rounded-[4px] border border-line-strong px-[5px] align-[1px] font-semibold text-note text-ink-3";

// A figure in a table cell: whole kroner, or to the øre where the page shows exact figures. One whose source
// isn't the column's usual one (`expected`) shows where it is from before the figure, so a Budgetark figure is never
// mistaken for e-conomic's.
export function Amount({
  t,
  lang,
  figure,
  expected,
  exact = false,
}: {
  t: FirstUi;
  lang: Lang;
  figure: Figure;
  expected?: Source | undefined;
  exact?: boolean;
}) {
  if (figure.state === "missing") {
    const why = unbroken(t.missing[figure.reason]);
    return (
      <span className="missing text-ink-3" title={why}>
        <span aria-hidden="true">–</span>
        <span className="sr-only">{why}</span>
      </span>
    );
  }
  const negative = figure.amount.startsWith("-");
  const elsewhere = expected !== undefined && figure.source !== "calculated" && figure.source !== expected;
  return (
    <span className={negative ? "neg text-bad" : undefined}>
      {elsewhere ? (
        // Its source's own picture, its name under the pointer and a screen reader's.
        <span
          className="tag mr-1.5 inline-block align-[-2px] text-ink-3"
          title={`${t.source[figure.source]}. ${fill(t.list.usually, { source: t.source[expected] })}`}
        >
          <Icon name={figure.source === "economic" ? "sources" : figure.source === "omnie" ? "rename" : "sheet"} size={14} />
          <span className="sr-only">{`${t.source[figure.source]}\u00a0`}</span>
        </span>
      ) : null}
      {formatAmount(lang, figure.amount, exact || belowOneKrone(figure.amount) ? 2 : 0).replace(/^-/, "\u2212")}
    </span>
  );
}

// An exact amount, its whole kroner large and its øre and currency quiet. A negative one carries a true minus
// sign, not a hyphen.
/** `rolls`: a key figure, which rolls to its new value where it changes (components/roll.tsx). */
export function Money({
  lang,
  amount,
  currency = "DKK",
  rolls = false,
}: {
  lang: Lang;
  amount: string;
  currency?: string;
  rolls?: boolean;
}) {
  const parts = formatMoneyParts(lang, amount, currency);
  // Øre that are nothing aren't drawn ("1.626.900 kr."), and are still there to copy and to a screen reader: the amount is
  // exact, and one that has øre shows them.
  const whole = parts.some(({ part, minor }) => minor && part === "00");
  return (
    // Their box is a place a line could break, which nothing else in an amount is.
    <span className={cn("money", whole && "whitespace-nowrap")}>
      {parts.map(({ part, minor }, i) => {
        const nothing = whole && minor && (part === "00" || part === "," || part === ".");
        return (
          // The parts of one formatted amount never reorder, so their position is their identity. The øre and currency
          // are quiet, 0.62em in Ink 3; a negative amount's in its full red, quiet by size alone, as faded red fell under
          // 4.5:1 in the light theme.
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={i}
            className={
              nothing
                ? // In a box of no width: Safari on an iPhone gives text of no size its room all the same.
                  "inline-block size-0 overflow-hidden whitespace-nowrap text-[0px]"
                : minor
                  ? "minor font-medium text-[max(0.62em,11px)] text-ink-3 tracking-normal [.neg_&]:text-inherit"
                  : undefined
            }
          >
            {rolls && !nothing ? <Roll text={part === "-" ? "\u2212" : part} /> : part === "-" ? "\u2212" : part}
          </span>
        );
      })}
    </span>
  );
}

// A bar's shares, for drawing only: the exact figures are written beside it. Never used as money.
function shares(part: Figure, whole: Figure): { fill: number; overrun: number } | null {
  if (part.state !== "known" || whole.state !== "known") return null;
  const w = Number(whole.amount);
  const p = Number(part.amount);
  if (!(w > 0) || !Number.isFinite(p) || p < 0) return null;
  // Past the whole, the bar is the part: the whole fills its share, and the overrun the rest, in red.
  return p > w ? { fill: w / p, overrun: 1 - w / p } : { fill: p / w, overrun: 0 };
}

/** Where a bar is drawn, for remembering that it was: a project's page says which project (by its key), and each of its
 * bars says what it is there (`drawRole`: spent, invoiced, a cost line); the list names each row's bar itself. */
export const DrawScope = createContext<string | null>(null);

/** The bars drawn in already, this session: a bar draws in once, the first time it appears, and is simply there after
 * (on a filter click, back from a project's page), so the money doesn't move on every click. */
const drawnBars = new Set<string>();

/** Whether this bar draws in: the first time `key` appears in the session (or always, with no key). A bar with nothing
 * to draw yet (`shown` false) isn't counted as drawn, so it still draws in when its figures arrive. */
function useDrawIn(key: string | null, shown: boolean): boolean {
  const [first] = useState(() => key === null || !drawnBars.has(key));
  useEffect(() => {
    if (key !== null && shown) drawnBars.add(key);
  }, [key, shown]);
  return first;
}

/** A bar's track: 6px (8px on a project's page), a glass tube (index.css, .track), the used share in solid glass and past
 * the whole the overrun in red. Drawing only. Both draw in from the left, 520ms, only where motion is welcome, and
 * only on the bar's first appearance in the session (`drawKey`, or the page's DrawScope and the bar's `drawRole`). */
/** A bar's used share in a chart series' colour, where the bar measures that series (the audit of 2026-12-20, C9): on a
 * project's page what is spent is drawn as costs are in every chart, what is invoiced as invoicing is. Elsewhere it is
 * the glass's own fill. */
const TONE = {
  /** What is left of a sale: DB is green wherever it is drawn. */
  left: "bg-gain [--bar:var(--gain-fill)]",
  cost: "bg-series-cost [--bar:var(--series-cost)]",
  invoiced: "bg-series-invoiced [--bar:var(--series-invoiced)]",
} as const;
export type Tone = keyof typeof TONE;

export function Track({
  drawn,
  large = false,
  drawKey,
  drawRole,
  tone,
}: {
  drawn: { fill: number; overrun: number } | null;
  large?: boolean;
  drawKey?: string | undefined;
  drawRole?: string | undefined;
  tone?: Tone | undefined;
}) {
  const scope = useContext(DrawScope);
  const key = drawKey ?? (scope !== null && drawRole !== undefined ? `${scope}|${drawRole}` : null);
  const drawIn = useDrawIn(key, drawn !== null);
  const part = cn("absolute inset-y-0 left-0 origin-left", drawIn && "motion-safe:animate-draw-in");
  return (
    // Under forced colours a background is the page's, so the bar would vanish: there it keeps its own system colours, a
    // CanvasText outline round the track, the used share in CanvasText and the overrun in Highlight.
    <div
      className={cn(
        "track relative overflow-hidden bg-track",
        "forced-colors:border forced-colors:border-[CanvasText] forced-colors:bg-[Canvas] forced-colors:forced-color-adjust-none",
        large ? "dotted h-[8px] rounded-[4px]" : "h-[6px] rounded-[4px]",
      )}
      aria-hidden="true"
    >
      {drawn ? (
        <>
          <div
            className={cn(part, "fill rounded-[inherit]", tone ? TONE[tone] : "bg-bar-fill", "forced-colors:bg-[CanvasText]")}
            style={{ width: `${drawn.fill * 100}%` }}
          />
          {drawn.overrun > 0 ? (
            // From the bar's end, and never so narrow that 3 % over is lost under the mark of the work done.
            <div
              className={cn(part, "right-0 left-auto min-w-[5px] bg-bad forced-colors:bg-[Highlight]")}
              style={{ width: `${drawn.overrun * 100}%` }}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/// How much of a whole is used: a bar, then "part of whole" and what is left (or over, in red). Spent against
/// budget in the list and on a project's page; invoiced against sold on its page.
export function BudgetBar({
  t,
  lang,
  part,
  whole,
  rest,
  restLabel,
  large = false,
  showRest = true,
  exact = false,
  expected,
  drawKey,
  drawRole,
  tone,
}: {
  t: FirstUi;
  lang: Lang;
  part: Figure;
  whole: Figure;
  rest: Figure;
  restLabel: string;
  large?: boolean;
  /** Write what is left (or over) beside the bar; off where the page already says it large. */
  showRest?: boolean;
  /** Write the figures to the øre, as on a project's page. */
  exact?: boolean;
  /** The part's usual source: a part from anywhere else says so. */
  expected?: Source;
  /** What the bar is, for drawing it in only on its first appearance in the session (the list: its project's key). */
  drawKey?: string;
  /** What the bar is on a project's page (its DrawScope): spent, invoiced, the contribution. */
  drawRole?: string;
  /** The chart series the bar measures, drawn in its colour. */
  tone?: Tone | undefined;
}) {
  const drawn = shares(part, whole);
  const over = rest.state === "known" && rest.amount.startsWith("-");
  const overBy: Figure = over && rest.state === "known" ? { ...rest, amount: rest.amount.slice(1) } : rest;
  return (
    <div className="budget-bar grid gap-[7px]">
      <Track drawn={drawn} large={large} drawKey={drawKey} drawRole={drawRole} tone={tone} />
      {/* What is spent in ink, 500, then "af" the whole in Ink 3; what is left at the right, or how far over in red. */}
      <div className="bar-figures flex justify-between gap-[12px] text-note text-ink-3 tabular-nums">
        <span>
          <strong className="font-medium text-ink">
            <Amount t={t} lang={lang} figure={part} expected={expected} exact={exact} />
          </strong>{" "}
          <span className="of">
            {t.bar.of} <Amount t={t} lang={lang} figure={whole} exact={exact} />
          </span>
        </span>
        {showRest && rest.state === "known" ? (
          <span className={over ? "neg inline-flex items-center gap-[4px] text-bad!" : undefined}>
            {over ? <Icon name="over" size={13} /> : null}
            <strong className={cn("font-medium", over ? "text-bad" : "text-ink")}>
              <Amount t={t} lang={lang} figure={overBy} exact={exact} />
            </strong>{" "}
            {over ? t.bar.over : restLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A key figure's note: what it covers or where it is from, 12.5px Ink 3. */
export const KPI_NOTE = "kpi-note m-0 mt-[5px] text-note text-ink-3";

/** A key figure's note drawn short (icons and counts in place of a clause), and the sentence it stands for: what a screen
 * reader hears and the pointer's tooltip shows. */
export interface ShortNote {
  readonly shown: ReactNode;
  readonly said: string;
}

/** A count beside its status icon, in its status colour: "⚠ 1" for "heraf 1 kræver handling". The words are the note's. */
export function Counted({ icon, tone, children }: { icon: IconName; tone: "warn" | "bad" | "ink"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[3px] font-medium",
        tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-ink-2",
      )}
    >
      <Icon name={icon} size={12} />
      {children}
    </span>
  );
}

/// One of a strip of key figures: a label, the amount large with its øre
/// and currency quiet, and a line under it saying where it is from or what it covers. A missing figure is a
/// dash with the reason, never zero.
export function Kpi({
  t,
  lang,
  label,
  overLabel,
  figure,
  notes,
  from,
  missingWhy,
}: {
  t: FirstUi;
  lang: Lang;
  label: string;
  /** For a remainder: what to say instead when it is past zero ("Over budget med"), shown with how far past. */
  overLabel?: string;
  figure: Figure;
  /** What it covers: one or two short lines, and what it leaves out, if anything. */
  notes: readonly (string | ShortNote)[];
  /** Where it is from, or how it is worked out: a tip on the figure, and said to a screen reader after the lines. Not a
   * line of its own, where the table under the figures names each source in its column too (the audit of 2026-12-21,
   * shell 7: 138 words of small print over four figures). */
  from?: string;
  /** Why a missing figure is missing, where the page says it in its own words rather than by the figure's reason. */
  missingWhy?: string;
}) {
  const negative = figure.state === "known" && figure.amount.startsWith("-");
  const over = negative && overLabel !== undefined;
  return (
    <div className="kpi min-w-0 [container-type:inline-size]">
      <dt className={over ? "kpi-over neg flex items-center gap-[6px] font-medium text-body text-bad" : "text-ink-3"}>
        {over ? <Icon name="over" size={15} /> : null}
        {over ? overLabel : label}
      </dt>
      <dd
        className={cn(
          "kpi-value m-0 mt-[6px] whitespace-nowrap font-medium text-[min(var(--type-lead),11cqi)] leading-[1.25] tracking-[-0.015em] tabular-nums",
          negative && "neg text-bad",
        )}
        title={figure.state === "known" ? from : undefined}
      >
        {figure.state === "known" ? (
          <Money lang={lang} amount={over ? figure.amount.slice(1) : figure.amount} />
        ) : (
          <span className="missing text-ink-3">–</span>
        )}
      </dd>
      {figure.state === "known" ? (
        notes.map((line) =>
          typeof line === "string" ? (
            <dd key={line} className={KPI_NOTE}>
              {line}
            </dd>
          ) : (
            <dd key={line.said} className={KPI_NOTE} title={line.said}>
              <span aria-hidden="true">{line.shown}</span>
              <span className="sr-only">{line.said}</span>
            </dd>
          ),
        )
      ) : (
        <dd className={KPI_NOTE}>{unbroken(missingWhy ?? t.missing[figure.reason])}</dd>
      )}
      {from && figure.state === "known" ? <dd className="kpi-from sr-only">{from}</dd> : null}
    </div>
  );
}

/// Where a figure comes from, in words: its source, or for a worked-out one, how it is worked out.
export function sourceNote(t: FirstUi, figure: Figure, formula?: string): string {
  if (figure.state === "missing") return unbroken(t.missing[figure.reason]);
  return unbroken(figure.source === "calculated" && formula ? formula : t.source[figure.source]);
}

/// Where a total's figures come from, counted by source, most first: "6 fra Budgetark · 1 fra e-conomic".
export function fromSources(t: FirstUi, figures: readonly Figure[]): string {
  const counts = new Map<Source, number>();
  for (const f of figures) if (f.state === "known") counts.set(f.source, (counts.get(f.source) ?? 0) + 1);
  return (
    [...counts]
      .sort((a, b) => b[1] - a[1])
      // Each part stays on one line ("e-conomic" doesn't break at its hyphen); lines break between parts.
      .map(([source, count]) => fill(t.kpi.from, { count, source: t.source[source] }).replaceAll("-", "\u2011").replaceAll(" ", "\u00a0"))
      .join(" · ")
  );
}

/// Only the bar of a [`BudgetBar`], and how much of the whole is used in whole percent beside it: for a table
/// whose other columns already give the figures.
export function Meter({
  lang,
  part,
  whole,
  drawRole,
  tone,
}: {
  lang: Lang;
  part: Figure;
  whole: Figure;
  /** Which bar it is on a project's page (a cost line), for drawing it in only once a session. */
  drawRole?: string;
  /** The series the used share measures, drawn in its colour (Track). */
  tone?: Tone;
}) {
  const drawn = shares(part, whole);
  const used = usedPercent(part, whole);
  return (
    // Where the work area is narrow the bar gives way and its percent stays.
    <div className="meter grid grid-cols-[1fr_3.6em] items-center gap-[10px] @max-[820px]/work:grid-cols-[3.6em] @max-[820px]/work:[&>.track]:hidden">
      <Track drawn={drawn} drawRole={drawRole} tone={tone} />
      <span className={cn("meter-value text-right text-note", drawn && drawn.overrun > 0 ? "neg text-bad" : "text-ink-3")}>
        {used === null ? "" : formatPercent(lang, String(used), 0)}
      </span>
    </div>
  );
}

/// How much of a whole a part is, in whole percent, for reading only; null when it can't be worked out.
export function usedPercent(part: Figure, whole: Figure): number | null {
  const drawn = shares(part, whole);
  if (!drawn || part.state !== "known" || whole.state !== "known") return null;
  return Math.round((Number(part.amount) / Number(whole.amount)) * 100);
}

const KINDS: readonly (ExportKind | "sheet" | "print")[] = [
  ...(hasSheets(capabilities) ? (["sheet"] as const) : []),
  "xlsx",
  "csv",
  ...(PRINTS ? (["print"] as const) : []),
];
const WORDS: Readonly<Record<ExportKind | "sheet" | "print", (t: FirstUi) => string>> = {
  sheet: (t) => t.export.asSheet,
  pdf: (t) => t.export.asPdf,
  xlsx: (t) => t.export.asExcel,
  csv: (t) => t.export.asCsv,
  print: (t) => t.export.print,
};

/** "Gemt som …" with the file's name whole: the words before and after it kept, the folder before it cut at its start
 * with an ellipsis where the line is short, and a name too long for the line itself wrapping inside the remaining room
 * rather than pushing "Gemt som " past the left edge. */
function SavedAs({ template, path }: { template: string; path: string }) {
  const [before = "", after = ""] = template.split("{name}");
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const folder = path.slice(0, cut);
  return (
    <span
      className={cn(
        "grid max-w-full items-baseline text-left",
        folder ? "grid-cols-[auto_minmax(0,1fr)_minmax(0,max-content)]" : "grid-cols-[auto_minmax(0,max-content)]",
      )}
    >
      <span className="whitespace-pre">{before}</span>
      {/* Cut from its start, so the end nearest the name stays ("…/Skrivebord/"): right to left for the cut only,
          isolated left to right with <bdi> rather than literal direction marks in the text. */}
      {folder ? (
        <span className="saved-folder min-w-0 truncate text-left [direction:rtl]">
          <bdi dir="ltr">{folder}</bdi>
        </span>
      ) : null}
      <span className="saved-file min-w-0 [overflow-wrap:anywhere]">
        {path.slice(cut)}
        {after}
      </span>
    </span>
  );
}

/// Saves what the page shows, as an Excel workbook or a CSV file, where the person places it with the system's
/// save dialog, then says where it went, or why it couldn't. The button opens a menu of the two (a menu button:
/// the arrow keys, Home and End move in it, Escape closes it and returns to the button, as do a choice and a click
/// elsewhere). The report is built only when a kind is chosen, from what the page shows at that moment. `below`
/// puts the message under the button, out of the row's flow, where a row of actions mustn't change size when it
/// shows.
export function ExportButton(props: ComponentProps<typeof ExportMenu>) {
  return capabilities.export ? <ExportMenu {...props} /> : null;
}

function ExportMenu({
  t,
  lang,
  words,
  report,
  paper,
  below = false,
}: {
  t: FirstUi;
  lang: Lang;
  /** What the file is named after, before the date. */
  words: () => readonly string[];
  /** The report to save; async where it loads its code when asked for (lib/export.ts is not on the first screen). */
  report: () => Report | Promise<Report>;
  /** The page as a PDF, where it has one: offered first after the spreadsheet, where this app writes PDFs. */
  paper?: (() => Promise<{ readonly document: PdfDocument; readonly name: string }>) | undefined;
  below?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  // Closed, or open with the focus going to this item: the first, or the last when opened with ArrowUp.
  const [openAt, setOpenAt] = useState<number | null>(null);
  const open = openAt !== null;
  const setOpen = (on: boolean) => setOpenAt(on ? 0 : null);
  const [said, setSaid] = useState<{
    readonly ok: boolean;
    readonly text: string;
    readonly path?: string;
    readonly template?: string;
  } | null>(null);
  const holder = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  // The desktop app has no PDF writer reached from the page (ipc.ts, saveDocument).
  const kinds = paper && (capabilities.browserStorage || capabilities.demo) ? KINDS.toSpliced(KINDS.indexOf("xlsx"), 0, "pdf") : KINDS;
  // Opened, the menu takes the focus.
  useEffect(() => {
    if (openAt !== null) items.current[openAt]?.focus();
  }, [openAt]);
  // A press anywhere else closes it, leaving the focus where that press puts it; so does the focus leaving it (⌘F to
  // the search, ⌘K, a Tab).
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node && holder.current?.contains(e.target))) setOpenAt(null);
    };
    const left = (e: FocusEvent) => {
      if (!(e.target instanceof Node && holder.current?.contains(e.target))) setOpenAt(null);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", left);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", left);
    };
  }, [open]);
  const shut = () => {
    setOpen(false);
    button.current?.focus();
  };
  // A download (the web build without a save dialog) is the browser's to name and place: said as one, not as saved.
  const tell = (saved: Saved) => {
    if (typeof saved === "string")
      setSaid({ ok: true, text: fill(t.export.saved, { name: saved }), path: saved, template: t.export.saved });
    else if (saved) {
      const { downloaded } = saved;
      setSaid({ ok: true, text: fill(t.export.downloaded, { name: downloaded }), path: downloaded, template: t.export.downloaded });
    }
  };
  const run = async (kind: ExportKind | "sheet" | "print") => {
    shut();
    if (kind === "print") return printPage();
    setBusy(true);
    setSaid(null);
    try {
      if (kind === "pdf") {
        if (!paper) return;
        const { document, name } = await paper();
        tell(await api.saveDocument(name, document));
        return;
      }
      const { exportName, reportBook, reportCsv } = await import("./lib/export.ts");
      const name = exportName(words(), new Date(), kind === "sheet" ? "xlsx" : kind);
      const built = await report();
      if (kind === "sheet") {
        openAsSheet(name, await api.workbookBytes(reportBook(built)));
        return;
      }
      tell(kind === "csv" ? await api.saveExport(name, reportCsv(built, lang)) : await api.saveWorkbook(name, reportBook(built)));
    } catch (error) {
      setSaid({ ok: false, text: errorText(t, errorCode(error)) });
    } finally {
      setBusy(false);
    }
  };
  const move = (e: KeyboardEvent, i: number) => {
    const last = kinds.length - 1;
    const keys: Readonly<Record<string, number>> = {
      ArrowDown: i === last ? 0 : i + 1,
      ArrowUp: i === 0 ? last : i - 1,
      Home: 0,
      End: last,
    };
    const to = keys[e.key];
    if (to !== undefined) {
      e.preventDefault();
      items.current[to]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shut();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };
  return (
    <span ref={holder} className={cn("export flex min-w-0 max-w-full flex-row-reverse items-center gap-[10px]", below && "below")}>
      <span className="export-anchor relative flex-none">
        <QuietButton
          ref={button}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          // While a save is under way the button stays where the focus is, and does nothing.
          aria-disabled={busy}
          onClick={() => {
            if (!busy) setOpen(!open);
          }}
          onKeyDown={(e) => {
            if (busy) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpenAt(e.key === "ArrowUp" ? kinds.length - 1 : 0);
            }
          }}
        >
          <Icon name="export" size={15} />
          <span className="max-[600px]:sr-only">{t.export.action}</span>
          {/* The drawn chevron the selects have: this button opens a menu. It turns up while the menu is open. */}
          <span
            className={cn("chevron-mask mr-[-4px] ml-[-2px] size-[14px] max-[600px]:hidden", open && "rotate-180")}
            aria-hidden="true"
          />
        </QuietButton>
        {open ? (
          // Under the button, right-aligned, as Omnie's menu is drawn: liquid glass (index.css), a hairline, 12px.
          <div
            id={menuId}
            role="menu"
            aria-label={t.export.menu}
            className="menu liquid absolute top-[calc(100%+4px)] right-0 z-10 grid w-max min-w-full origin-top-right rounded-lg border p-1 text-popover-foreground"
          >
            {kinds.map((kind, i) => (
              <button
                key={kind}
                ref={(el) => {
                  items.current[i] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                // As Omnie's menu's items: the selection's tint where the pointer or the focus is, and an inset ring of
                // focus ink where the keyboard put it.
                className="flex cursor-pointer items-center whitespace-nowrap rounded-sm border-0 bg-transparent px-2 py-1.5 text-left font-normal text-ink focus:outline-hidden hover:bg-highlight focus:bg-highlight focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => void run(kind)}
                onKeyDown={(e) => move(e, i)}
              >
                {WORDS[kind](t)}
              </button>
            ))}
          </div>
        ) : null}
      </span>
      {/* Where the file went, in Ink 3, its full text as its title: the file's name always whole, the folder before it
          cut short where there isn't room (the QA run of 2026-12-09 found the name itself cut); why it didn't, in red,
          in full. Under the button (`below`), in the gap under a page's head and within its margin, so showing it moves nothing; an error
          takes its place beside the button instead, so it never covers what is below. */}
      <span
        role="status"
        className={cn(
          "export-said min-w-0 max-w-[min(420px,50vw)] text-note",
          said && !said.ok ? "neg whitespace-normal text-bad" : "flex justify-end text-ink-3",
          below &&
            (said && !said.ok
              ? "static w-auto text-left"
              : "absolute top-[calc(100%-13px)] right-[var(--gutter)] w-max max-w-full text-right leading-4 max-[600px]:top-[calc(100%-5px)]"),
        )}
        title={said?.text}
      >
        {said?.ok && said.path ? <SavedAs template={said.template ?? t.export.saved} path={said.path} /> : (said?.text ?? "")}
      </span>
    </span>
  );
}
