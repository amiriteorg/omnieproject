import { createRootRoute, createRoute, createRouter, retainSearchParams } from "@tanstack/react-router";
import { NotFound } from "./components/not-found.tsx";
import { Shell } from "./components/shell.tsx";
import { Failed } from "./components/ui.tsx";
import { validateProjectSearch } from "./lib/project-filters.ts";
import { AnalysisPage } from "./pages/analysis.tsx";
import { ChangeOrdersPage } from "./pages/change-orders.tsx";
import { ClosePage } from "./pages/close.tsx";
import { ImportsPage } from "./pages/imports.tsx";
import { IntegrationsPage } from "./pages/integrations.tsx";
import { OverviewPage } from "./pages/overview.tsx";
import { ProjectLayout } from "./pages/project.tsx";
import { BudgetTab, ChangeOrdersTab, EconomyTab, EntriesTab, ForecastTab, HistoryTab, ProjectOverviewTab } from "./pages/project-tabs.tsx";
import { ProjectsPage } from "./pages/projects.tsx";

// The reporting period travels in the URL (?period=YYYY-MM), so a link shows the same figures.
export interface RootSearch {
  period?: string;
}

const rootRoute = createRootRoute({
  validateSearch: (s: Record<string, unknown>): RootSearch =>
    typeof s.period === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s.period) ? { period: s.period } : {},
  search: { middlewares: [retainSearchParams(["period"])] },
  component: Shell,
});

const overview = createRoute({ getParentRoute: () => rootRoute, path: "/", component: OverviewPage });
// The project list's filters travel in the URL as well (lib/project-filters.ts).
const projects = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects",
  validateSearch: validateProjectSearch,
  component: ProjectsPage,
});
export const projectRoute = createRoute({ getParentRoute: () => rootRoute, path: "/projects/$projectId", component: ProjectLayout });
const projectOverview = createRoute({ getParentRoute: () => projectRoute, path: "/", component: ProjectOverviewTab });
const economy = createRoute({ getParentRoute: () => projectRoute, path: "economy", component: EconomyTab });
const budget = createRoute({ getParentRoute: () => projectRoute, path: "budget", component: BudgetTab });
const forecast = createRoute({ getParentRoute: () => projectRoute, path: "forecast", component: ForecastTab });
const entries = createRoute({ getParentRoute: () => projectRoute, path: "entries", component: EntriesTab });
const projectChangeOrders = createRoute({ getParentRoute: () => projectRoute, path: "change-orders", component: ChangeOrdersTab });
const history = createRoute({ getParentRoute: () => projectRoute, path: "history", component: HistoryTab });
const changeOrders = createRoute({ getParentRoute: () => rootRoute, path: "/change-orders", component: ChangeOrdersPage });
const close = createRoute({ getParentRoute: () => rootRoute, path: "/close", component: ClosePage });
const analysis = createRoute({ getParentRoute: () => rootRoute, path: "/analysis", component: AnalysisPage });
const imports = createRoute({ getParentRoute: () => rootRoute, path: "/imports", component: ImportsPage });
const integrations = createRoute({ getParentRoute: () => rootRoute, path: "/integrations", component: IntegrationsPage });

const routeTree = rootRoute.addChildren([
  overview,
  projects,
  projectRoute.addChildren([projectOverview, economy, budget, forecast, entries, projectChangeOrders, history]),
  changeOrders,
  close,
  analysis,
  imports,
  integrations,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
  // In the chosen language, instead of the router's English defaults.
  defaultNotFoundComponent: NotFound,
  defaultErrorComponent: ({ error }) => <Failed error={error} />,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
