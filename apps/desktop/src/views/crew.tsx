import { type DesktopUi, fill, formatDate, formatDateShort, formatMoney, type Lang, LOCALES, shortDates } from "@omnie/localization";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Loaded } from "../app.tsx";
import { EmptyPlace } from "../components/empty-place.tsx";
import { type MoreAction, MoreMenu } from "../components/more-menu.tsx";
import { Answer, CHIP, DIALOG, FIELD, FIELD_LABEL, LINK, PAGE_BODY, PageHead, SELECT, SELECT_PILL } from "../components/page.tsx";
import {
  AboutButton,
  AboutText,
  Kept,
  PANEL_FOOT,
  Panel,
  PanelHead,
  PanelLoading,
  QuietButton,
  useAbout,
  useLate,
} from "../components/panel.tsx";
import { Roll } from "../components/roll.tsx";
import { SaidBar } from "../components/said-bar.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Button } from "../components/ui/button.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { ExportButton, errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { type CashFlow, cashFlow } from "../lib/cashflow.ts";
import {
  addDays,
  addWeeks,
  awayAlready,
  awayDuring,
  broughtIn,
  byName,
  carried,
  crewReport,
  crewSays,
  daysText,
  doubleBookings,
  freeAcross,
  freeIn,
  freePerWeek,
  holds,
  isoWeek,
  lastDay,
  lastWeek,
  MAX_WEEKS,
  mondayOf,
  namesake,
  newId,
  onProject,
  overlapsFor,
  overlapWeeksText,
  type Placed,
  placeAway,
  placeRow,
  plannedAway,
  plannedDuring,
  planText,
  sameAssignment,
  sameTrade,
  tradesOf,
  weeksBetween,
  weeksFrom,
  withAssignment,
  withAway,
  withoutAssignment,
  withoutAway,
  withoutPerson,
  withPerson,
} from "../lib/crew.ts";
import { type CrewStore, localCrew, mergedCrew, sharedCrew } from "../lib/crew-store.ts";
import { glide } from "../lib/glide.ts";
import { hold } from "../lib/hold.ts";
import {
  api,
  type CrewAssignment,
  type CrewAway,
  type CrewPerson,
  type CrewPlan,
  capabilities,
  errorCode,
  onExternalChange,
  type ProjectRow,
  RECORD_FILES,
} from "../lib/ipc.ts";
import { hint, MAC } from "../lib/platform.ts";
import { plannedColours } from "../lib/project-colours.ts";
import { openAndClosed } from "../lib/project-order.ts";
import { recordsHere } from "../lib/records.ts";
import { onRecordsNews } from "../lib/records-news.ts";
import { type Finger, sideways } from "../lib/sideways.ts";
import { cn } from "../lib/utils.ts";

// Bemanding: who works on which project, week by week. A row per person over twelve weeks (fewer where they don't
// fit), what they are on as bars, when they are away, and the weeks where someone is on two projects named under it. One
// plan for the office on the portal, this computer's own in the desktop app (lib/crew-store.ts): it never goes to e-conomic
// or an AI.

/** Weeks shown at once where they fit, and how far Earlier and Later move (never past the weeks shown). Only the
 * weeks that fit are shown, and the weeks' line says which: a week scrolled out of sight with no sign of it would make
 * someone booked in it look free (the QA run of 2026-12-09, at 900px). A phone shows three or four; at least four
 * once ran past the plan there, two in sight under "Uge 51 til 1" (the audit of 2026-12-21, people 3). */
const MOST = 12;
const FEWEST = 1;
const STEP = 4;

/** How many whole weeks fit beside the names: from the plan's width and the grid's own measures (styles.css). */
function weeksThatFit(scroller: HTMLElement): number | null {
  const body = scroller.firstElementChild;
  if (!(body instanceof HTMLElement) || scroller.clientWidth === 0) return null;
  const style = getComputedStyle(body);
  const name = Number.parseFloat(style.getPropertyValue("--name-w"));
  const week = Number.parseFloat(style.getPropertyValue("--week-min"));
  if (!(name > 0 && week > 0)) return null;
  return Math.max(FEWEST, Math.min(MOST, Math.floor((scroller.clientWidth - name) / week)));
}
/** The weeks a plan can start in, around the week it is planned from. */
const CHOOSE_BEFORE = 12;
const CHOOSE_WEEKS = 104;

type Editing =
  | { readonly kind: "person"; readonly person: CrewPerson | null }
  | { readonly kind: "away"; readonly away: CrewAway | null; readonly person: string | null; readonly from: string }
  | {
      readonly kind: "assign";
      readonly assignment: CrewAssignment | null;
      readonly person: string | null;
      readonly from: string;
      /** How many weeks were drawn over. */
      readonly weeks?: number;
      /** A new plan's project, chosen already: from a project's page, with that page's row. */
      readonly project?: string;
      readonly projectKey?: string;
    };

function weekNumber(monday: string): number {
  return isoWeek(monday).week;
}

/** A project as a sentence names it: its number and name. */
function named(list: readonly { readonly number: string; readonly name: string }[]): string {
  return list.map((p) => (p.name ? `${p.number} ${p.name}` : p.number)).join(", ");
}

/** A line about projects ("Uden hold: {projects}"). More than a few are counted, and named once pressed. */
function OfProjects({
  t,
  line,
  list,
}: {
  t: DesktopUi;
  line: string;
  list: readonly { readonly number: string; readonly name: string }[];
}) {
  if (list.length === 0) return null;
  if (list.length <= FEW_NAMED) return <p>{fill(line, { projects: named(list) })}</p>;
  return (
    <details className="crew-of-projects">
      <summary className="w-fit cursor-pointer rounded-[4px] pointer-coarse:py-[10px]">
        {fill(line, { projects: fill(t.timeline.summary, { count: list.length }) })}
      </summary>
      <p className="pt-1 pl-4 text-ink-3">{named(list)}</p>
    </details>
  );
}
const FEW_NAMED = 4;

/** Penge pr. uge, under who is free: what is still to come in and go out each week shown (lib/cashflow.ts), short
 * where the eye reads it and in full to a screen reader. Every trade counts, whichever is chosen. */
function CashRows({ t, lang, flow }: { t: DesktopUi; lang: Lang; flow: CashFlow }) {
  // In thousands of kroner, the unit said once in the row's label ("Ind (t kr.)"), so the figures fit their weeks'
  // columns at any window width and are never read as hours (the reviews of #79 and the UI/UX critique); always to one
  // decimal, so "1.570,0" and "584,5" read alike (the QA run of 2026-12-09).
  const thousands = useMemo(() => new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 1, maximumFractionDigits: 1 }), [lang]);
  const under = useMemo(() => `< ${thousands.format(0.1)}`, [thousands]);
  // For the eye only (the exact amount is in the sr text and the tooltip): nothing is a dash; something too small to
  // show in thousands says so rather than a dash.
  const shortly = (amount: string) => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n === 0) return "–";
    return Math.abs(n) < 50 ? under : thousands.format(n / 1000);
  };
  const rows = [
    { side: "in", label: t.crew.cashIn, said: t.crew.cashInWeek, pick: (w: CashFlow["weeks"][number]) => w.incoming },
    { side: "out", label: t.crew.cashOut, said: t.crew.cashOutWeek, pick: (w: CashFlow["weeks"][number]) => w.outgoing },
  ] as const;
  // Under each figure a bar of it, in Ind og ud's colours (in: invoicing's violet, out: costs' steel blue), on one scale
  // for both rows and every week shown, so a week that spends more than it brings in is seen, not worked out (the
  // design review of 2026-12-21: "bare numbers in thousands").
  const most = useMemo(
    () => Math.max(0, ...flow.weeks.flatMap((w) => [Number(w.incoming), Number(w.outgoing)]).filter((n) => Number.isFinite(n))),
    [flow],
  );
  const share = (amount: string) => {
    const n = Number(amount);
    return most > 0 && Number.isFinite(n) && n > 0 ? n / most : 0;
  };
  return rows.map((r) => (
    <ul
      key={r.side}
      className={cn(LEDGER, "crew-cash pt-[6px] pb-[2px]", r.side, r.side === "in" && "mt-[6px] border-border border-t pt-[10px]")}
      // biome-ignore lint/a11y/noRedundantRoles: WebKit, which the app runs in on a Mac, drops a list's meaning once its bullets are gone
      role="list"
      aria-label={`${t.crew.cashTitle}, ${r.label}`}
    >
      <li className={LEDGER_NAME} aria-hidden="true">
        <span className={cn("mr-1.5 inline-block size-[8px] rounded-[2px] align-[1px]", CASH_TONE[r.side])} />
        {r.label}
      </li>
      {flow.weeks.map((w) => {
        const amount = r.pick(w);
        const said = fill(r.said, { amount: formatMoney(lang, amount, "DKK"), week: weekNumber(w.monday) });
        const drawn = share(amount);
        return (
          <li key={w.monday} className={cn("crew-free-week text-center", shortly(amount) === "–" && "none text-ink-3")}>
            <span aria-hidden="true" title={said}>
              {shortly(amount)}
            </span>
            {/* The bar has no text, so a screen reader passes it by; the week's figure is said in full beside it. */}
            {drawn > 0 ? (
              <span className="cash-bar mx-auto mt-[3px] block h-[4px] w-[78%]">
                <span className={cn("cash-fill block h-full rounded-[2px]", CASH_TONE[r.side])} style={{ width: `${drawn * 100}%` }} />
              </span>
            ) : null}
            <span className="sr-only">{said}</span>
          </li>
        );
      })}
    </ul>
  ));
}

/** Penge pr. uge's colours, Ind og ud's: in is invoicing's, out is costs'; under forced colours Highlight and CanvasText,
 * as there. */
const CASH_TONE = {
  in: "bg-series-invoiced forced-colors:forced-color-adjust-none forced-colors:bg-[Highlight]",
  out: "bg-series-cost forced-colors:forced-color-adjust-none forced-colors:bg-[CanvasText]",
} as const;

/** A row under the crew on the weeks' grid (who is free, money in and out): 12.5px Ink 2, tabular, its name pinned. */
const LEDGER = "m-0 list-none items-center px-0 text-note text-ink-2 tabular-nums";
const LEDGER_NAME = "crew-free-name sticky left-0 z-[1] bg-card font-medium";

/** The mark of a week someone is free in, on their row and by the name of the row that counts them. */
const FREE = "crew-open block h-[4px] w-[20px] rounded-full bg-[color-mix(in_srgb,var(--ink)_14%,transparent)] forced-colors:bg-[GrayText]";

/** A project as the plan names it: its number, and its name where it has one. */
function projectLabel(number: string, name: string): string {
  return name ? `${number} ${name}` : number;
}

function barLabel(t: DesktopUi, p: Placed): string {
  const a = p.assignment;
  const project = projectLabel(a.project, a.projectName);
  const from = weekNumber(a.from);
  const said =
    a.weeks === 1
      ? fill(t.crew.barOne, { project, from })
      : fill(t.crew.bar, { project, from, to: weekNumber(lastWeek(a)), weeks: a.weeks });
  return [said, p.before ? t.crew.goesOnBefore : null, p.after ? t.crew.goesOnAfter : null].filter((s) => s !== null).join(", ");
}

