import { loadDesktopUi } from "@omnie/localization";
import type { Place } from "../components/shell/sidebar.tsx";
import { storedLang } from "../lib/lang.ts";
import type { Records } from "../lib/records.ts";
import { worded } from "./worded.ts";

// The views the first screen (Projekter, with the shell) doesn't need load when they are first opened (ADR-0009
// decision 6: at most 200 kB of gzipped JavaScript on the first screen). Each is its own chunk; the desktop's too, which
// loads it from the app's own files (the CSP's script-src 'self' allows it). A view is warmed, its chunk loaded before it
// is opened, on idle and when the pointer or the focus comes to its place in the sidebar.
const loaders = {
  project: () => import("./project.tsx"),
  today: () => import("./today.tsx"),
  timeline: () => import("./timeline.tsx"),
  keyFigures: () => import("./key-figures.tsx"),
  toFix: () => import("./to-fix.tsx"),
  crew: () => import("./crew.tsx"),
  changeOrders: () => import("./change-orders.tsx"),
  workbooks: () => import("./workbooks.tsx"),
  quotes: () => import("./quotes.tsx"),
  calculations: () => import("./calculations.tsx"),
  budgets: () => import("./budgets.tsx"),
  paymentPlans: () => import("./payment-plans.tsx"),
  stade: () => import("./stade.tsx"),
  myHours: () => import("./my-hours.tsx"),
  hours: () => import("./team-hours.tsx"),
  subcontracts: () => import("./subcontracts.tsx"),
  history: () => import("./history.tsx"),
  sources: () => import("./sources.tsx"),
  settings: () => import("./settings.tsx"),
};

export const ProjectView = worded(() => loaders.project().then((m) => m.ProjectView));
export const TodayView = worded(() => loaders.today().then((m) => m.TodayView));
export const TimelineView = worded(() => loaders.timeline().then((m) => m.TimelineView));
export const KeyFiguresView = worded(() => loaders.keyFigures().then((m) => m.KeyFiguresView));
export const ToFixView = worded(() => loaders.toFix().then((m) => m.ToFixView));
export const CrewView = worded(() => loaders.crew().then((m) => m.CrewView));
export const ChangeOrdersView = worded(() => loaders.changeOrders().then((m) => m.ChangeOrdersView));
export const WorkbooksView = worded(() => loaders.workbooks().then((m) => m.WorkbooksView));
export const QuotesView = worded(() => loaders.quotes().then((m) => m.QuotesView));
export const CalculationsView = worded(() => loaders.calculations().then((m) => m.CalculationsView));
export const BudgetsView = worded(() => loaders.budgets().then((m) => m.BudgetsView));
export const PaymentPlansView = worded(() => loaders.paymentPlans().then((m) => m.PaymentPlansView));
export const StadeView = worded(() => loaders.stade().then((m) => m.StadeView));
export const TeamHoursView = worded(() => loaders.hours().then((m) => m.TeamHoursView));
export const HistoryView = worded(() => loaders.history().then((m) => m.HistoryView));
/** A place, for a role that doesn't read what it shows. */
export const NotForRole = worded(() => import("./not-for-role.tsx").then((m) => m.NotForRole));
export const SubcontractsView = worded(() => loaders.subcontracts().then((m) => m.SubcontractsView));
/** The crew's names, for Gå til, and the person it opens Bemanding on: all the rest of the app takes from the plan
 * (lib/crew-reach.test.ts). None where the plan can't be read. */
export const crewNames = (records: Records, role: string | null) =>
  loaders.crew().then(
    (m) => m.crewNames(records, role),
    () => [],
  );
export const showInCrew = (person: string) => loaders.crew().then((m) => m.showInCrew(person));
/** A fitter's page, and all of the app they are shown (module 7). */
export const FitterApp = worded(() => loaders.myHours().then((m) => m.FitterApp));
export const SourcesView = worded(() => loaders.sources().then((m) => m.SourcesView));
/** What of the person's own work can't be read, over every place. */
export const OwnKept = worded(() => import("./own-kept.tsx").then((m) => m.OwnKept));
export const UnreadBanners = worded(() => import("./unread-banners.tsx").then((m) => m.UnreadBanners));
export const SettingsView = worded(() => loaders.settings().then((m) => m.SettingsView));

/** Loads the chunk of a place or of the project's page ahead of its being opened. A failure is ignored: opening it asks
 * again. Nothing reloads for it (components/load-boundary.tsx reloads only for a view that was asked for). */
export function warm(what: Place | "project"): void {
  if (what !== "projects") void loaders[what]().catch(() => {});
}

/** How long after the list stands, for the page opened first to have what it needs: on a phone the chunks of the others were
 * half of what it waited for (measured 2026-12-28), and on a slow line they shared it with the list's own reader still on
 * its way (2027-01-02). Begun all the same where the list takes longer than `AT_MOST`. */
const AFTER_LIST = 1500;
const AT_MOST = 20_000;
let warming = false;

/** Once the first page stands and its list is read (`listed`), every place's chunk, one per idle callback and the page most often opened next first, so
 * a place opens with its view already loaded, by a press as by a key. */
export function warmWhenIdle(listed: boolean): () => void {
  const order = [
    "today",
    "project",
    "quotes",
    "calculations",
    "budgets",
    "paymentPlans",
    "stade",
    "hours",
    "crew",
    "timeline",
    "keyFigures",
    "subcontracts",
    "changeOrders",
    "toFix",
    "workbooks",
    "history",
    "sources",
    "settings",
  ] as const;
  const idle = (run: () => void) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 300);
  const next = (i: number) => {
    const what = order[i];
    if (!what) return;
    idle(() =>
      loaders[what]()
        .catch(() => {})
        .finally(() => next(i + 1)),
    );
  };
  const timer = setTimeout(
    () => {
      if (warming) return;
      warming = true;
      // The words they are said in, too.
      loadDesktopUi(storedLang()).catch(() => {});
      next(0);
    },
    listed ? AFTER_LIST : AT_MOST,
  );
  return () => clearTimeout(timer);
}
