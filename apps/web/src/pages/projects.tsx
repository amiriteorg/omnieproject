import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { EconomicOnly } from "../components/live.tsx";
import { ProjectTable } from "../components/project-table.tsx";
import { usePeriod } from "../components/shell.tsx";
import { Button, Failed, Freshness, Loading, PageTitle, Section, Segmented } from "../components/ui.tsx";
import { usePortfolio } from "../lib/api.ts";
import { EchoGuard } from "../lib/echo.ts";
import { useI18n } from "../lib/i18n.tsx";
import {
  applyFilter,
  FLAGS,
  facetCounts,
  filterOf,
  isFiltered,
  PHASE_GROUPS,
  type ProjectFilter,
  type ProjectSearch,
  rememberProjectSearch,
  searchOf,
} from "../lib/project-filters.ts";
import { addView, readViews, type SavedView, sameSearch, writeViews } from "../lib/views.ts";

// The project list, narrowed by text, phase and what needs a look. The filters live in the URL, so the list
// comes back as it was from a project, and a filtered list can be shared or saved as a view.

export function ProjectsPage() {
  const { t, f } = useI18n();
  const period = usePeriod();
  const q = usePortfolio(period);
  const search = useSearch({ from: "/projects" });
  const navigate = useNavigate({ from: "/projects" });
  // One object per distinct search, so the counts below are worked out only when it changes.
  const key = JSON.stringify(search);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the search's content, not its identity.
  const filter = useMemo(() => filterOf(search), [key]);
  useEffect(() => rememberProjectSearch(searchOf(filter)), [filter]);
  const go = (next: ProjectSearch, replace = false) =>
    navigate({ search: (prev) => ({ ...(prev.period ? { period: prev.period } : {}), ...next }), replace });
  const set = (next: ProjectFilter, replace = false) => go(searchOf(next), replace);

  // The search box types into its own state. The URL follows it a moment later (the router navigates in a
  // transition), so an older value can arrive after newer typing: the box takes the URL's text only when it
  // is none of what it sent itself, i.e. a saved view, a link or the back button.
  const [text, setText] = useState(filter.q);
  const echoes = useRef(new EchoGuard());
  const send = (value: string) => echoes.current.sent(value.trim() ? value : "");
  useEffect(() => {
    const q = search.q ?? "";
    if (echoes.current.external(q)) setText(q);
  }, [search.q]);

  const all = q.data?.projects ?? [];
  const rows = useMemo(() => applyFilter(all, filter), [all, filter]);
  const counts = useMemo(() => facetCounts(all, filter), [all, filter]);
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;

  const toggle = <T extends string>(list: readonly T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const phaseLabel = { active: t.overview.active, finished: t.overview.finished, notStarted: t.overview.notStarted } as const;

  return (
    <div className="fade-in space-y-5">
      <PageTitle
        title={t.projects.title}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{f.month(q.data.period)}</span>
            <span>{f.fill(t.projects.showing, { n: rows.length, total: all.length })}</span>
            <Freshness source={q.data.source} />
          </span>
        }
        aside={
          <span className="flex flex-wrap items-center gap-2">
            <span className="label">{t.figures.varianceBase}</span>
            <Segmented
              label={t.figures.varianceBase}
              value={filter.base}
              onChange={(base) => set({ ...filter, base }, true)}
              options={[
                { value: "budget", label: t.figures.bases.budget },
                { value: "sales", label: t.figures.bases.sales },
              ]}
            />
          </span>
        }
      />

      <div className="space-y-3 border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            placeholder={t.projects.search}
            aria-label={t.projects.search}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              send(e.target.value);
              set({ ...filter, q: e.target.value }, true);
            }}
            className="w-72 !py-1"
          />
          <fieldset className="flex flex-wrap items-center gap-1.5">
            <legend className="sr-only">{t.projects.filterPhase}</legend>
            <span aria-hidden className="label mr-1">
              {t.projects.filterPhase}
            </span>
            {PHASE_GROUPS.map((p) => (
              <Chip
                key={p}
                active={filter.phases.includes(p)}
                count={counts.phases[p]}
                onClick={() => set({ ...filter, phases: toggle(filter.phases, p) })}
              >
                {phaseLabel[p]}
              </Chip>
            ))}
          </fieldset>
          {isFiltered(filter) ? (
            <button
              type="button"
              className="ml-auto text-[12px] text-ember underline-offset-4 hover:underline"
              onClick={() => {
                setText("");
                send("");
                set({ ...filter, q: "", phases: [], flags: [] });
              }}
            >
              {t.projects.clear}
            </button>
          ) : null}
        </div>
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">{t.projects.flagsLabel}</legend>
          <span aria-hidden className="label mr-1">
            {t.projects.flagsLabel}
          </span>
          {FLAGS.map((x) => (
            <Chip
              key={x}
              active={filter.flags.includes(x)}
              count={counts.flags[x]}
              title={t.projects.flagHints[x]}
              onClick={() => set({ ...filter, flags: toggle(filter.flags, x) })}
            >
              {t.projects.flags[x]}
            </Chip>
          ))}
          {filter.flags.length > 1 ? <span className="ml-1 text-[11px] text-muted">{t.projects.flagsAll}</span> : null}
        </fieldset>
        <Views
          current={searchOf(filter)}
          onApply={(s) => {
            echoes.current.reset();
            setText(s.q ?? "");
            go(s);
          }}
        />
      </div>

      <Section className="[&>div]:p-0">
        {rows.length === 0 ? (
          <p className="p-4 text-muted">{all.length === 0 ? t.app.noProjectsYet : t.app.noResults}</p>
        ) : (
          <ProjectTable rows={rows} base={filter.base} sort={filter.sort} onSort={(sort) => set({ ...filter, sort }, true)} totals />
        )}
      </Section>
      <EconomicOnly />
    </div>
  );
}

