import type { Dec, PaymentMilestone } from "@omnie/finance";
import { type DesktopUi, fill, formatDateShort, formatPercent, type Lang } from "@omnie/localization";
import { useMemo, useRef } from "react";
import { DoneBar } from "../components/done-bar.tsx";
import { FindBar } from "../components/find-bar.tsx";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { ShareCell } from "../components/share-cell.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { useDone } from "../components/use-done.ts";
import type { FindIn } from "../lib/find.ts";
import { nextParts, overdueOn } from "../lib/payment-plan-record.ts";
import { projectColours } from "../lib/project-colours.ts";
import { useFind } from "../lib/use-find.ts";
import { projectColumns } from "./grid-columns.tsx";

// Betalingsplaner on a computer (components/grid.tsx): each plan a row, how much of it is invoiced as a bar in its project's
// colour, and the day of its next instalment changed where it stands.

export interface PlanRow {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly contract: Dec | null;
  readonly planned: Dec;
  readonly invoiced: Dec;
  readonly toInvoice: Dec;
  readonly next: PaymentMilestone | null;
  /** What is wrong with it, or that it isn't saved; null where nothing is. */
  readonly look: string | null;
  /** Its next instalment's day may be changed here. */
  readonly movable: boolean;
  readonly open: () => void;
}
const STATES = ["late", "coming", "done"] as const;
const stateOf = (r: PlanRow, today: string): (typeof STATES)[number] =>
  r.next === null ? "done" : overdueOn(r.next, today) ? "late" : "coming";

export function PaymentPlansGrid({
  t,
  lang,
  plans,
  numbers,
  today,
  move,
}: {
  t: DesktopUi;
  lang: Lang;
  plans: readonly PlanRow[];
  numbers: readonly string[];
  today: string;
  /** Keeps an instalment's new day. What went wrong, or null. */
  move: (key: string, milestone: string, due: string) => Promise<string | null>;
}) {
  const { hand, say } = useDone();
  const keep = useRef(move);
  keep.current = move;
  const columns = useMemo((): GridColumn<PlanRow>[] => {
    const w = t.grid.plans;
    const c = t.paymentPlans.columns;
    const colours = projectColours(numbers);
    const money = (key: string, name: string, pick: (r: PlanRow) => Dec | null): GridColumn<PlanRow> => ({
      key,
      name,
      kind: "amount",
      width: 116,
      value: (r) => pick(r)?.toFixed() ?? null,
    });
    const share = (r: PlanRow) => (r.planned.isZero() ? null : r.invoiced.dividedBy(r.planned).times(100));
    return [
      ...projectColumns<PlanRow>(t, (r) => ({ number: r.project, name: r.name }), colours),
      {
        key: "state",
        name: w.state,
        kind: "choice",
        width: 122,
        options: STATES.map((key) => ({ key, name: w[key] })),
        value: (r) => stateOf(r, today),
        cell: (r) => {
          const state = stateOf(r, today);
          return (
            <StateChip
              tone={state === "late" ? "bad" : state === "done" ? "good" : "plain"}
              icon={state === "late" ? "attention" : state === "done" ? "check" : "pending"}
              className="-ml-1"
            >
              {w[state]}
            </StateChip>
          );
        },
        about: (r) => r.look,
      },
      money("contract", c.contract, (r) => r.contract),
      money("planned", c.planned, (r) => r.planned),
      money("invoiced", c.invoiced, (r) => r.invoiced),
      {
        key: "share",
        name: w.share,
        kind: "percent",
        width: 152,
        value: (r) => share(r)?.toDecimalPlaces(4).toFixed() ?? null,
        cell: (r) => {
          const s = share(r);
          return (
            <ShareCell
              percent={s?.toNumber() ?? null}
              said={s === null ? "" : formatPercent(lang, s.toFixed(4), 0)}
              colour={colours.get(r.project ?? "")}
            />
          );
        },
      },
      { ...money("toInvoice", c.toInvoice, (r) => r.toInvoice), strong: true },
      {
        key: "next",
        name: w.next,
        kind: "date",
        width: 124,
        value: (r) => r.next?.due ?? null,
        tone: (r) => (overdueOn(r.next, today) ? "bad" : null),
        edit: {
          may: (r) => r.movable && r.next !== null,
          save: async (r, due) => {
            const { next } = r;
            if (next === null || due === null) return null;
            const wrong = await keep.current(r.key, next.id, due);
            if (wrong !== null) return wrong;
            const was = next.due;
            say(
              fill(t.grid.changed, { name: r.name, value: `${next.name.trim() || w.next} ${formatDateShort(lang, due)}` }),
              was === null
                ? undefined
                : async () => (await keep.current(r.key, next.id, was)) ?? fill(t.grid.changedBack, { name: r.name }),
            );
            return null;
          },
        },
      },
      {
        key: "what",
        name: w.what,
        kind: "text",
        width: 260,
        value: (r) => {
          if (r.next === null) return null;
          const { when, name } = nextParts(t, lang, r.next, today);
          // One without a day says when it falls in words: "Ved aflevering".
          return r.next.due === null && when !== null ? `${name ?? ""} · ${when}` : name;
        },
      },
    ];
  }, [t, lang, numbers, today, say]);
  const inside = useMemo((): FindIn<PlanRow> => {
    const w = t.grid.plans;
    return {
      text: (r) => [r.project, r.name, r.next?.name],
      amount: (r) => r.toInvoice.toNumber(),
      facets: [{ key: "state", label: w.state, of: (r) => stateOf(r, today), name: (v) => w[v as (typeof STATES)[number]], order: STATES }],
    };
  }, [t, today]);
  const { find, set, shown } = useFind("payment-plans", plans, inside, (r) => r.key);
  return (
    <>
      <Grid
        t={t}
        lang={lang}
        place="payment-plans"
        label={t.app.paymentPlans}
        columns={columns}
        kept={2}
        rows={shown}
        tools={<FindBar t={t} rows={plans} shown={shown.length} inside={inside} find={find} set={set} />}
        rowKey={(r) => r.key}
        rowName={(r) => r.name}
        open={(r) => r.open()}
        plain={{ sort: { key: "state", descending: false } }}
      />
      <DoneBar t={t} hand={hand} />
    </>
  );
}
