import { DEFAULT_LANG, fill, firstDesktopUi, formatDateTime, hasFirstDesktopUi, type Lang, loadDesktopUi } from "@omnie/localization";
import { type ReactNode, Suspense, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ConsentNotice } from "./components/consent-notice.tsx";
import { DemoAs } from "./components/demo-as.tsx";
import { Fresh, type Freshness } from "./components/fresh.tsx";
import { LoadBoundary, LoadFailed } from "./components/load-boundary.tsx";
import { LINK, TrailWord } from "./components/page.tsx";
import { AboutWord } from "./components/panel.tsx";
import { type Place, Sidebar, type Theme } from "./components/shell/sidebar.tsx";
import { TabBar, TopBar } from "./components/shell/topbar.tsx";
import { useUpdater } from "./components/update.tsx";
import { errorText, withoutTryAgain } from "./components.tsx";
import { addressOf, atAddress } from "./lib/address.ts";
import { adjustPortfolio } from "./lib/adjust.ts";
import { type Asking, drawAsks } from "./lib/ask-first.ts";
import { changedBetween } from "./lib/changed.ts";
import { keepClearOfBar } from "./lib/clear-of-bar.ts";
import { canClose } from "./lib/closes.ts";
import { commitmentsTotal, moveState, orphanCommitments, withCommitments } from "./lib/commitments.ts";
import { useCompact } from "./lib/compact.ts";
import { useCostTypes } from "./lib/cost-types.ts";
import { DEMO_PEOPLE, type DemoPerson } from "./lib/demo-people.ts";
import { economicAway } from "./lib/economic-away.ts";
import { askOwnRole, type Guide, GuideContext } from "./lib/guide.ts";
import { heldRole, holds, OFFICE_ROLES } from "./lib/held.ts";
import { api, capabilities, errorCode, isRecordFile, onExternalChange, type Portfolio } from "./lib/ipc.ts";
import { useKept } from "./lib/kept.ts";
import { keyAction } from "./lib/keys.ts";
import { createLangChooser, hasStoredLang, rememberLang, startedWithoutStoredLang, storedLang } from "./lib/lang.ts";
import { openAtTop } from "./lib/open-at-top.ts";
import type { OwnBudget, withOwnProjects } from "./lib/own-projects.ts";
import type { PaletteRecord } from "./lib/palette.ts";
import { localToday } from "./lib/phases.ts";
import { MAC } from "./lib/platform.ts";
import { PRINTS, printPage, watchPrinting } from "./lib/print.ts";
import { type Shown, WHOLE } from "./lib/project-parts.ts";
import { AUDIT_READERS, type AuditEvent, actInDemo, CREW_PLAN_ROLES, mayWrite, recordsHere, TIMESHEET_READERS } from "./lib/records.ts";
import { recall, remember } from "./lib/remember.ts";
import { startPlace } from "./lib/start-place.ts";
import { sheetsToFix } from "./lib/to-fix.ts";
import { unconnected } from "./lib/unconnected.ts";
import { useBooked } from "./lib/use-booked.ts";
import { cn } from "./lib/utils.ts";
import { sameView, stateOf, viewIn } from "./lib/view-history.ts";
import type { PortalSession } from "./lib/web/portal.ts";
import { projectShown } from "./lib/which-project.ts";
import { useBudgetEdits } from "./views/budget-edit.tsx";
// Types only, gone from the built page: Budgetter's chunk loads when it is opened.
import type { BudgetsTarget } from "./views/budgets.tsx";
import { useCloses } from "./views/closes.tsx";
import { useCommitments } from "./views/commitments.tsx";
import {
  BudgetsView,
  CalculationsView,
  ChangeOrdersView,
  CrewView,
  crewNames,
  FitterApp,
  HistoryView,
  KeyFiguresView,
  NotForRole,
  OwnKept,
  PaymentPlansView,
  ProjectView,
  QuotesView,
  SettingsView,
  SourcesView,
  StadeView,
  SubcontractsView,
  showInCrew,
  TeamHoursView,
  TimelineView,
  TodayView,
  ToFixView,
  UnreadBanners,
  WorkbooksView,
  warm,
  warmWhenIdle,
} from "./views/lazy.ts";
import { Palette } from "./views/palette.tsx";
import type { PlansTarget } from "./views/payment-plans.tsx";
import { usePhases } from "./views/phase.tsx";
import { ProjectsView } from "./views/projects.tsx";
import type { Section } from "./views/settings.tsx";

// The places (ADR-0008 decision 9, amended): the list, the timeline, what to fix, the crew plan, the change orders, the
// calculations, the budgets and the payment plans (where the organization's records can be had), one project, the
// sources, and the settings.

/** The places a project's page is opened from, and goes back to. */
type ListPlace = "projects" | "timeline" | "keyFigures" | "toFix" | "crew" | "changeOrders" | "paymentPlans" | "sources";
type View =
  | { readonly kind: Exclude<Place, "settings"> }
  | { readonly kind: "settings"; readonly section?: Section | undefined }
  | { readonly kind: "project"; readonly key: string; readonly from: ListPlace; readonly part?: Shown };

const PLACE_KEY = "omnie.place";
/** The day Omnie was last opened, for the first opening of each to be on I dag (lib/start-place.ts). */
const DAY_KEY = "omnie.day";
/** ⌘1–⌘6, in the sidebar's order. Indstillinger is ⌘, instead, as a Mac app's settings are. */
// Bemanding edits the crew plan, which the web version can't keep yet: without `editing` it is not a place, and the
// places after it count one less.
const PLACES = (
  capabilities.editing
    ? ["projects", "timeline", "toFix", "crew", "changeOrders", "sources"]
    : ["projects", "timeline", "toFix", "changeOrders", "sources"]
) as readonly Place[];
// Kalkulationer, Budgetter and Betalingsplaner have no ⌘ number (they came after them; the numbers stay as people learned them), and are
// remembered only where they are offered (RECORDS), so the app never opens on a place it doesn't show.
const RECORDS = capabilities.demo || capabilities.browserStorage;
const REMEMBERED: readonly Place[] = [
  ...PLACES,
  "keyFigures",
  ...(RECORDS
    ? (["today", "workbooks", "quotes", "calculations", "budgets", "paymentPlans", "stade", "hours", "subcontracts", "history"] as const)
    : []),
  "settings",
];
/** The kinds of view a history entry may hold (lib/view-history.ts). */
const KINDS: ReadonlySet<string> = new Set<string>([...REMEMBERED, "project"]);
/** The place this opening starts at, and the day it is now remembered as opened on. */
function openAt(): Place {
  const today = localToday();
  let left: string | null = null;
  let day: string | null = null;
  try {
    left = localStorage.getItem(PLACE_KEY);
    day = localStorage.getItem(DAY_KEY);
  } catch {}
  remember(DAY_KEY, today);
  return startPlace({
    offered: RECORDS,
    demo: capabilities.demo,
    left: left === null ? null : recall(PLACE_KEY, REMEMBERED, "projects"),
    day,
    today,
  });
}
// The theme the person chose, and only that: written when they pick one, never just for opening the app. (Versions
// before the glass world wrote "omnie.theme" on every start, so a stored "dark" there was no choice; it is not read.)
// public/theme.js reads the same key to set the theme before the first paint.
const THEME_KEY = "omnie.theme.chosen";
/** --ground (index.css) for the bar over the installed app; public/theme.js has the dark one too. */
const GROUND: Readonly<Record<Theme, string>> = { light: "#f0f1f4", dark: "#0b0c0e" };

// Light by default, as the icon is; dark is the same glass at night, remembered once chosen.

function storedTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export interface Loaded {
  readonly data: Portfolio | null;
  readonly error: string | null;
  readonly loading: boolean;
  readonly reload: () => Promise<void>;
  /** Read again because the person asked: which projects changed (components/fresh.tsx). */
  readonly again: Freshness["again"];
}

