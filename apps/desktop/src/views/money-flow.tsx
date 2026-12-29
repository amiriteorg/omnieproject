import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, type Lang, LOCALES } from "@omnie/localization";
import { type CSSProperties, type KeyboardEvent, useCallback, useId, useMemo, useRef, useState } from "react";
import { type LinkShape, type LinkState, SankeyChart, SankeyLink, SankeyNode, useSankey } from "../components/charts/sankey/index.ts";
import { LINK, ROW_LINK } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import { tint } from "../components/tile.tsx";
import { Icon } from "../icons.tsx";
import { headlineMoney } from "../lib/finances.ts";
import { type FlowKind, type FlowProject, gathered, type MoneyFlow, perHundred } from "../lib/money-flow.ts";
import { recall, remember } from "../lib/remember.ts";
import { cn } from "../lib/utils.ts";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";
import { ChartOrTable, Rounded, useWidth, whole } from "./stade-chart.tsx";

// Fra salg til DB (Nøgletal): what the projects are sold for, as bands in their own colours, to the kinds of cost they pay
// for and to the DB that is left. The wider the band, the more kroner. It opens as one flow, every project's together, each
// project a press away in the row over it; "Vis hvert projekt" lays them side by side where there is width for it, and the
// choice is remembered. Pressing a kind of cost says what it takes of every 100 kroner. The sentence over the chart follows. Drawn with components/charts/sankey (adapted from Bklit UI's).

/** At most this many projects and kinds of cost, so each has room for its name: the smallest are taken together. */
const PROJECTS = 8;
const KINDS = 6;
/** One flow, or each project's beside the others: how it is looked at, remembered on this computer. */
const SHOWN = ["one", "each"] as const;
const SHOWN_KEY = "omnie.flow.shown";
/** What is left, among the kinds' keys. */
const DB = "db";
const zero = parseDecimal("0");
const GAIN = { "--tint": "var(--gain-fill)" } as CSSProperties;
const COST = { "--tint": "var(--series-cost)" } as CSSProperties;

/** The kind's name: the sheet's own word, or Omnie's for the ones every sheet has. */
export function kindName(t: DesktopUi, k: Pick<FlowKind, "of" | "label">): string {
  const c = t.keyFigures.flow;
  if (k.of === "sheet") return k.label ?? t.finances.groups.other;
  if (k.of === "unplaced") return c.unplaced;
  if (k.of === "rest") return c.restKinds;
  return t.finances.groups[k.of];
}
const projectName = (t: DesktopUi, p: FlowProject): string =>
  p.count > 1 ? fill(t.keyFigures.flow.restProjects, { count: p.count }) : p.name || p.number;

/** Of every 100 kroner, as said: "31", "0,9". */
const said = (lang: Lang, d: Dec): string =>
  new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 1 }).format(Number(d.toFixed(1))).replace("-", "−");

/** Whole kroner, with their name: "1.021.680 kr." / "DKK 1,021,680". */
const kroner = (lang: Lang, d: Dec): string =>
  new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency: "DKK", maximumFractionDigits: 0 }).format(
    Number(d.toDecimalPlaces(0)),
  );

/** What is chosen: the project given the whole picture, and the kind of cost (or the DB) brought forward. */
interface Chosen {
  readonly project: string | null;
  readonly kind: string | null;
}
const NOTHING: Chosen = { project: null, kind: null };

