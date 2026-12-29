import type { Dec } from "@omnie/finance";
import { type DesktopUi, formatPercent, type Lang } from "@omnie/localization";
import { useMemo } from "react";
import { FindBar } from "../components/find-bar.tsx";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { ShareCell } from "../components/share-cell.tsx";
import { StateChip } from "../components/state-chip.tsx";
import type { FindIn } from "../lib/find.ts";
import { projectColours } from "../lib/project-colours.ts";
import type { StadeRow } from "../lib/stade-record.ts";
import { useFind } from "../lib/use-find.ts";
import { projectColumns } from "./grid-columns.tsx";

// Stade on a computer (components/grid.tsx): each project's completion as a bar in its colour, the work done beside what was
// invoiced, and how far they are apart.

export interface StadeLine {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly last: StadeRow | null;
  /** How many things there are to look at in it. */
  readonly look: number;
  readonly unsaved: boolean;
  readonly open: () => void;
}
const STATES = ["under", "over", "even", "unknown"] as const;
const stateOf = (r: StadeLine): (typeof STATES)[number] | null => (r.last === null ? null : (r.last.billing?.state ?? "unknown"));

export function StadeGrid({
  t,
  lang,
  stades,
  numbers,
}: {
  t: DesktopUi;
  lang: Lang;
  stades: readonly StadeLine[];
  numbers: readonly string[];
}) {
  const columns = useMemo((): GridColumn<StadeLine>[] => {
    const w = t.grid.stade;
    const s = t.stade;
    const colours = projectColours(numbers);
    const money = (key: string, name: string, pick: (r: StadeLine) => Dec | null): GridColumn<StadeLine> => ({
      key,
      name,
      kind: "amount",
      width: 120,
      value: (r) => pick(r)?.toFixed() ?? null,
    });
    return [
      ...projectColumns<StadeLine>(t, (r) => ({ number: r.project, name: r.name }), colours),
      {
        key: "percent",
        name: w.percent,
        kind: "percent",
        width: 170,
        value: (r) => r.last?.percent?.toFixed() ?? null,
        cell: (r) => {
          const p = r.last?.percent ?? null;
          return (
            <ShareCell
              percent={p?.toNumber() ?? null}
              said={p === null ? "" : formatPercent(lang, p.toFixed(4), 0)}
              colour={colours.get(r.project ?? "")}
            />
          );
        },
        about: (r) => (r.unsaved ? s.notSaved : null),
      },
      {
        key: "month",
        name: w.month,
        kind: "month",
        width: 118,
        value: (r) => r.last?.month ?? null,
      },
      {
        key: "state",
        name: w.state,
        kind: "choice",
        width: 128,
        options: STATES.map((key) => ({ key, name: w[key] })),
        value: stateOf,
        cell: (r) => {
          const state = stateOf(r);
          if (state === null) return null;
          return (
            <StateChip
              tone={state === "under" || state === "over" ? "warn" : state === "even" ? "good" : "plain"}
              icon={({ under: "attention", over: "forward", even: "check", unknown: "notRead" } as const)[state]}
              className="-ml-1"
            >
              {w[state]}
            </StateChip>
          );
        },
      },
      money("earned", s.columns.earned, (r) => r.last?.earned ?? null),
      money("invoiced", s.columns.invoiced, (r) => r.last?.invoiced?.amount ?? null),
      { ...money("difference", w.difference, (r) => r.last?.billing?.difference ?? null), strong: true },
      {
        key: "look",
        name: w.look,
        kind: "text",
        width: 96,
        value: (r) => (r.look === 0 ? null : String(r.look)),
      },
    ];
  }, [t, lang, numbers]);
  const inside = useMemo((): FindIn<StadeLine> => {
    const w = t.grid.stade;
    return {
      text: (r) => [r.project, r.name],
      amount: (r) => r.last?.billing?.difference.abs().toNumber() ?? null,
      facets: [{ key: "state", label: w.state, of: stateOf, name: (v) => w[v as (typeof STATES)[number]], order: STATES }],
    };
  }, [t]);
  const { find, set, shown } = useFind("stade", stades, inside, (r) => r.key);
  return (
    <Grid
      t={t}
      lang={lang}
      place="stade"
      label={t.app.stade}
      columns={columns}
      kept={2}
      rows={shown}
      tools={<FindBar t={t} rows={stades} shown={shown.length} inside={inside} find={find} set={set} />}
      rowKey={(r) => r.key}
      rowName={(r) => r.name}
      open={(r) => r.open()}
    />
  );
}
