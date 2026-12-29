import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { type ReactNode, useMemo, useRef } from "react";
import { DoneBar } from "../components/done-bar.tsx";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { ShareCell } from "../components/share-cell.tsx";
import { type ChipTone, StateChip } from "../components/state-chip.tsx";
import { Tile } from "../components/tile.tsx";
import { Months } from "../components/tile-months.tsx";
import { useDone } from "../components/use-done.ts";
import { STATUS_ICON } from "../components.tsx";
import { currentMonth } from "../lib/finances.ts";
import { forecastOf } from "../lib/forecast.ts";
import { heldRole } from "../lib/held.ts";
import { capabilities, type Figure, type ProjectRow, type Status } from "../lib/ipc.ts";
import { margins } from "../lib/key-figures.ts";
import { currentPhase, localToday, PHASES, type Phase, phaseName } from "../lib/phases.ts";
import { monthPoints, percentOf } from "../lib/pictures.ts";
import { portfolioMonths, withoutMonths } from "../lib/portfolio-months.ts";
import { problemText } from "../lib/problems.ts";
import { projectColours } from "../lib/project-colours.ts";
import { demoPerson } from "../lib/records.ts";
import { useResponsible } from "../lib/responsible.ts";
import { STATUS_ORDER } from "../lib/sort.ts";
import type { PortalSession } from "../lib/web/portal.ts";
import { projectColumns } from "./grid-columns.tsx";
import type { Phasing } from "./phase.tsx";
import { personColumn } from "./responsible-columns.tsx";

// Projekter on a computer (components/grid.tsx): every project a row, its figures beside each other as in the Budgetark they
// come from, and its phase changed where it stands. Under it, all of them together through the months.

export const STATUS_CHIP: Readonly<Record<Status, ChipTone>> = {
  "over-budget": "bad",
  "needs-attention": "warn",
  "on-track": "good",
  "economic-not-read": "plain",
  "no-budgetark": "plain",
  "not-in-economic": "plain",
  "budget-only": "plain",
  closed: "plain",
};

const amountOf = (f: Figure) => (f.state === "known" ? f.amount : null);
const below = (f: Figure) => (f.state === "known" && f.amount.startsWith("-") ? "bad" : null);

