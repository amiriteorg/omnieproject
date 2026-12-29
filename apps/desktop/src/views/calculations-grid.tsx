import type { QuoteStage } from "@omnie/finance";
import type { DesktopUi, Lang } from "@omnie/localization";
import { useMemo } from "react";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { projectColours } from "../lib/project-colours.ts";
import { ProjectMark } from "./grid-columns.tsx";
import { StageMark } from "./quote-card.tsx";

// Kalkulationer on a computer (components/grid.tsx). Where a quote stands is changed in Tilbud, or in the calculation itself.

export interface CalculationLine {
  readonly key: string;
  readonly title: string;
  readonly project: { readonly number: string; readonly name: string } | null;
  /** In kroner; null where it has none, or one in another currency, which `about` then says. */
  readonly price: string | null;
  readonly about: string | null;
  readonly stage: QuoteStage;
  readonly state: string;
  readonly saved: string | null;
  readonly by: string | null;
  readonly unsaved: boolean;
  readonly open: () => void;
}

export function CalculationsGrid({
  t,
  lang,
  lines,
  numbers,
}: {
  t: DesktopUi;
  lang: Lang;
  lines: readonly CalculationLine[];
  numbers: readonly string[];
}) {
  const columns = useMemo((): GridColumn<CalculationLine>[] => {
    const w = t.grid.calculations;
    const c = t.calculation;
    const colours = projectColours(numbers);
    // What it is called where it stands, in the order the lines first say them: the stages', and the calculation's own.
    const states = [...new Set(lines.map((l) => l.state))];
    return [
      {
        key: "title",
        name: c.columns.title,
        kind: "text",
        width: 240,
        grow: true,
        opens: true,
        strong: true,
        value: (l) => l.title,
      },
      {
        key: "state",
        name: c.columns.state,
        kind: "choice",
        width: 150,
        options: states.map((name) => ({ key: name, name })),
        value: (l) => l.state,
        cell: (l) => (
          <StateChip tone={l.stage === "won" ? "good" : l.stage === "sent" ? "out" : "plain"} className="-ml-1">
            <span className="flex items-center gap-1.5">
              <StageMark stage={l.stage} className="size-[13px]" />
              {l.state}
            </span>
          </StateChip>
        ),
        about: (l) => (l.unsaved ? c.unsaved : null),
      },
      { key: "price", name: c.columns.price, kind: "amount", width: 130, strong: true, value: (l) => l.price, about: (l) => l.about },
      {
        key: "project",
        name: c.columns.project,
        kind: "text",
        width: 230,
        value: (l) => (l.project === null ? null : `${l.project.number} ${l.project.name}`.trim()),
        cell: (l) =>
          l.project === null ? null : (
            <>
              <ProjectMark colour={colours.get(l.project.number)} />
              <span className="truncate">{`${l.project.number} ${l.project.name}`}</span>
            </>
          ),
      },
      { key: "saved", name: w.on, kind: "date", width: 128, value: (l) => l.saved },
      { key: "by", name: w.by, kind: "text", width: 150, value: (l) => l.by },
    ];
  }, [t, numbers, lines]);
  return (
    <Grid
      t={t}
      lang={lang}
      place="calculations"
      label={t.calculation.title}
      columns={columns}
      rows={lines}
      rowKey={(l) => l.key}
      rowName={(l) => l.title}
      open={(l) => l.open()}
    />
  );
}
