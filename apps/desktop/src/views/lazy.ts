import type { Place } from "../components/shell/sidebar.tsx";
import type { Records } from "../lib/records.ts";
import { retryable } from "./retryable.ts";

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
  sources: () => import("./sources.tsx"),
  settings: () => import("./settings.tsx"),
};

export const ProjectView = retryable(() => loaders.project().then((m) => ({ default: m.ProjectView })));
export const TodayView = retryable(() => loaders.today().then((m) => ({ default: m.TodayView })));
export const TimelineView = retryable(() => loaders.timeline().then((m) => ({ default: m.TimelineView })));
export const KeyFiguresView = retryable(() => loaders.keyFigures().then((m) => ({ default: m.KeyFiguresView })));
export const ToFixView = retryable(() => loaders.toFix().then((m) => ({ default: m.ToFixView })));
export const CrewView = retryable(() => loaders.crew().then((m) => ({ default: m.CrewView })));
export const ChangeOrdersView = retryable(() => loaders.changeOrders().then((m) => ({ default: m.ChangeOrdersView })));
export const WorkbooksView = retryable(() => loaders.workbooks().then((m) => ({ default: m.WorkbooksView })));
export const QuotesView = retryable(() => loaders.quotes().then((m) => ({ default: m.QuotesView })));
export const CalculationsView = retryable(() => loaders.calculations().then((m) => ({ default: m.CalculationsView })));
export const BudgetsView = retryable(() => loaders.budgets().then((m) => ({ default: m.BudgetsView })));
export const PaymentPlansView = retryable(() => loaders.paymentPlans().then((m) => ({ default: m.PaymentPlansView })));
export const StadeView = retryable(() => loaders.stade().then((m) => ({ default: m.StadeView })));
export const TeamHoursView = retryable(() => loaders.hours().then((m) => ({ default: m.TeamHoursView })));
export const SubcontractsView = retryable(() => loaders.subcontracts().then((m) => ({ default: m.SubcontractsView })));
/** The crew's names, for Gå til, and the person it opens Bemanding on: all the rest of the app takes from the plan
 * (lib/crew-reach.test.ts). None where the plan can't be read. */
export const crewNames = (records: Records, role: string | null) =>
  loaders.crew().then(
    (m) => m.crewNames(records, role),
    () => [],
  );
export const showInCrew = (person: string) => loaders.crew().then((m) => m.showInCrew(person));
/** A fitter's page, and all of the app they are shown (module 7). */
export const FitterApp = retryable(() => loaders.myHours().then((m) => ({ default: m.FitterApp })));
export const SourcesView = retryable(() => loaders.sources().then((m) => ({ default: m.SourcesView })));
export const SettingsView = retryable(() => loaders.settings().then((m) => ({ default: m.SettingsView })));

/** Loads the chunk of a place or of the project's page ahead of its being opened. A failure is ignored: opening it asks
 * again. Nothing reloads for it (components/load-boundary.tsx reloads only for a view that was asked for). */
export function warm(what: Place | "project"): void {
  if (what !== "projects") void loaders[what]().catch(() => {});
}

/** After the first screen is drawn, every place's chunk, one per idle callback and the page most often opened next first, so
 * ⌘2–⌘6 and ⌘, find their view already loaded. */
export function warmWhenIdle(): void {
  const order = ["project", "timeline", "toFix", "changeOrders", "sources", "settings", "crew"] as const;
  const idle = (run: () => void) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 1000);
  const next = (i: number) => {
    const what = order[i];
    if (!what) return;
    idle(() => {
      warm(what);
      next(i + 1);
    });
  };
  next(0);
}