export function MoneyFlowChart({
  t,
  lang,
  flow: all,
  colours,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  flow: MoneyFlow;
  colours: ReadonlyMap<string, number>;
  open: (key: string) => void;
}) {
  const c = t.keyFigures.flow;
  const everyone = useMemo(() => gathered(all, PROJECTS, KINDS), [all]);
  const [box, width] = useWidth(200);
  const [chosen, setChosen] = useState<Chosen>(NOTHING);
  const [over, setOver] = useState<{ readonly project: string; readonly kind: string } | null>(null);
  const chart = useRef<HTMLDivElement>(null);
  const one = everyone.projects.find((p) => p.key === chosen.project) ?? null;
  const kind = chosen.kind === DB || everyone.kinds.some((k) => k.key === chosen.kind) ? chosen.kind : null;

  const [shownAs, setShownAs] = useState(() => recall(SHOWN_KEY, SHOWN, "one"));
  const narrow = width < 560;
  // One flow at a time: forty bands crossing are a tangle until one knows what to look for. All of them together, or the
  // project pressed in the row over it. On a phone there is no other way; with more width each can be laid beside the others.
  const single = narrow || shownAs === "one";
  const flow = useMemo(
    () => (single ? { ...everyone, projects: one ? [one] : gathered(all, 1, KINDS).projects } : everyone),
    [single, everyone, one, all],
  );
  const nameOf = (p: FlowProject) => (single && !one ? t.tiles.everyProject : projectName(t, p));
  // A name's room: enough for a finger, on a phone and a tablet alike.
  const pitch = width < 340 ? 64 : narrow ? 58 : 46;
  const rows = Math.max(flow.projects.length, flow.kinds.length + 1);
  const height = 24 + pitch * (rows - 1) + (narrow ? 130 : single ? 170 : 300);
  const side = narrow ? Math.min(118, Math.max(104, Math.round(width * 0.33))) : Math.min(220, Math.round(width * 0.27));

  const data = useMemo(() => {
    const shown = one ? [one] : flow.projects;
    return {
      nodes: [
        ...flow.projects.map((p) => ({ id: p.key, side: "from" as const })),
        { id: DB, side: "to" as const },
        ...flow.kinds.map((k) => ({ id: k.key, side: "to" as const })),
      ],
      links: shown.flatMap((p) => [
        // Nothing is left of a project that costs more than it is sold for: its bar says by how much.
        { source: p.key, target: DB, value: Math.max(0, Number(p.db.toFixed(2))) },
        ...flow.kinds.map((k) => ({ source: p.key, target: k.key, value: Number((p.costs.get(k.key) ?? zero).toFixed(2)) })),
      ]),
    };
  }, [flow, one]);

  const colourOf = useMemo(() => new Map(everyone.projects.map((p) => [p.key, tint(colours.get(p.number))])), [everyone, colours]);
  const state = (l: LinkShape): LinkState => {
    if (over) return l.source === over.project && l.target === over.kind ? "lit" : "faded";
    if (kind) return l.target === kind ? "lit" : "faded";
    return "plain";
  };

  const kindOf = (key: string) => (key === DB ? "DB" : kindName(t, flow.kinds.find((k) => k.key === key) ?? { of: "other", label: null }));
  const partOf = (p: FlowProject, key: string) => (key === DB ? p.db : (p.costs.get(key) ?? zero));
  const totalOf = (key: string) =>
    one ? partOf(one, key) : key === DB ? flow.db : (flow.kinds.find((k) => k.key === key)?.amount ?? zero);
  const sold = one ? one.sold : flow.sold;
  const cost = one ? one.cost : flow.cost;
  const db = one ? one.db : flow.db;

  const per = perHundred(kind && kind !== DB ? totalOf(kind) : db, sold);
  const whole100 = perHundred(cost, sold);
  const sentence =
    kind && kind !== DB
      ? fill(c.takes, { amount: said(lang, per ?? zero) })
      : db.isNegative() && !db.isZero()
        ? fill(c.loss, { amount: said(lang, whole100 ?? zero) })
        : fill(c.left, { amount: said(lang, per ?? zero) });

  const about = [one ? projectName(t, one) : null, kind && kind !== DB ? kindOf(kind) : null].filter(Boolean).join(", ");

  const overProject = over ? flow.projects.find((p) => p.key === over.project) : null;
  const pressProject = (key: string) => setChosen((was) => ({ ...was, project: was.project === key ? null : key }));
  const pressKind = (key: string) => setChosen((was) => ({ ...was, kind: was.kind === key ? null : key }));
  const back = () => {
    setChosen(NOTHING);
    setOver(null);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a chart's own group, not a form's fields
    <div
      ref={chart}
      role="group"
      aria-label={c.title}
      className="money-flow min-w-0"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || (chosen.project === null && chosen.kind === null)) return;
        e.preventDefault();
        e.stopPropagation();
        back();
      }}
    >
      <div className="mt-2 flex items-center justify-between gap-3">
        <p
          aria-live="polite"
          className="flow-says m-0 min-w-0 text-balance font-semibold text-lead text-ink leading-[1.3] tracking-[-0.018em] tabular-nums"
        >
          {/* On a phone what is chosen is marked beside its node, and only read aloud here: the sentence stays one line, and the
            chart under the finger where it is. */}
          {about ? <span className={cn(narrow && "sr-only")}>{`${about}: `}</span> : null}
          {sentence}
        </p>
        {narrow || everyone.projects.length < 2 ? null : (
          <QuietButton
            className="flow-shown shrink-0 pointer-coarse:-my-1.5"
            onClick={() => {
              const next = single ? "each" : "one";
              setShownAs(next);
              remember(SHOWN_KEY, next);
              setOver(null);
            }}
          >
            {single ? c.showEach : c.showOne}
          </QuietButton>
        )}
      </div>
      {/* One line, always there, so nothing moves as it changes. */}
      <div className="mt-1 flex min-h-[32px] items-center pointer-coarse:min-h-[44px] justify-between gap-3 text-body text-ink-3 tabular-nums">
        <p className="flow-line m-0 min-w-0 truncate" aria-hidden={over ? "true" : undefined}>
          {over && overProject
            ? `${nameOf(overProject)} → ${kindOf(over.kind)}: ${kroner(lang, partOf(overProject, over.kind))}`
            : fill(c.line, { sold: headlineMoney(lang, sold), db: headlineMoney(lang, db) })}
        </p>
        {one || kind ? (
          <span className="flex shrink-0 items-center gap-3">
            {one && one.count === 1 && !narrow ? (
              <button type="button" className={cn(LINK, "flow-open")} onClick={() => open(one.key)}>
                {t.keyFigures.lookAt.open.project}
              </button>
            ) : null}
            <QuietButton
              onClick={() => {
                back();
                // The button goes as the picture comes back: the keyboard is handed to the chart.
                chart.current?.querySelector<HTMLElement>(".flow-name[tabindex='0']")?.focus({ preventScroll: true });
              }}
            >
              {c.putBack}
            </QuietButton>
          </span>
        ) : null}
      </div>
      {single && everyone.projects.length > 1 ? (
        <fieldset
          aria-label={c.projects}
          className={cn(
            "flow-picks mt-1 mb-0 flex min-w-0 gap-2 border-0 py-1",
            narrow ? "-mx-4 overflow-x-auto px-4 [scrollbar-width:none]" : "mx-0 flex-wrap px-0",
          )}
        >
          {everyone.projects.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={one?.key === p.key}
              onClick={() => pressProject(p.key)}
              style={colourOf.get(p.key) ?? COST}
              className={cn(
                "flow-pick flex shrink-0 cursor-pointer items-center gap-2 rounded-full border-0 bg-surface-2 font-medium text-body text-ink hover:bg-hover",
                narrow ? "h-[44px] px-4" : "h-[32px] px-3 pointer-coarse:h-[44px] pointer-coarse:px-4",
                one?.key === p.key && "outline-2 outline-ink -outline-offset-2 outline-solid",
              )}
            >
              <span aria-hidden="true" className="size-[10px] rounded-full bg-[var(--tint)] forced-colors:bg-[CanvasText]" />
              {projectName(t, p)}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div ref={box} className="mt-3">
        <SankeyChart
          // Another picture altogether, not the one there with most of its bands leaving; and a phone's is another size, so
          // its names don't glide over each other as the width is first known.
          key={narrow ? "phone" : single ? "one" : "each"}
          data={data}
          width={width}
          height={height}
          margin={{ top: 12, bottom: narrow ? 28 : 12, left: side, right: side }}
          nodeWidth={width < 340 ? 6 : narrow ? 8 : 12}
          nodePadding={pitch}
          over={
            <Names
              t={t}
              lang={lang}
              flow={flow}
              one={one}
              whole={single}
              kind={kind}
              over={over}
              side={side}
              pitch={pitch}
              kindOf={kindOf}
              partOf={partOf}
              totalOf={totalOf}
              sold={sold}
              pressProject={pressProject}
              pressKind={pressKind}
            />
          }
        >
          <SankeyLink
            state={state}
            // Everyone's together are in nobody's colour: what is left in the one green, what it costs in grey.
            look={(l) => colourOf.get(l.source) ?? (l.target === DB ? GAIN : COST)}
            className={(l, s) =>
              cn(
                "flow-band fill-[var(--tint)] forced-colors:fill-[CanvasText]",
                s === "faded"
                  ? "opacity-[0.08]"
                  : s === "lit"
                    ? "opacity-90"
                    : l.target === DB
                      ? "opacity-85"
                      : "opacity-[0.26] dark:opacity-[0.36]",
              )
            }
            onHover={(l) => setOver(l ? { project: l.source, kind: l.target } : null)}
            onPress={(l) => {
              setOver(null);
              setChosen((was) =>
                single || was.project === l.source
                  ? { ...was, kind: was.kind === l.target ? null : l.target }
                  : { ...was, project: l.source },
              );
            }}
          />
          <SankeyNode
            look={(n) => (n.side === "from" ? (colourOf.get(n.id) ?? COST) : undefined)}
            className={(n) =>
              cn(
                "forced-colors:fill-[CanvasText]",
                n.side === "from" ? "fill-[var(--tint)]" : n.id === DB ? "fill-gain" : "fill-[var(--ink-3)]",
              )
            }
            part={(n) => {
              const p = flow.projects.find((x) => x.key === n.id);
              return p?.db.isNegative() && p.cost.gt(0) ? Number(p.db.abs().dividedBy(p.cost)) : 0;
            }}
            partClass="fill-bad"
          />
        </SankeyChart>
      </div>
    </div>
  );
}

/** The names over the drawing, each a button at its node: the projects at the left, what is left and the kinds of cost at
 * the right. Each side is one stop for Tab; the arrows go through it, and across. */
function Names({
  t,
  lang,
  flow,
  one,
  whole,
  kind,
  over,
  side,
  pitch,
  kindOf,
  partOf,
  totalOf,
  sold,
  pressProject,
  pressKind,
}: {
  t: DesktopUi;
  lang: Lang;
  flow: MoneyFlow;
  one: FlowProject | null;
  /** One flow at a time, chosen in the row over it: its name is a name, not a button. */
  whole: boolean;
  kind: string | null;
  over: { readonly project: string; readonly kind: string } | null;
  side: number;
  pitch: number;
  kindOf: (key: string) => string;
  partOf: (p: FlowProject, key: string) => Dec;
  totalOf: (key: string) => Dec;
  sold: Dec;
  pressProject: (key: string) => void;
  pressKind: (key: string) => void;
}) {
  const c = t.keyFigures.flow;
  const { placed, margin } = useSankey();
  const id = useId();
  const [at, setAt] = useState<Readonly<Record<"from" | "to", string | null>>>({ from: null, to: null });
  const middle = useMemo(() => new Map(placed.nodes.map((n) => [n.id, (n.y0 + n.y1) / 2 + margin.top])), [placed, margin]);
  const lists: Record<"from" | "to", string[]> = {
    from: whole ? [] : flow.projects.map((p) => p.key),
    to: [DB, ...flow.kinds.map((k) => k.key)],
  };
  const stop = (of: "from" | "to") => {
    const kept = at[of];
    return kept !== null && lists[of].includes(kept) ? kept : lists[of][0];
  };
  const box = useRef<HTMLDivElement>(null);
  const go = useCallback((of: "from" | "to", key: string | undefined) => {
    if (key === undefined) return;
    setAt((was) => ({ ...was, [of]: key }));
    for (const b of box.current?.querySelectorAll<HTMLElement>(`[data-side="${of}"]`) ?? []) if (b.dataset.key === key) b.focus();
  }, []);
  const keys = (e: KeyboardEvent, of: "from" | "to", key: string) => {
    const list = lists[of];
    const i = list.indexOf(key);
    const across = of === "from" ? "to" : "from";
    const near = () => {
      const y = middle.get(key) ?? 0;
      return [...lists[across]].sort((a, b) => Math.abs((middle.get(a) ?? 0) - y) - Math.abs((middle.get(b) ?? 0) - y))[0];
    };
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowDown") go(of, list[Math.min(list.length - 1, i + 1)]);
    else if (e.key === "ArrowUp") go(of, list[Math.max(0, i - 1)]);
    else if (e.key === "Home") go(of, list[0]);
    else if (e.key === "End") go(of, list.at(-1));
    else if (e.key === (of === "from" ? "ArrowRight" : "ArrowLeft")) go(across, near());
    else return;
    e.preventDefault();
  };
  const name = (
    of: "from" | "to",
    key: string,
    pressed: boolean,
    quiet: boolean,
    press: () => void,
    content: React.ReactNode,
    style?: CSSProperties,
  ) => (
    <li key={key}>
      <button
        type="button"
        data-side={of}
        data-key={key}
        tabIndex={stop(of) === key ? 0 : -1}
        aria-pressed={pressed}
        onClick={() => {
          setAt((was) => ({ ...was, [of]: key }));
          press();
        }}
        onKeyDown={(e) => keys(e, of, key)}
        className={cn(
          "flow-name absolute top-0 flex cursor-pointer flex-col justify-center gap-px rounded-[8px] border-0 bg-transparent px-1.5 max-[360px]:px-1 py-0 text-note leading-[1.2] transition-[transform,opacity,background-color] duration-[420ms] ease-[cubic-bezier(0.16,1,0.3,1)] hover:bg-hover motion-reduce:transition-none",
          of === "from" ? "left-0 items-end text-right" : "right-0 items-start text-left",
          pressed &&
            "bg-[var(--tint-wash,var(--hover))] forced-colors:outline-2 forced-colors:outline-[Highlight] forced-colors:outline-solid",
          quiet && !pressed && "text-ink-3",
        )}
        style={{ ...style, width: side - 6, height: pitch - 2, transform: `translateY(${(middle.get(key) ?? 0) - (pitch - 2) / 2}px)` }}
      >
        {content}
      </button>
    </li>
  );
  // Never cut: on a phone a long name takes the lines it needs beside its node.
  const main = "line-clamp-3 max-w-full whole-name hyphens-none break-words";
  const figure = "block max-w-full truncate font-semibold text-body text-ink tabular-nums";
  // A kind chosen, or a band pointed at: the projects say what it takes of every 100 kroner in each.
  const asked = over?.kind ?? kind;
  const shown = over ? (flow.projects.find((p) => p.key === over.project) ?? null) : one;
  const hundred = (d: Dec) => fill(c.hundred, { amount: said(lang, d) });
  return (
    <div ref={box}>
      {whole
        ? flow.projects.map((p) => (
            <p
              key={p.key}
              className="flow-whole absolute top-0 left-0 m-0 grid content-center justify-items-end gap-px px-1.5 text-right text-note leading-[1.2] max-[360px]:px-1"
              style={{ width: side - 6, height: pitch * 2, transform: `translateY(${(middle.get(p.key) ?? 0) - pitch}px)` }}
            >
              <span className={cn(main, "text-ink-2")}>{one ? projectName(t, one) : t.tiles.everyProject}</span>
              <span className={figure}>{headlineMoney(lang, p.sold)}</span>
              <span className="sr-only">{c.soldSaid}</span>
            </p>
          ))
        : null}
      <ul aria-label={c.projects} hidden={whole} className="m-0 list-none p-0">
        {(whole ? [] : flow.projects).map((p) => {
          const part = asked === null ? null : perHundred(partOf(p, asked), p.sold);
          const lost = p.db.isNegative() && !p.db.isZero();
          return name(
            "from",
            p.key,
            one?.key === p.key,
            one !== null,
            () => pressProject(p.key),
            <>
              <span className={cn(main, "text-ink-2")}>{projectName(t, p)}</span>
              <span
                className={cn(figure, asked === null && "font-medium text-ink-2", (asked === null || asked === DB) && lost && "text-bad")}
              >
                {(asked === null || asked === DB) && lost ? (
                  <Icon name="attention" size={12} className="mr-1 inline-block align-[-1px]" />
                ) : null}
                {part === null ? headlineMoney(lang, p.sold) : hundred(part)}
              </span>
              <span className="sr-only">
                {part === null || asked === null ? c.soldSaid : fill(c.ofSaid, { kind: kindOf(asked) })}
                {lost ? `, ${fill(c.lossSaid, { amount: headlineMoney(lang, p.db.abs()) })}` : null}
              </span>
            </>,
          );
        })}
      </ul>
      <ul aria-label={c.kinds} id={id} className="m-0 list-none p-0">
        {lists.to.map((key) => {
          const amount = shown ? partOf(shown, key) : totalOf(key);
          const part = perHundred(amount, shown ? shown.sold : sold);
          const last = key === DB;
          return name(
            "to",
            key,
            kind === key,
            amount.isZero(),
            () => pressKind(key),
            <>
              <span className={cn(main, last ? "font-semibold text-ink" : "text-ink-2")}>{kindOf(key)}</span>
              <span
                className={cn(
                  figure,
                  last && "text-gain",
                  last && amount.isNegative() && !amount.isZero() && "text-bad",
                  amount.isZero() && "text-ink-3",
                )}
              >
                {hundred(part ?? zero)}
              </span>
              <span className="sr-only">{`${c.each}, ${headlineMoney(lang, amount)}`}</span>
            </>,
          );
        })}
      </ul>
    </div>
  );
}

/** Every project's sale, what it pays of each kind and its DB, in whole kroner. */
function FlowTable({ t, lang, flow, open }: { t: DesktopUi; lang: Lang; flow: MoneyFlow; open: (key: string) => void }) {
  const c = t.keyFigures.flow;
  const amount = (d: Dec | undefined) =>
    d === undefined || d.isZero() ? (
      <span className="text-ink-3">0</span>
    ) : (
      <span className={cn(d.isNegative() && "text-bad")}>{whole(lang, d)}</span>
    );
  return (
    <ScrollX className="table-edge -mx-5">
      <table className={cn(TABLE, "flow-table")}>
        <caption className="sr-only">{c.title}</caption>
        <thead>
          <tr>
            <th scope="col" className={HEAD}>
              {t.keyFigures.export.project}
            </th>
            {[t.keyFigures.sold, "DB", ...flow.kinds.map((k) => kindName(t, k))].map((h) => (
              <th key={h} scope="col" className={cn(HEAD, NUM)}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {flow.projects.map((p) => (
            <tr key={p.key}>
              <th scope="row" className={cn(CELL, "font-normal")}>
                <button type="button" className={ROW_LINK} onClick={() => open(p.key)}>
                  {p.name ? `${p.number} ${p.name}` : p.number}
                </button>
              </th>
              <td className={cn(CELL, NUM)}>{amount(p.sold)}</td>
              <td className={cn(CELL, NUM, "font-semibold")}>{amount(p.db)}</td>
              {flow.kinds.map((k) => (
                <td key={k.key} className={cn(CELL, NUM)}>
                  {amount(p.costs.get(k.key))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className={CELL}>
              {t.finances.total}
            </th>
            <td className={cn(CELL, NUM)}>{amount(flow.sold)}</td>
            <td className={cn(CELL, NUM)}>{amount(flow.db)}</td>
            {flow.kinds.map((k) => (
              <td key={k.key} className={cn(CELL, NUM)}>
                {amount(k.amount)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
      <div className="px-5">
        <Rounded t={t} />
      </div>
    </ScrollX>
  );
}

/** In its panel on Nøgletal: the chart, or every figure in it as a table. */
export function MoneyFlowPanel({
  t,
  lang,
  flow,
  colours,
  open,
}: {
  t: DesktopUi;
  lang: Lang;
  flow: MoneyFlow;
  colours: ReadonlyMap<string, number>;
  open: (key: string) => void;
}) {
  const c = t.keyFigures.flow;
  const [asTable, setAsTable] = useState(false);
  return (
    <Panel aria-labelledby="kf-flow" className="kf-flow px-5 pb-4">
      <PanelHead
        id="kf-flow"
        className="px-0"
        title={c.title}
        info={c.note}
        actions={<ChartOrTable t={t} asTable={asTable} toggle={() => setAsTable((v) => !v)} />}
      />
      {asTable ? (
        <div className="mt-3">
          <FlowTable t={t} lang={lang} flow={flow} open={open} />
        </div>
      ) : (
        <MoneyFlowChart t={t} lang={lang} flow={flow} colours={colours} open={open} />
      )}
      {flow.leftOut.length > 0 ? (
        <p className="m-0 mt-3 text-note text-ink-3">{fill(c.leftOut, { list: flow.leftOut.join(", ") })}</p>
      ) : null}
    </Panel>
  );
}
