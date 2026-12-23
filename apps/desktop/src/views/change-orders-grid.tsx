import type { Dec } from "@omnie/finance";
import type { DesktopUi, Lang } from "@omnie/localization";
import { type ReactNode, useMemo } from "react";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { type ChipTone, StateChip } from "../components/state-chip.tsx";
import type { IconName } from "../icons.tsx";
import type { ChangeOrderStatus } from "../lib/change-order.ts";
import type { Register } from "../lib/change-orders.ts";
import { projectColumns } from "./grid-columns.tsx";

// Tillæg on a computer (components/grid.tsx): the change orders kept in Omnie, and those the Budgetarks hold, each in a grid of
// its own, as what is known of them isn't the same.

const STATUS: Readonly<Record<ChangeOrderStatus, readonly [ChipTone, IconName]>> = {
  signed: ["good", "check"],
  submitted: ["warn", "signature"],
  disputed: ["bad", "attention"],
  draft: ["plain", "rename"],
  rejected: ["plain", "close"],
  withdrawn: ["plain", "close"],
};

export interface ChangeRow {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly order: string;
  readonly what: string | null;
  readonly revenue: Dec;
  readonly cost: Dec;
  readonly margin: Dec;
  readonly status: ChangeOrderStatus;
  readonly inBudget: boolean | null;
  readonly unsaved: boolean;
  readonly open: () => void;
}

export function ChangeRecordsGrid({
  t,
  lang,
  rows,
  all,
  colours,
  tools,
}: {
  t: DesktopUi;
  lang: Lang;
  rows: readonly ChangeRow[];
  all: number;
  colours: ReadonlyMap<string, number>;
  tools: ReactNode;
}) {
  const columns = useMemo((): GridColumn<ChangeRow>[] => {
    const r = t.changeOrderRecords;
    const w = t.grid.changes;
    const money = (key: string, name: string, pick: (x: ChangeRow) => Dec): GridColumn<ChangeRow> => ({
      key,
      name,
      kind: "amount",
      width: 116,
      value: (x) => pick(x).toFixed(),
      tone: (x) => (pick(x).isNegative() ? "bad" : null),
    });
    return [
      { key: "order", name: r.columns.order, kind: "text", width: 118, opens: true, strong: true, value: (x) => x.order },
      ...projectColumns<ChangeRow>(t, (x) => ({ number: x.project, name: x.name }), colours, false).map((c) => ({ ...c, strong: false })),
      {
        key: "status",
        name: r.columns.status,
        kind: "choice",
        width: 162,
        options: (["submitted", "disputed", "draft", "signed", "rejected", "withdrawn"] as const).map((key) => ({
          key,
          name: r.status[key],
        })),
        value: (x) => x.status,
        cell: (x) => (
          <StateChip tone={STATUS[x.status][0]} icon={STATUS[x.status][1]} className="-ml-1">
            {r.status[x.status]}
          </StateChip>
        ),
        about: (x) => (x.unsaved ? r.notSaved : null),
      },
      { key: "what", name: t.changeOrders.change, kind: "text", width: 280, value: (x) => x.what },
      { ...money("revenue", r.columns.revenue, (x) => x.revenue), strong: true },
      money("cost", r.columns.cost, (x) => x.cost),
      money("margin", r.columns.margin, (x) => x.margin),
      {
        key: "inBudget",
        name: w.inBudget,
        kind: "choice",
        width: 120,
        options: [
          { key: "no", name: w.missing },
          { key: "yes", name: w.taken },
        ],
        value: (x) => (x.inBudget === null ? null : x.inBudget ? "yes" : "no"),
        tone: (x) => (x.inBudget === false ? "warn" : null),
      },
    ];
  }, [t, colours]);
  return (
    <Grid
      t={t}
      lang={lang}
      place="change-order-records"
      label={t.app.changeOrders}
      columns={columns}
      rows={rows}
      all={all}
      rowKey={(x) => x.key}
      rowName={(x) => x.order}
      open={(x) => x.open()}
      tools={tools}
    />
  );
}

type Entry = Register["entries"][number];

export function ChangeSheetsGrid({
  t,
  lang,
  entries,
  all,
  colours,
  tools,
  invoiced,
  why,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  entries: readonly Entry[];
  all: number;
  colours: ReadonlyMap<string, number>;
  tools: ReactNode;
  /** Whether one is invoiced, in the page's own words. */
  invoiced: (e: Entry) => string;
  /** Why an amount isn't one; null where it is. */
  why: (e: Entry) => string | null;
  open: (key: string) => void;
}) {
  const columns = useMemo((): GridColumn<Entry>[] => {
    const c = t.changeOrders;
    const w = t.grid.changes;
    const states = [...new Set(entries.map(invoiced))];
    return [
      ...projectColumns<Entry>(t, (e) => ({ number: e.row.number, name: e.row.name || e.row.number }), colours),
      { key: "what", name: c.change, kind: "text", width: 330, value: (e) => e.order.label },
      {
        key: "amount",
        name: c.amount,
        kind: "amount",
        width: 118,
        strong: true,
        value: (e) => (e.order.amount.state === "amount" ? e.order.amount.amount : null),
        tone: (e) => (e.order.amount.state === "amount" && e.order.amount.amount.startsWith("-") ? "bad" : null),
        about: why,
      },
      {
        // One without the unsigned mark is never said to be signed: the sheet has no signature to say so.
        key: "signed",
        name: c.signed,
        kind: "choice",
        width: 164,
        options: [
          { key: "no", name: w.no },
          { key: "unmarked", name: w.unmarked },
        ],
        value: (e) => (e.order.signed ? "unmarked" : "no"),
        cell: (e) =>
          e.order.signed ? (
            <span className="text-ink-3">{w.unmarked}</span>
          ) : (
            <StateChip tone="warn" icon="signature" className="-ml-1">
              {w.no}
            </StateChip>
          ),
      },
      {
        key: "invoiced",
        name: c.invoiced,
        kind: "choice",
        width: 150,
        options: states.map((name) => ({ key: name, name })),
        value: invoiced,
      },
      { key: "cell", name: w.cell, kind: "text", width: 72, value: (e) => e.order.cell },
    ];
  }, [t, colours, entries, invoiced, why]);
  return (
    <Grid
      t={t}
      lang={lang}
      place="change-orders"
      label={t.changeOrderRecords.sheets}
      columns={columns}
      kept={2}
      rows={entries}
      all={all}
      rowKey={(e) => `${e.row.key} ${e.order.cell}`}
      rowName={(e) => e.order.label}
      open={(e) => open(e.row.key)}
      tools={tools}
    />
  );
}