/** Counts the times another tab changed the crew plan (the web build): the effect that reads it depends on it. */
function useCrewChanged(): number {
  const [reads, setReads] = useState(0);
  useEffect(() => onExternalChange((file) => (file === RECORD_FILES.crew ? setReads((n) => n + 1) : undefined)), []);
  return reads;
}

/** Whose plan the page shows, from the portal's session: the organization, whether the portal has been asked, the role. */
export interface CrewOf {
  readonly orgId: string | null;
  readonly waiting: boolean;
  readonly role: string | null;
}

/** Where the plan is kept, and the plan: read as the page opens, as another tab changes a browser's own one, and, shared,
 * as the window is come back to, since a colleague may have changed it. `undefined` store: not known yet. */
function useCrew({ orgId, waiting, role }: CrewOf, busy: boolean) {
  const [store, setStore] = useState<CrewStore | undefined>(undefined);
  const [plan, setPlan] = useState<CrewPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const changed = useCrewChanged();
  useEffect(() => {
    if (waiting) return;
    let live = true;
    void recordsHere(orgId).then((records) => {
      if (live) setStore(records ? sharedCrew(records, role) : localCrew);
    });
    return () => {
      live = false;
    };
  }, [orgId, waiting, role]);
  // Not while something here is being saved or typed: that is put into the newest as it is saved.
  const held = useRef(busy);
  held.current = busy;
  const [backs, setBacks] = useState(0);
  const shared = store?.shared === true;
  useEffect(() => {
    if (!shared) return;
    const back = () => {
      if (document.visibilityState === "visible" && !held.current) setBacks((n) => n + 1);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    const unhear = onRecordsNews(back);
    return () => {
      unhear();
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [shared]);
  useEffect(() => {
    if (!store) return;
    let live = true;
    void changed;
    store
      .read()
      .then((p) => {
        if (!live || held.current) return;
        // The same plan as before keeps the page as it is.
        setPlan((was) => (was?.revision !== undefined && was.revision === p.revision && backs > 0 ? was : p));
        setError(null);
      })
      .catch((e: unknown) => {
        // A plan that can't be read stays as it is: nothing here can save over it. One already shown stays shown.
        if (live) setError(errorCode(e));
      })
      .finally(() => {
        if (live) setDone(true);
      });
    return () => {
      live = false;
    };
  }, [store, changed, backs]);
  return { store, plan, setPlan, error, setError, done };
}

/** An assignment held: as it was, and as it is held now. */
type Held = { readonly was: CrewAssignment; readonly now: CrewAssignment; readonly by: "pointer" | "keys"; readonly saving?: boolean };

// Gå til's, by way of this page (lib/crew-reach.test.ts).
export { crewNames } from "../lib/crew-store.ts";

/** Whom Gå til asked for: their row marked and brought into sight the next time Bemanding opens. */
let askedPerson: string | null = null;
export function showInCrew(person: string): void {
  askedPerson = person;
}

export function CrewView({
  t,
  lang,
  loaded,
  open,
  of,
}: {
  t: DesktopUi;
  lang: Lang;
  loaded: Loaded;
  open: (key: string) => void;
  of: CrewOf;
}) {
  // While a bar is held, the page is worked out from the plan as it would be: who is free, the money of each week, who is
  // on two projects at once and the bars themselves all follow it (the Try It Rule). Nothing is kept until it is let go.
  const [held, setHeld] = useState<Held | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const { store, plan: kept, setPlan, error, setError } = useCrew(of, held !== null || saving || editing !== null);
  const writes = store?.writes === true;
  const [found] = useState(askedPerson);
  useEffect(() => {
    askedPerson = null;
  }, []);
  const plan = useMemo(() => (kept && held ? withAssignment(kept, held.now) : kept), [kept, held]);
  const thisWeek = mondayOf(new Date());
  const [start, setStart] = useState(thisWeek);
  // How Penge pr. uge is worked out, one press away rather than three lines always there (the QC of 2026-12-20).
  const cashAbout = useAbout();

  // What the last change did, said under the page's head with Fortryd (or ⌘Z outside a field), which saves the plan as
  // it was before it. Nothing is asked first: a plan removed comes back in a press (the QC of 2026-12-20).
  const [said, setSaid] = useState<{
    readonly text: string;
    readonly undo: { readonly before: CrewPlan; readonly after: CrewPlan } | null;
  } | null>(null);

  /** Keeps `next`, made from the plan as it was read, and answers it as kept: with what colleagues changed meanwhile. */
  const save = async (next: CrewPlan): Promise<CrewPlan | null> => {
    if (!store || !kept) return null;
    setSaving(true);
    try {
      const now = await store.save(next, kept);
      setPlan(now);
      setError(null);
      return now;
    } catch (e) {
      const why = errorCode(e);
      setError(why);
      // Changed by someone else: what is there now is read again, and what was typed is not saved.
      if (why === "crew-changed" || why === "crew-changed-shared") void store.read().then(setPlan, () => undefined);
      return null;
    } finally {
      setSaving(false);
    }
  };

  /** Saves `next` and says `text`, with the way back to the plan as it was. */
  const change = async (next: CrewPlan, text: string): Promise<boolean> => {
    const before = kept;
    const after = before && writes ? await save(next) : null;
    if (!before || !after) return false;
    setSaid({ text, undo: { before, after } });
    return true;
  };
  const undo = async () => {
    const back = said?.undo;
    if (!back || !kept || saving) return;
    // That change alone taken back, in the plan as it is now: what others changed since stays. Where they changed the
    // same thing, theirs stands, and it is said.
    const was = mergedCrew(back.after, back.before, kept);
    if (!was) {
      setError(store?.shared ? "crew-changed-shared" : "crew-changed");
      setSaid(null);
    } else if (await save(was)) setSaid({ text: t.crew.said.undone, undo: null });
  };
  const keys = useRef({ undo, open: editing !== null });
  keys.current = { undo, open: editing !== null };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const command = MAC ? e.metaKey : e.ctrlKey;
      const field = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable], [role=menu]");
      if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !field && !keys.current.open) {
        e.preventDefault();
        void keys.current.undo();
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  // The weeks that fit the plan's width, measured as it changes; twelve where there is room.
  const [count, setCount] = useState(MOST);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!scroller) return;
    const measure = () => {
      const fit = weeksThatFit(scroller);
      if (fit !== null) setCount(fit);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(scroller);
    return () => watch.disconnect();
  }, [scroller]);
  const weeks = useMemo(() => weeksFrom(start, count), [start, count]);
  const step = Math.min(STEP, count);
  const people = useMemo(() => byName(plan?.people ?? []), [plan]);
  // Each has the colour it has on Tidslinje, but no two here are alike while there are colours left.
  const known = loaded.data?.projects;
  const colours = useMemo(
    () =>
      plannedColours(
        (known ?? []).map((r) => r.number),
        (plan?.assignments ?? []).map((a) => a.project),
      ),
    [plan, known],
  );
  // One trade at a time, once the crew has two or more: the rows, who is free and the double bookings follow it. It
  // holds only while its control is there: with fewer than two trades, or its own gone, it lets go, and isn't taken
  // up again when that trade comes back (the review of #67).
  const [trade, setTrade] = useState<string | null>(null);
  const trades = useMemo(() => tradesOf(people), [people]);
  // The trade as the filter lists it now, whatever its case when chosen, so the field always shows what is applied.
  const chosen = trade === null || trades.length < 2 ? null : (trades.find((r) => sameTrade(r, trade)) ?? null);
  const valid = chosen !== null;
  useEffect(() => {
    if (trade !== null && !valid) setTrade(null);
  }, [trade, valid]);
  const shown = useMemo(() => (chosen === null ? people : people.filter((p) => sameTrade(p.role, chosen))), [people, chosen]);
  const doubles = useMemo(() => (plan ? doubleBookings({ ...plan, people: shown }, start, count) : []), [plan, shown, start, count]);
  const clashes = useMemo(() => (plan ? plannedAway({ ...plan, people: shown }, start, count) : []), [plan, shown, start, count]);
  const free = useMemo(() => (plan ? freePerWeek({ ...plan, people: shown }, start, count) : []), [plan, shown, start, count]);
  // Penge pr. uge follows the whole plan, not the trade chosen: a project's money is spread over all its crew's weeks.
  const flow = useMemo(
    () => (plan && loaded.data ? cashFlow(loaded.data.projects, plan, thisWeek, start, count) : null),
    [plan, loaded.data, thisWeek, start, count],
  );
  const hasCash = flow !== null && (flow.placed.length > 0 || flow.leftOut.length > 0);
  const projects = useMemo(
    () => [...(loaded.data?.projects ?? [])].sort((x, y) => x.number.localeCompare(y.number, "da", { numeric: true })),
    [loaded.data],
  );
  const month = useMemo(() => shortDates(lang, { month: "short", timeZone: "UTC" }), [lang]);

  // ── Who is free in the weeks asked (place 8): weeks taken across the plan's head, by a drag or Shift and the arrows ──
  const [span, setSpanState] = useState<{ readonly from: string; readonly to: string; readonly anchor: string } | null>(null);
  // Weeks taken that the weeks shown no longer hold are let go.
  const taken = span && span.from >= (weeks[0] ?? start) && span.to <= (weeks.at(-1) ?? start) ? span : null;
  // The crew re-sorted (the Same Marks Rule): free in every week taken first, then part of the way, then on a project;
  // each by name. The same rows glide to their places (lib/glide.ts).
  const ordered = useMemo(() => {
    // By the plan as kept: the rows stay where they are while a bar is carried between them.
    if (!kept || !taken) return shown;
    const got = freeAcross(kept, shown, taken.from, taken.to);
    return [...got.all, ...got.some, ...got.none];
  }, [kept, shown, taken]);
  const setSpan = (next: { readonly from: string; readonly to: string; readonly anchor: string } | null) =>
    glide(() => setSpanState(next), shown.length <= 60, document.querySelector(".crew-rows") ?? document);
  const takeWeeks = (anchor: string, to: string) => setSpan({ from: anchor < to ? anchor : to, to: anchor < to ? to : anchor, anchor });
  const [focusWeek, setFocusWeek] = useState<string | null>(null);
  const focusedWeek = focusWeek && weeks.includes(focusWeek) ? focusWeek : weeks.includes(thisWeek) ? thisWeek : (weeks[0] ?? null);
  const inSpan = (w: string) => taken !== null && taken.from <= w && w <= taken.to;
  const weekHint = useId();
  const putBack = () => {
    setSpan(null);
    document.querySelector<HTMLElement>(".crew-head button[tabindex='0']")?.focus();
  };
  const onWeekKey = (e: ReactKeyboardEvent<HTMLButtonElement>, w: string) => {
    if (e.key === "Escape") {
      if (taken) {
        e.preventDefault();
        setSpan(null);
      }
      return;
    }
    const i = weeks.indexOf(w);
    const to =
      e.key === "ArrowRight"
        ? weeks[i + 1]
        : e.key === "ArrowLeft"
          ? weeks[i - 1]
          : e.key === "Home"
            ? weeks[0]
            : e.key === "End"
              ? weeks.at(-1)
              : undefined;
    if (to === undefined) return;
    e.preventDefault();
    // Shift from the span's end grows or shrinks it; from any other week a new span starts there. A plain arrow puts the
    // crew back, as Timer's days do.
    if (e.shiftKey) takeWeeks(taken && (taken.from === w || taken.to === w) ? taken.anchor : w, to);
    else if (taken) setSpan(null);
    setFocusWeek(to);
    document.querySelector<HTMLElement>(`.crew-head button[data-week="${to}"]`)?.focus();
  };
  // A drag across the weeks' numbers: the week under the pointer, held to the first and last shown.
  const weekDrag = useRef<{ readonly anchor: string; readonly last: string; readonly clear: boolean } | null>(null);
  const finger = useRef<Finger | null>(null);
  const weekAt = (x: number): string | null => {
    let best: { week: string; far: number } | null = null;
    for (const b of document.querySelectorAll<HTMLElement>(".crew-head button[data-week]")) {
      const r = b.getBoundingClientRect();
      const far = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      if (b.dataset.week && (!best || far < best.far)) best = { week: b.dataset.week, far };
    }
    return best?.week ?? null;
  };

  // ── Holding a bar ──
  const saysAt = useRef<HTMLDivElement | null>(null);
  const saysTall = useRef(0);
  useLayoutEffect(() => {
    if (!held && saysAt.current) saysTall.current = saysAt.current.offsetHeight;
  });
  const heldNow = useRef<Held | null>(null);
  heldNow.current = held;
  const dragged = useRef(false);
  const letGo = useRef<(() => void) | null>(null);
  useEffect(() => () => letGo.current?.(), []);
  const weeksOf = (a: CrewAssignment) =>
    a.weeks === 1
      ? fill(t.crew.hold.week, { from: weekNumber(a.from) })
      : fill(t.crew.hold.weeks, { from: weekNumber(a.from), to: weekNumber(lastWeek(a)) });
  const personName = (id: string) => plan?.people.find((p) => p.id === id)?.name ?? "";
  /** The bar the keyboard goes back to, where it was drawn anew: in another person's row, or once it is kept. */
  const back = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run when a bar has moved or been let go.
  useLayoutEffect(() => {
    if (back.current === null) return;
    const bar = document.querySelector<HTMLElement>(`.crew-bar[data-bar="${CSS.escape(back.current)}"]`);
    back.current = null;
    bar?.focus({ preventScroll: true });
  }, [held]);
  const keep = async (h: Held) => {
    if (!kept || h.saving) return;
    if (sameAssignment(h.was, h.now)) return setHeld(null);
    setHeld({ ...h, saving: true });
    await change(
      withAssignment(kept, h.now),
      fill(t.crew.hold.moved, {
        name: personName(h.now.person),
        project: projectLabel(h.now.project, h.now.projectName),
        weeks: weeksOf(h.now),
      }),
    );
    back.current = h.now.id;
    setHeld(null);
  };
  /** A bar pressed: carried to other weeks and, with a mouse or a pen, to another person; by its edge, made longer. */
  const take = (e: ReactPointerEvent<HTMLElement>, was: CrewAssignment, stretch: boolean) => {
    if (e.button !== 0 || saving || heldNow.current || !writes) return;
    const track = scroller?.querySelector<HTMLElement>(".crew-weeks");
    if (!track) return;
    const week = track.getBoundingClientRect().width / weeks.length;
    // Where the rows are as it begins: one growing a line under the bar doesn't move the others from under the pointer.
    const rows = [...document.querySelectorAll<HTMLElement>(".crew-rows > li")].map((li) => {
      const r = li.getBoundingClientRect();
      return { id: li.dataset.glide ?? "", top: r.top + window.scrollY, bottom: r.bottom + window.scrollY };
    });
    const touch = e.pointerType === "touch";
    letGo.current?.();
    letGo.current = hold(e, dragged, {
      move: (dx, _dy, at) => {
        const over = touch || stretch ? undefined : rows.find((r) => at.y >= r.top && at.y < r.bottom)?.id;
        const now = carried(was, { by: Math.round(dx / week), stretch, person: over ?? heldNow.current?.now.person ?? was.person });
        if (!heldNow.current || !sameAssignment(heldNow.current.now, now)) setHeld({ was, now, by: "pointer" });
      },
      end: () => {
        if (heldNow.current) void keep(heldNow.current);
      },
      cancel: () => setHeld(null),
    });
  };
  /** The empty weeks drawn over with a mouse or a pen: planned as they are let go of. A finger scrolls. */
  const [drawn, setDrawn] = useState<{ readonly person: string; readonly from: string; readonly to: string } | null>(null);
  const draw = (e: ReactPointerEvent<HTMLElement>, person: string, first: number) => {
    if (e.button !== 0 || e.pointerType === "touch" || saving || heldNow.current || !writes) return;
    const track = scroller?.querySelector<HTMLElement>(".crew-weeks");
    if (!track) return;
    const { left, width } = track.getBoundingClientRect();
    let [from, to] = [first, first];
    letGo.current?.();
    letGo.current = hold(e, dragged, {
      move: (_dx, _dy, at) => {
        const over = Math.min(weeks.length - 1, Math.max(0, Math.floor((at.x - window.scrollX - left) / (width / weeks.length))));
        [from, to] = [Math.min(first, over), Math.max(first, over)];
        setDrawn({ person, from: weeks[from] ?? thisWeek, to: weeks[to] ?? thisWeek });
      },
      end: () => {
        setDrawn(null);
        setEditing({ kind: "assign", assignment: null, person, from: weeks[from] ?? thisWeek, weeks: to - from + 1 });
      },
      cancel: () => setDrawn(null),
    });
  };
  const onBarKey = (e: ReactKeyboardEvent<HTMLElement>, a: CrewAssignment) => {
    const mine = held?.was.id === a.id ? held : null;
    if (mine?.saving || saving || !writes) return;
    const was = mine?.was ?? a;
    const now = mine?.now ?? a;
    const side = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const line = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (side !== 0 || line !== 0) {
      e.preventDefault();
      const at = ordered.findIndex((p) => p.id === now.person);
      const person = ordered[at + line]?.id ?? now.person;
      const next = carried(now, { by: side, stretch: e.shiftKey && side !== 0, person });
      back.current = a.id;
      setHeld({ was, now: next, by: "keys" });
    } else if (mine && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      void keep(mine);
    } else if (mine && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      back.current = a.id;
      setHeld(null);
    }
  };
  const heldBy = held ? weeksBetween(held.was.from, held.now.from) : 0;
  const heldLonger = held !== null && held.was.weeks !== held.now.weeks;
  const clash = held && kept ? overlapsFor(kept.assignments, held.now) : [];
  const awayThen = held && kept ? awayDuring(kept, held.now.person, held.now.from, held.now.weeks) : [];
  const moves = !held
    ? ""
    : heldLonger
      ? held.now.weeks === 1
        ? t.crew.hold.longOne
        : fill(t.crew.hold.long, { count: held.now.weeks })
      : heldBy === 0
        ? ""
        : heldBy > 0
          ? heldBy === 1
            ? t.crew.hold.laterOne
            : fill(t.crew.hold.later, { count: heldBy })
          : heldBy === -1
            ? t.crew.hold.earlierOne
            : fill(t.crew.hold.earlier, { count: -heldBy });

  /** What else can be put into the plan, beside putting someone on a project. */
  const asides: readonly MoreAction[] = !writes
    ? []
    : [
        { icon: "people", label: t.crew.addPerson, run: () => setEditing({ kind: "person", person: null }) },
        ...(plan?.away && plan.people.length > 0
          ? [
              {
                icon: "sun",
                label: t.crew.away.add,
                run: () => setEditing({ kind: "away", away: null, person: null, from: start > thisWeek ? start : localDay() }),
              } as const,
            ]
          : []),
      ];
  const range = fill(t.crew.weeks, { from: weekNumber(weeks[0] ?? start), to: weekNumber(weeks.at(-1) ?? start) });

  return (
    <section className="view">
      <div className={PAGE_BODY}>
        <PageHead
          title={t.app.crew}
          // Where the plan is kept, as a chip as every panel says it; the promise in full behind the ⓘ (the audit of
          // 2026-12-21: the subtitle was a privacy sentence).
          beside={store ? <Kept shared={store.shared}>{store.shared ? t.app.keptShared : t.app.keptHere}</Kept> : undefined}
          info={store?.shared ? (writes ? t.crew.shared : `${t.crew.shared} ${t.crew.readOnly}`) : t.crew.localOnly}
          actions={
            plan ? (
              <>
                {asides.map((a) => (
                  <QuietButton key={a.label} className="@max-[900px]/work:hidden" onClick={a.run}>
                    {a.label}
                  </QuietButton>
                ))}
                {/* On a phone or an upright tablet the bar keeps the export and the one strong button; these are behind ⋯. */}
                <MoreMenu label={t.app.more} actions={asides} className="hidden @max-[900px]/work:inline-flex" />
                {/* Every plan, and the weeks shown (as many as fit); it leaves the computer only as the person saves it. */}
                {plan.people.length > 0 ? (
                  <ExportButton below t={t} lang={lang} words={() => [t.export.crew]} report={() => crewReport(t, plan, start, count)} />
                ) : null}
                {writes ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={plan.people.length === 0}
                    onClick={() => setEditing({ kind: "assign", assignment: null, person: shown[0]?.id ?? null, from: start })}
                  >
                    <Icon name="plus" />
                    {t.crew.assign}
                  </Button>
                ) : null}
              </>
            ) : null
          }
        />

        {error ? (
          <p className="banner critical" role="alert">
            {errorText(t, error)}
          </p>
        ) : null}

        {store?.shared && writes && kept ? (
          <OwnPlan t={t} shared={kept} busy={saving} bring={(next) => change(next, t.crew.own.brought)} />
        ) : null}

        {/* The answer first (DESIGN.md, place 8): who is free in the weeks asked; at rest, the first week shown. */}
        {plan && shown.length > 0 ? (
          <div
            ref={saysAt}
            className="crew-says mb-4 flex flex-wrap items-center gap-x-3 gap-y-2"
            // As tall while a bar is held as it was before: the plan under it stays under the pointer.
            style={held ? { height: saysTall.current, overflow: "clip" } : undefined}
          >
            <Answer live flush className="crew-says-text">
              {held ? (
                <span className="crew-held flex min-w-0 flex-wrap items-center gap-x-3 @max-[600px]/work:text-body">
                  <span>
                    {/* On a phone the row says who. */}
                    <span className="@max-[600px]/work:hidden">{personName(held.now.person)} · </span>
                    {projectLabel(held.now.project, held.now.projectName)} · <Roll text={weeksOf(held.now)} />
                  </span>
                  {moves ? (
                    <span className="rounded-full bg-highlight px-2 font-medium text-[var(--accent-ink)] text-note leading-[20px] tracking-normal">
                      <Roll text={moves} />
                    </span>
                  ) : null}
                  {clash.map((o) => (
                    <span
                      key={`${o.project}/${o.from}`}
                      className="crew-clash inline-flex items-center gap-1.5 font-medium text-body text-warn tracking-normal"
                    >
                      <Icon name="over" size={14} />
                      {fill(t.crew.hold.also, { project: projectLabel(o.project, o.projectName), weeks: overlapWeeksText(t, o) })}
                    </span>
                  ))}
                  {awayThen.map((a) => (
                    <span
                      key={a.id}
                      className="crew-clash inline-flex items-center gap-1.5 font-medium text-body text-warn tracking-normal"
                    >
                      <Icon name="over" size={14} />
                      {t.crew.away.kinds[a.kind]} {daysText(lang, a.from, a.to)}
                    </span>
                  ))}
                  {held.by === "keys" && !held.saving ? (
                    <span className="flex items-center gap-1.5 font-normal text-note text-ink-3 tracking-normal" aria-hidden="true">
                      <Kbd>↵</Kbd> {t.crew.hold.save} <Kbd>esc</Kbd> {t.crew.hold.putBack}
                    </span>
                  ) : null}
                </span>
              ) : (
                crewSays(t, lang, plan, shown, taken ?? { from: start, to: start }, { start, count })
              )}
            </Answer>
            {taken ? <QuietButton onClick={putBack}>{t.crew.putBack}</QuietButton> : null}
          </div>
        ) : null}
        {!plan ? null : people.length === 0 ? (
          <Panel>
            <EmptyPlace icon="crew" says={t.crew.empty} />
          </Panel>
        ) : (
          <Panel as="div" className="crew">
            {/* One row down to a phone (the QA run of 2026-12-08 found it wrapping at 900px): the trade's field gives way
                first. On a phone the weeks and the trade go under the buttons rather than past the panel. The panel's
                own buttons, a size under the page's. */}
            <div className="crew-nav flex flex-nowrap items-center gap-2 px-5 pt-[14px] pb-[10px] @max-[600px]/work:gap-1">
              <QuietButton className="-ml-2 flex-none" onClick={() => setStart(addWeeks(start, -step))}>
                <Icon name="back" size={15} />
                <span className="@max-[600px]/work:sr-only">{t.crew.earlier}</span>
              </QuietButton>
              <QuietButton
                className="flex-none @max-[600px]/work:disabled:hidden"
                disabled={start === thisWeek}
                onClick={() => setStart(thisWeek)}
              >
                {t.crew.thisWeek}
              </QuietButton>
              <QuietButton className="flex-none" onClick={() => setStart(addWeeks(start, step))}>
                <span className="@max-[600px]/work:sr-only">{t.crew.later}</span>
                <Icon name="forward" size={15} />
              </QuietButton>
              {/* The weeks, and with a trade chosen how many of the crew are shown: said as either changes. */}
              <span className="crew-range ml-[6px] flex-none whitespace-nowrap text-note text-ink-2 tabular-nums" aria-live="polite">
                {range}
                {chosen ? ` · ${fill(t.crew.tradeShown, { trade: chosen, shown: shown.length, count: people.length })}` : null}
              </span>
              {trades.length > 1 ? (
                <label className="crew-trade ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap">
                  <span className={cn("crew-label @max-[600px]/work:sr-only", FIELD_LABEL)}>{t.crew.trade}</span>
                  {/* A long trade is cut in the field, not past the panel: its options say it in full. */}
                  <select
                    className={SELECT_PILL}
                    value={chosen ?? ""}
                    onChange={(e) => setTrade(e.target.value === "" ? null : e.target.value)}
                  >
                    <option value="">{t.crew.allTrades}</option>
                    {trades.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            <div className="tl-scroll mx-5 overflow-x-auto pb-2 @max-[600px]/work:mx-3" ref={setScroller}>
              <div className="crew-body" style={{ "--weeks": count } as CSSProperties}>
                <div className="crew-head h-[42px] items-center border-border border-b text-note text-ink-3">
                  <span className="crew-name-head sticky left-0 z-[1] bg-card font-medium text-note" aria-hidden="true">
                    {t.crew.person}
                  </span>
                  <span id={weekHint} className="sr-only">
                    {t.crew.spanHint}
                  </span>
                  {/* The weeks' numbers take weeks (place 8): a drag across them, a click, or Shift and the arrows. A
                      finger across them takes weeks too; across the plan below, it scrolls. */}
                  <span
                    className="crew-weeks touch-pan-y select-none"
                    {...sideways<HTMLSpanElement>(finger, {
                      onPointerDown: (e) => {
                        if (e.button !== 0 || !(e.target instanceof Element)) return;
                        const w = e.target.closest<HTMLElement>("button[data-week]")?.dataset.week;
                        if (!w) return;
                        const alone = taken !== null && taken.from === w && taken.to === w;
                        const anchor = e.shiftKey && taken ? taken.anchor : w;
                        weekDrag.current = { anchor, last: w, clear: alone && !e.shiftKey };
                        if (!weekDrag.current.clear) takeWeeks(anchor, w);
                        setFocusWeek(w);
                        e.currentTarget.setPointerCapture(e.pointerId);
                      },
                      onPointerMove: (e) => {
                        const at = weekDrag.current;
                        if (!at) return;
                        const w = weekAt(e.clientX);
                        if (!w || w === at.last) return;
                        weekDrag.current = { ...at, last: w, clear: false };
                        takeWeeks(at.anchor, w);
                      },
                      onPointerUp: () => {
                        const at = weekDrag.current;
                        weekDrag.current = null;
                        // A press on the one week taken puts the crew back.
                        if (at?.clear) setSpan(null);
                      },
                      onPointerCancel: () => {
                        weekDrag.current = null;
                      },
                    })}
                  >
                    {weeks.map((w, i) => {
                      const firstOfMonth = i === 0 || w.slice(5, 7) !== (weeks[i - 1] ?? "").slice(5, 7);
                      return (
                        <span
                          key={w}
                          className={cn(
                            "crew-week grid justify-items-center leading-[1.25] tabular-nums",
                            w === thisWeek && "current font-semibold text-ink",
                            inSpan(w) && "font-semibold text-ink shadow-[inset_0_-2px_0_var(--accent)]",
                          )}
                        >
                          <button
                            type="button"
                            data-week={w}
                            tabIndex={w === focusedWeek ? 0 : -1}
                            aria-describedby={weekHint}
                            className="grid w-full cursor-pointer justify-items-center rounded-[4px] border-0 bg-transparent p-0 font-[inherit] text-inherit leading-[inherit]"
                            onFocus={() => setFocusWeek(w)}
                            onKeyDown={(e) => onWeekKey(e, w)}
                            onClick={(e) => {
                              // A press is taken on the pointer above; Enter and Space take the week, or put the crew back.
                              if (e.detail !== 0) return;
                              if (taken && taken.from === w && taken.to === w) setSpan(null);
                              else takeWeeks(w, w);
                            }}
                          >
                            {/* Named by what it shows (WCAG 2.5.3, label in name): "Uge 51 dec." */}
                            <span>
                              <span className="sr-only">{t.crew.weekWord} </span>
                              {weekNumber(w)}
                            </span>
                            <span>{firstOfMonth ? month.format(new Date(`${w}T00:00:00Z`)) : " "}</span>
                          </button>
                        </span>
                      );
                    })}
                  </span>
                </div>
                <ul
                  className="crew-rows m-0 list-none p-0"
                  // biome-ignore lint/a11y/noRedundantRoles: WebKit, which the app runs in on a Mac, drops a list's meaning once its bullets are gone
                  role="list"
                  aria-label={`${t.app.crew}${chosen ? `, ${chosen}` : ""}, ${range}`}
                >
                  {ordered.map((person) => (
                    <Row
                      key={person.id}
                      found={found === person.id}
                      t={t}
                      lang={lang}
                      writes={writes}
                      person={person}
                      plan={plan}
                      colours={colours}
                      weeks={weeks}
                      thisWeek={thisWeek}
                      span={taken}
                      drawn={drawn?.person === person.id ? drawn : null}
                      draw={draw}
                      double={new Set(doubles.filter((d) => d.person.id === person.id).map((d) => d.week))}
                      working={clashes.some((c) => c.person.id === person.id)}
                      onPerson={() => setEditing({ kind: "person", person })}
                      held={held}
                      take={take}
                      onBarKey={onBarKey}
                      onBarLeft={(a) => {
                        // Left with the keyboard, not let go: back where it was. Not where it was only drawn in another row.
                        if (held?.by === "keys" && !held.saving && held.was.id === a.id && back.current === null) setHeld(null);
                      }}
                      onBar={(assignment) => {
                        if (dragged.current) return;
                        setEditing({ kind: "assign", assignment, person: assignment.person, from: assignment.from });
                      }}
                      onWeek={(from) => !dragged.current && setEditing({ kind: "assign", assignment: null, person: person.id, from })}
                      onAway={(away) => setEditing({ kind: "away", away, person: away.person, from: away.from })}
                    />
                  ))}
                </ul>
                {/* Who is free each week, under the crew: a row per week's count, said in full to a screen reader, once
                    (the tooltip is on the number the eye sees, not the item). */}
                <ul
                  className={cn(LEDGER, "crew-free pt-2 pb-1")}
                  // biome-ignore lint/a11y/noRedundantRoles: WebKit, which the app runs in on a Mac, drops a list's meaning once its bullets are gone
                  role="list"
                  aria-label={chosen ? `${t.crew.free}, ${chosen}` : t.crew.free}
                >
                  <li className={LEDGER_NAME} aria-hidden="true">
                    <span className={cn(FREE, "mr-1.5 inline-block w-[14px] align-middle")} />
                    {t.crew.free}
                  </li>
                  {free.map((n, i) => {
                    const week = weekNumber(weeks[i] ?? start);
                    const said =
                      n === 0
                        ? fill(t.crew.freeWeekNone, { week })
                        : n === 1
                          ? fill(t.crew.freeWeekOne, { week })
                          : fill(t.crew.freeWeek, { count: n, week });
                    return (
                      <li key={weeks[i]} className={cn("crew-free-week text-center", n === 0 && "none text-ink-3")}>
                        <span
                          aria-hidden="true"
                          title={said}
                          // The more are free, the deeper: a week with room is seen before its number is read. Grey: people without work are no good news.
                          style={{ "--free": `${Math.round((n / Math.max(1, shown.length)) * 14)}%` } as CSSProperties}
                          className="mx-[2px] block rounded-[8px] bg-[color-mix(in_srgb,var(--ink)_var(--free),transparent)] py-[3px] font-medium text-ink forced-colors:bg-[Canvas]"
                        >
                          {n}
                        </span>
                        <span className="sr-only">{said}</span>
                      </li>
                    );
                  })}
                </ul>
                {/* On a phone a bar has no room for its word: what the hatched ones are. */}
                {(plan?.away ?? []).some((a) => a.to >= start) ? (
                  <p className="crew-away-key m-0 hidden items-center justify-end gap-1.5 pt-1 text-note text-ink-3 @max-[600px]/work:flex">
                    <span
                      aria-hidden="true"
                      className="inline-block h-[10px] w-[16px] rounded-[3px] border border-line-strong bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--ink)_14%,var(--surface))_0_2px,var(--surface)_2px_4px)]"
                    />
                    {t.crew.away.title}
                  </p>
                ) : null}
                {/* What is wrong with the plan, right under it and before the money (the review of 2026-12-26 found it last on
                    the page). Never over it: it comes and goes as a bar is carried, and the rows would move under the pointer. */}
                {doubles.length > 0 ? (
                  <Clash
                    className="crew-doubles"
                    title={chosen ? `${t.crew.doubleTitle}, ${chosen}` : t.crew.doubleTitle}
                    lines={doubles.map((d) => ({
                      key: `${d.person.id}-${d.week}`,
                      text: fill(t.crew.double, { name: d.person.name, week: weekNumber(d.week), projects: d.projects.join(", ") }),
                    }))}
                  />
                ) : null}
                {clashes.length > 0 ? (
                  <Clash
                    className="crew-planned-away"
                    title={chosen ? `${t.crew.away.planned}, ${chosen}` : t.crew.away.planned}
                    lines={clashes.map((c) => ({
                      key: `${c.person.id}-${c.from}`,
                      text:
                        c.from === c.to
                          ? fill(t.crew.double, { name: c.person.name, week: weekNumber(c.from), projects: c.projects.join(", ") })
                          : fill(t.crew.away.plannedWeeks, {
                              name: c.person.name,
                              from: weekNumber(c.from),
                              to: weekNumber(c.to),
                              projects: c.projects.join(", "),
                            }),
                    }))}
                  />
                ) : null}
                {hasCash && flow ? <CashRows t={t} lang={lang} flow={flow} /> : null}
              </div>
            </div>
            {hasCash && flow ? (
              <footer className={cn(PANEL_FOOT, "crew-cash-foot [&_p]:m-0")}>
                <div className="flex items-center gap-1">
                  <h2 id="crew-cash-title" className="m-0 font-semibold text-title tracking-[-0.005em]">
                    {t.crew.cashTitle}
                  </h2>
                  <AboutButton about={cashAbout} of="crew-cash-title" />
                </div>
                <AboutText about={cashAbout}>
                  <p>{t.crew.cashHow}</p>
                </AboutText>
                {/* The forecast with the budget edits made in Omnie, as each project's page shows it. */}
                {flow.placed.some(
                  (placed) => (loaded.data?.projects.find((r) => r.number === placed.number)?.adjusted?.applied ?? 0) > 0,
                ) ? (
                  <p className="crew-cash-edited text-ink-3">{t.adjust.crewNote}</p>
                ) : null}
                {(
                  [
                    [flow.earlier, t.crew.cashEarlier],
                    [flow.later, t.crew.cashLater],
                  ] as const
                ).map(([sums, line]) =>
                  sums.incoming !== "0" || sums.outgoing !== "0" ? (
                    <p key={line}>
                      {fill(line, { in: formatMoney(lang, sums.incoming, "DKK"), out: formatMoney(lang, sums.outgoing, "DKK") })}
                    </p>
                  ) : null,
                )}
                {(
                  [
                    ["no-weeks", t.crew.cashNoWeeks],
                    ["figures-missing", t.crew.cashMissing],
                    ["commitments-unknown", t.crew.cashCommitments],
                    ["same-number", t.crew.cashSameNumber],
                    ["not-in-list", t.crew.cashNotInList],
                  ] as const
                ).map(([why, line]) => (
                  <OfProjects key={why} t={t} line={line} list={flow.leftOut.filter((p) => p.why === why)} />
                ))}
                {(
                  [
                    [flow.overInvoiced, t.crew.cashOverInvoiced],
                    [flow.spendUnknown, t.crew.cashPastForecast],
                  ] as const
                ).map(([numbers, line]) => (
                  <OfProjects key={line} t={t} line={line} list={flow.placed.filter((p) => numbers.includes(p.number))} />
                ))}
                {chosen ? <p className="text-ink-3">{t.crew.cashAllTrades}</p> : null}
              </footer>
            ) : null}
          </Panel>
        )}
        <SaidBar
          className="crew-said"
          of={said}
          says={said && !error ? said.text : null}
          undo={said?.undo ? { label: t.crew.said.undo, title: MAC ? "⌘Z" : "Ctrl Z", disabled: saving, run: () => void undo() } : null}
        />
      </div>

      {plan && editing?.kind === "person" ? (
        <PersonDialog
          t={t}
          person={editing.person}
          warnings={[
            doubles.some((d) => d.person.id === editing.person?.id) ? t.crew.doubleMark : null,
            clashes.some((c) => c.person.id === editing.person?.id) ? t.crew.awayMark : null,
          ].filter((w) => w !== null)}
          people={plan.people}
          saving={saving}
          onClose={() => setEditing(null)}
          onSave={async (person) => {
            const known = plan.people.some((p) => p.id === person.id);
            if (await change(withPerson(plan, person), known ? t.crew.said.saved : fill(t.crew.said.personAdded, { name: person.name }))) {
              setEditing(null);
              // Saved with another trade than the one shown, they would be out of sight: all trades again.
              if (chosen !== null && !sameTrade(person.role, chosen)) setTrade(null);
            }
          }}
          onRemove={async (id) => {
            const name = plan.people.find((p) => p.id === id)?.name ?? "";
            if (await change(withoutPerson(plan, id), fill(t.crew.said.personRemoved, { name }))) setEditing(null);
          }}
        />
      ) : null}
      {plan && editing?.kind === "assign" ? (
        <AssignDialog
          t={t}
          lang={lang}
          people={people}
          projects={projects}
          plan={plan}
          error={error}
          listed={loaded.data !== null}
          editing={editing}
          saving={saving}
          onClose={() => setEditing(null)}
          onSave={async (assignment) => {
            const known = plan.assignments.some((a) => a.id === assignment.id);
            const text = known
              ? t.crew.said.saved
              : fill(t.crew.said.assigned, {
                  name: plan.people.find((p) => p.id === assignment.person)?.name ?? "",
                  project: projectLabel(assignment.project, assignment.projectName),
                });
            if (await change(withAssignment(plan, assignment), text)) setEditing(null);
          }}
          onRemove={async (id) => {
            const gone = plan.assignments.find((a) => a.id === id);
            const text = fill(t.crew.said.unassigned, {
              name: plan.people.find((p) => p.id === gone?.person)?.name ?? "",
              project: gone ? projectLabel(gone.project, gone.projectName) : "",
            });
            if (await change(withoutAssignment(plan, id), text)) setEditing(null);
          }}
          onOpenProject={open}
        />
      ) : null}
      {plan && editing?.kind === "away" ? (
        <AwayDialog
          t={t}
          lang={lang}
          plan={plan}
          people={people}
          editing={editing}
          error={error}
          saving={saving}
          onClose={() => setEditing(null)}
          onSave={async (away) => {
            const text = fill(t.crew.away.saved, awaySaid(t, lang, plan, away));
            if (await change(withAway(plan, away), text)) setEditing(null);
          }}
          onRemove={async (away) => {
            const text = fill(t.crew.away.removed, awaySaid(t, lang, plan, away));
            if (await change(withoutAway(plan, away.id), text)) setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

/** Today where the person is, as YYYY-MM-DD. */
/** One thing wrong with the plan: what, and who and when, on one line where there is room. */
function Clash({
  title,
  lines,
  className,
}: {
  title: string;
  lines: readonly { readonly key: string; readonly text: string }[];
  className: string;
}) {
  return (
    <div className={cn("flex items-start gap-2 border-border border-t py-2.5 text-body", className)}>
      <Icon name="over" size={15} className="mt-[2px] shrink-0 text-warn" />
      <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
        <h2 className="m-0 font-semibold text-ink text-title leading-[1.35]">{title}</h2>
        <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-0.5 p-0 text-ink-2 tabular-nums">
          {lines.map((l) => (
            <li key={l.key}>{l.text}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function localDay(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
}

/** What a sentence about days away is filled with. */
function awaySaid(t: DesktopUi, lang: Lang, plan: CrewPlan, a: CrewAway) {
  return {
    name: plan.people.find((p) => p.id === a.person)?.name ?? "",
    kind: t.crew.away.kinds[a.kind].toLocaleLowerCase(LOCALES[lang]),
    days: daysText(lang, a.from, a.to),
  };
}

/** The browser's own plan, from before the shared one, offered to the shared one once: what of it isn't there yet. Its file
 * is left as it is. Said no to, or brought in, it isn't offered again until it changes. */
const OWN_ANSWERED = "omnie.crew.own";
function OwnPlan({
  t,
  shared,
  busy,
  bring,
}: {
  t: DesktopUi;
  shared: CrewPlan;
  busy: boolean;
  bring: (next: CrewPlan) => Promise<boolean>;
}) {
  const [own, setOwn] = useState<CrewPlan | null>(null);
  useEffect(() => {
    // The demo's own plan is the shared one's start.
    if (capabilities.demo) return;
    let live = true;
    api.crew().then(
      (p) => {
        if (live && p.people.length > 0 && remembered(OWN_ANSWERED) !== (p.revision ?? "")) setOwn(p);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  const next = useMemo(() => (own ? broughtIn(shared, own) : null), [own, shared]);
  if (!own || !next || (next.people === 0 && next.plans === 0)) return null;
  const answered = () => {
    remember(OWN_ANSWERED, own.revision ?? "");
    setOwn(null);
  };
  const o = t.crew.own;
  return (
    <div className="banner note crew-own flex flex-wrap items-center gap-x-3 gap-y-2" role="status">
      <span className="min-w-0 flex-1 basis-[22em]">
        {fill(o.offer, {
          people: next.people === 1 ? o.person : fill(o.people, { count: next.people }),
          plans: next.plans === 1 ? o.plan : fill(o.plans, { count: next.plans }),
        })}
      </span>
      <QuietButton
        disabled={busy}
        onClick={() =>
          void bring(next.plan).then((done) => {
            if (done) answered();
          })
        }
      >
        {o.bring}
      </QuietButton>
      <button type="button" className={LINK} onClick={answered}>
        {o.leave}
      </button>
    </div>
  );
}

/** A choice this browser remembers; none where its storage is shut. */
function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Offered again next time.
  }
}

function Row({
  t,
  lang,
  writes,
  person,
  found,
  plan,
  colours,
  weeks,
  thisWeek,
  span,
  double,
  working,
  held,
  take,
  onBarKey,
  drawn,
  draw,
  onBarLeft,
  onPerson,
  onBar,
  onWeek,
  onAway,
}: {
  t: DesktopUi;
  lang: Lang;
  /** Whether the person looking may change the plan: else its bars and names say what they are, and open nothing. */
  writes: boolean;
  person: CrewPerson;
  /** Whether Gå til opened them: marked, and brought into sight as the plan is read. */
  found: boolean;
  plan: CrewPlan;
  colours: ReadonlyMap<string, number>;
  weeks: readonly string[];
  thisWeek: string;
  /** The weeks taken above: their column tinted, as their numbers are underlined. */
  span: { readonly from: string; readonly to: string } | null;
  /** The weeks being drawn over, for a new plan. */
  drawn: { readonly from: string; readonly to: string } | null;
  draw: (e: ReactPointerEvent<HTMLElement>, person: string, week: number) => void;
  double: ReadonlySet<string>;
  /** On a project in a week they are away all of. */
  working: boolean;
  held: Held | null;
  take: (e: ReactPointerEvent<HTMLElement>, a: CrewAssignment, stretch: boolean) => void;
  onBarKey: (e: ReactKeyboardEvent<HTMLElement>, a: CrewAssignment) => void;
  onBarLeft: (a: CrewAssignment) => void;
  onPerson: () => void;
  onBar: (a: CrewAssignment) => void;
  onWeek: (monday: string) => void;
  onAway: (a: CrewAway) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (found) row.current?.scrollIntoView({ block: "nearest" });
  }, [found]);
  const start = weeks[0] ?? thisWeek;
  const placed = placeRow(
    plan.assignments.filter((a) => a.person === person.id),
    start,
    weeks.length,
  );
  const lanes = Math.max(1, ...placed.map((p) => p.lane + 1));
  // The days away, on a line of their own under what the person is on.
  const away = (plan.away ?? [])
    .filter((a) => a.person === person.id)
    .flatMap((a) => {
      const at = placeAway(a, start, weeks.length);
      return at ? [{ a, at }] : [];
    });
  // Where the bar held was, dashed, in the row it was taken from.
  const was =
    held && held.was.person === person.id && !sameAssignment(held.was, held.now) ? placeRow([held.was], start, weeks.length)[0] : undefined;
  // Named by what it shows first, its name and trade (WCAG 2.5.3, label in name), then what it does.
  const seen = person.role ? `${person.name} ${person.role}` : person.name;
  const marks = [double.size > 0 ? t.crew.doubleMark : null, working ? t.crew.awayMark : null].filter((m) => m !== null);
  const name = fill(t.crew.editPerson, { name: [seen, ...marks].join(", ") });
  return (
    <li ref={row} data-glide={person.id} aria-current={found ? "true" : undefined} className="crew-row border-border border-b">
      {/* The name (and trade) opens the person, pinned while the weeks scroll; its focus ring is drawn inside it. */}
      <button
        type="button"
        className={cn(
          "crew-who sticky left-0 z-[1] flex min-h-[42px] min-w-0 cursor-pointer flex-wrap disabled:cursor-default content-center items-baseline gap-x-2 gap-y-0 rounded-none border-0 bg-card py-[6px] pr-[14px] pl-0 text-left font-normal text-inherit",
          "enabled:hover:bg-[color-mix(in_srgb,var(--ink)_3.5%,var(--surface))] focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-none",
          "forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-[CanvasText] forced-colors:focus-visible:outline-solid forced-colors:focus-visible:-outline-offset-2",
          found && "pl-[10px] font-semibold shadow-[inset_3px_0_0_var(--accent)]",
        )}
        disabled={!writes}
        onClick={onPerson}
        aria-label={writes ? name : undefined}
      >
        <span className="crew-person max-w-full truncate">{person.name}</span>
        {person.role ? (
          <>
            {" "}
            <span className="crew-role text-note text-ink-3">{person.role}</span>
          </>
        ) : null}
        {marks.length > 0 ? (
          <span className="crew-double-mark inline-flex self-center text-warn" title={marks.join(", ")}>
            <Icon name="over" size={14} />
          </span>
        ) : null}
      </button>
      <div className={cn("crew-track gap-y-[4px] py-[7px]", away.length > 0 && "with-away")} style={{ "--lanes": lanes } as CSSProperties}>
        {weeks.map((w, i) => (
          // A week's empty space opens the plan for that person and week with the pointer; the keyboard has
          // "Sæt på projekt" above, which asks the same, so these aren't tab stops.
          <span
            key={w}
            aria-hidden="true"
            // This week a 4% ink column, a week on two projects Warning Soft; the pointer's tint on the rest.
            className={cn(
              "crew-cell grid place-items-center border-border border-l",
              writes && "cursor-pointer",
              w === thisWeek && "current",
              double.has(w) && "double",
              drawn && drawn.from <= w && w <= drawn.to
                ? "drawn bg-highlight shadow-[inset_0_0_0_1px_var(--accent)]"
                : double.has(w)
                  ? "bg-warn-soft"
                  : span && span.from <= w && w <= span.to
                    ? "bg-[color-mix(in_srgb,var(--accent)_9%,transparent)]"
                    : w === thisWeek
                      ? "bg-[color-mix(in_srgb,var(--ink)_4%,transparent)]"
                      : writes && "hover:bg-hover",
            )}
            style={{ gridColumn: i + 1, gridRow: `1 / span ${lanes + (away.length > 0 ? 1 : 0)}` }}
            title={writes ? fill(t.crew.cellAdd, { name: person.name, week: weekNumber(w) }) : undefined}
            onPointerDown={(e) => draw(e, person.id, i)}
            onClick={writes ? () => onWeek(w) : undefined}
          >
            {/* A week with room, in the grey of Ledige's count below: a free person's row is not just an empty one. */}
            {freeIn(plan, person.id, w) ? <span className={FREE} /> : null}
          </span>
        ))}
        {was ? (
          <span
            aria-hidden="true"
            className="crew-was pointer-events-none z-0 mx-[2px] self-stretch rounded-[8px] border-[1.5px] border-ink-3 border-dashed"
            style={{ gridColumn: `${was.first + 1} / ${was.last + 2}`, gridRow: "1 / -1" }}
          />
        ) : null}
        {placed.map((p) => {
          const mine = held?.now.id === p.assignment.id;
          const label = barLabel(t, p);
          const colour = colours.get(p.assignment.project);
          return (
            <button
              key={p.assignment.id}
              type="button"
              // A 28px bar in its project's colour: ink on a tint of it, the colour itself on its leading edge (a ninth
              // project and on, slate); more of it on hover. One going on past the weeks shown ends square there. Too
              // short for the name, the number alone: the name is in its label and title.
              className={cn(
                "crew-bar @container/bar relative z-0 mx-[2px] flex touch-pan-y select-none min-w-0 cursor-pointer items-center gap-[6px] overflow-hidden whitespace-nowrap rounded-[8px] border-0 bg-[color-mix(in_srgb,var(--bar)_16%,var(--surface))] dark:bg-[color-mix(in_srgb,var(--bar)_24%,var(--surface))] px-2 font-medium text-note text-ink shadow-[inset_3px_0_0_var(--bar)]",
                "hover:bg-[color-mix(in_srgb,var(--bar)_28%,var(--surface))] dark:hover:bg-[color-mix(in_srgb,var(--bar)_34%,var(--surface))] focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-1 focus-visible:outline-solid forced-colors:border forced-colors:border-[ButtonText]",
                p.before && "before ml-0 rounded-l-none",
                p.after && "after mr-0 rounded-r-none",
                mine &&
                  "held z-[1] cursor-grabbing bg-[color-mix(in_srgb,var(--bar)_30%,var(--surface))] outline-2 outline-[var(--accent)] outline-offset-1 outline-solid",
              )}
              style={
                {
                  gridColumn: `${p.first + 1} / ${p.last + 2}`,
                  gridRow: p.lane + 1,
                  "--bar": colour === undefined ? "var(--fill)" : `var(--project-${colour})`,
                } as CSSProperties
              }
              data-colour={colour ?? "none"}
              data-bar={p.assignment.id}
              aria-label={label}
              aria-description={writes ? t.crew.hold.keys : undefined}
              aria-disabled={writes ? undefined : true}
              title={held ? undefined : label}
              onClick={writes ? () => onBar(p.assignment) : undefined}
              onPointerDown={(e) => take(e, p.assignment, false)}
              onKeyDown={(e) => onBarKey(e, p.assignment)}
              onBlur={() => onBarLeft(p.assignment)}
            >
              <span className="font-semibold tabular-nums">{p.assignment.project}</span>
              {/* A space between, so the visible words are the start of its name (WCAG 2.5.3); the gap shows it. */}
              {p.assignment.projectName ? (
                <>
                  {" "}
                  <span className="truncate @max-[96px]/bar:hidden">{p.assignment.projectName}</span>
                </>
              ) : null}
              {p.after || !writes ? null : (
                <span
                  aria-hidden="true"
                  className="crew-edge absolute inset-y-0 right-0 w-[10px] cursor-ew-resize touch-none after:absolute after:inset-y-[7px] after:right-[3px] after:w-[3px] after:rounded-full after:bg-[var(--bar)] after:opacity-45 hover:after:opacity-100"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    take(e, p.assignment, true);
                  }}
                />
              )}
            </button>
          );
        })}
        {away.length > 0 ? (
          <div className="crew-away pointer-events-none relative" style={{ gridColumn: "1 / -1", gridRow: lanes + 1 }}>
            {away.map(({ a, at }) => {
              const said = fill(t.crew.away.bar, {
                name: person.name,
                kind: t.crew.away.kinds[a.kind].toLocaleLowerCase(LOCALES[lang]),
                days: daysText(lang, a.from, a.to),
              });
              return (
                <button
                  key={a.id}
                  type="button"
                  disabled={!writes}
                  data-away={a.kind}
                  // Hatched and in no project's colour: not work, and seen as that before it is read.
                  className={cn(
                    "crew-away-bar @container/away pointer-events-auto absolute inset-y-0 flex min-w-[6px] cursor-pointer items-center overflow-hidden rounded-[4px] border border-line-strong px-1.5 text-ink-2 text-note disabled:cursor-default",
                    "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--ink)_9%,var(--surface))_0_4px,var(--surface)_4px_8px)] enabled:hover:text-ink",
                    "focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-1 focus-visible:outline-solid",
                    at.before && "rounded-l-none border-l-0",
                    at.after && "rounded-r-none border-r-0",
                  )}
                  style={{ left: `calc(${at.from * 100}% + 2px)`, width: `calc(${(at.to - at.from) * 100}% - 4px)` }}
                  aria-label={said}
                  title={said}
                  onClick={() => onAway(a)}
                >
                  <span className="truncate rounded-[4px] bg-card px-1 @max-[40px]/away:hidden">{t.crew.away.kinds[a.kind]}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        {placed.length === 0 ? <span className="sr-only">{t.crew.nothingPlanned}</span> : null}
      </div>
    </li>
  );
}

/** A dialog's form: its heading (15px/600), its fields with their labels above, 12px apart, then its buttons. */
const FORM = "crew-form grid gap-[12px]";
const DIALOG_TITLE = "m-0 font-semibold text-title tracking-[-0.005em]";
const LABEL = "grid min-w-0 gap-[5px]";
const BUTTONS = "crew-buttons mt-[4px] flex flex-wrap gap-2";

/** A modal dialog: Escape or Cancel closes it, except while it saves, and the focus goes back to what opened it, or
 * to the page's heading where that is gone (a person removed). Closed before React takes it out of the page, in a
 * layout effect's cleanup, so the browser doesn't drop the focus on the body first (the review of #63). */
function Dialog({
  label,
  busy,
  initialFocus,
  onClose,
  children,
}: {
  label: string;
  busy: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // What had the focus as it opened: taken while rendering, before a field inside takes it.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useLayoutEffect(() => {
    const d = dialog.current;
    if (d && !d.open) {
      // Setting autofocus on the DOM node before showModal() lets the browser land initial focus directly on the
      // chosen field in one step, avoiding a brief focus bounce on header buttons (the review of #70).
      const target = initialFocus?.current;
      if (target) target.setAttribute("autofocus", "");
      d.showModal();
      if (target) target.removeAttribute("autofocus");
    }
    return () => {
      d?.close();
      // Opened from a week's empty space, which takes no focus, the page itself had it: the heading then.
      const back = opener?.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>("main h1");
      back?.focus({ preventScroll: true });
    };
  }, [opener, initialFocus]);
  return (
    <dialog
      ref={dialog}
      className={cn(
        DIALOG,
        "crew-dialog m-auto mt-[14vh] max-h-[calc(86vh-24px)] w-[min(460px,calc(100vw-48px))] scroll-py-2 overflow-y-auto p-5",
      )}
      aria-label={label}
      aria-busy={busy}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

function PersonDialog({
  t,
  person,
  warnings,
  people,
  saving,
  onClose,
  onSave,
  onRemove,
}: {
  t: DesktopUi;
  person: CrewPerson | null;
  /** What the mark beside their name is for: a finger has no tip to read it in. */
  warnings: readonly string[];
  people: readonly CrewPerson[];
  saving: boolean;
  onClose: () => void;
  onSave: (person: CrewPerson) => void;
  onRemove: (id: string) => void;
}) {
  const [name, setName] = useState(person?.name ?? "");
  const [role, setRole] = useState(person?.role ?? "");
  const title = person ? t.crew.personEdit : t.crew.personNew;
  const kept = planText(name, 80);
  // Someone with a user in Omnie: their name is that user's, and they are on the list as long as they have one.
  const user = person?.user ?? null;
  const twin = kept && user === null ? namesake(people, { id: person?.id ?? "", name: kept, role: planText(role, 60) }) : undefined;
  return (
    <Dialog label={title} busy={saving} onClose={onClose}>
      <form
        className={FORM}
        onSubmit={(e) => {
          e.preventDefault();
          if (!kept) return;
          onSave({ ...person, id: person?.id ?? newId(), name: kept, role: planText(role, 60) });
        }}
      >
        <h2 className={DIALOG_TITLE}>{title}</h2>
        {warnings.map((text) => (
          <p key={text} className="crew-person-warning m-0 flex items-start gap-1.5 text-body text-warn">
            <Icon name="attention" size={15} className="mt-[2px]" />
            <span>{text}</span>
          </p>
        ))}
        <label className={LABEL}>
          <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.name}</span>
          <input
            className={FIELD}
            value={name}
            maxLength={80}
            autoFocus={user === null}
            readOnly={user !== null}
            aria-describedby={user === null ? undefined : "crew-from-user"}
            autoComplete="off"
            disabled={saving}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {user === null ? null : (
          <p id="crew-from-user" className="m-0 text-ink-3 text-note">
            {fill(t.crew.fromUser, { name })}
          </p>
        )}
        <label className={LABEL}>
          <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.role}</span>
          <input
            className={FIELD}
            value={role}
            autoFocus={user !== null}
            maxLength={60}
            placeholder={t.crew.rolePlaceholder}
            autoComplete="off"
            disabled={saving}
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        <div role="status">
          {twin ? (
            <p className="banner warning crew-twin m-0 text-body">
              {fill(twin.role ? t.crew.namesakeRole : t.crew.namesake, { name: twin.name, role: twin.role })}
            </p>
          ) : null}
        </div>
        {/* Removed at once, with what they were on: Fortryd under the page's head brings them back. */}
        <div className={BUTTONS}>
          <Button type="submit" disabled={!kept || saving}>
            {saving ? t.crew.saving : t.crew.save}
          </Button>
          <QuietButton size="default" disabled={saving} onClick={onClose}>
            {t.crew.cancel}
          </QuietButton>
          {person && user === null ? (
            <QuietButton size="default" className="crew-remove ml-auto" onClick={() => onRemove(person.id)} disabled={saving}>
              {t.crew.remove}
            </QuietButton>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}

function AssignDialog({
  t,
  lang,
  people,
  projects,
  plan,
  listed,
  editing,
  saving,
  onClose,
  onSave,
  onRemove,
  onOpenProject,
  error,
}: {
  t: DesktopUi;
  lang: Lang;
  people: readonly CrewPerson[];
  projects: readonly ProjectRow[];
  /** The plan it goes into: what else the person is on, and when they are away. */
  plan: CrewPlan;
  /** Whether the list has been read: until it has, no project is said to be gone from it. */
  listed: boolean;
  editing: Extract<Editing, { kind: "assign" }>;
  saving: boolean;
  /** Why the last save failed, said in the dialog, where the person is (the page behind it is inert). */
  error: string | null;
  onClose: () => void;
  onSave: (a: CrewAssignment) => void;
  onRemove: (id: string) => void;
  onOpenProject: (key: string) => void;
}) {
  const before = editing.assignment;
  const personField = useRef<HTMLSelectElement>(null);
  const [person, setPerson] = useState(editing.person ?? people[0]?.id ?? "");
  const [project, setProject] = useState(before?.project ?? editing.project ?? "");
  const [from, setFrom] = useState(editing.from);
  const [weeks, setWeeks] = useState(String(before?.weeks ?? editing.weeks ?? 1));
  const title = before ? t.crew.assignEdit : t.crew.assignNew;
  // The weeks it can start in: around the one it is planned from.
  const choices = useMemo(() => weeksFrom(addWeeks(editing.from, -CHOOSE_BEFORE), CHOOSE_WEEKS), [editing.from]);
  // If an unpaired e-conomic row and a Budgetark share a number, prefer the saved name, then the row with a Budgetark.
  const matching = projects.filter((p) => p.number === project);
  const row =
    (editing.projectKey && project === editing.project ? matching.find((p) => p.key === editing.projectKey) : undefined) ??
    (before && project === before.project ? matching.find((p) => p.name === before.projectName) : undefined) ??
    matching.find((p) => p.plan !== null) ??
    matching[0];
  const count = Number(weeks);
  const weeksFine = Number.isInteger(count) && count >= 1 && count <= MAX_WEEKS;
  const fine = person !== "" && project !== "" && weeksFine;
  // Åbn projekt leaves the dialog without saving: once something in it is changed, its name says so.
  const changed =
    before !== null && (person !== before.person || project !== before.project || from !== before.from || count !== before.weeks);
  // Tell the person before saving when this would put someone on two projects at once (even outside the twelve weeks
  // shown). Saving stays open: a double booking can be real and resolved on the plan.
  const overlaps = useMemo(
    () =>
      fine ? overlapsFor(plan.assignments, { id: before?.id ?? null, person, project: planText(project, 40), from, weeks: count }) : [],
    [fine, plan.assignments, before?.id, person, project, from, count],
  );
  const who = people.find((p) => p.id === person);
  const awayThen = fine ? awayDuring(plan, person, from, count) : [];
  // A plan of 52 weeks or more can cross the same ISO week number twice, so every overlap names its year.
  const withYear = count >= 52;
  const shownOverlaps = overlaps.length > 6 ? overlaps.slice(0, 5) : overlaps;
  const moreOverlaps = overlaps.length - shownOverlaps.length;
  // A project not in the list stays choosable, by the name it was planned under; said to be gone from the list only
  // once the list has been read.
  const missing = before && !projects.some((p) => p.number === before.project) ? before : null;
  const gone = listed ? missing : null;
  return (
    <Dialog label={title} busy={saving} initialFocus={personField} onClose={onClose}>
      <form
        className={FORM}
        onSubmit={(e) => {
          e.preventDefault();
          if (!fine) return;
          onSave({
            id: before?.id ?? newId(),
            person,
            project: planText(project, 40),
            projectName: planText(row?.name ?? (project === before?.project ? before.projectName : ""), 200),
            from,
            weeks: count,
          });
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className={DIALOG_TITLE}>{title}</h2>
          {before && row ? (
            <QuietButton disabled={saving} title={projectLabel(row.number, row.name)} onClick={() => onOpenProject(row.key)}>
              {changed ? t.crew.openProjectUnsaved : t.crew.openProject}
              <Icon name="forward" size={15} />
            </QuietButton>
          ) : null}
        </div>
        <label className={LABEL}>
          <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.person}</span>
          <select className={SELECT} ref={personField} value={person} disabled={saving} onChange={(e) => setPerson(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.role ? `${p.name} · ${p.role}` : p.name}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.project}</span>
          <select className={SELECT} value={project} disabled={saving} onChange={(e) => setProject(e.target.value)}>
            <option value="" disabled>
              {t.crew.chooseProject}
            </option>
            {missing ? (
              <option value={missing.project}>
                {gone
                  ? fill(t.crew.notInList, { project: projectLabel(missing.project, missing.projectName) })
                  : projectLabel(missing.project, missing.projectName)}
              </option>
            ) : null}
            {Object.values(openAndClosed(projects))
              .flat()
              .map((p) => (
                <option key={p.key} value={p.number}>
                  {projectLabel(p.number, p.name)}
                </option>
              ))}
          </select>
        </label>
        {projects.length === 0 && !missing ? <p className="m-0 text-ink-3">{t.crew.noProjects}</p> : null}
        <div className="grid grid-cols-[minmax(0,1fr)_7.5em] gap-[12px] max-[480px]:grid-cols-1">
          <label className={LABEL}>
            <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.fromWeek}</span>
            <select className={SELECT} value={from} disabled={saving} onChange={(e) => setFrom(e.target.value)}>
              {choices.map((w) => (
                <option key={w} value={w}>
                  {fill(t.crew.weekOption, { week: weekNumber(w), date: formatDate(lang, w) })}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL}>
            <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.weekCount}</span>
            <input
              className={FIELD}
              type="number"
              min={1}
              max={MAX_WEEKS}
              step={1}
              value={weeks}
              disabled={saving}
              onChange={(e) => setWeeks(e.target.value)}
              aria-invalid={!weeksFine}
              aria-describedby={weeksFine ? undefined : "crew-weeks-problem"}
            />
          </label>
        </div>
        {/* Gem waits for a whole number of weeks; it says why rather than only greying out (the QA run of 2026-12-18). */}
        {weeksFine ? null : (
          <p id="crew-weeks-problem" className="m-0 text-note text-bad">
            {fill(t.crew.weekCountProblem, { max: MAX_WEEKS })}
          </p>
        )}
        <div className="min-w-0">
          {error ? (
            <p className="banner critical" role="alert">
              {errorText(t, error)}
            </p>
          ) : null}
          <div role="status">
            {overlaps.length > 0 && who ? (
              <div className="banner warning crew-overlap m-0 mb-2 text-body">
                <div className="min-w-0 [overflow-wrap:anywhere] [&_p]:m-0">
                  {overlaps.length === 1 && overlaps[0] ? (
                    <p>
                      {fill(t.crew.overlapSingle, {
                        name: who.name,
                        project: projectLabel(overlaps[0].project, overlaps[0].projectName),
                        weeks: overlapWeeksText(t, overlaps[0], withYear),
                      })}
                    </p>
                  ) : (
                    <>
                      <p>{fill(t.crew.overlapMany, { name: who.name })}</p>
                      <ul className="m-0 mt-1 list-none pl-[18px]">
                        {shownOverlaps.map((o) => (
                          <li key={`${o.project}-${o.from}`}>
                            {fill(t.crew.overlapItem, {
                              project: projectLabel(o.project, o.projectName),
                              weeks: overlapWeeksText(t, o, withYear),
                            })}
                          </li>
                        ))}
                      </ul>
                      {moreOverlaps > 0 ? <p className="mt-[4px]!">{fill(t.crew.overlapMore, { count: moreOverlaps })}</p> : null}
                    </>
                  )}
                </div>
              </div>
            ) : null}
            {awayThen.length > 0 && who ? (
              <p className="banner warning crew-away-then m-0 mb-2 text-body">
                {fill(t.crew.away.during, { name: who.name, days: awayThen.map((a) => daysText(lang, a.from, a.to)).join(", ") })}
              </p>
            ) : null}
          </div>
          {/* Removed at once: Fortryd under the page's head brings it back. */}
          <div className={BUTTONS}>
            <Button type="submit" disabled={!fine || saving}>
              {saving ? t.crew.saving : t.crew.save}
            </Button>
            <QuietButton size="default" disabled={saving} onClick={onClose}>
              {t.crew.cancel}
            </QuietButton>
            {before ? (
              <QuietButton size="default" className="crew-remove ml-auto" disabled={saving} onClick={() => onRemove(before.id)}>
                {t.crew.removeAssignment}
              </QuietButton>
            ) : null}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

/** Days away: who, holiday or absent, and from which day to which. No field for why, and none is asked for. */
function AwayDialog({
  t,
  lang,
  plan,
  people,
  editing,
  error,
  saving,
  onClose,
  onSave,
  onRemove,
}: {
  t: DesktopUi;
  lang: Lang;
  plan: CrewPlan;
  people: readonly CrewPerson[];
  editing: Extract<Editing, { kind: "away" }>;
  error: string | null;
  saving: boolean;
  onClose: () => void;
  onSave: (a: CrewAway) => void;
  onRemove: (a: CrewAway) => void;
}) {
  const w = t.crew.away;
  const before = editing.away;
  const personField = useRef<HTMLSelectElement>(null);
  const [person, setPerson] = useState(editing.person ?? people[0]?.id ?? "");
  const [kind, setKind] = useState<CrewAway["kind"]>(before?.kind ?? "holiday");
  const [from, setFrom] = useState(before?.from ?? editing.from);
  const [to, setTo] = useState(before?.to ?? editing.from);
  const days = { id: before?.id ?? "", person, from, to };
  const whole = from !== "" && to !== "";
  const already = whole ? awayAlready(plan, days) : undefined;
  const problem = !whole
    ? null
    : to < from
      ? w.order
      : addDays(from, 365) < to
        ? w.long
        : already
          ? fill(w.already, {
              name: people.find((p) => p.id === person)?.name ?? "",
              days: daysText(lang, already.from, already.to),
            }).replace(/\.\.$/, ".")
          : null;
  // Said as the days are chosen, not only once saved, under the plan: saved all the same, as a holiday comes first.
  const planned = whole && problem === null ? plannedDuring(plan, person, from, to) : [];
  const title = before ? w.title : w.add;
  return (
    <Dialog label={title} busy={saving} initialFocus={personField} onClose={onClose}>
      <form
        className={FORM}
        onSubmit={(e) => {
          e.preventDefault();
          if (whole && problem === null && person !== "") onSave({ id: before?.id ?? newId(), person, kind, from, to });
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className={DIALOG_TITLE}>{title}</h2>
          <Segmented label={w.kind}>
            {(["holiday", "absent"] as const).map((k) => (
              <Segment key={k} pressed={kind === k} disabled={saving} onClick={() => setKind(k)}>
                {w.kinds[k]}
              </Segment>
            ))}
          </Segmented>
        </div>
        <label className={LABEL}>
          <span className={cn("crew-label", FIELD_LABEL)}>{t.crew.person}</span>
          <select className={SELECT} ref={personField} value={person} disabled={saving} onChange={(e) => setPerson(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.role ? `${p.name} · ${p.role}` : p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-[12px]">
          <label className={LABEL}>
            <span className={cn("crew-label", FIELD_LABEL)}>{w.from}</span>
            <input
              className={FIELD}
              type="date"
              required
              value={from}
              disabled={saving}
              onChange={(e) => {
                const day = e.target.value;
                // The last day follows the first one past it, so a single day is one choice.
                if (day !== "" && (to === "" || to < day || to === from)) setTo(day);
                setFrom(day);
              }}
            />
          </label>
          <label className={LABEL}>
            <span className={cn("crew-label", FIELD_LABEL)}>{w.to}</span>
            <input
              className={FIELD}
              type="date"
              required
              min={from}
              value={to}
              disabled={saving}
              onChange={(e) => setTo(e.target.value)}
              aria-invalid={problem !== null}
              aria-describedby="crew-away-note"
            />
          </label>
        </div>
        <p id="crew-away-note" className={cn("m-0 text-note", problem ? "text-bad" : "text-ink-3")} role="status">
          {problem ?? w.noReason}
        </p>
        <div className="min-w-0">
          {planned.length > 0 ? (
            <p className="banner warning crew-planned-then m-0 mb-2 text-body">
              {fill(w.plannedThen, { name: people.find((p) => p.id === person)?.name ?? "", projects: planned.join(", ") })}
            </p>
          ) : null}
          {error ? (
            <p className="banner critical" role="alert">
              {errorText(t, error)}
            </p>
          ) : null}
          <div className={BUTTONS}>
            <Button type="submit" disabled={!whole || problem !== null || person === "" || saving}>
              {saving ? t.crew.saving : t.crew.save}
            </Button>
            <QuietButton size="default" disabled={saving} onClick={onClose}>
              {t.crew.cancel}
            </QuietButton>
            {before ? (
              <QuietButton size="default" className="crew-remove ml-auto" disabled={saving} onClick={() => onRemove(before)}>
                {w.remove}
              </QuietButton>
            ) : null}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

/** Bemanding on a project's page: who is on it and when, from the plan, in the order they start.
 * Not shown while no one is on the crew, nor where the plan can't be read: Bemanding says why. */
export function ProjectCrew({
  t,
  lang,
  project,
  projectKey,
  projects,
  open,
  of,
  onNames,
}: {
  t: DesktopUi;
  lang: Lang;
  of: CrewOf;
  /** Told who is planned on it, by name, as the plan is read, for the project's own tile. */
  onNames?: (names: readonly string[]) => void;
  project: string;
  /** This page's row, so a plan made here is saved under its name even where two rows share a number. */
  projectKey: string;
  /** The list's projects, for the plan dialog. */
  projects: readonly ProjectRow[];
  open: () => void;
}) {
  const late = useLate(150);
  // Someone put on this project from its own page: the plan dialog, with the project chosen.
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  // Until the plan has been read (or couldn't be), after a moment, the panel's place says it is reading.
  const { store, plan, setPlan, done, error: unread } = useCrew(of, adding || saving);
  const [error, setError] = useState<string | null>(null);
  const people = useMemo(() => byName(plan?.people ?? []), [plan]);
  const listedProjects = useMemo(() => [...projects].sort((x, y) => x.number.localeCompare(y.number, "da", { numeric: true })), [projects]);
  const names = plan ? [...new Set(onProject(plan, project).map(({ person }) => person.name))].join("\n") : "";
  useEffect(() => onNames?.(names === "" ? [] : names.split("\n")), [names, onNames]);
  if (!done) return late ? <PanelLoading reading={t.app.reading} className="mt-4" /> : null;
  // Not read: Bemanding says why.
  if (!store || !plan || plan.people.length === 0 || (unread && !error)) return null;
  const on = onProject(plan, project);
  const thisWeek = mondayOf(new Date());
  const add = async (assignment: CrewAssignment) => {
    setSaving(true);
    try {
      setPlan(await store.save(withAssignment(plan, assignment), plan));
      setError(null);
      setAdding(false);
    } catch (e) {
      const why = errorCode(e);
      setError(why);
      if (why === "crew-changed" || why === "crew-changed-shared") void store.read().then(setPlan, () => undefined);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Panel className="crew-on mt-4 pb-4" aria-labelledby="crew-on">
      <PanelHead
        id="crew-on"
        title={t.crew.onProject}
        info={fill(t.crew.onProjectIs, { key: hint(4) })}
        kept={store.shared ? t.app.keptShared : t.app.keptHere}
        shared={store.shared}
        says={on.length > 0 ? [...new Set(on.map(({ person }) => person.name))].join(", ") : undefined}
        actions={
          <>
            {store.writes ? <QuietButton onClick={() => setAdding(true)}>{t.crew.planOnProject}</QuietButton> : null}
            <QuietButton onClick={open}>
              {t.crew.openCrew}
              <Icon name="forward" size={15} />
            </QuietButton>
          </>
        }
      />
      {error && !adding ? (
        <p className="banner critical mx-5 mt-[10px] mb-0" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
      {adding ? (
        <AssignDialog
          t={t}
          lang={lang}
          people={people}
          projects={listedProjects}
          plan={plan}
          error={error}
          listed
          editing={{ kind: "assign", assignment: null, person: null, from: thisWeek, project, projectKey }}
          saving={saving}
          onClose={() => {
            setAdding(false);
            setError(null);
          }}
          onSave={(a) => void add(a)}
          onRemove={() => {}}
          onOpenProject={() => {}}
        />
      ) : null}
      {on.length === 0 ? (
        <p className="m-0 mt-[10px] px-5 text-ink-2">{t.crew.onProjectNone}</p>
      ) : (
        // One grid down the list, a subgrid per line, as Til underskrift's: who, which weeks, and its dates. On a phone
        // the name has a line of its own, the weeks and dates under it, rather than a column a letter wide.
        <ul className="m-0 mt-[10px] grid max-w-[calc(860px+40px)] list-none grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-2 px-5 @max-[600px]/work:grid-cols-[minmax(0,1fr)_auto] @max-[600px]/work:gap-y-0">
          {on.map(({ person, assignment: a }) => (
            <li key={a.id} className="col-span-full grid grid-cols-subgrid items-baseline @max-[600px]/work:pb-2">
              <span className="[overflow-wrap:anywhere] @max-[600px]/work:col-span-full">
                {person.name}
                {person.role ? (
                  <>
                    {" "}
                    <span className="crew-role text-note text-ink-3">{person.role}</span>
                  </>
                ) : null}
              </span>
              <span className="whitespace-nowrap tabular-nums">
                {a.weeks === 1
                  ? fill(t.crew.onProjectLineOne, { from: weekNumber(a.from) })
                  : fill(t.crew.onProjectLine, { from: weekNumber(a.from), to: weekNumber(lastWeek(a)) })}
                {holds(a, thisWeek) ? (
                  <>
                    {" "}
                    <span className={CHIP}>{t.crew.onProjectNow}</span>
                  </>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-right text-ink-3 tabular-nums">
                {formatDateShort(lang, a.from)}–{formatDateShort(lang, lastDay(a))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