function Chip({
  active,
  count,
  title,
  onClick,
  children,
}: {
  active: boolean;
  count: number;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  // A choice that would show nothing stays visible but can't be picked, unless it's already on.
  const empty = count === 0 && !active;
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={empty}
      title={title}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-[12px] transition-colors disabled:cursor-default disabled:opacity-40 ${
        active ? "border-ink bg-ink text-bg" : "border-line-strong text-ink-2 hover:border-ink hover:text-ink"
      }`}
    >
      {children}
      <span className={`num font-mono text-[11px] ${active ? "" : "text-muted"}`}>{count}</span>
    </button>
  );
}

function Views({ current, onApply }: { current: ProjectSearch; onApply: (s: ProjectSearch) => void }) {
  const { t, f } = useI18n();
  const [views, setViews] = useState<SavedView[]>(() => readViews());
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const update = (next: SavedView[]) => {
    setViews(next);
    writeViews(next);
  };
  const empty = Object.keys(current).length === 0;
  if (views.length === 0 && empty && !naming) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
      <span className="label mr-1">{t.projects.views}</span>
      {views.map((v) => (
        <span key={v.name} className="inline-flex items-stretch">
          <button
            type="button"
            aria-pressed={sameSearch(v.search, current)}
            onClick={() => onApply(v.search)}
            className={`border border-r-0 px-2 py-0.5 text-[12px] ${
              sameSearch(v.search, current) ? "border-ember text-ember" : "border-line-strong text-ink-2 hover:text-ink"
            }`}
          >
            {v.name}
          </button>
          <button
            type="button"
            aria-label={f.fill(t.projects.deleteView, { name: v.name })}
            title={f.fill(t.projects.deleteView, { name: v.name })}
            onClick={() => update(views.filter((x) => x.name !== v.name))}
            className="border border-line-strong px-1.5 text-[11px] text-muted hover:text-ink"
          >
            ×
          </button>
        </span>
      ))}
      {naming ? (
        <form
          className="inline-flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim().slice(0, 40);
            if (!n) return;
            update(addView(views, { name: n, search: current }));
            setNaming(false);
            setName("");
          }}
        >
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            aria-label={t.projects.viewName}
            placeholder={t.projects.viewName}
            className="w-44 !py-0.5 text-[12px]"
            // biome-ignore lint/a11y/noAutofocus: the field opens on request, to be typed in right away.
            autoFocus
          />
          <Button type="submit" variant="secondary" disabled={!name.trim()}>
            {t.projects.save}
          </Button>
          <Button variant="ghost" onClick={() => setNaming(false)}>
            {t.app.cancel}
          </Button>
        </form>
      ) : !empty && !views.some((v) => sameSearch(v.search, current)) ? (
        <button type="button" className="text-[12px] text-ember underline-offset-4 hover:underline" onClick={() => setNaming(true)}>
          + {t.projects.saveView}
        </button>
      ) : null}
    </div>
  );
}
