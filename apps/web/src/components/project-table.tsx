import type { PortfolioJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { type PhaseGroup, phaseGroup, type SortKey, sortRows, totalsOf, type VarianceBase } from "../lib/project-filters.ts";
import { Badge, SeverityIcon, useIssueText } from "./ui.tsx";
import { Money, Pct, Points, Unknown } from "./values.tsx";

type Row = PortfolioJson["projects"][number];

export { phaseGroup, type SortKey, type VarianceBase } from "../lib/project-filters.ts";
export type PhaseFilter = "all" | PhaseGroup;

export function PhaseBadge({ phase }: { phase: Row["phase"] }) {
  const { t } = useI18n();
  if (phase === null)
    return (
      <Badge tone="warning" title={t.phase.unknownHint}>
        {t.phase.unknown}
      </Badge>
    );
  const group = phaseGroup(phase);
  return (
    <Badge tone={group === "active" ? "accent" : group === "finished" ? "muted" : "neutral"} title={t.phase.derived}>
      {t.phase[phase]}
    </Badge>
  );
}

// The variance a row shows: against the approved budget, or against what was sold.
const varianceOf = (r: Row, base: VarianceBase) => (base === "sales" ? r.figures.salesVariance : r.figures.variance);

type Sort = { readonly key: SortKey; readonly dir: 1 | -1 };

// Sorting is the caller's when it passes `sort` (the projects page keeps it in the URL), else the table's own.
export function ProjectTable({
  rows,
  compact = false,
  base = "budget",
  sort: controlled,
  onSort,
  totals = false,
}: {
  rows: readonly Row[];
  compact?: boolean;
  base?: VarianceBase;
  sort?: Sort;
  onSort?: (sort: Sort) => void;
  totals?: boolean;
}) {
  const { t } = useI18n();
  const issueText = useIssueText();
  const [own, setOwn] = useState<Sort>({ key: "number", dir: 1 });
  const sort = controlled ?? own;
  const setSort = (next: Sort) => (onSort ? onSort(next) : setOwn(next));
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const head = (key: SortKey, label: string, right = true) => (
    <th className={right ? "r" : ""} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="uppercase tracking-[inherit] hover:text-ink"
        onClick={() => setSort({ key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : key === "number" ? 1 : -1 })}
      >
        {label}
        {sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
  return (
    <div className="overflow-x-auto">
      <table className="grid-table">
        <thead>
          <tr>
            {head("number", t.projects.number, false)}
            <th>{t.projects.name}</th>
            <th>{t.projects.phase}</th>
            {head("revenue", t.figures.approvedRevenue)}
            {head("db", t.figures.forecastDb)}
            {head("dg", t.figures.dg)}
            {base === "sales" ? head("salesVariance", t.figures.salesVariance) : head("variance", t.figures.dbVariance)}
            {compact ? null : head("progress", t.figures.costProgress)}
            {compact ? null : head("wip", t.figures.wip)}
            <th>{t.projects.warnings}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const warnings = r.issues.filter((i) => i.severity !== "info");
            const worst = warnings.some((i) => i.severity === "error") ? "error" : "warning";
            return (
              <tr key={r.id}>
                <td className="num font-mono text-[12px] text-muted">{r.number}</td>
                <td className="min-w-[180px] max-w-[280px]">
                  <Link to="/projects/$projectId" params={{ projectId: r.id }} className="font-medium hover:text-ember">
                    {r.name}
                  </Link>
                  {r.description ? <div className="truncate text-[12px] text-muted">{r.description}</div> : null}
                </td>
                <td>
                  <PhaseBadge phase={r.phase} />
                </td>
                <td className="r">
                  <Money m={r.figures.approvedRevenue} />
                </td>
                <td className="r">
                  {r.figures.forecast.known ? <Money m={r.figures.forecast.value.db} /> : <Unknown reason={r.figures.forecast.reason} />}
                </td>
                <td className="r">
                  {r.figures.forecast.known ? <Pct f={r.figures.forecast.value.dg} /> : <Unknown reason={r.figures.forecast.reason} />}
                </td>
                <td className="r">
                  <VarianceCell r={r} base={base} />
                </td>
                {compact ? null : (
                  <td className="r">
                    <Pct f={r.figures.costProgress} digits={0} />
                  </td>
                )}
                {compact ? null : (
                  <td className="r">
                    {r.figures.wip.known ? (
                      <Money m={r.figures.wip.value.overUnderInvoiced} signed />
                    ) : (
                      <Unknown reason={r.figures.wip.reason} />
                    )}
                  </td>
                )}
                <td>
                  {warnings.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-[12px]" title={warnings.map(issueText).join("\n")}>
                      <SeverityIcon severity={worst} />
                      <span className="num">{warnings.length}</span>
                    </span>
                  ) : (
                    <span className="text-muted">·</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        {totals && rows.length > 1 ? <TotalsRow rows={rows} base={base} compact={compact} /> : null}
      </table>
    </div>
  );
}

// Totals over the rows shown (lib/project-filters.ts totalsOf).
function TotalsRow({ rows, base, compact }: { rows: readonly Row[]; base: VarianceBase; compact: boolean }) {
  const { t, f } = useI18n();
  const totals = totalsOf(rows, base);
  const m = (amount: string) => ({ amount, currency: rows[0]?.currency ?? "DKK", vat: "excl" });
  const fig = (amount: string | null, signed = false, tone?: "up-good") =>
    amount !== null ? <Money m={m(amount)} signed={signed} {...(tone ? { tone } : {})} /> : <Unknown reason="incomplete" />;
  return (
    <tfoot>
      <tr>
        <td />
        <td>{f.fill(t.projects.totalOf, { n: rows.length })}</td>
        <td />
        <td className="r">
          <Money m={m(totals.revenue)} />
        </td>
        <td className="r">{fig(totals.db)}</td>
        <td />
        <td className="r">
          {base === "sales" && totals.variance.projects === 0 ? (
            <span className="text-muted">·</span>
          ) : (
            <span className="inline-flex flex-col items-end">
              {fig(totals.variance.amount, true, "up-good")}
              {base === "sales" ? (
                <span className="text-[10px] font-normal text-muted">
                  {f.fill(t.projects.withSalesOf, { n: totals.variance.projects })}
                </span>
              ) : null}
            </span>
          )}
        </td>
        {compact ? null : <td />}
        {compact ? null : <td className="r">{fig(totals.wip, true)}</td>}
        <td />
      </tr>
    </tfoot>
  );
}

function VarianceCell({ r, base }: { r: Row; base: VarianceBase }) {
  const { t } = useI18n();
  const v = varianceOf(r, base);
  if (!v.known) return <Unknown reason={v.reason} />;
  return (
    <span className="inline-flex flex-col items-end">
      <Money m={v.value.db} signed tone="up-good" />
      <span className="text-[11px]">
        <Points f={v.value.dgPoints} />
      </span>
      {base === "sales" && r.figures.sold.fromBudget ? (
        <span className="text-[10px] text-muted" title={t.figures.salesFromBudget}>
          = {t.figures.bases.budget.toLowerCase()}
        </span>
      ) : null}
    </span>
  );
}
