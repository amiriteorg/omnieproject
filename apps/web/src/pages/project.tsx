import { Link, Outlet, useParams } from "@tanstack/react-router";
import { PhaseBadge } from "../components/project-table.tsx";
import { usePeriod } from "../components/shell.tsx";
import { Failed, Freshness, Loading } from "../components/ui.tsx";
import { ApiError, useInfo, useWorkspace } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { lastProjectSearch } from "../lib/project-filters.ts";

export function useProject() {
  const { projectId } = useParams({ from: "/projects/$projectId" });
  const period = usePeriod();
  return { projectId, period, q: useWorkspace(projectId, period) };
}

export function ProjectLayout() {
  const { t, f } = useI18n();
  const { projectId, q } = useProject();
  const info = useInfo();
  if (q.isPending) return <Loading />;
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <p className="text-muted">{t.project.notFound}</p>;
    return <Failed error={q.error} retry={() => q.refetch()} />;
  }
  const w = q.data;
  const tabs = [
    { to: "/projects/$projectId", label: t.project.tabs.overview, exact: true },
    { to: "/projects/$projectId/economy", label: t.project.tabs.economy, exact: false },
    { to: "/projects/$projectId/budget", label: t.project.tabs.budget, exact: false },
    { to: "/projects/$projectId/forecast", label: t.project.tabs.forecast, exact: false },
    { to: "/projects/$projectId/entries", label: t.project.tabs.entries, exact: false },
    { to: "/projects/$projectId/change-orders", label: t.project.tabs.changeOrders, exact: false },
    { to: "/projects/$projectId/history", label: t.project.tabs.history, exact: false },
  ] as const;
  const pending = w.changeOrders.filter((c) => c.status === "submitted" || c.status === "disputed").length;
  return (
    <div className="fade-in">
      <Link
        to="/projects"
        search={(prev) => ({ ...(prev.period ? { period: prev.period } : {}), ...lastProjectSearch() })}
        className="label hover:text-ink"
      >
        ← {t.project.back}
      </Link>
      <div className="mb-4 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[13px] text-muted">{w.project.number}</span>
            <PhaseBadge phase={w.project.phase} />
          </div>
          <h1 className="display mt-1 text-[26px] leading-tight">{w.project.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
            {w.project.description ? <span>{w.project.description}</span> : null}
            <span>{f.month(w.period)}</span>
            {/* The link to the source the booked figures come from; an organization's come from the Budgetark. */}
            {info.data?.actuals === "workbooks" ? null : <span>{f.fill(t.project.link, { number: w.project.link.sourceProjectId })}</span>}
            <Freshness source={w.figures.source} />
          </div>
        </div>
      </div>
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line" aria-label={w.project.name}>
        {tabs.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            params={{ projectId }}
            activeOptions={{ exact: tab.exact, includeSearch: false }}
            className="-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-[13px] text-ink-2 hover:text-ink data-[status=active]:border-ember data-[status=active]:text-ink"
          >
            {tab.label}
            {tab.to.endsWith("change-orders") && pending > 0 ? <span className="num ml-1.5 text-ember">{pending}</span> : null}
          </Link>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