// Opening the list is what reads e-conomic (ADR-0002): once on start, then when the person asks.
function usePortfolio(): Loaded & { readonly asked: number } {
  const [data, setData] = useState<Portfolio | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const shown = useRef<Portfolio | null>(null);
  const [asked, setAsked] = useState(0);
  const again = useCallback(async () => {
    setLoading(true);
    // Hent nyeste fetches what the office shares too (lib/kept.ts).
    if (shown.current) setAsked((n) => n + 1);
    try {
      const next = await api.portfolio();
      const was = shown.current;
      shown.current = next;
      setData(next);
      setError(null);
      // e-conomic gave nothing new to compare: that it doesn't answer is the answer.
      const answered = next.readProblem === null && !["held", "away"].includes(economicAway(next) ?? "");
      return !answered ? null : was ? changedBetween(was, next) : [];
    } catch (e) {
      setError(errorCode(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  const reload = useCallback(async () => void (await again()), [again]);
  useEffect(() => {
    void reload();
  }, [reload]);
  // The web build: another tab of this person changed a file, so the list is read again (ADR-0009 decision 3). A change to
  // budget edits, phases or the crew plan is for their own views, which read them again; the list is made of the Budgetarks.
  useEffect(() => onExternalChange((file) => (isRecordFile(file) ? undefined : void reload())), [reload]);
  return { data, error, loading, reload, again, asked };
}

/**
 * Gone to another place by a key, Gå til, or a button on the page, the keyboard starts on its heading, which is said; not
 * if the person is on a control outside the page (a place in the sidebar they pressed), which keeps it. A choice in Gå til
 * (`landing` counts them) always lands on the heading, though closing it gives the focus back to the button that opened it
 * (the audit of 2026-12-21, shell 4), the place chosen again included. It sits beside the view inside its Suspense
 * boundary, so its effect runs once the view (a lazy chunk, views/lazy.ts) is there to have a heading.
 */
function Landed({ shown, landing = 0 }: { shown: string | null; landing?: number }) {
  const seen = useRef(landing);
  useEffect(() => {
    const chosen = landing !== seen.current;
    seen.current = landing;
    if (shown === null || shown.startsWith("settings:")) return;
    const at = document.activeElement;
    const main = document.querySelector("main");
    // Nor off who the demo is seen as: its arrow keys go on to the next of them.
    if (!chosen && at && at !== document.body && (!main?.contains(at) || at.matches(".demo-as"))) return;
    document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [shown, landing]);
  return null;
}

/** Each place opens at its top (the review of 2026-12-22: Nøgletal opened 1,500 px down after a scroll on the page before).
 * Projekter keeps its own place when it is come back to (views/projects.tsx), and a section of Indstillinger brings itself
 * into sight. Beside the view inside its Suspense boundary, as `Landed` is, so it runs once the view is drawn. */
function OpenAtTop({ place, skip }: { place: string; skip: boolean }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new place is what it runs for.
  useLayoutEffect(() => (skip ? undefined : openAtTop()), [place]);
  return null;
}

/** Focus that falls to the page itself, because what had it went away (a list's row that opened its editor, Gå til
 * closing before the place it chose was drawn, an editor closing), goes to the main heading as soon as there is a new
 * one: a keyboard or screen-reader user goes on from the top of what is now shown, not from the start of the document.
 * Only for a new heading, or one that says something new, so a figure that changes doesn't take the focus. */
function KeepFocus() {
  useEffect(() => {
    let seen: { readonly at: Element | null; readonly text: string } = { at: null, text: "" };
    const look = () => {
      const heading = document.querySelector<HTMLElement>("main h1");
      const now = { at: heading, text: heading?.textContent ?? "" };
      const changed = now.at !== seen.at || now.text !== seen.text;
      seen = now;
      if (!changed || !heading) return;
      const at = document.activeElement;
      if (at && at !== document.body) return;
      heading.focus({ preventScroll: true });
    };
    seen = { at: document.querySelector("main h1"), text: document.querySelector("main h1")?.textContent ?? "" };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, []);
  return null;
}

/** The view area while a view's chunk loads (a place is changed in a transition, so this shows only where there is no view
 * to keep, the first time the app opens on a lazy place): a box as tall as the page, so nothing around it moves (CLS),
 * and the shell stays as it is. It says so to a screen reader. */
function Loading({ text }: { text: string }) {
  return (
    <div className="view-loading min-h-[70vh]" role="status">
      <span className="sr-only">{text}</span>
    </div>
  );
}

/** Read once, as the app starts: a second render must not find the day already opened. */
/** A project an address names, until the projects are read and it is known by its key. */
const BY_NUMBER = "number:";
/** What the address asks for, where it is a place Omnie shows here. */
function viewAsked(): View | null {
  const at = atAddress(location.hash);
  if (!at) return null;
  if (at.project !== null)
    return { kind: "project", key: `${BY_NUMBER}${at.project}`, from: "projects", ...(at.part ? { part: at.part } : {}) };
  return REMEMBERED.includes(at.place) ? { kind: at.place } : null;
}
const asked = viewAsked();
const opening = openAt();
const MENU_KEY = "omnie.menu";
/** How long the projects wait for what changes their figures, at most. */
const WAIT_MS = 700;
const WAIT_ECONOMIC_MS = 250;
function menuFolded(): boolean {
  let left: string | null = null;
  try {
    left = localStorage.getItem(MENU_KEY);
  } catch {}
  return left !== "open";
}

export function App() {
  useEffect(keepClearOfBar, []);
  // The stored language, which main.tsx has loaded before the first render; Danish, which the app carries, if it couldn't be.
  const [lang, setLang] = useState<Lang>(() => {
    const stored = storedLang();
    return hasFirstDesktopUi(stored) ? stored : DEFAULT_LANG;
  });
  // A language is chosen once its catalogue is here (English is loaded on demand), so the interface changes in one render,
  // with no reload; two choices in a row end on the later one. A catalogue that can't load leaves the language as it is.
  // A catalogue that can't load leaves the language as it is, with a message (LoadFailed) and a button to reload.
  const [langFailed, setLangFailed] = useState(startedWithoutStoredLang);
  const chooseLang = useMemo(
    () =>
      createLangChooser(
        loadDesktopUi,
        (next) => {
          setLang(next);
          setLangFailed(false);
          rememberLang(next);
        },
        () => setLangFailed(true),
      ),
    [],
  );
  const [theme, setTheme] = useState<Theme>(storedTheme);
  // The first time each day it opens on I dag, later where it was left: the place, never a project (whose number isn't kept).
  const [view, setViewNow] = useState<View>(() => asked ?? { kind: opening });
  /** The number of a project an address asked for and there is none of; "" for an address of nothing here. */
  const [missing, setMissing] = useState<string | null>(() =>
    asked === null && /^#\/./.test(location.hash) && !atAddress(location.hash) ? "" : null,
  );
  // Whether the person has gone anywhere themselves yet.
  const moved = useRef(asked !== null && asked.kind !== "today");
  // The projects' numbers, for their addresses.
  const numbers = useRef<ReadonlyMap<string, string>>(new Map());
  const addressAt = useCallback(
    (v: View): string =>
      v.kind === "project"
        ? addressOf(
            "projects",
            v.key.startsWith(BY_NUMBER) ? v.key.slice(BY_NUMBER.length) : (numbers.current.get(v.key) ?? null),
            v.part ?? null,
          )
        : addressOf(v.kind),
    [],
  );
  /** The same, or as it stands where it names a record there: its own page says it (lib/record-history.ts). */
  const addressHere = useCallback(
    (v: View): string => {
      const at = atAddress(location.hash);
      return at?.record !== undefined && at.place === v.kind ? location.hash : addressAt(v);
    },
    [addressAt],
  );
  // A place is changed in a transition: the view before stays until the next one (a lazy chunk, views/lazy.ts) is ready,
  // so opening one for the first time shows no empty box.
  // Each place gone to is an entry in the window's history (lib/view-history.ts), with its own address (lib/address.ts), so Back returns to the place before; one
  // left by itself (a project gone from a read) replaces its entry instead.
  const setView = useCallback(
    (next: View, replace = false, atOnce = false) => {
      moved.current = true;
      // Said until the person goes elsewhere.
      if (!replace) setMissing(null);
      if (replace) history.replaceState(stateOf(next), "", addressAt(next));
      else if (!sameView(viewIn(history.state), next)) history.pushState(stateOf(next), "", addressAt(next));
      if (atOnce) setViewNow(next);
      else startTransition(() => setViewNow(next));
    },
    [addressAt],
  );
  // The first entry holds the place it opened at; Back and Forward show the place their entry holds. Only kinds the app
  // has are taken: a project that has gone since leaves for its list, as below.
  const opened = useRef(view);
  useEffect(() => {
    history.replaceState(stateOf(opened.current), "", addressHere(opened.current));
    const onPop = (e: PopStateEvent) => {
      const back = viewIn(e.state);
      // An address typed, or a link to one pressed, is an entry the app didn't write.
      const next = back && KINDS.has(back.kind) ? (back as View) : viewAsked();
      setMissing(next ? null : "");
      if (!next) return;
      if (!back) {
        moved.current = true;
        history.replaceState(stateOf(next), "", addressHere(next));
      }
      startTransition(() => setViewNow(next));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [addressHere]);
  // "Gå til", open or not: ⌘K (Ctrl K off a Mac) opens it, and closes it again.
  const [going, setGoing] = useState(false);
  // A question asked before something is done (lib/ask-first.ts).
  const [asking, setAsking] = useState<Asking | null>(null);
  useEffect(() => drawAsks(setAsking), []);
  // How many choices Gå til has made: each lands on the page's heading (Landed).
  const [landing, setLanding] = useState(0);
  // The app's keys (lib/keys.ts): ⌘K Gå til, ⌘1–⌘6 the places, ⌘, Indstillinger, ⌘F the list's search, or Gå til
  // where there is none.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const action = keyAction(e, MAC, PLACES.length);
      if (!action || (action.kind === "print" && !PRINTS)) return;
      e.preventDefault();
      if (action.kind === "goto") {
        setGoing((g) => !g);
      } else if (action.kind === "place") {
        const to = PLACES[action.index];
        setGoing(false);
        if (to) setView({ kind: to });
      } else if (action.kind === "settings") {
        setGoing(false);
        setView({ kind: "settings" });
      } else if (action.kind === "print") {
        void printPage();
      } else {
        const search = document.querySelector<HTMLInputElement>('.view-actions input[type="search"], .find-words');
        // A view hidden while the next one loads has a search no one can see: Gå til opens instead.
        if (!(search?.checkVisibility?.() ?? !!search?.offsetParent)) {
          setGoing(true);
          return;
        }
        const find = () => {
          search.focus();
          search.select();
        };
        // From Gå til, the dialog closes first: the page behind it takes no focus while it is open.
        if (document.querySelector<HTMLDialogElement>("dialog.palette")?.open) {
          setGoing(false);
          setTimeout(find);
        } else {
          find();
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [setView]);
  useEffect(() => watchPrinting(), []);
  const read = usePortfolio();
  const listRead = read.data !== null || read.error !== null;
  useEffect(() => warmWhenIdle(listRead), [listRead]);
  // On the portal (the web build), who is signed in: Brugere is offered to an administrator of the organization, and Projekter
  // shows Kom i gang from it. The portal's client is loaded only here, after the first screen, and the portal checks the role
  // again on every request.
  const [portalSession, setPortalSession] = useState<PortalSession | null>(null);
  // Whether the portal has said who is signed in (or that no one is): until then Kalkulationer reads, rather than say it
  // has nothing.
  const [portalAsked, setPortalAsked] = useState(!capabilities.browserStorage);
  // Why it couldn't be asked, though the page is the portal's: what the office shares isn't known then, never empty.
  const [portalUnsure, setPortalUnsure] = useState<string | null>(null);
  const portalOperator = portalSession?.operator === true;
  // The demo is seen as one of its people, each in their role (lib/demo-people.ts): it opens as management, who may do all the
  // office does. What one of them saves is there for the next, as in an office.
  const [demoAs, setDemoAs] = useState<DemoPerson>(DEMO_PEOPLE[0]);
  const portalAdmin = (capabilities.demo ? demoAs.role : portalSession?.role) === "organization-admin";
  const recordsRole = capabilities.demo ? demoAs.role : portalSession && heldRole(portalSession);
  /** Whose role reads what the office keeps: everyone's but an integration administrator's, and a fitter their own. */
  const reads = recordsRole !== null && recordsRole !== "integration-admin";
  // Where the office's commitments, phases and closes are kept: the organization's store, or this computer (lib/kept.ts).
  const { kept, round } = useKept({
    known: portalAsked,
    problem: portalUnsure,
    office: reads && recordsRole !== "fitter",
    orgId: portalSession?.orgId ?? null,
    role: recordsRole,
    asked: read.asked,
  });
  // Budget edits made in Omnie (budget_edits.rs), applied to the portfolio every place shows (lib/adjust.ts): its lines,
  // totals, forecasts, Penge pr. uge and exports all use them. The whole office's, or this computer's own (lib/kept.ts). The AI and
  // MCP read the Budgetarks' own figures in Rust.
  const editing = useBudgetEdits(kept, round);
  // The projects' open commitments (commitments.rs), put on their rows, so every forecast counts them: Hvor ender vi?, the
  // list's expected loss and Penge pr. uge (lib/commitments.ts). Kept on this computer and never sent anywhere.
  const committing = useCommitments(kept, round);
  // The monthly closes (closes.rs): the list and a project's page set each project against the last one. Kept on this computer
  // and never sent anywhere.
  const closing = useCloses(kept, round);
  // The budgets approved in Omnie for projects no Budgetark counts for (lib/own-projects.ts), read once it is known whose they
  // are, and the projects the office is done with the Budgetark of.
  const [own, setOwn] = useState<{
    readonly budgets: readonly OwnBudget[];
    readonly done: readonly string[];
    readonly put: typeof withOwnProjects;
  } | null>(null);
  const [sourceSet, setSourceSet] = useState(0);
  /** They have been read, or can't be. */
  const [ownAsked, setOwnAsked] = useState(false);
  const counted = useMemo(
    () =>
      read.data
        ? withCommitments(
            unconnected(adjustPortfolio(own ? own.put(read.data, own.budgets, own.done) : read.data, editing.edits)),
            committing.projects,
            committing.unknown,
          )
        : null,
    [read.data, own, editing.edits, committing.projects, committing.unknown],
  );
  // Where a Budgetark and e-conomic don't agree on what is spent, e-conomic's figure shows, on the lines too (the owner's
  // decision of 2026-12-26; lib/booked.ts), on the lines the office has put its cost types on.
  const costTypes = useCostTypes(kept);
  const { data: adjusted, reading: booking } = useBooked(read.data, counted, costTypes.placing);
  // Commitments kept under a project the list doesn't have now (its Budgetark gone, renamed or not read): said, never let go of
  // silently, with the way to Indstillinger, where they are listed and can be removed.
  const orphans = useMemo(() => {
    // Only those certainly on no project now: a Budgetark that can't be read this time may be the project (the second review of #47).
    const keys = orphanCommitments(committing.projects, read.data).filter((o) => o.certain);
    const all = keys.flatMap((o) => committing.projects[o.key] ?? []);
    return { count: all.length, total: commitmentsTotal(all) };
  }, [committing.projects, read.data]);
  // Commitments kept under a project's earlier number ("036" where its sheet now says "36"), not yet moved to it: its forecast,
  // on the list, in Penge pr. uge and on its page, doesn't count them, which is said wherever the person is, with the way to the
  // project (the fourth review of #47).
  const renumbered = useMemo(
    () =>
      orphanCommitments(committing.projects, read.data).flatMap((o) =>
        o.why === "renumbered" && o.now !== undefined && moveState(committing.projects, o.key, `plan:${o.now}`) === "none"
          ? [{ ...o, to: `plan:${o.now}`, now: o.now }]
          : [],
      ),
    [committing.projects, read.data],
  );
  const ownRead = (!capabilities.demo && !portalAsked) || (reads && recordsRole !== "fitter");
  // No projects from the sheets and e-conomic isn't none while Omnie's own are still being read: nothing is said until they are.
  const ownToCome = read.data !== null && read.data.projects.length === 0 && own === null && !ownAsked && ownRead;
  // What changes the figures once the projects are read: budget edits, open commitments, Omnie's own budgets, and what e-conomic
  // has booked. Without them a forecast stood wrong for a moment and moved the page as it was put right. The first time they are
  // waited for, never long, and e-conomic, which may be slow, less.
  const [settled, setSettled] = useState(false);
  const listed = read.data !== null;
  const keptRead =
    (editing.ready || editing.problem !== null) && (committing.ready || committing.problem !== null) && (ownAsked || !ownRead);
  useEffect(() => {
    if (!listed || settled) return;
    if (keptRead && !booking) return setSettled(true);
    const over = setTimeout(() => setSettled(true), keptRead ? WAIT_ECONOMIC_MS : WAIT_MS);
    return () => clearTimeout(over);
  }, [listed, settled, keptRead, booking]);
  const toCome = ownToCome || (listed && !settled && !(keptRead && !booking));
  const loaded: Loaded = useMemo(
    () => ({
      data: toCome ? null : adjusted,
      error: read.error,
      loading: read.loading || toCome,
      reload: read.reload,
      again: read.again,
    }),
    [adjusted, toCome, read.error, read.loading, read.reload, read.again],
  );
  const fresh: Freshness = useMemo(
    () => ({ loading: loaded.loading || booking, retrievedAt: loaded.data?.retrievedAt ?? null, again: loaded.again }),
    [loaded, booking],
  );
  // The projects' phases (phases.rs): kept on this computer only and shown by the webview alone, never sent anywhere.
  const phasing = usePhases(kept, round);
  // Updates: a quiet check at launch, at most once a day (components/update.tsx).
  const updater = useUpdater();
  const t = firstDesktopUi(lang);

  useEffect(() => {
    document.documentElement.lang = lang;
    if (!hasStoredLang()) rememberLang(lang);
  }, [lang]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", GROUND[theme]);
  }, [theme]);
  const chooseTheme = useCallback((next: Theme) => {
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {}
  }, []);

  // The view before this one: the list, come back to from a project opened from it, opens where it was scrolled to.
  const before = useRef<View>(view);
  const returning = before.current.kind === "project" && before.current.from === "projects" && view.kind === "projects";
  useEffect(() => {
    before.current = view;
  }, [view]);
  numbers.current = useMemo(() => new Map(loaded.data?.projects.map((p) => [p.key, p.number])), [loaded.data]);
  // The number each name has had, also one the list no longer uses.
  const had = useRef(new Map<string, string>());
  for (const p of loaded.data?.projects ?? []) had.current.set(p.key, p.number);
  const project =
    view.kind === "project" && loaded.data
      ? view.key.startsWith(BY_NUMBER)
        ? loaded.data.projects.find((p) => `${BY_NUMBER}${p.number}` === view.key)
        : projectShown(loaded.data.projects, view.key, had.current.get(view.key))
      : undefined;
  // A project gone from a new read leaves its page for the place it was opened from, so it can't reopen by itself
  // when a later read brings it back.
  useEffect(() => {
    if (view.kind !== "project" || !loaded.data) return;
    if (!project) {
      // An address of a project there is none of: said, never shown the list as if it were what was asked for.
      if (view.key.startsWith(BY_NUMBER)) setMissing(view.key.slice(BY_NUMBER.length));
      setView({ kind: view.from }, true);
    }
    // Found by its number: known by its key from here on, as one opened in the app is, or by its new one.
    else if (project.key !== view.key) setView({ ...view, key: project.key }, true);
  }, [view, loaded.data, project, setView]);
  // One that comes while it is being said that there is none, as its budget is approved by a colleague or its Budgetark is read, is opened.
  const arrived = missing ? loaded.data?.projects.find((p) => p.number === missing) : undefined;
  useEffect(() => {
    if (arrived && view.kind === "projects") setView({ kind: "project", key: arrived.key, from: "projects" });
  }, [arrived, view.kind, setView]);
  // The place in the sidebar that is current: a project's page belongs to the place it was opened from.
  const place: Place = view.kind === "project" ? view.from : view.kind;
  // A list place, for a project opened from Gå til over a place that isn't one.
  const listPlace: ListPlace =
    place === "today" ||
    place === "history" ||
    place === "settings" ||
    place === "workbooks" ||
    place === "quotes" ||
    place === "calculations" ||
    place === "budgets" ||
    place === "stade" ||
    place === "hours" ||
    place === "subcontracts"
      ? "projects"
      : place;
  useEffect(() => {
    remember(PLACE_KEY, place);
  }, [place]);

  // A narrow window (lib/compact.ts): the places are a sheet behind the bar's menu button (components/shell/topbar.tsx). It closes when a place or a
  // project is opened, on Escape (the focus back on the menu button), on a press beside it, and when the window widens.
  const compact = useCompact();
  const [drawer, setDrawer] = useState(false);
  // The menu folded to a rail of icons, unless the person has unfolded it: the page has the room, and nothing to read there.
  const [folded, setFolded] = useState(menuFolded);
  const fold = () => {
    setFolded(!folded);
    remember(MENU_KEY, folded ? "open" : "folded");
  };
  // Kalkulationer: the demo's invented records, or the organization's on the portal for anyone signed in whose role reads
  // them (not an integration administrator). The portal decides again on every request.
  const calculations = reads;
  // Read again where the place is left that a budget is approved in, so the project is there as the next one opens.
  const budgetedIn = view.kind === "budgets" || view.kind === "calculations" || view.kind === "paymentPlans";
  const recordsOf = capabilities.demo ? null : (portalSession?.orgId ?? null);
  // I dag is what waits on a person to do: an auditor or an administrator with no office role would only find it empty.
  const tasks = calculations && (recordsRole === null || holds(recordsRole, OFFICE_ROLES));
  const office = calculations && recordsRole !== "fitter" && (capabilities.demo || portalAsked);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` and `sourceSet` move on when the office's are to be read again.
  useEffect(() => {
    const listed = read.data?.projects;
    if (!office || (budgetedIn && ownAsked) || !listed) return;
    let gone = false;
    void (async () => {
      const records = await recordsHere(recordsOf);
      const { readOwnBudgets, withOwnProjects: put } = await import("./lib/own-budgets.ts");
      // Not to be read this time, either of them: the list keeps what it had.
      const done = (await kept?.doneWith?.read()) ?? [];
      const budgets = records && (await readOwnBudgets(records, listed, done));
      if (gone || !budgets) return;
      const same = (had: typeof own) => JSON.stringify([had?.budgets ?? [], had?.done ?? []]) === JSON.stringify([budgets, done]);
      setOwn((had) => (same(had) ? had : { budgets, done, put }));
      // Nor where its code can't be loaded (the page left while it was, a connection lost).
    })()
      .catch(() => {})
      .finally(() => {
        if (!gone) setOwnAsked(true);
      });
    return () => {
      gone = true;
    };
  }, [office, budgetedIn && ownAsked, recordsOf, read.data, kept, round, sourceSet]);
  // How many things wait on I dag, once it has been read: beside it in the menu.
  const [waits, setWaits] = useState<number | null>(null);
  // Opened on I dag by itself, where it turns out there is none (no records for this person, or no projects yet and nothing
  // waiting, where Kom i gang is what is needed): Projekter instead. A first quote can wait for its approval before there is
  // any project.
  useEffect(() => {
    if (moved.current || view.kind !== "today") return;
    const none = (portalAsked || capabilities.demo) && !tasks;
    if (none || (loaded.data?.projects.length === 0 && waits === 0)) setView({ kind: "projects" }, true);
  }, [view, portalAsked, tasks, loaded.data, waits, setView]);
  // Timer (module 7), for who in the office reads everyone's hours.
  const hours = calculations && holds(recordsRole, TIMESHEET_READERS);
  // Bemanding, but for a role the portal is known to refuse the crew plan (an administrator with no office role, an auditor).
  const crew = recordsRole === null || holds(recordsRole, CREW_PLAN_ROLES.read);
  // Historik, for who reads what has been done to the records.
  const trail = calculations && holds(recordsRole, AUDIT_READERS);
  /** A place come to that the person's role doesn't read: said, and nothing asked of the portal. */
  const refused = (at: Place): boolean => {
    if (recordsRole === null) return false;
    if (at === "crew") return !crew;
    if (at === "hours") return !hours;
    if (at === "history") return !trail;
    if (at === "today") return !tasks;
    return !calculations && ["workbooks", "quotes", "calculations", "budgets", "paymentPlans", "stade", "subcontracts"].includes(at);
  };
  /** The person signed in, and what they are here: "Administrator + Ledelse" for who holds both. */
  const me = useMemo(() => {
    const who = capabilities.demo ? demoAs : portalSession && { name: portalSession.userName, role: heldRole(portalSession) };
    const roles: Readonly<Record<string, string>> = t.portal.roles;
    return who && who.name !== ""
      ? {
          name: who.name,
          role: who.role
            .split("+")
            .map((r) => roles[r] ?? r)
            .join(" + "),
        }
      : null;
  }, [demoAs, portalSession, t]);
  // The person's other organizations, to switch to from the menu.
  const otherOrganizations = portalSession ? portalSession.organizations.filter((o) => o.id !== portalSession.orgId) : [];
  useEffect(() => {
    if (!capabilities.browserStorage) return;
    let alive = true;
    void import("./lib/web/portal.ts")
      .then(async (portal) => {
        const s = await portal.portalSession();
        if (alive) setPortalSession(s);
        if (alive) setPortalUnsure(s ? null : portal.sessionProblem());
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setPortalAsked(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  // Signed out with something to save, they sign in where they are (lib/sign-in-again.ts): ready while there is a session, once
  // the first page stands.
  useEffect(() => {
    if (!portalSession) return;
    const { userId, orgId } = portalSession;
    let stop: (() => void) | null = () => {};
    const timer = setTimeout(() => {
      void Promise.all([import("./lib/sign-in-again.ts"), loadDesktopUi(lang)]).then(
        ([again, ui]) => {
          if (stop) stop = again.signsInAs({ userId, orgId, words: ui.signedOut });
        },
        () => undefined,
      );
    }, 2500);
    return () => {
      clearTimeout(timer);
      stop?.();
      stop = null;
    };
  }, [portalSession, lang]);
  const menuButton = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new view is what closes it.
  useEffect(() => setDrawer(false), [view, compact]);
  useEffect(() => {
    if (!drawer) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setDrawer(false);
      menuButton.current?.focus();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [drawer]);
  // What the heading focus below is keyed on: the place, or the settings' section.
  const shown = view.kind === "project" ? null : view.kind === "settings" && view.section ? `settings:${view.section}` : view.kind;
  // Not having connected e-conomic is no fault to say over every page: Kom i gang, Datakilder and the foot of the menu say it.
  const noEconomic = loaded.data?.liveProblem === "not-connected";
  const away = economicAway(loaded.data);
  const problem = noEconomic
    ? null
    : loaded.data?.liveProblem
      ? (t.liveProblem[loaded.data.liveProblem] ?? t.sources.economicNotRead)
      : loaded.data?.readProblem
        ? (t.readProblem[loaded.data.readProblem] ?? t.sources.economicNotRead)
        : away
          ? fill(t.readProblem[away], { when: loaded.data?.retrievedAt ? formatDateTime(lang, loaded.data.retrievedAt) : "" })
          : null;
  // How many Budgetarks have something to fix, beside Til rettelse.
  const toFix = useMemo(() => sheetsToFix(t, lang, loaded.data?.projects ?? []).length, [t, lang, loaded.data]);
  /** A firm with projects and no Budgetark has none to fix: no place for it in the menu (Gå til still finds it). */
  const noSheets = (loaded.data?.projects.length ?? 0) > 0 && !loaded.data?.projects.some((p) => p.plan !== null);

  const go = (to: Place, section?: Section) => setView(to === "settings" ? { kind: "settings", section } : { kind: to });
  // Budgetter's chunk told what to open, then opened: the list where it can't be loaded, which its own load boundary then
  // says. From the project's page and Tillæg.
  const toBudgets = (target: BudgetsTarget | null) =>
    void import("./views/budgets.tsx")
      .then((m) => m.showInBudgets(target))
      .catch(() => {})
      .finally(() => go("budgets"));
  // And Betalingsplaner's, from the project's page.
  const toPaymentPlans = (target: PlansTarget | null) =>
    void import("./views/payment-plans.tsx")
      .then((m) => m.showInPaymentPlans(target))
      .catch(() => {})
      .finally(() => go("paymentPlans"));
  // A change order begun, from Gå til or from its project's page.
  const toNewChangeOrder = (project: string | null) =>
    void import("./views/change-order-records.tsx")
      .then((m) => m.beginChangeOrder(project))
      .catch(() => {})
      .finally(() => {
        setRecordAsked((n) => n + 1);
        go("changeOrders");
      });
  // And Stade's, from the project's page: the project's stade, made where it has none.
  const toStade = (project: string) =>
    void import("./views/stade.tsx")
      .then((m) => m.showInStade(project))
      .catch(() => {})
      .finally(() => go("stade"));
  // And Underentreprenører's, from the project's page: the place shown for the project, a new subcontract's form open
  // on it where asked.
  const toSubcontracts = (project: string | null, add = false) =>
    void import("./views/subcontracts.tsx")
      .then((m) => m.showInSubcontracts(project, add))
      .catch(() => {})
      .finally(() => go("subcontracts"));
  // And Kalkulationer's, from Tilbud: a quote's calculation, or a new one.
  const toCalculation = (which: string | "new", back: (() => void) | null = () => go("quotes"), to?: string) =>
    void import("./views/calculations.tsx")
      .then((m) => m.showInCalculations(which, back, to))
      .catch(() => {})
      .finally(() => {
        // From Gå til over Kalkulationer itself: shown afresh, so it opens what was asked for.
        setCalculationsAsked((n) => n + 1);
        go("calculations");
      });
  const [calculationsAsked, setCalculationsAsked] = useState(0);
  // The same for a subcontractor, an invoice of theirs, and a person.
  const [recordAsked, setRecordAsked] = useState(0);
  // What Gå til finds by name besides the projects: from the lists alone, no record is opened for it. A kind the person's
  // role doesn't see is left out.
  const readRecords = async (): Promise<PaletteRecord[]> => {
    const records = await recordsHere(recordsOf);
    if (!records) return [];
    // The calculations with their offers' numbers; without them where there are more than that read takes.
    const calculationsOf = async () => {
      const got = await records.quotes();
      if (!got.ok || got.value.cut)
        return { listed: await records.list("calculation"), offers: new Map<string, string | null>(), customers: [] };
      const { quotes, names } = got.value;
      return {
        listed: { ok: true as const, value: { records: quotes.map((q) => q.head), names } },
        offers: new Map(quotes.map((q) => [q.head.id, q.number])),
        customers: quotes.flatMap((q): PaletteRecord[] =>
          q.customer
            ? [{ kind: "customer", id: q.head.id, number: q.head.project ?? "", name: q.customer, of: q.head.title, offer: q.number }]
            : [],
        ),
      };
    };
    const [{ listed: calculations, offers, customers }, firms, invoices, crew] = await Promise.all([
      calculationsOf(),
      records.list("subcontract"),
      records.list("subcontract-invoice"),
      crewNames(records, recordsRole),
    ]);
    const of = (kind: PaletteRecord["kind"], got: Awaited<ReturnType<typeof records.list>>): PaletteRecord[] =>
      got.ok
        ? got.value.records.map(({ id, project, title }) => {
            const number = project ?? "";
            // A subcontract is titled by its project and its firm: the firm is what it is called here.
            return { kind, id, number, name: kind === "firm" && title.startsWith(`${number} `) ? title.slice(number.length + 1) : title };
          })
        : [];
    return [
      ...of("calculation", calculations).map((r) => ({ ...r, offer: offers.get(r.id) ?? null })),
      ...customers,
      ...of("firm", firms),
      ...of("invoice", invoices),
      ...crew.map(({ id, name }): PaletteRecord => ({ kind: "person", id, number: "", name })),
    ];
  };
  const toRecord = ({ kind, id }: PaletteRecord) => {
    if (kind === "calculation" || kind === "customer") return toCalculation(id, null);
    const asked = kind === "person" ? showInCrew(id) : import("./views/subcontracts.tsx").then((m) => m.showFirmInSubcontracts(kind, id));
    void asked
      .catch(() => {})
      .finally(() => {
        setRecordAsked((n) => n + 1);
        go(kind === "person" ? "crew" : "subcontracts");
      });
  };
  /** Where a line of Historik leads: the record where it has a page, or the project it is of; null where neither is here. */
  const wayTo = ({ kind, id, project }: AuditEvent): (() => void) | null => {
    if (kind === "calculation") return () => toCalculation(id, () => go("history"), t.app.history);
    if (kind === "quote") return () => go("quotes");
    if (kind === "budget") return () => toBudgets({ kind: "budget", id });
    if (kind === "payment-plan") return () => toPaymentPlans({ kind: "plan", id });
    if (kind === "stade" && project) return () => toStade(project);
    if (kind === "subcontract" || kind === "subcontract-invoice")
      return () => toRecord({ kind: kind === "subcontract" ? "firm" : "invoice", id, number: project ?? "", name: "" });
    if (kind === "timesheet" || kind === "hours-approval" || kind === "rates") return hours ? () => go("hours") : null;
    if (kind === "settings") return () => go("settings");
    const row = project === null ? undefined : loaded.data?.projects.find((x) => x.number === project);
    return row ? () => setView({ kind: "project", key: row.key, from: "projects", ...(kind === "crew" ? { part: "crew" } : {}) }) : null;
  };
  // Away from I dag, what waits there is counted once Omnie is idle, and again as a colleague writes (its own read hears of
  // it) or the person goes on to another place: the menu says it from the start, and stays right while they work elsewhere.
  // Its code is had first, so a lost connection is only a count that isn't there.
  const counts = office && tasks && place !== "today" && loaded.data !== null;
  const [counting, setCounting] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: counted again for each place gone to.
  useEffect(() => {
    setCounting(false);
    if (!counts) return;
    const later = setTimeout(() => {
      void import("./views/today.tsx").then(
        () => setCounting(true),
        () => {},
      );
    }, 1500);
    return () => clearTimeout(later);
  }, [counts, place]);
  const todayWays = {
    toPaymentPlans,
    toBudgets,
    toStade,
    toSubcontracts,
    toHours: hours
      ? (day: string) =>
          void import("./views/team-hours.tsx")
            .then((m) => m.showInHours(day))
            .catch(() => {})
            .finally(() => go("hours"))
      : null,
    toQuote: (calculation: string) => toCalculation(calculation, () => go("today"), t.app.today),
    toQuotes: calculations ? () => go("quotes") : null,
    addressOf,
  };
  const todayView = (countOnly: boolean) => (
    <TodayView
      t={t}
      lang={lang}
      loaded={loaded}
      orgId={recordsOf}
      waiting={!capabilities.demo && !portalAsked}
      role={recordsRole}
      ways={todayWays}
      committing={committing}
      counted={setWaits}
      countOnly={countOnly}
    />
  );
  // Afslut måned from Gå til: to Projekter, where its dialog opens (views/projects.tsx), offered where the button there is.
  const [closeWanted, setCloseWanted] = useState(false);
  const closeOffered = loaded.data !== null && closing.may && closing.ready && !closing.busy && canClose(editing, committing.unknown);

  const guide: Guide = {
    invite: portalAdmin ? () => go("settings", "people") : null,
    role:
      portalAdmin && !capabilities.demo && !portalSession?.officeRole
        ? () => {
            askOwnRole();
            go("settings", "people");
          }
        : null,
    files: () => go("settings", "budgetark"),
    quotes: calculations ? () => go("quotes") : null,
  };
  const seeDemoAs = (as: DemoPerson) => {
    actInDemo(as);
    setWaits(null);
    setCounting(false);
    setDemoAs(as);
    // What one person looked for isn't the next one's.
    void import("./lib/use-find.ts").then((m) => m.forgetFinds());
    // I dag is made of the records: who reads none starts at the projects, as they would signed in.
    go(holds(as.role, OFFICE_ROLES) || as.role === "fitter" ? "today" : "projects");
  };
  const demoChoice = capabilities.demo ? <DemoAs t={t} as={demoAs} choose={seeDemoAs} /> : null;
  const signOut = () =>
    void import("./lib/web/portal.ts")
      .then((portal) => portal.signOut())
      .then(
        () => window.location.assign("/"),
        // Signed out already is what was wanted; anything else must be known, on a computer others use.
        (e: unknown) => (e === "signed-out" ? window.location.assign("/") : window.alert(t.portal.signOutFailed)),
      );
  const askedFirst = asking ? (
    <asking.Dialog
      question={asking.question}
      answer={(yes) => {
        setAsking((now) => (now === asking ? null : now));
        asking.answer(yes);
      }}
    />
  ) : null;
  // A fitter (module 7): their own page, laid out for a phone, in place of the office's places.
  if (recordsRole === "fitter") {
    return (
      <Above about={t.app.about} trail={t.app.breadcrumb} fresh={fresh}>
        <LoadBoundary t={t} resetKey="fitter" reloads>
          <Suspense fallback={<Loading text={t.app.loading} />}>
            <FitterApp
              t={t}
              lang={lang}
              setLang={chooseLang}
              theme={theme}
              setTheme={chooseTheme}
              organization={capabilities.demo ? (loaded.data?.organizationName ?? "") : (portalSession?.orgName ?? "")}
              orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
              waiting={!capabilities.demo && !portalAsked}
              person={capabilities.demo ? demoAs : { id: portalSession?.userId ?? "", name: portalSession?.userName ?? "" }}
              demo={demoChoice}
            />
            {/* Switched to from the office, the button pressed is gone: the keyboard starts on Mine timer's heading, now or
                once it is drawn (the audit of 2026-12-21, people 6). */}
            <Landed shown="fitter" />
            <KeepFocus />
          </Suspense>
        </LoadBoundary>
        {askedFirst}
      </Above>
    );
  }

  return (
    <Above about={t.app.about} trail={t.app.breadcrumb} fresh={fresh}>
      {/* The first stop: past the sidebar's places to the page's heading (the audit of 2026-12-21, shell 4). */}
      <button
        type="button"
        className="skip-link sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:font-medium focus:text-body focus:text-ink focus:shadow-lg"
        onClick={() => {
          document.querySelector<HTMLElement>("main h1")?.focus();
        }}
      >
        {t.app.skipToContent}
      </button>
      <div
        className={cn(
          "app grid min-h-dvh max-[900px]:grid-cols-[minmax(0,1fr)]",
          "grid-cols-[var(--side)_minmax(0,1fr)]",
          folded && "folded",
        )}
      >
        <Sidebar
          t={t}
          lang={lang}
          setLang={chooseLang}
          theme={theme}
          setTheme={chooseTheme}
          place={place}
          go={go}
          loaded={loaded}
          toFix={noSheets && place !== "toFix" ? null : toFix}
          waits={waits}
          openPalette={() => setGoing(true)}
          warm={warm}
          updater={updater}
          drawer={compact}
          open={drawer}
          folded={!compact && folded}
          fold={fold}
          people={portalAdmin}
          clients={portalOperator}
          calculations={calculations}
          tasks={tasks}
          hours={hours}
          crew={crew}
          organizations={otherOrganizations}
          history={trail}
          me={me}
          signOut={portalSession ? signOut : undefined}
          at={view.kind === "settings" ? view.section : undefined}
        />
        {compact ? (
          <>
            <TopBar />
            <TabBar
              t={t}
              place={place}
              go={(to) => {
                setDrawer(false);
                go(to);
              }}
              warm={warm}
              records={tasks}
              waits={waits}
              open={drawer}
              toggle={() => setDrawer((d) => !d)}
              menuRef={menuButton}
            />
            {/* Beside the open drawer: a press there closes it. Not a control of its own: Escape and the menu button are. */}
            {drawer ? <div className="drawer-scrim" aria-hidden="true" onClick={() => setDrawer(false)} /> : null}
          </>
        ) : null}
        {/* The work area: a size container ("work"); its room is index.css's (.app > .main). */}
        <main inert={compact && drawer} className="main @container/work w-full min-w-0">
          {langFailed ? <LoadFailed t={t} /> : null}
          {/* The demo build: an invented company, said on every place so no figure is taken for a real one. */}
          {capabilities.demo ? (
            <p className="demo-banner" role="note">
              {t.app.demoBanner}
              {demoChoice}
            </p>
          ) : null}
          {loaded.error ? (
            <p className="banner critical" role="alert">
              {withoutTryAgain(errorText(t, loaded.error), t.app.tryAgain)}{" "}
              <button type="button" className={LINK} onClick={() => void loaded.reload()}>
                {t.app.tryAgain}
              </button>
            </p>
          ) : null}
          {missing !== null && view.kind !== "project" ? (
            <p className="banner warning" role="status">
              {missing === "" ? t.app.noAddress : fill(t.app.noProject, { number: missing })}
            </p>
          ) : null}
          {/* What keeps e-conomic or Connect from being read is said on every place, whichever the app opened on;
            Kilder and Indstillinger say it where it is seen and set right instead. */}
          {problem && view.kind !== "sources" && view.kind !== "settings" ? (
            <p className="banner warning" role="status">
              {problem}
            </p>
          ) : null}
          {/* The web build the portal serves: recoveries waiting for the organization's consent, for its administrator (W3c). The
            plain web build (no portal: "not-in-web") asks the portal nothing, and neither does a page whose person is signed out. */}
          {capabilities.browserStorage &&
          loaded.data &&
          loaded.data.liveProblem !== "not-in-web" &&
          loaded.data.liveProblem !== "signed-out" ? (
            <ConsentNotice t={t} inSettings={view.kind === "settings"} open={() => go("settings", portalAdmin ? "people" : "general")} />
          ) : null}
          {/* What of the person's own work can't be read or placed, on every place: the rare case, so its words load with it. */}
          {editing.problem ||
          committing.problem ||
          closing.problem ||
          orphans.count > 0 ||
          renumbered.length > 0 ||
          closing.unreadable.length > 0 ||
          phasing.problem ? (
            <LoadBoundary t={t} resetKey={JSON.stringify(view)} compact>
              <Suspense fallback={null}>
                <UnreadBanners
                  t={t}
                  lang={lang}
                  edits={editing.problem !== null && !kept?.shared}
                  shared={kept?.shared ? (committing.problem ?? editing.problem ?? phasing.problem ?? closing.problem) : null}
                  again={loaded.reload}
                  commitments={committing.problem !== null}
                  orphans={orphans}
                  showOrphans={view.kind === "settings" ? null : () => go("settings", "budgetark")}
                  renumbered={renumbered.map((o) => ({
                    ...o,
                    open:
                      view.kind === "project" && view.key === o.to ? null : () => setView({ kind: "project", key: o.to, from: listPlace }),
                  }))}
                  closes={closing.unreadable}
                  phases={phasing.problem !== null}
                />
              </Suspense>
            </LoadBoundary>
          ) : null}
          {kept?.shared && !capabilities.demo && portalUnsure === null && view.kind === "projects" ? (
            <LoadBoundary t={t} resetKey={JSON.stringify(view)} compact>
              <Suspense fallback={null}>
                <OwnKept t={t} lang={lang} kept={kept} brought={loaded.reload} />
              </Suspense>
            </LoadBoundary>
          ) : null}
          {counts && counting ? <Suspense fallback={null}>{todayView(true)}</Suspense> : null}
          <GuideContext.Provider value={guide}>
            {/* Another of the demo's people starts every page afresh, as signing in as them would. */}
            <LoadBoundary key={capabilities.demo ? demoAs.id : ""} t={t} resetKey={JSON.stringify(view)} reloads>
              <Suspense fallback={<Loading text={t.app.loading} />}>
                {view.kind === "settings" ? (
                  <SettingsView
                    t={t}
                    loaded={loaded}
                    lang={lang}
                    setLang={chooseLang}
                    theme={theme}
                    setTheme={chooseTheme}
                    section={view.section}
                    people={portalAdmin}
                    clients={portalOperator}
                    agents={!capabilities.demo && portalSession?.agents === true}
                    // Arbejdsgang, where the organization's records can be had: the demo, or the portal for the office once
                    // the session is known.
                    workflow={
                      calculations && (capabilities.demo || portalAsked)
                        ? { orgId: capabilities.demo ? null : (portalSession?.orgId ?? null), role: recordsRole }
                        : null
                    }
                    shared={capabilities.demo || Boolean(portalSession?.orgId)}
                    toSources={() => go("sources")}
                    editing={editing}
                    committing={committing}
                    updater={updater}
                  />
                ) : view.kind === "sources" ? (
                  <SourcesView
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    toSettings={(section) => go("settings", section)}
                    open={(key) => setView({ kind: "project", key, from: "sources" })}
                  />
                ) : view.kind === "project" && project && loaded.data ? (
                  <ProjectView
                    // A page per project: going to another one (Gå til, a re-read) starts it afresh, its question and
                    // preview included, never one about the project before under the new one's name.
                    key={project.key}
                    t={t}
                    lang={lang}
                    row={project}
                    data={loaded.data}
                    loading={loaded.loading}
                    reload={loaded.reload}
                    parent={
                      view.from === "timeline"
                        ? t.app.timeline
                        : view.from === "keyFigures"
                          ? t.app.keyFigures
                          : view.from === "toFix"
                            ? t.app.toFix
                            : view.from === "crew"
                              ? t.app.crew
                              : view.from === "changeOrders"
                                ? t.app.changeOrders
                                : view.from === "paymentPlans"
                                  ? t.app.paymentPlans
                                  : view.from === "sources"
                                    ? t.app.sources
                                    : t.app.projects
                    }
                    back={() => setView({ kind: view.from })}
                    part={view.part ?? null}
                    // At once, not in a transition: what is led to in a part is then on the page to be scrolled to.
                    toPart={(part) =>
                      setView({ kind: "project", key: project.key, from: view.from, ...(part ? { part } : {}) }, false, true)
                    }
                    // The same part of the other project; Alt is asked for of one project, not of them all.
                    toProject={(key) =>
                      setView({
                        kind: "project",
                        key,
                        from: view.from,
                        ...(view.part && view.part !== WHOLE ? { part: view.part } : {}),
                      })
                    }
                    toCrew={() => setView({ kind: "crew" })}
                    editing={editing}
                    phasing={phasing}
                    committing={committing}
                    closing={closing}
                    costTypes={costTypes}
                    budgets={{
                      orgId: capabilities.demo ? null : (portalSession?.orgId ?? null),
                      waiting: !capabilities.demo && !portalAsked,
                      role: recordsRole,
                      toBudgets,
                      doneWith:
                        kept?.doneWith && kept.may("budget-source")
                          ? async (number, done) => {
                              await kept.doneWith?.set(number, done);
                              setSourceSet((n) => n + 1);
                            }
                          : null,
                    }}
                    toPaymentPlans={toPaymentPlans}
                    toStade={toStade}
                    toSubcontracts={toSubcontracts}
                    toHours={hours ? () => go("hours") : null}
                    toNewChangeOrder={calculations && mayWrite(recordsRole, "change-order") ? toNewChangeOrder : null}
                  />
                ) : refused(place) ? (
                  <NotForRole t={t} lang={lang} place={place} />
                ) : place === "history" ? (
                  <HistoryView t={t} lang={lang} orgId={recordsOf} waiting={!capabilities.demo && !portalAsked} wayTo={wayTo} />
                ) : place === "crew" ? (
                  <CrewView
                    key={recordAsked}
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    open={(key) => setView({ kind: "project", key, from: "crew" })}
                    of={{
                      orgId: capabilities.demo ? null : (portalSession?.orgId ?? null),
                      waiting: !capabilities.demo && !portalAsked,
                      role: recordsRole,
                    }}
                  />
                ) : place === "workbooks" ? (
                  <WorkbooksView
                    t={t}
                    lang={lang}
                    owner={portalSession ? `${portalSession.orgId}/${portalSession.userId}` : null}
                    waiting={!capabilities.demo && !portalAsked}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    role={recordsRole}
                    data={loaded.data}
                    failed={loaded.error !== null}
                    reload={loaded.reload}
                    toProject={(key) => setView({ kind: "project", key, from: "projects" })}
                    toFix={() => setView({ kind: "toFix" })}
                    toFolder={() => go("settings", "budgetark")}
                  />
                ) : place === "quotes" ? (
                  <QuotesView
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    open={(id) => toCalculation(id)}
                    add={() => toCalculation("new")}
                  />
                ) : place === "calculations" ? (
                  <CalculationsView
                    key={calculationsAsked}
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                    sender={portalSession?.orgName ?? loaded.data?.organizationName ?? ""}
                    toBudgets={toBudgets}
                    toCompany={() => go("settings", "workflow")}
                  />
                ) : place === "budgets" ? (
                  <BudgetsView
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                  />
                ) : place === "stade" ? (
                  <StadeView
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                    connections={loaded.data?.connections ?? []}
                    toPaymentPlans={toPaymentPlans}
                  />
                ) : place === "hours" ? (
                  <TeamHoursView
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                  />
                ) : place === "subcontracts" ? (
                  <SubcontractsView
                    key={recordAsked}
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                    toStade={toStade}
                  />
                ) : place === "paymentPlans" ? (
                  <PaymentPlansView
                    t={t}
                    lang={lang}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    waiting={!capabilities.demo && !portalAsked}
                    role={recordsRole}
                    projects={loaded.data?.projects ?? []}
                    connections={loaded.data?.connections ?? []}
                    readAt={loaded.data?.retrievedAt ?? null}
                    toPayment={(number) => {
                      const to = loaded.data?.projects.find((x) => x.number === number);
                      if (to) setView({ kind: "project", key: to.key, from: "paymentPlans", part: "money" });
                    }}
                  />
                ) : place === "changeOrders" ? (
                  <ChangeOrdersView
                    key={recordAsked}
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    open={(key) => setView({ kind: "project", key, from: "changeOrders" })}
                    toSources={() => go("sources")}
                    // The organization's change orders (module 4) where its records can be had, as Kalkulationer's are.
                    records={
                      calculations
                        ? {
                            orgId: capabilities.demo ? null : (portalSession?.orgId ?? null),
                            waiting: !capabilities.demo && !portalAsked,
                            role: recordsRole,
                            projects: loaded.data?.projects ?? [],
                            toBudgets,
                            sender: portalSession?.orgName ?? loaded.data?.organizationName ?? "",
                          }
                        : null
                    }
                  />
                ) : place === "toFix" ? (
                  <ToFixView
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    open={(key) => setView({ kind: "project", key, from: "toFix" })}
                    toSources={() => go("sources")}
                  />
                ) : place === "keyFigures" ? (
                  <KeyFiguresView
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    records={calculations}
                    orgId={capabilities.demo ? null : (portalSession?.orgId ?? null)}
                    sender={portalSession?.orgName ?? loaded.data?.organizationName ?? ""}
                    waiting={!capabilities.demo && !portalAsked}
                    ways={{
                      open: (key) => setView({ kind: "project", key, from: "keyFigures" }),
                      toPaymentPlans,
                      toStade,
                      toSubcontracts,
                      toHours: hours ? () => go("hours") : null,
                    }}
                  />
                ) : place === "today" ? (
                  todayView(false)
                ) : place === "timeline" ? (
                  <TimelineView
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    open={(key) => setView({ kind: "project", key, from: "timeline" })}
                    orgId={calculations ? recordsOf : null}
                    phasing={phasing}
                  />
                ) : (
                  <ProjectsView
                    t={t}
                    lang={lang}
                    loaded={loaded}
                    open={(key) => setView({ kind: "project", key, from: "projects" })}
                    toSettings={(section) => go("settings", section)}
                    toSources={() => go("sources")}
                    returning={returning}
                    phasing={phasing}
                    closing={closing}
                    editing={editing}
                    committing={committing}
                    closeWanted={closeWanted}
                    closeShown={() => setCloseWanted(false)}
                    session={portalSession}
                  />
                )}
                <OpenAtTop
                  place={view.kind === "project" ? `project ${view.key}` : view.kind}
                  skip={view.kind === "projects" || (view.kind === "settings" && view.section !== undefined)}
                />
                <Landed shown={shown} landing={landing} />
                <KeepFocus />
              </Suspense>
            </LoadBoundary>
          </GuideContext.Provider>
        </main>
        {askedFirst}
        <Palette
          t={t}
          open={going}
          projects={loaded.data?.projects ?? []}
          reading={loaded.data === null && loaded.loading}
          onClose={() => setGoing(false)}
          onPlace={(to) => {
            setLanding((n) => n + 1);
            go(to);
          }}
          calculations={calculations}
          tasks={tasks}
          hours={hours}
          crew={crew}
          history={trail}
          // A project opened from here belongs to the place it was opened over, as one opened from there does.
          onProject={(key) => {
            setLanding((n) => n + 1);
            setView({ kind: "project", key, from: listPlace });
          }}
          readRecords={calculations && (capabilities.demo || portalAsked) ? readRecords : undefined}
          onRecord={(record) => {
            setLanding((n) => n + 1);
            toRecord(record);
          }}
          onNewCalculation={
            calculations && mayWrite(recordsRole)
              ? () => {
                  setLanding((n) => n + 1);
                  toCalculation("new", null);
                }
              : undefined
          }
          onRefresh={loaded.loading ? undefined : () => void loaded.again()}
          onNewChangeOrder={
            calculations && mayWrite(recordsRole)
              ? () => {
                  setLanding((n) => n + 1);
                  toNewChangeOrder(null);
                }
              : undefined
          }
          onCloseMonth={
            closeOffered
              ? () => {
                  setLanding((n) => n + 1);
                  setCloseWanted(true);
                  go("projects");
                }
              : undefined
          }
        />
      </div>
    </Above>
  );
}

/** What every page's pieces read from above: the word the ⓘ beside a title says, what the way back is called, and how the
 * figures are read again. */
function Above({ about, trail, fresh, children }: { about: string; trail: string; fresh: Freshness; children: ReactNode }) {
  return (
    <AboutWord.Provider value={about}>
      <TrailWord.Provider value={trail}>
        <Fresh.Provider value={fresh}>{children}</Fresh.Provider>
      </TrailWord.Provider>
    </AboutWord.Provider>
  );
}
