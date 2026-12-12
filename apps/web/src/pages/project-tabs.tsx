import type { CategoryRowJson, ProjectWorkspaceJson } from "@omnie/contracts";
import { add, amountString, type Money as FinMoney, money, subtract, sum, type Unit } from "@omnie/finance";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { AssumptionTable } from "../components/assumption-table.tsx";
import { ChangeOrderTable } from "../components/change-order-table.tsx";
import { MonthlyLines, Waterfall, type WaterfallStep } from "../components/charts.tsx";
import { LiveCard } from "../components/live.tsx";
import { useActorName } from "../components/shell.tsx";
import { Badge, Button, errorText, Failed, Freshness, IssueList, Kpi, Loading, RationaleDialog, Section } from "../components/ui.tsx";
import { Money, MoneyFig, type MoneyJ, Pct, Points, reasonText, Unknown } from "../components/values.tsx";
import { useEntries, useInfo, useSaveForecast } from "../lib/api.ts";
import { filterEntries, largestFirst, monthsOf, totalOf } from "../lib/entries.ts";
import { useI18n } from "../lib/i18n.tsx";
import { parseTyped, toTyped } from "../lib/typed.ts";
import { useProject } from "./project.tsx";

type W = ProjectWorkspaceJson;
const UNIT: Unit = { currency: "DKK", vat: "excl" };
const mj = (m: FinMoney): MoneyJ => ({ amount: amountString(m), currency: m.currency, vat: m.vat });
const fin = (m: MoneyJ) => money(m.amount, UNIT);

// Every tab renders from the same workspace query the layout already loaded.
function WithWorkspace({ children }: { children: (w: W) => React.ReactNode }) {
  const { q } = useProject();
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  return <>{children(q.data)}</>;
}

export function ProjectOverviewTab() {
  return <WithWorkspace>{(w) => <Overview w={w} />}</WithWorkspace>;
}

