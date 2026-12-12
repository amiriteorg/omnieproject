import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { EconomicOnlyNotice } from "../components/live.tsx";
import { type PhaseFilter, ProjectTable, phaseGroup, type VarianceBase } from "../components/project-table.tsx";
import { usePeriod } from "../components/shell.tsx";
import { Failed, Freshness, issueKey, Kpi, Loading, PageTitle, Section, Segmented, SeverityIcon, useIssueText } from "../components/ui.tsx";
import { Compact, CompactFig, Money, Pct, Unknown } from "../components/values.tsx";
import { useInfo, usePortfolio } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { type Flag, flagsOf } from "../lib/project-filters.ts";

// What the focus strip counts: what needs a look, not descriptions such as "with sales calculation".
const FOCUS: readonly Flag[] = ["below-budget", "below-sale", "overrun", "forecast-open", "overbilled", "unknown"];

export function OverviewPage() {
  const { t, f } = useI18n();
  const period = usePeriod();
  const q = usePortfolio(period);
  const issueText = useIssueText();
  const [filter, setFilter] = useState<PhaseFilter>("active");
  const [base, setBase] = useState<VarianceBase>("budget");
  const info = useInfo();
  const organization = info.data?.actuals === "workbooks";
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const p = q.data;
  const tt = p.totals;
  const variance = base === "sales" ? tt.salesDbVariance : tt.dbVariance;
  // Projects with warnings or errors, worst first; each shows its first three.
  const attention = p.projects
    .map((r) => ({
      r,
      issues: r.issues
        .filter((i) => i.severity !== "info")
        .sort((a, b) => (a.severity === "error" ? -1 : 1) - (b.severity === "error" ? -1 : 1)),
    }))
    .filter((x) => x.issues.length > 0)
    .sort(
      (a, b) =>
        Number(b.issues.some((i) => i.severity === "error")) - Number(a.issues.some((i) => i.severity === "error")) ||
        b.issues.length - a.issues.length,
    )
    .slice(0, 9);
  const rows = p.projects.filter((r) => filter === "all" || phaseGroup(r.phase) === filter);
  const flagged = p.projects.map(flagsOf);
  const focus = FOCUS.map((x) => ({ flag: x, n: flagged.filter((s) => s.has(x)).length })).filter((x) => x.n > 0);

  return (
    <div className="fade-in space-y-6">
      <PageTitle
        title={t.overview.title}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{f.month(p.period)}</span>
            <Freshness source={p.source} />
          </span>
        }
      />
      <EconomicOnlyNotice />
      {organization && p.projects.length === 0 ? (
        <Section>
          <p className="text-[13px] text-muted">{t.app.noBudgetark}</p>
        </Section>
      ) : (
        <>
          {organization ? <p className="text-[12px] text-muted">{t.app.budgetarkOnly}</p> : null}

          <div className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-3 xl:grid-cols-6 [&>*]:border-0">
            <Kpi label={t.figures.approvedRevenue} value={<Compact m={tt.approvedRevenue} />} sub={t.figures.approvedRevenueHint} />
            <Kpi
              label={t.figures.forecastDb}
              value={<CompactFig f={tt.forecastDb} />}
              sub={
                <span>
                  {t.figures.dg} <Pct f={tt.forecastDg} /> · {t.figures.budget} <Pct f={tt.budgetDg} />
                </span>
              }
            />
            <Kpi
              label={base === "sales" ? t.figures.salesVariance : t.figures.dbVariance}
              value={variance.known ? <Money m={variance.value} signed tone="up-good" /> : <Unknown reason={variance.reason} />}
              sub={
                base === "sales" ? (
                  <span>
                    {t.figures.sold} {t.figures.dg} <Pct f={tt.soldDg} /> ·{" "}
                    {f.fill(t.figures.withSales, { n: p.counts.withSales, total: p.projects.length })}
                  </span>
                ) : (
                  t.app.kr
                )
              }
            />
            <Kpi
              label={t.figures.wip}
              value={
                tt.overUnderInvoiced.known ? (
                  <Money m={tt.overUnderInvoiced.value} signed />
                ) : (
                  <Unknown reason={tt.overUnderInvoiced.reason} />
                )
              }
              sub={t.app.kr}
              hint={t.figures.wipHint}
            />
            <Kpi label={t.figures.backlog} value={<CompactFig f={tt.backlog} />} sub={t.figures.backlogHint} />
            <Kpi
              label={t.projects.title}
              value={<span className="num">{p.projects.length}</span>}
              sub={`${p.counts.active} ${t.overview.active.toLowerCase()} · ${p.counts.finished} ${t.overview.finished.toLowerCase()} · ${p.counts.notStarted} ${t.overview.notStarted.toLowerCase()}`}
            />
          </div>
          <p className="-mt-3 text-[12px] text-muted">
            {f.fill(t.overview.portfolioNote, { n: p.projects.length })}
            {tt.missing.length > 0 ? ` ${f.fill(t.overview.incomplete, { n: tt.missing.length })}` : ""}
          </p>

          {focus.length > 0 ? (
            <nav aria-label={t.overview.focus} className="space-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="label !text-ink-2">{t.overview.focus}</h2>
                <span className="text-[12px] text-muted">{t.overview.focusIntro}</span>
              </div>
              <ul className="flex flex-wrap gap-px border border-line bg-line">
                {focus.map(({ flag, n }) => (
                  <li key={flag} className="min-w-[150px] flex-1 bg-surface">
                    <Link
                      to="/projects"
                      search={{ flags: flag }}
                      title={t.projects.flagHints[flag]}
                      className="group flex h-full flex-col justify-between gap-1 px-4 py-3 hover:bg-bg"
                    >
                      <span className="text-[12px] text-ink-2 group-hover:text-ink">{t.projects.flags[flag]}</span>
                      <span className="flex items-baseline justify-between">
                        <span className="num text-[22px] font-medium leading-tight">{n}</span>
                        <span aria-hidden className="text-muted group-hover:text-ember">
                          →
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}

          <Section title={t.overview.attention}>
            {attention.length === 0 ? (
              <p className="text-muted">{t.overview.attentionEmpty}</p>
            ) : (
              <ul className="grid gap-x-8 gap-y-4 md:grid-cols-2 2xl:grid-cols-3">
                {attention.map(({ r, issues }) => (
                  <li key={r.id} className="min-w-0">
                    <Link to="/projects/$projectId" params={{ projectId: r.id }} className="font-medium hover:text-ember">
                      <span className="font-mono text-[12px] text-muted">{r.number}</span> {r.name}
                    </Link>
                    <ul className="mt-1 space-y-1">
                      {issues.slice(0, 3).map((i) => (
                        <li key={issueKey(i)} className="flex gap-2 text-[13px] text-ink-2">
                          <SeverityIcon severity={i.severity} />
                          <span className="min-w-0">{issueText(i)}</span>
                        </li>
                      ))}
                      {issues.length > 3 ? <li className="pl-6 text-[12px] text-muted">+{issues.length - 3}</li> : null}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            title={t.projects.title}
            aside={
              <span className="flex flex-wrap items-center gap-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="label">{t.figures.varianceBase}</span>
                  <Segmented
                    label={t.figures.varianceBase}
                    value={base}
                    onChange={setBase}
                    options={[
                      { value: "budget", label: t.figures.bases.budget },
                      { value: "sales", label: t.figures.bases.sales },
                    ]}
                  />
                </span>
                <Segmented
                  label={t.projects.filterPhase}
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "active", label: `${t.overview.active} ${p.counts.active}` },
                    { value: "finished", label: `${t.overview.finished} ${p.counts.finished}` },
                    { value: "notStarted", label: `${t.overview.notStarted} ${p.counts.notStarted}` },
                    { value: "all", label: t.app.all },
                  ]}
                />
              </span>
            }
            className="[&>div]:p-0"
          >
            <ProjectTable rows={rows} base={base} />
          </Section>
        </>
      )}
    </div>
  );
}
