import type { DesktopUi, Lang } from "@omnie/localization";
import { formatPercent } from "@omnie/localization";
import { useMemo } from "react";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { ShareCell } from "../components/share-cell.tsx";
import { StateChip } from "../components/state-chip.tsx";
import type { FirmRow } from "../lib/subcontracts.ts";
import { ProjectMark } from "./grid-columns.tsx";

// Underentreprenører on a computer (components/grid.tsx): each firm on each project, what was agreed, how far the work is and
// what is left, under the invoices waiting for a decision.

const STATES = ["beyond", "waiting", "held"] as const;
type State = (typeof STATES)[number];

/** What the firm asks for now, the worst first; null where nothing does. */
const stateOf = (r: FirmRow): State | null =>
  r.figures.left.isNegative() ? "beyond" : r.figures.waiting.gt(0) ? "waiting" : r.figures.held.gt(0) ? "held" : null;

export function SubcontractsGrid({
  t,
  lang,
  rows,
  names,
  colours,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly FirmRow[];
  names: ReadonlyMap<string, string>;
  colours: ReadonlyMap<string, number>;
  open: (firm: string) => void;
}) {
  const columns = useMemo((): GridColumn<FirmRow>[] => {
    const u = t.subcontracts;
    const w = t.grid.subcontracts;
    const money = (key: string, name: string, pick: (r: FirmRow) => { toFixed: () => string } | null): GridColumn<FirmRow> => ({
      key,
      name,
      kind: "amount",
      width: 116,
      value: (r) => pick(r)?.toFixed() ?? null,
    });
    return [
      {
        key: "firm",
        name: u.firm,
        kind: "text",
        width: 210,
        grow: true,
        opens: true,
        strong: true,
        value: (r) => r.firm.body.name,
        cell: (r) => (
          <>
            {r.firm.head.project ? <ProjectMark colour={colours.get(r.firm.head.project)} /> : null}
            <span className="truncate">{r.firm.body.name}</span>
          </>
        ),
      },
      {
        key: "project",
        name: u.filter,
        kind: "text",
        width: 200,
        value: (r) => (r.firm.head.project ? [r.firm.head.project, names.get(r.firm.head.project)].filter(Boolean).join(" ") : null),
      },
      { key: "trade", name: w.trade, kind: "text", width: 130, value: (r) => r.firm.body.trade || null },
      {
        key: "state",
        name: w.state,
        kind: "choice",
        width: 140,
        options: STATES.map((key) => ({ key, name: w[key] })),
        value: stateOf,
        cell: (r) => {
          const state = stateOf(r);
          return state === null ? null : (
            <StateChip
              tone={({ beyond: "bad", waiting: "out", held: "warn" } as const)[state]}
              icon={({ beyond: "attention", waiting: "check", held: "pending" } as const)[state]}
              className="-ml-1"
            >
              {w[state]}
            </StateChip>
          );
        },
      },
      {
        key: "progress",
        name: u.table.progress,
        kind: "percent",
        width: 150,
        value: (r) => r.figures.progress?.percent.toFixed() ?? null,
        cell: (r) => {
          const p = r.figures.progress?.percent ?? null;
          return (
            <ShareCell
              percent={p?.toNumber() ?? null}
              said={p === null ? "" : formatPercent(lang, p.toFixed(4), 0)}
              colour={colours.get(r.firm.head.project ?? "")}
            />
          );
        },
        about: (r) =>
          r.figures.progress === null
            ? u.chart.notMeasured
            : r.partName
              ? u.table.measuredBy.replace("{part}", r.partName)
              : u.table.byOffice,
      },
      money("contract", u.table.contract, (r) => r.figures.contract),
      money("invoiced", u.table.invoiced, (r) => r.figures.invoiced),
      money("approved", u.table.approved, (r) => r.figures.approved),
      money("waiting", w.toDecide, (r) => (r.figures.waiting.isZero() ? null : r.figures.waiting)),
      money("retained", u.table.retained, (r) => r.figures.retained),
      { ...money("left", u.table.left, (r) => r.figures.left), strong: true, tone: (r) => (r.figures.left.isNegative() ? "bad" : null) },
    ];
  }, [t, lang, names, colours]);
  return (
    <Grid
      t={t}
      lang={lang}
      place="subcontracts"
      label={t.app.subcontracts}
      columns={columns}
      kept={1}
      rows={rows}
      rowKey={(r) => r.firm.head.id}
      rowName={(r) => r.firm.body.name}
      open={(r) => open(r.firm.head.id)}
    />
  );
}
