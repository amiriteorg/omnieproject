import type { AnalysisJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { DivergingBars, Dumbbell } from "../components/charts.tsx";
import { Failed, Freshness, Kpi, Loading, PageTitle, Section, Segmented } from "../components/ui.tsx";
import { Compact, type Fig, Money, type MoneyJ, Pct, Points } from "../components/values.tsx";
import { useAnalysis } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

// Finished projects against what they were budgeted (Budget PROJEKT) or sold for (Budget SALG). The sales
// comparison covers only projects that have a sales calculation, so both sides are the same projects.
type Base = "budget" | "sales";

interface CategoryRow {
  readonly key: string;
  readonly number: string | null;
  readonly name: string;
  readonly projects: number;
  readonly baseline: MoneyJ;
  readonly actual: MoneyJ;
  readonly variance: MoneyJ;
  readonly variancePercent: Fig<string>;
}

interface ProjectRow {
  readonly id: string;
  readonly number: string;
  readonly name: string;
  readonly revenue: MoneyJ;
  readonly baselineCost: MoneyJ;
  readonly finalCost: MoneyJ;
  readonly costVariance: MoneyJ;
  readonly baselineDg: Fig<string>;
  readonly finalDg: Fig<string>;
  readonly dgPoints: Fig<string>;
}

const isZero = (a: string) => /^-?0(\.0*)?$/.test(a);

function rowsFor(a: AnalysisJson, base: Base): { categories: CategoryRow[]; projects: ProjectRow[] } {
  if (base === "budget") {
    return {
      categories: a.categories.map((c) => ({
        key: c.key,
        number: c.number,
        name: c.name,
        projects: c.projects,
        baseline: c.original,
        actual: c.actual,
        variance: c.variance,
        variancePercent: c.variancePercent,
      })),
      projects: a.projects.map((p) => ({
        id: p.id,
        number: p.number,
        name: p.name,
        revenue: p.revenue,
        baselineCost: p.originalCost,
        finalCost: p.finalCost,
        costVariance: p.costVariance,
        baselineDg: p.originalDg,
        finalDg: p.finalDg,
        dgPoints: p.dgPoints,
      })),
    };
  }
  return {
    categories: a.categories.flatMap((c) =>
      c.sales
        ? [
            {
              key: c.key,
              number: c.number,
              name: c.name,
              projects: c.sales.projects,
              baseline: c.sales.sold,
              actual: c.sales.actual,
              variance: c.sales.variance,
              variancePercent: c.sales.variancePercent,
            },
          ]
        : [],
    ),
    projects: a.projects.flatMap((p) =>
      p.sales
        ? [
            {
              id: p.id,
              number: p.number,
              name: p.name,
              revenue: p.revenue,
              baselineCost: p.sales.cost,
              finalCost: p.finalCost,
              costVariance: p.sales.costVariance,
              baselineDg: p.sales.dg,
              finalDg: p.finalDg,
              dgPoints: p.sales.dgPoints,
            },
          ]
        : [],
    ),
  };
}

export function AnalysisPage() {
  const { t, f } = useI18n();
  const q = useAnalysis();
  const [base, setBase] = useState<Base>("budget");
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const a = q.data;
  const { categories, projects } = rowsFor(a, base);
  const baselineLabel = base === "sales" ? t.analysis.sold : t.analysis.original;
  const baselineDgLabel = base === "sales" ? t.analysis.soldDg : t.analysis.originalDg;
  // Categories nobody budgeted or spent on say nothing about estimates.
  const used = categories.filter((c) => !isZero(c.baseline.amount) || !isZero(c.actual.amount));
  const cats = used
    .filter((c) => c.variancePercent.known)
    .sort(
      (x, y) =>
        Number(y.variancePercent.known ? y.variancePercent.value : 0) - Number(x.variancePercent.known ? x.variancePercent.value : 0),
    );
  const dgs = projects
    .flatMap((p) => [p.baselineDg, p.finalDg])
    .filter((d) => d.known)
    .map((d) => Number((d as { value: string }).value));
  const lo = Math.floor(Math.min(...dgs, 20) / 5) * 5;
  const hi = Math.ceil(Math.max(...dgs, 45) / 5) * 5;
  const totals =
    base === "sales"
      ? a.totals.sales && {
          baselineCost: a.totals.sales.soldCost,
          finalCost: a.totals.sales.finalCost,
          baselineDg: a.totals.sales.soldDg,
          finalDg: a.totals.sales.finalDg,
          projects: a.totals.sales.projects,
        }
      : {
          baselineCost: a.totals.originalCost,
          finalCost: a.totals.finalCost,
          baselineDg: a.totals.originalDg,
          finalDg: a.totals.finalDg,
          projects: a.projects.length,
        };

  return (
    <div className="fade-in space-y-6">
      <PageTitle
        title={t.analysis.title}
        sub={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>{f.fill(t.analysis.asOf, { period: f.month(a.period) })}</span>
            <Freshness source={a.source} />
          </span>
        }
        aside={
          <span className="flex items-center gap-2">
            <span className="label">{t.analysis.compareWith}</span>
            <Segmented
              label={t.analysis.compareWith}
              value={base}
              onChange={setBase}
              options={[
                { value: "budget", label: t.analysis.original },
                { value: "sales", label: t.analysis.sold },
              ]}
            />
          </span>
        }
      />
      <p className="max-w-3xl text-[13px] text-ink-2">
        {t.analysis.intro}
        {base === "sales" && a.projects.length > 0
          ? ` ${f.fill(t.analysis.salesNote, { n: projects.length, total: a.projects.length })}`
          : ""}
      </p>
      {a.projects.length === 0 ? (
        <p className="text-muted">{t.analysis.empty}</p>
      ) : !totals || projects.length === 0 ? (
        <p className="text-muted">{t.analysis.noSales}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-4 [&>*]:border-0">
            <Kpi label={t.analysis.projects} value={<span className="num">{totals.projects}</span>} />
            <Kpi label={baselineLabel} value={<Compact m={totals.baselineCost} />} />
            <Kpi label={t.analysis.actual} value={<Compact m={totals.finalCost} />} />
            <Kpi
              label={`${baselineDgLabel} → ${t.analysis.finalDg}`}
              value={
                <span>
                  <Pct f={totals.baselineDg} /> → <Pct f={totals.finalDg} />
                </span>
              }
            />
          </div>
          <Section title={t.analysis.byCategory}>
            <DivergingBars
              title={t.analysis.byCategory}
              rows={cats.map((c) => ({
                key: c.key,
                label: `${c.number ?? ""} ${c.name}`.trim(),
                value: c.variancePercent.known ? Number(c.variancePercent.value) : 0,
                display: c.variancePercent.known
                  ? `${Number(c.variancePercent.value) > 0 ? "+" : ""}${f.percent(c.variancePercent.value)}`
                  : "",
                detail: (
                  <div className="space-y-0.5">
                    <div className="font-medium">{c.name}</div>
                    <div className="flex justify-between gap-4">
                      <span>{baselineLabel}</span>
                      <Money m={c.baseline} />
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>{t.analysis.actual}</span>
                      <Money m={c.actual} />
                    </div>
                    <div className="flex justify-between gap-4">
                      <span>{t.analysis.variance}</span>
                      <Money m={c.variance} signed />
                    </div>
                    <div className="text-muted">
                      {t.analysis.projects}: {c.projects}
                    </div>
                  </div>
                ),
              }))}
            />
            <div className="mt-4 overflow-x-auto">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>{t.economy.category}</th>
                    <th className="r">{t.analysis.projects}</th>
                    <th className="r">{baselineLabel}</th>
                    <th className="r">{t.analysis.actual}</th>
                    <th className="r">{t.analysis.variance}</th>
                    <th className="r">{t.analysis.variancePct}</th>
                  </tr>
                </thead>
                <tbody>
                  {used.map((c) => (
                    <tr key={c.key}>
                      <td>
                        <span className="mr-2 font-mono text-[11px] text-muted">{c.number ?? "—"}</span>
                        {c.name}
                      </td>
                      <td className="r num">{c.projects}</td>
                      <td className="r">
                        <Money m={c.baseline} />
                      </td>
                      <td className="r">
                        <Money m={c.actual} />
                      </td>
                      <td className="r">
                        <Money m={c.variance} signed tone="up-bad" />
                      </td>
                      <td className="r">
                        <Pct f={c.variancePercent} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
          <Section title={t.analysis.byProject} className="[&>div]:p-0">
            <div className="overflow-x-auto">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>{t.projects.name}</th>
                    <th className="r">{t.figures.revenue}</th>
                    <th className="r">{baselineLabel}</th>
                    <th className="r">{t.analysis.actual}</th>
                    <th className="r">{t.analysis.variance}</th>
                    <th className="r">{baselineDgLabel}</th>
                    <th className="r">{t.analysis.finalDg}</th>
                    <th className="r">{t.analysis.dgPoints}</th>
                    <th>
                      {lo} % — {hi} %
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => (
                    <tr key={p.id}>
                      <td className="max-w-[260px]">
                        <Link to="/projects/$projectId" params={{ projectId: p.id }} className="hover:text-ember">
                          <span className="font-mono text-[12px] text-muted">{p.number}</span> {p.name}
                        </Link>
                      </td>
                      <td className="r">
                        <Money m={p.revenue} />
                      </td>
                      <td className="r">
                        <Money m={p.baselineCost} />
                      </td>
                      <td className="r">
                        <Money m={p.finalCost} />
                      </td>
                      <td className="r">
                        <Money m={p.costVariance} signed tone="up-bad" />
                      </td>
                      <td className="r">
                        <Pct f={p.baselineDg} />
                      </td>
                      <td className="r">
                        <Pct f={p.finalDg} />
                      </td>
                      <td className="r">
                        <Points f={p.dgPoints} />
                      </td>
                      <td>
                        {p.baselineDg.known && p.finalDg.known ? (
                          <Dumbbell
                            from={Number(p.baselineDg.value)}
                            to={Number(p.finalDg.value)}
                            min={lo}
                            max={hi}
                            title={`${baselineDgLabel} ${f.percent(p.baselineDg.value)} → ${t.analysis.finalDg} ${f.percent(p.finalDg.value)}`}
                          />
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