export function ProjectsGrid({
  t,
  lang,
  projects,
  shown,
  tools,
  phasing,
  open,
  session,
}: {
  t: DesktopUi;
  lang: Lang;
  projects: readonly ProjectRow[];
  /** Those the tab and the search leave. */
  shown: readonly ProjectRow[];
  tools: ReactNode;
  phasing: Phasing;
  open: (key: string) => void;
  /** Whose people run and sell them (lib/responsible.ts): the organization signed in to; null in the demo. */
  session: PortalSession | null;
}) {
  const w = t.grid.projects;
  const colours = useMemo(() => projectColours(projects.map((p) => p.number)), [projects]);
  const [months, without] = useMemo(() => {
    const all = portfolioMonths(projects);
    return [monthPoints(all.finances, currentMonth(new Date())), withoutMonths(all)];
  }, [projects]);
  const { hand, say } = useDone();
  const who = useResponsible(
    { orgId: session?.orgId ?? null, role: session ? heldRole(session) : capabilities.demo ? demoPerson().role : null },
    t.responsible.title,
  );
  const responsible = useRef(who);
  responsible.current = who;
  const takeBack = useRef(phasing.undo);
  takeBack.current = phasing.undo;
  const setPhase = useRef(phasing.set);
  setPhase.current = phasing.set;

  const phasesKnown = phasing.ready && phasing.problem === null;
  const columns = useMemo((): GridColumn<ProjectRow>[] => {
    const moved = new Map(margins(projects).rows.map((m) => [m.key, m]));
    const companies = [...new Map(projects.flatMap((p) => (p.economic ? [[p.economic.connectionId, p.economic.connectionName]] : [])))]
      .map(([key, name]) => ({ key, name }))
      .sort((a, b) => a.name.localeCompare(b.name, "da"));
    const ends = new Map(projects.map((p) => [p.key, forecastOf(p)]));
    const money = (
      key: string,
      name: string,
      pick: (p: ProjectRow) => Figure,
      more: Partial<GridColumn<ProjectRow>> = {},
    ): GridColumn<ProjectRow> => ({
      key,
      name,
      kind: "amount",
      width: 112,
      value: (p) => amountOf(pick(p)),
      tone: (p) => below(pick(p)),
      // Where it is from, or why there is none.
      about: (p) => {
        const f = pick(p);
        return f.state === "missing" ? t.missing[f.reason] : t.source[f.source];
      },
      ...more,
    });
    return [
      ...projectColumns<ProjectRow>(t, (p) => ({ number: p.number, name: p.name || p.number }), colours),
      {
        key: "status",
        name: t.columns.status,
        kind: "choice",
        width: 158,
        options: (Object.keys(STATUS_ORDER) as Status[])
          .sort((a, b) => STATUS_ORDER[a] - STATUS_ORDER[b])
          .map((key) => ({ key, name: t.status[key] })),
        value: (p) => p.status,
        cell: (p) => (
          <StateChip tone={STATUS_CHIP[p.status]} icon={STATUS_ICON[p.status]} className="-ml-1">
            {t.status[p.status]}
          </StateChip>
        ),
        about: (p) => (p.plan?.problems[0] ? problemText(lang, p.plan.problems[0]) : null),
      },
      ...(phasesKnown
        ? [
            {
              key: "phase",
              name: t.phases.column,
              kind: "choice",
              width: 128,
              options: PHASES.map((key) => ({ key, name: phaseName(lang, key) })),
              value: (p) => currentPhase(phasing.changes, p.number)?.phase ?? null,
              edit: {
                may: () => phasing.may,
                save: async (p, phase) => {
                  if (phase === null) return null;
                  const wrong = await setPhase.current(p.number, p.name, phase as Phase, localToday());
                  if (wrong !== null) return t.phases.notRead;
                  say(fill(t.grid.changed, { name: p.name || p.number, value: phaseName(lang, phase as Phase) }), async () =>
                    (await takeBack.current()) === null ? t.phases.undone : t.phases.notRead,
                  );
                  return null;
                },
              },
            } satisfies GridColumn<ProjectRow>,
          ]
        : []),
      ...(who
        ? [
            personColumn<ProjectRow>(
              t,
              who,
              projects,
              {
                key: "manager",
                value: (p) => who.manager(p.number),
                change: (p, person) => ({ of: "project", project: p.number, role: "manager", person }),
                name: (p) => p.name || p.number,
              },
              () => ({ who: responsible.current, say }),
            ),
            personColumn<ProjectRow>(
              t,
              who,
              projects,
              {
                key: "seller",
                value: (p) => who.seller(p.number)?.person ?? null,
                about: (p) => (who.seller(p.number)?.fromQuote ? t.responsible.fromQuote : null),
                change: (p, person) => ({ of: "project", project: p.number, role: "seller", person }),
                name: (p) => p.name || p.number,
              },
              () => ({ who: responsible.current, say }),
            ),
          ]
        : []),
      money("revenue", t.columns.revenue, (p) => p.revenue),
      money("budget", w.budget, (p) => p.costBudget),
      money("spent", w.spent, (p) => p.costToDate, { width: 104 }),
      {
        key: "used",
        name: w.used,
        kind: "percent",
        width: 148,
        value: (p) => {
          const used = percentOf(p.costToDate, p.costBudget);
          return used === null ? null : String(used);
        },
        cell: (p) => {
          const used = percentOf(p.costToDate, p.costBudget);
          return <ShareCell percent={used} said={used === null ? "" : `${Math.round(used)} %`} colour={colours.get(p.number)} />;
        },
      },
      money("left", w.left, (p) => p.budgetLeft),
      money("invoiced", t.columns.invoiced, (p) => p.invoiced),
      money("toInvoice", w.toInvoice, (p) => p.leftToInvoice, { tone: undefined }),
      money("result", w.result, (p) => ends.get(p.key)?.result ?? { state: "missing", reason: "incomplete" }, { width: 118 }),
      {
        key: "margin",
        name: w.margin,
        kind: "percent",
        width: 76,
        value: (p) => ends.get(p.key)?.ratio ?? null,
        tone: (p) => (ends.get(p.key)?.ratio?.startsWith("-") ? "bad" : null),
      },
      // How far what is expected is from the project's own budget (Budget PROJEKT), in points of DG and in kroner: the plan's own
      // way to put the projects in order.
      {
        key: "marginMoved",
        name: w.marginMoved,
        kind: "points",
        width: 136,
        value: (p) => moved.get(p.key)?.moved.toFixed(1) ?? null,
        tone: (p) => (moved.get(p.key)?.moved.lt(0) ? "bad" : null),
      },
      {
        key: "resultMoved",
        name: w.resultMoved,
        kind: "amount",
        width: 136,
        value: (p) => {
          const m = moved.get(p.key);
          return m ? m.expected.minus(m.sold).toFixed() : null;
        },
        tone: (p) => {
          const m = moved.get(p.key);
          return m?.expected.lt(m.sold) ? "bad" : null;
        },
      },
      // Whose books it is in, where there is more than one company. By its id, so that a view kept on the computer never holds
      // the company's name.
      ...(companies.length > 1
        ? [
            {
              key: "company",
              name: w.company,
              kind: "choice",
              width: 160,
              options: companies,
              value: (p) => p.economic?.connectionId ?? null,
            } satisfies GridColumn<ProjectRow>,
          ]
        : []),
    ];
  }, [t, lang, w, projects, colours, phasing.changes, phasing.may, phasesKnown, say, who]);

  return (
    <>
      <Grid
        t={t}
        lang={lang}
        place="projects"
        label={t.app.projects}
        columns={columns}
        kept={2}
        rows={shown}
        all={projects.length}
        rowKey={(p) => p.key}
        rowName={(p) => p.name || p.number}
        open={(p) => open(p.key)}
        plain={{ sort: { key: "status", descending: false } }}
        tools={tools}
      />
      {months.length > 1 ? (
        <div className="tiles mt-4">
          <Tile name={t.tiles.everyProject} className="tile-months every min-h-[260px]">
            <Months t={t} lang={lang} points={months} tall without={without} />
          </Tile>
        </div>
      ) : null}
      <DoneBar t={t} hand={hand} />
    </>
  );
}