function Overview({ w }: { w: W }) {
  const { t, f } = useI18n();
  const g = w.figures;
  const [asTable, setAsTable] = useState(false);
  const [bridgeTable, setBridgeTable] = useState(false);
  const steps: WaterfallStep[] = w.bridge.known
    ? [
        { key: "start", label: t.project.bridgeSteps.start, amount: w.bridge.value.start.amount, total: true },
        ...w.bridge.value.steps
          .filter((s) => !/^-?0(\.0*)?$/.test(s.amount.amount))
          .map((s) => ({ key: s.step, label: t.project.bridgeSteps[s.step], amount: s.amount.amount })),
        { key: "end", label: t.project.bridgeSteps.end, amount: w.bridge.value.end.amount, total: true },
      ]
    : [];
  return (
    <div className="space-y-6">
      <Summary w={w} />
      <div className="grid grid-cols-2 gap-px border border-line bg-line lg:grid-cols-4 [&>*]:border-0">
        <Kpi
          label={t.figures.approvedRevenue}
          value={<Money m={g.approvedRevenue} />}
          sub={
            <span>
              {/^0(\.0*)?$/.test(g.regulatedRevenue.amount) ? (
                t.figures.approvedRevenueHint
              ) : (
                <>
                  {t.figures.regulated}: <Money m={g.regulatedRevenue} signed />
                </>
              )}
              {/^0(\.0*)?$/.test(g.pendingRevenue.amount) ? null : (
                <>
                  {" · "}
                  {t.figures.pending}: <Money m={g.pendingRevenue} signed />
                </>
              )}
            </span>
          }
        />
        <Kpi
          label={t.figures.eac}
          value={<MoneyFig f={g.eac} />}
          sub={
            <span>
              {t.figures.budget}: <Money m={g.budget.cost} />
            </span>
          }
        />
        <Kpi
          label={t.figures.forecastDb}
          value={g.forecast.known ? <Money m={g.forecast.value.db} /> : <Unknown reason={g.forecast.reason} />}
          sub={
            <span>
              {t.figures.dg} {g.forecast.known ? <Pct f={g.forecast.value.dg} /> : "—"} · {t.figures.budget} <Pct f={g.budget.dg} />
            </span>
          }
        />
        <Kpi
          label={t.figures.dbVariance}
          value={g.variance.known ? <Money m={g.variance.value.db} signed tone="up-good" /> : <Unknown reason={g.variance.reason} />}
          sub={g.variance.known ? <Points f={g.variance.value.dgPoints} /> : undefined}
        />
        <Kpi
          label={t.figures.booked}
          value={<MoneyFig f={g.booked} />}
          sub={
            <span title={t.figures.costProgressHint}>
              {t.figures.costProgress} <Pct f={g.costProgress} digits={0} />
            </span>
          }
        />
        <Kpi
          label={t.figures.invoiced}
          value={<MoneyFig f={g.invoiced} />}
          sub={
            g.uninvoiced.known ? (
              <span className={g.uninvoiced.value.overbilled ? "text-neg" : ""}>
                {g.uninvoiced.value.overbilled ? t.figures.overbilled : t.figures.uninvoiced}:{" "}
                <Money m={{ ...g.uninvoiced.value.amount, amount: g.uninvoiced.value.amount.amount.replace(/^-/, "") }} />
              </span>
            ) : undefined
          }
        />
        <Kpi
          label={t.figures.wip}
          hint={t.figures.wipHint}
          value={g.wip.known ? <Money m={g.wip.value.overUnderInvoiced} signed /> : <Unknown reason={g.wip.reason} />}
          sub={
            g.wip.known ? (
              <span>
                {t.figures.recognized}: <Money m={g.wip.value.recognizedRevenue} />
              </span>
            ) : undefined
          }
        />
        <Kpi
          label={t.figures.salesVariance}
          hint={g.sold.fromBudget ? t.figures.salesFromBudget : undefined}
          value={
            g.salesVariance.known ? (
              <Money m={g.salesVariance.value.db} signed tone="up-good" />
            ) : (
              <Unknown reason={g.salesVariance.reason} />
            )
          }
          sub={
            g.sold.fromBudget ? (
              t.figures.salesFromBudget
            ) : (
              <span>
                {t.figures.sold} {t.figures.db} <Money m={g.sold.db} /> · {t.figures.dg} <Pct f={g.sold.dg} />
                {g.salesVariance.known ? (
                  <>
                    {" · "}
                    <Points f={g.salesVariance.value.dgPoints} />
                  </>
                ) : null}
              </span>
            )
          }
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section
          title={t.project.bridge}
          aside={
            w.bridge.known ? (
              <button type="button" className="label hover:text-ink" onClick={() => setBridgeTable((v) => !v)}>
                {bridgeTable ? t.app.showChart : t.app.showTable}
              </button>
            ) : null
          }
        >
          {!w.bridge.known ? (
            <p className="text-muted">{t.project.bridgeUnknown}</p>
          ) : bridgeTable ? (
            <table className="grid-table">
              <tbody>
                {steps.map((s) => (
                  <tr key={s.key} className={s.total ? "subtotal" : ""}>
                    <td>{s.label}</td>
                    <td className="r">
                      <Money m={{ amount: s.amount, currency: w.project.currency, vat: "excl" }} signed={!s.total} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Waterfall steps={steps} title={t.project.bridge} currency={w.project.currency} />
          )}
        </Section>
        <Section
          title={t.project.months}
          aside={
            w.months.known && w.months.value.length > 0 ? (
              <button type="button" className="label hover:text-ink" onClick={() => setAsTable((v) => !v)}>
                {asTable ? t.app.showChart : t.app.showTable}
              </button>
            ) : null
          }
        >
          {!w.months.known ? (
            <p className="text-muted">{t.project.monthsUnknown}</p>
          ) : w.months.value.length === 0 ? (
            <p className="text-muted">{t.entries.empty}</p>
          ) : asTable ? (
            <MonthsTable months={w.months.value} />
          ) : (
            <MonthlyLines
              title={t.project.months}
              months={w.months.value.map((m) => m.month)}
              series={[
                {
                  key: "cost",
                  label: t.project.cumulativeCost,
                  color: "var(--series-1)",
                  values: w.months.value.map((m) => Number(m.bookedToDate.amount)),
                },
                {
                  key: "inv",
                  label: t.project.cumulativeInvoiced,
                  color: "var(--series-2)",
                  values: w.months.value.map((m) => Number(m.invoicedToDate.amount)),
                },
              ]}
              detail={(i) => {
                const m = w.months.known ? w.months.value[i] : undefined;
                return m ? (
                  <div className="mt-1 flex justify-between gap-4 border-t border-line pt-1 text-muted">
                    <span>{t.project.monthlyCost}</span>
                    <span className="num">{f.amount(m.booked.amount)}</span>
                  </div>
                ) : null;
              }}
            />
          )}
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Drivers w={w} />
        <Section title={t.project.issues}>
          <IssueList issues={w.issues} />
        </Section>
      </div>
      <LiveCard projectId={w.project.id} />
      <p className="text-[11px] text-muted">
        {f.fill(t.app.calculation, { v: w.calculationVersion })} · {f.fill(t.app.computedAt, { time: f.dateTime(w.computedAt) })} ·{" "}
        {t.app.kr} {t.app.exclVat}
      </p>
    </div>
  );
}

// The figures in a sentence or two: the forecast, how it stands against the budget and the sale.
function Summary({ w }: { w: W }) {
  const { t, f, lang } = useI18n();
  const g = w.figures;
  const kr = (amount: string) => `${f.amount(amount.replace(/^-/, ""))} ${t.app.kr}`;
  const shown = (amount: string) => /[1-9]/.test(f.amount(amount));
  if (!g.forecast.known) {
    return (
      <p className="max-w-4xl text-[14px] text-ink-2">
        {f.fill(t.project.summaryUnknown, { reason: reasonText(lang, g.forecast.reason) })}
      </p>
    );
  }
  const fc = g.forecast.value;
  const db = `${f.amount(fc.db.amount)} ${t.app.kr}`;
  const parts = [
    fc.dg.known
      ? f.fill(t.project.summaryForecast, { db, dg: `${t.figures.dg} ${f.percent(fc.dg.value)}` })
      : f.fill(t.project.summaryForecastNoDg, { db }),
  ];
  if (g.variance.known) {
    const v = g.variance.value.db.amount;
    parts.push(
      shown(v) ? f.fill(v.startsWith("-") ? t.project.summaryBelow : t.project.summaryAbove, { amount: kr(v) }) : t.project.summaryOnBudget,
    );
  }
  if (!g.sold.fromBudget && g.salesVariance.known && shown(g.salesVariance.value.db.amount)) {
    const v = g.salesVariance.value.db.amount;
    parts.push(f.fill(v.startsWith("-") ? t.project.summarySaleBelow : t.project.summarySaleAbove, { amount: kr(v) }));
  }
  return <p className="max-w-4xl text-[14px] leading-relaxed">{parts.join(" ")}</p>;
}

// The categories whose estimate at completion is furthest from the approved budget, either way.
function Drivers({ w }: { w: W }) {
  const { t, f } = useI18n();
  const size = (c: CategoryRowJson) => (c.variance.known ? Math.abs(Number(c.variance.value.amount)) : 0);
  const rows = w.categories
    .filter((c) => c.variance.known && /[1-9]/.test(f.amount(c.variance.value.amount)))
    .sort((a, b) => size(b) - size(a))
    .slice(0, 5);
  return (
    <Section
      title={t.project.drivers}
      aside={
        <Link to="/projects/$projectId/economy" params={{ projectId: w.project.id }} className="label hover:text-ink">
          {t.project.driversOpen} →
        </Link>
      }
      className="[&>div]:p-0"
    >
      <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.project.driversIntro}</p>
      {rows.length === 0 ? (
        <p className="p-4 text-muted">{w.categories.some((c) => !c.variance.known) ? t.project.bridgeUnknown : t.project.driversEmpty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t.economy.category}</th>
                <th className="r">{t.figures.budget}</th>
                <th className="r">{t.figures.eac}</th>
                <th className="r">{t.economy.variance}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span className="mr-2 font-mono text-[11px] text-muted">{c.number ?? "—"}</span>
                    {c.name}
                  </td>
                  <td className="r">
                    <Money m={c.approved} />
                  </td>
                  <td className="r">
                    <MoneyFig f={c.eac} />
                  </td>
                  <td className="r">
                    {c.variance.known ? (
                      <span title={c.variance.value.amount.startsWith("-") ? t.project.driverUnder : t.project.driverOver}>
                        <Money m={c.variance.value} signed tone="up-bad" />
                        <span className="sr-only">
                          {" "}
                          {c.variance.value.amount.startsWith("-") ? t.project.driverUnder : t.project.driverOver}
                        </span>
                      </span>
                    ) : (
                      <Unknown reason={c.variance.reason} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function MonthsTable({ months }: { months: Extract<W["months"], { known: true }>["value"] }) {
  const { t, f } = useI18n();
  return (
    <div className="max-h-80 overflow-auto">
      <table className="grid-table">
        <thead>
          <tr>
            <th>{t.app.month}</th>
            <th className="r">{t.project.monthlyCost}</th>
            <th className="r">{t.project.cumulativeCost}</th>
            <th className="r">{t.figures.invoiced}</th>
            <th className="r">{t.project.cumulativeInvoiced}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month}>
              <td>{f.month(m.month)}</td>
              <td className="r">
                <Money m={m.booked} />
              </td>
              <td className="r">
                <Money m={m.bookedToDate} />
              </td>
              <td className="r">
                <Money m={m.invoiced} />
              </td>
              <td className="r">
                <Money m={m.invoicedToDate} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Consecutive categories in the same group form one block, as in the organization's own sheet.
function blocks(categories: readonly CategoryRowJson[]) {
  const out: { key: string; id: string; group: CategoryRowJson["group"]; rows: CategoryRowJson[] }[] = [];
  for (const c of categories) {
    const id = c.group.kind === "sheet" ? `sheet:${c.group.label}` : c.group.kind;
    const last = out.at(-1);
    if (last && last.id === id) last.rows.push(c);
    else out.push({ key: `${id}:${out.length}`, id, group: c.group, rows: [c] });
  }
  return out;
}

const isZeroAmount = (a: string) => /^-?0(\.0*)?$/.test(a);
const emptyRow = (c: CategoryRowJson) =>
  isZeroAmount(c.original.amount) &&
  isZeroAmount(c.approved.amount) &&
  (!c.booked.known || isZeroAmount(c.booked.value.amount)) &&
  (!c.eac.known || isZeroAmount(c.eac.value.amount));

type Col =
  | "sold"
  | "original"
  | "approved"
  | "revised"
  | "booked"
  | "incurredUnbooked"
  | "openCommitments"
  | "remaining"
  | "eac"
  | "variance"
  | "soldVariance";

function total(
  rows: readonly CategoryRowJson[],
  col: Col,
): { known: true; value: MoneyJ } | { known: false; reason: "source-unavailable" } {
  const values: FinMoney[] = [];
  for (const r of rows) {
    const v = r[col];
    if (v === null) continue;
    if ("known" in v) {
      if (!v.known) return { known: false, reason: "source-unavailable" };
      values.push(fin(v.value));
    } else values.push(fin(v));
  }
  return { known: true, value: mj(sum(values, UNIT)) };
}

export function EconomyTab() {
  return <WithWorkspace>{(w) => <Economy w={w} />}</WithWorkspace>;
}

function Economy({ w }: { w: W }) {
  const { t, f } = useI18n();
  const [showEmpty, setShowEmpty] = useState(false);
  const hasSold = w.categories.some((c) => c.sold !== null);
  const visible = showEmpty ? w.categories : w.categories.filter((c) => !emptyRow(c));
  const hidden = w.categories.length - visible.length;
  const cols: { key: Col; label: string; signed?: boolean }[] = [
    ...(hasSold ? [{ key: "sold" as const, label: t.economy.sold }] : []),
    // The original budget only when an approved revision differs from it.
    ...(w.categories.some((c) => c.original.amount !== c.approved.amount) ? [{ key: "original" as const, label: t.economy.original }] : []),
    { key: "approved", label: t.economy.approved },
    ...(w.categories.some((c) => c.revised !== null) ? [{ key: "revised" as const, label: t.economy.revised }] : []),
    { key: "booked", label: t.economy.booked },
    { key: "incurredUnbooked", label: t.economy.unbooked },
    { key: "openCommitments", label: t.economy.committed },
    { key: "remaining", label: t.economy.remaining },
    { key: "eac", label: t.economy.eac },
    { key: "variance", label: t.economy.variance, signed: true },
    // From the sale, where the sheet has a sales calculation (for a finished project: what it cost).
    ...(hasSold ? [{ key: "soldVariance" as const, label: t.economy.soldVariance, signed: true }] : []),
  ];
  const cell = (r: CategoryRowJson, c: (typeof cols)[number]) => {
    const v = r[c.key];
    if (v === null) return <span className="text-muted">·</span>;
    if ("known" in v) return <MoneyFig f={v} {...(c.signed ? { signed: true, tone: "up-bad" as const } : {})} />;
    return <Money m={v} />;
  };
  const groupLabel = (g: CategoryRowJson["group"]) => (g.kind === "sheet" ? g.label : t.economy.groups[g.kind]);
  const hours = w.budgets.at(-1)?.hours;
  return (
    <Section
      title={t.economy.title}
      aside={
        <span className="flex items-center gap-3 text-[12px] text-muted">
          <Badge
            tone={w.figures.forecastStatus === "approved" ? "good" : "warning"}
            title={w.figures.forecastStatus === "auto" ? t.forecastStatus.autoHint : undefined}
          >
            {t.figures.eac}: {t.forecastStatus[w.figures.forecastStatus]}
          </Badge>
          {t.app.kr} {t.app.exclVat}
        </span>
      }
      className="[&>div]:p-0"
    >
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead>
            <tr>
              <th>{t.economy.category}</th>
              {cols.map((c) => (
                <th key={c.key} className="r">
                  {c.label}
                </th>
              ))}
              <th className="r">{t.economy.progress}</th>
            </tr>
          </thead>
          <tbody>
            {blocks(visible).map((b) => (
              <BlockRows
                key={b.key}
                label={groupLabel(b.group)}
                rows={b.rows}
                cols={cols}
                cell={cell}
                subtotal={b.group.kind === "sheet" && b.rows.length > 1}
              />
            ))}
            {w.unmapped.map((u) => (
              <tr key={u.costTypeNumber ?? "none"}>
                <td>
                  <span className="inline-flex items-center gap-1.5 text-warning">
                    ⚠ {f.fill(t.economy.unmapped, { number: u.costTypeNumber ?? "—" })}
                  </span>
                  <div className="text-[11px] text-muted">{t.economy.unmappedNote}</div>
                </td>
                {cols.map((c) => (
                  <td key={c.key} className="r">
                    {c.key === "booked" || c.key === "eac" ? <Money m={u.booked} /> : <span className="text-muted">·</span>}
                  </td>
                ))}
                <td />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>{t.app.total}</td>
              {cols.map((c) => (
                <td key={c.key} className="r">
                  {c.key === "booked" ? (
                    <MoneyFig f={w.figures.booked} />
                  ) : c.key === "eac" ? (
                    <MoneyFig f={w.figures.eac} />
                  ) : c.key === "variance" ? (
                    w.figures.variance.known ? (
                      <Money m={w.figures.variance.value.cost} signed tone="up-bad" />
                    ) : (
                      <Unknown reason={w.figures.variance.reason} />
                    )
                  ) : c.key === "soldVariance" ? (
                    w.figures.salesVariance.known ? (
                      <Money m={w.figures.salesVariance.value.cost} signed tone="up-bad" />
                    ) : (
                      <Unknown reason={w.figures.salesVariance.reason} />
                    )
                  ) : (
                    <MoneyFig f={total(w.categories, c.key)} />
                  )}
                </td>
              ))}
              <td className="r">
                <Pct f={w.figures.costProgress} digits={0} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-line px-4 py-2.5 text-[12px] text-muted">
        {hours ? (
          <span>
            {t.economy.hoursBudget}: <span className="num">{f.amount(hours, 0)}</span>
          </span>
        ) : null}
        {hidden > 0 ? (
          <span>
            {f.fill(t.economy.hiddenEmpty, { n: hidden })}{" "}
            <button type="button" className="text-ember hover:underline" onClick={() => setShowEmpty(true)}>
              {t.economy.showEmpty}
            </button>
          </span>
        ) : null}
        <span>{t.figures.costProgressHint}</span>
      </div>
    </Section>
  );
}

function BlockRows({
  label,
  rows,
  cols,
  cell,
  subtotal,
}: {
  label: string;
  rows: CategoryRowJson[];
  cols: { key: Col; label: string; signed?: boolean }[];
  cell: (r: CategoryRowJson, c: { key: Col; label: string; signed?: boolean }) => React.ReactNode;
  subtotal: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <tr className="group">
        <td colSpan={cols.length + 2}>{label}</td>
      </tr>
      {rows.map((r) => (
        <tr key={r.id}>
          <td className="max-w-[300px]">
            <span className="mr-2 font-mono text-[11px] text-muted">{r.number ?? "—"}</span>
            {r.name}
            {r.overrun ? (
              <span className="ml-2 text-[11px] text-neg" title={t.economy.overrun}>
                <span aria-hidden>▲</span>
                <span className="sr-only">{t.economy.overrun}</span>
              </span>
            ) : null}
          </td>
          {cols.map((c) => (
            <td key={c.key} className="r">
              {cell(r, c)}
            </td>
          ))}
          <td className="r">
            <Pct f={r.progress} digits={0} />
          </td>
        </tr>
      ))}
      {subtotal ? (
        <tr className="subtotal">
          <td className="text-ink-2">
            {t.economy.subtotal} · {label}
          </td>
          {cols.map((c) => (
            <td key={c.key} className="r">
              <MoneyFig f={total(rows, c.key)} {...(c.signed ? { signed: true, tone: "up-bad" as const } : {})} />
            </td>
          ))}
          <td />
        </tr>
      ) : null}
    </>
  );
}

export function BudgetTab() {
  return <WithWorkspace>{(w) => <Budget w={w} />}</WithWorkspace>;
}

function Budget({ w }: { w: W }) {
  const { t, f } = useI18n();
  const hasSoldRows = w.categories.some((c) => c.sold !== null);
  const actorName = useActorName();
  return (
    <div className="space-y-6">
      <Section title={t.budget.title} className="[&>div]:p-0">
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t.changeOrders.kind}</th>
                <th className="r">{t.figures.revenue}</th>
                <th className="r">{t.figures.cost}</th>
                <th className="r">{t.figures.db}</th>
                <th className="r">{t.figures.dg}</th>
                <th className="r">{t.figures.hours}</th>
                <th>{t.changeOrders.decision}</th>
              </tr>
            </thead>
            <tbody>
              {w.budgets.map((b) => (
                <tr key={b.id}>
                  <td className="num font-mono text-[12px] text-muted">{b.seq}</td>
                  <td>
                    {t.budget.kinds[b.kind]}
                    {b.provenance ? <div className="text-[11px] text-muted">{f.fill(t.budget.from, { source: b.provenance })}</div> : null}
                  </td>
                  <td className="r">
                    <Money m={b.revenue} />
                  </td>
                  <td className="r">
                    <Money m={b.cost} />
                  </td>
                  <td className="r">
                    <Money m={b.db} />
                  </td>
                  <td className="r">
                    <Pct f={b.dg} />
                  </td>
                  <td className="r">
                    {b.hours ? <span className="num">{f.amount(b.hours)}</span> : <span className="text-muted">·</span>}
                  </td>
                  <td className="text-[12px] text-muted">
                    {b.approval ? (
                      <>
                        <Badge tone="good">{t.forecastStatus.approved}</Badge>{" "}
                        {f.fill(t.budget.approvedBy, { by: actorName(b.approval.by), at: f.dateTime(b.approval.at) })}
                        <div>{b.approval.rationale}</div>
                      </>
                    ) : (
                      <Badge tone="warning">{t.forecastStatus.draft}</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-2.5 text-[12px] text-muted">{t.budget.immutable}</p>
      </Section>
      <Section title={t.budget.byCategory} className="[&>div]:p-0">
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t.economy.category}</th>
                {hasSoldRows ? <th className="r">{t.economy.sold}</th> : null}
                <th className="r">{t.economy.approved}</th>
                <th className="r">{t.economy.revised}</th>
                <th className="r">
                  <span aria-hidden>Δ</span>
                  <span className="sr-only">{t.app.change}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {w.categories
                .filter((c) => !isZeroAmount(c.approved.amount) || (c.revised !== null && !isZeroAmount(c.revised.amount)))
                .map((c) => {
                  // The regulation: the regulated estimate against the approved budget (Budget reg.).
                  const regulated = c.revised ?? c.approved;
                  return (
                    <tr key={c.id}>
                      <td>
                        <span className="mr-2 font-mono text-[11px] text-muted">{c.number ?? "—"}</span>
                        {c.name}
                      </td>
                      {hasSoldRows ? <td className="r">{c.sold ? <Money m={c.sold} /> : null}</td> : null}
                      <td className="r">
                        <Money m={c.approved} />
                      </td>
                      <td className="r">
                        <Money m={regulated} />
                      </td>
                      <td className="r">
                        <Money m={mj(subtract(fin(regulated), fin(c.approved)))} signed tone="up-bad" />
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

export function ForecastTab() {
  return <WithWorkspace>{(w) => <Forecast w={w} />}</WithWorkspace>;
}

type Draft = Record<string, { incurredUnbooked: string; openCommitments: string; uncommittedRemaining: string }>;
const FIELDS = ["incurredUnbooked", "openCommitments", "uncommittedRemaining"] as const;

function Forecast({ w }: { w: W }) {
  const { t, f, lang } = useI18n();
  const actorName = useActorName();
  const save = useSaveForecast();
  const fc = w.forecast;
  const initial = useMemo<Draft>(
    () =>
      Object.fromEntries(
        fc.lines.map((l) => [
          l.categoryId,
          {
            incurredUnbooked: toTyped(l.incurredUnbooked.amount, lang),
            openCommitments: toTyped(l.openCommitments.amount, lang),
            uncommittedRemaining: toTyped(l.uncommittedRemaining.amount, lang),
          },
        ]),
      ),
    [fc.lines, lang],
  );
  const [draft, setDraft] = useState<Draft>(initial);
  const [note, setNote] = useState(fc.note);
  const [approving, setApproving] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setDraft(initial);
    setNote(fc.note);
  }, [initial, fc.note]);

  if (fc.lines.length === 0)
    return <Section title={f.fill(t.forecast.title, { period: f.month(w.period) })}>{t.forecast.unavailable}</Section>;
  const locked = fc.status === "approved";
  const parsed = (id: string, field: (typeof FIELDS)[number]) => parseTyped(draft[id]?.[field] ?? "", lang);
  const valid = w.categories.every((c) => FIELDS.every((k) => parsed(c.id, k) !== null));
  const lineEac = (c: CategoryRowJson): FinMoney | null => {
    if (!c.booked.known) return null;
    const parts = FIELDS.map((k) => parsed(c.id, k));
    if (parts.some((p) => p === null)) return null;
    return sum([fin(c.booked.value), ...parts.map((p) => money(p as string, UNIT))], UNIT);
  };
  const eacs = w.categories.map(lineEac);
  const unmappedBooked = sum(
    w.unmapped.map((u) => fin(u.booked)),
    UNIT,
  );
  const totalEac = eacs.every((e) => e !== null) ? add(sum(eacs as FinMoney[], UNIT), unmappedBooked) : null;
  const approvedCost = fin(w.figures.budget.cost);
  const submit = (approve: boolean, rationale: string | null) => {
    save.mutate(
      {
        projectId: w.project.id,
        period: w.period,
        lines: w.categories.map((c) => ({
          categoryId: c.id,
          incurredUnbooked: parsed(c.id, "incurredUnbooked") ?? "0",
          openCommitments: parsed(c.id, "openCommitments") ?? "0",
          uncommittedRemaining: parsed(c.id, "uncommittedRemaining") ?? "0",
        })),
        note,
        approve,
        rationale,
        basedOn: fc.seq,
      },
      {
        onSuccess: () => {
          setApproving(false);
          setSaved(true);
          setTimeout(() => setSaved(false), 2500);
        },
      },
    );
  };
  return (
    <div className="space-y-6">
      <Section
        title={f.fill(t.forecast.title, { period: f.month(w.period) })}
        aside={
          <Badge tone={fc.status === "approved" ? "good" : "warning"} title={fc.status === "auto" ? t.forecastStatus.autoHint : undefined}>
            {t.forecastStatus[fc.status]}
          </Badge>
        }
        className="[&>div]:p-0"
      >
        {fc.status === "auto" ? (
          <p className="border-b border-line px-4 py-2.5 text-[12px] text-ink-2">{t.forecastStatus.autoHint}</p>
        ) : null}
        {fc.approval ? (
          <p className="border-b border-line px-4 py-2.5 text-[12px] text-ink-2">
            {f.fill(t.forecast.approvedNote, {
              by: actorName(fc.approval.by),
              at: f.dateTime(fc.approval.at),
              rationale: fc.approval.rationale,
            })}
          </p>
        ) : null}
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th>{t.economy.category}</th>
                <th className="r">{t.economy.approved}</th>
                <th className="r">{t.economy.booked}</th>
                <th className="r" title={t.forecast.unbookedHint}>
                  {t.economy.unbooked}
                </th>
                <th className="r" title={t.forecast.committedHint}>
                  {t.economy.committed}
                </th>
                <th className="r" title={t.forecast.remainingHint}>
                  {t.economy.remaining}
                </th>
                <th className="r">{t.economy.eac}</th>
                <th className="r">{t.economy.variance}</th>
              </tr>
            </thead>
            <tbody>
              {w.categories
                .filter((c) => !emptyRow(c))
                .map((c) => {
                  const eac = lineEac(c);
                  return (
                    <tr key={c.id}>
                      <td>
                        <span className="mr-2 font-mono text-[11px] text-muted">{c.number ?? "—"}</span>
                        {c.name}
                      </td>
                      <td className="r">
                        <Money m={c.approved} />
                      </td>
                      <td className="r">
                        <MoneyFig f={c.booked} />
                      </td>
                      {FIELDS.map((k) => (
                        <td key={k} className="r !py-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`${c.name}: ${k === "incurredUnbooked" ? t.economy.unbooked : k === "openCommitments" ? t.economy.committed : t.economy.remaining}`}
                            aria-invalid={parsed(c.id, k) === null}
                            disabled={locked}
                            value={draft[c.id]?.[k] ?? ""}
                            onChange={(e) =>
                              setDraft((d) => ({
                                ...d,
                                [c.id]: {
                                  ...(d[c.id] ?? { incurredUnbooked: "0", openCommitments: "0", uncommittedRemaining: "0" }),
                                  [k]: e.target.value,
                                },
                              }))
                            }
                            className="num w-28 text-right disabled:opacity-60"
                          />
                        </td>
                      ))}
                      <td className="r">{eac ? <Money m={mj(eac)} /> : <span className="text-muted">—</span>}</td>
                      <td className="r">{eac ? <Money m={mj(subtract(eac, fin(c.approved)))} signed tone="up-bad" /> : null}</td>
                    </tr>
                  );
                })}
            </tbody>
            <tfoot>
              <tr>
                <td>{t.app.total}</td>
                <td className="r">
                  <Money m={w.figures.budget.cost} />
                </td>
                <td className="r">
                  <MoneyFig f={w.figures.booked} />
                </td>
                <td colSpan={3} />
                <td className="r">{totalEac ? <Money m={mj(totalEac)} /> : "—"}</td>
                <td className="r">{totalEac ? <Money m={mj(subtract(totalEac, approvedCost))} signed tone="up-bad" /> : null}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="space-y-3 border-t border-line p-4">
          {!valid ? <p className="text-[12px] text-neg">{t.forecast.invalid}</p> : null}
          <label className="block space-y-1.5">
            <span className="label">{t.forecast.note}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={2000}
              disabled={locked}
              className="w-full"
            />
          </label>
          {save.error ? (
            <p role="alert" className="text-[13px] text-neg">
              {errorText(save.error, t.app.invalidResponse)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => submit(false, null)} disabled={locked || !valid || save.isPending}>
              {t.forecast.saveDraft}
            </Button>
            <Button variant="primary" onClick={() => setApproving(true)} disabled={locked || !valid || save.isPending}>
              {t.forecast.approve}
            </Button>
            {saved ? (
              <span role="status" className="text-[12px] text-pos">
                {t.forecast.saved}
              </span>
            ) : null}
          </div>
        </div>
      </Section>
      <Section title={t.forecast.versions}>
        {fc.versions.length === 0 ? (
          <p className="text-muted">{t.forecast.noVersions}</p>
        ) : (
          <ul className="space-y-1.5 text-[13px]">
            {[...fc.versions].reverse().map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3">
                <span className="num font-mono text-[12px] text-muted">#{v.seq}</span>
                <span>{f.month(v.period)}</span>
                <Badge tone={v.status === "approved" ? "good" : "warning"}>{t.forecastStatus[v.status]}</Badge>
                <span className="text-muted">
                  {actorName(v.createdBy)}, {f.dateTime(v.createdAt)}
                </span>
                {v.approval ? <span className="text-muted">· {v.approval.rationale}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <RationaleDialog
        open={approving}
        title={f.fill(t.forecast.approveTitle, { period: f.month(w.period) })}
        hint={t.forecast.rationaleHint}
        confirm={t.forecast.approve}
        busy={save.isPending}
        error={save.error ? errorText(save.error, t.app.invalidResponse) : null}
        onClose={() => setApproving(false)}
        onConfirm={(r) => submit(true, r)}
      />
    </div>
  );
}

export function EntriesTab() {
  return <WithWorkspace>{(w) => <Entries w={w} />}</WithWorkspace>;
}

function Entries({ w }: { w: W }) {
  const { t, f } = useI18n();
  const info = useInfo();
  const [category, setCategory] = useState<string>("");
  const [needle, setNeedle] = useState("");
  const [month, setMonth] = useState("");
  const [byAmount, setByAmount] = useState(false);
  const q = useEntries(w.project.id, w.period, category || undefined);
  const names = new Map(w.categories.map((c) => [c.id, c.name]));
  const items = q.data?.items ?? [];
  const months = monthsOf(items);
  // Category narrows on the server; text and month narrow what was read, here (lib/entries.ts).
  const shown = filterEntries(items, { text: needle, month, names });
  const rows = byAmount ? largestFirst(shown) : shown;
  const narrowed = shown.length !== items.length;
  const shownTotal: MoneyJ = { amount: totalOf(shown), currency: w.project.currency, vat: "excl" };
  return (
    <Section
      title={
        <span className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <span className="label">{t.economy.category}</span>
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                // Another category may have no entries in the month chosen; start from all months.
                setMonth("");
              }}
              className="!py-1 text-[13px]"
            >
              <option value="">{t.entries.allCategories}</option>
              {w.categories
                .filter((c) => !emptyRow(c))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.number ? `${c.number} ` : ""}
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="label">{t.entries.month}</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)} className="!py-1 text-[13px]">
              <option value="">{t.entries.allMonths}</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {f.month(m)}
                </option>
              ))}
            </select>
          </label>
          <input
            type="search"
            value={needle}
            onChange={(e) => setNeedle(e.target.value)}
            placeholder={t.entries.search}
            aria-label={t.entries.search}
            className="w-60 !py-1 normal-case tracking-normal"
          />
        </span>
      }
      aside={q.data ? <Freshness source={q.data.source} /> : null}
      className="[&>div]:p-0"
    >
      <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">
        {info.data?.actuals === "workbooks" ? t.entries.noteWorkbook : t.entries.note}
      </p>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <div className="p-4">
          <Failed error={q.error} retry={() => q.refetch()} />
        </div>
      ) : q.data.source.status === "unavailable" ? (
        <p className="p-4 text-ink-2">{t.freshness.unavailable}</p>
      ) : q.data.items.length === 0 ? (
        <p className="p-4 text-muted">{t.entries.empty}</p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-muted">{t.app.noResults}</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th aria-sort={byAmount ? "none" : "ascending"}>
                  <button type="button" className="uppercase tracking-[inherit] hover:text-ink" onClick={() => setByAmount(false)}>
                    {t.entries.date}
                    {byAmount ? "" : " ↑"}
                  </button>
                </th>
                <th className="r">{t.entries.entry}</th>
                <th className="r">{t.entries.account}</th>
                <th>{t.entries.costType}</th>
                <th>{t.entries.text}</th>
                <th className="r" aria-sort={byAmount ? "descending" : "none"}>
                  <button
                    type="button"
                    className="uppercase tracking-[inherit] hover:text-ink"
                    title={t.entries.byAmount}
                    onClick={() => setByAmount(true)}
                  >
                    {t.entries.amount}
                    {byAmount ? " ↓" : ""}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.entryNumber}>
                  <td className="num">{f.date(e.date)}</td>
                  <td className="r num font-mono text-[12px] text-muted">{e.entryNumber}</td>
                  <td className="r num font-mono text-[12px] text-muted">{e.accountNumber}</td>
                  <td className="text-ink-2">
                    <span className="mr-1.5 font-mono text-[11px] text-muted">{e.costTypeNumber ?? "—"}</span>
                    {e.categoryId ? names.get(e.categoryId) : null}
                  </td>
                  <td className="max-w-[360px] truncate" title={e.text}>
                    {e.text}
                  </td>
                  <td className="r">
                    <Money m={e.amount} digits={2} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>
                  {narrowed ? f.fill(t.entries.shown, { n: shown.length, total: items.length }) : t.app.total}
                  {narrowed ? null : (
                    <>
                      {" · "}
                      <span className="num">{items.length}</span>
                    </>
                  )}
                </td>
                <td className="r">{narrowed ? <Money m={shownTotal} digits={2} /> : <MoneyFig f={q.data.total} digits={2} />}</td>
              </tr>
            </tfoot>
          </table>
          {q.data.truncated ? <p className="p-3 text-[12px] text-muted">{t.entries.truncated}</p> : null}
        </div>
      )}
    </Section>
  );
}

export function ChangeOrdersTab() {
  return (
    <WithWorkspace>
      {(w) => {
        const order = (s: string) => (s === "submitted" || s === "disputed" ? 0 : s === "draft" ? 1 : 2);
        const rows = [...w.changeOrders].sort((a, b) => order(a.status) - order(b.status) || a.number.localeCompare(b.number));
        return (
          <div className="space-y-6">
            <ChangeOrdersSection w={w} rows={rows} />
            <AssumptionsSection w={w} />
          </div>
        );
      }}
    </WithWorkspace>
  );
}

function ChangeOrdersSection({ w, rows }: { w: W; rows: W["changeOrders"] }) {
  const { t } = useI18n();
  return (
    <Section
      title={t.changeOrders.title}
      aside={<span className="text-[12px] text-muted">{t.changeOrders.pendingFirst}</span>}
      className="[&>div]:p-0"
    >
      <ChangeOrderTable rows={rows} projectId={w.project.id} />
    </Section>
  );
}

function AssumptionsSection({ w }: { w: W }) {
  const { t } = useI18n();
  return (
    <Section title={t.changeOrders.assumptions} className="[&>div]:p-0">
      <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.changeOrders.assumptionsIntro}</p>
      <AssumptionTable rows={w.assumptions} projectId={w.project.id} />
    </Section>
  );
}

export function HistoryTab() {
  return <WithWorkspace>{(w) => <History w={w} />}</WithWorkspace>;
}

function History({ w }: { w: W }) {
  const { t, f } = useI18n();
  const actorName = useActorName();
  const statusLabel = (s: string) => (t.changeOrders.statuses as Record<string, string>)[s] ?? s;
  const text = (action: string, d: Record<string, string>) => {
    const template = (t.history.actions as Record<string, string>)[action] ?? action;
    return f.fill(template, {
      ...d,
      ...(d.from ? { from: statusLabel(d.from) } : {}),
      ...(d.to ? { to: statusLabel(d.to) } : {}),
      ...(d.period ? { period: f.month(d.period) } : {}),
      ...(d.role ? { role: (t.history.roles as Record<string, string>)[d.role] ?? d.role } : {}),
    });
  };
  return (
    <Section title={t.history.title}>
      {w.history.length === 0 ? (
        <p className="text-muted">{t.history.empty}</p>
      ) : (
        <ol className="space-y-3">
          {w.history.map((h) => (
            <li key={h.seq} className="grid grid-cols-[150px_minmax(0,1fr)] gap-4 text-[13px]">
              <span className="num text-muted">{f.dateTime(h.at)}</span>
              <span>
                {text(h.action, h.details)}
                <span className="text-muted"> · {actorName(h.actor)}</span>
                {h.details.rationale ? <div className="text-[12px] text-muted">{h.details.rationale}</div> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
