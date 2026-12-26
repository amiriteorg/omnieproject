import { type Dec, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatMoney, formatMoneyCompact, formatPercent, type Lang, LOCALES } from "@omnie/localization";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { DotField, LOOK } from "../components/dot-field.ts";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { ScrollX } from "../components/scroll-x.tsx";
import type { ProjectRow } from "../lib/ipc.ts";
import { type MarginRow, percentOf } from "../lib/key-figures.ts";
import { type Finger, sideways } from "../lib/sideways.ts";
import { binOf, binStart, dotsOf, places, shareOf, stackColumns, stackRows, unitFor, weightedMedian } from "../lib/swarm.ts";
import { cn } from "../lib/utils.ts";
import { CELL, HEAD, NUM, TABLE } from "./finances.tsx";
import { ChartOrTable } from "./stade-chart.tsx";

// Ordrebogen (Nøgletal): what is sold, as dots, each a fixed amount of money, piled up by the DG each project is expected
// to end at. Drag across the pile (or move the handles under it) to take a slice: the dots in it turn glass blue, and the
// figures under it say how much, how big a share, and at what DG. Let go, and the slice's dots leave the pile and line up
// by project, invoiced solid and still to invoice paler, each row one press from its project; Læg tilbage puts them
// back. The icon's halftone, opened up into money. Every amount said is summed exactly (Dec); only the picture is
// rounded, to whole dots.

/** DG in half-point bins. */
const STEP = 0.5;
/** Room under the pile for its axis. */
const AXIS = 22;
/** Within this of the plot's edge an axis label starts or ends at its line, rather than centre on it: half a label. */
const EDGE_LABEL = 16;
/** The median's mark: where it starts under the hint's line, and the room its figure needs right of it. */
const MEDIAN_TOP = 22;
const MEDIAN_ROOM = 56;
/** Room over it for the hint. */
const HINT = 22;
/** A letter of a name over a pile, about. */
const LETTER = 6.8;
/** Over the tallest pile, room for a name of two lines. */
const NAMES = 24;
/** At most this many projects laid out in rows; the rest share one row. */
const ROWS = 9;
/** Of the plot's height, at most what the rows take when the slice is laid out by project. */
const SPLIT = 0.6;
/** The pile's dots, at most: fine, like the icon's halftone. */
const PILE = 5;
/** A row's band, at most. */
const BAND = 30;
/** A row's label narrower than this (a phone's) shows the project's name alone, on two lines if it needs them; its DG is said, not shown. */
const NAME_ROOM = 160;
/** A row's band, at most, where the name may take two lines. */
const BAND_TWO = 34;
/** The least band two lines of a name fit in; under it the name is cut on one line. */
const TWO_LINES = 28;

type View = "pile" | "projects";

interface Item {
  readonly row: MarginRow;
  readonly invoiced: Dec | null;
  readonly bin: number;
}

const known = (p: ProjectRow | undefined): Dec | null => {
  if (p?.invoiced.state !== "known") return null;
  try {
    return parseDecimal(p.invoiced.amount);
  } catch {
    return null;
  }
};
/** The slice's swatch in a sentence: solid for invoiced, paler and hollow for still to invoice, as the dots are drawn.
 *  Drawing only: the words say it. */
function Key({ hollow }: { hollow?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "mr-[7px] ml-px inline-block size-[9px] rounded-[1.5px] align-[0.06em]",
        hollow ? "bg-[var(--swarm-coming)] shadow-[inset_0_0_0_1.5px_var(--series-invoiced)]" : "bg-series-invoiced",
      )}
    />
  );
}

/** A sentence with its amount in bold, where the language puts it. */
function withAmount(template: string, amount: ReactNode): ReactNode {
  const [before = "", after = ""] = template.split("{amount}");
  return (
    <>
      {before}
      <b className="font-semibold">{amount}</b>
      {after}
    </>
  );
}
const sum = (values: readonly Dec[]) => values.reduce((a, b) => a.plus(b), parseDecimal("0"));
const num = (d: Dec) => Number(d.toFixed(2));

/** The theme's inks for the dots, read through probes so a system colour (forced colours) arrives as a colour. */
function inksOf(probe: HTMLElement | null) {
  const read = (name: string, fallback: string) => {
    if (!probe) return fallback;
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color || fallback;
  };
  return {
    rest: read("--swarm-rest", "#6b8096"),
    aside: read("--swarm-aside", "#b4c0cc"),
    quiet: read("--swarm-quiet", "rgba(64, 86, 114, 0.2)"),
    chosen: read("--accent", "#335f91"),
    coming: read("--swarm-coming", "#ded8f8"),
    invoiced: read("--series-invoiced", "#7a62d6"),
  };
}

export function OrderBook({
  t,
  lang,
  rows,
  projects,
  open,
  leftOut,
}: {
  t: DesktopUi;
  lang: Lang;
  /** The projects whose DG is known both ways (margins). */
  rows: readonly MarginRow[];
  projects: readonly ProjectRow[];
  open: (key: string) => void;
  /** What isn't in it, said under it. */
  leftOut?: ReactNode;
}) {
  const o = t.keyFigures.orderBook;
  const bare = (bin: number) =>
    new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 1, signDisplay: "negative" }).format(binStart(bin, STEP));
  const pct = (bin: number) => formatPercent(lang, String(binStart(bin, STEP)), binStart(bin, STEP) % 1 === 0 ? 0 : 1);
  // Millions as "1,9 mio. kr."; less in whole kroner ("960.000 kr."), not "960,0 t kr.".
  const compact = (d: Dec) =>
    d.abs().gte(1_000_000)
      ? formatMoneyCompact(lang, d.toFixed(2), "DKK")
      : new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency: "DKK", maximumFractionDigits: 0 }).format(num(d));
  const exact = (d: Dec) => formatMoney(lang, d.toDecimalPlaces(2).toFixed(), "DKK");

  // ── The dots, once per reading ────────────────────────────────────────────────────────────────────────────────────
  const book = useMemo(() => {
    const byKey = new Map(projects.map((p) => [p.key, p]));
    const items: Item[] = rows
      .filter((r) => r.revenue.gt(0))
      .map((row) => ({ row, invoiced: known(byKey.get(row.key)), bin: binOf(num(row.expectedRatio), STEP) }))
      .sort(
        (a, b) => a.row.expectedRatio.comparedTo(b.row.expectedRatio) || a.row.number.localeCompare(b.row.number, "da", { numeric: true }),
      );
    const total = sum(items.map((i) => i.row.revenue));
    const unit = unitFor(num(total));
    const dots = dotsOf(
      items.map((i) => ({ revenue: num(i.row.revenue), invoiced: i.invoiced ? num(i.invoiced) : null, ratio: num(i.row.expectedRatio) })),
      unit,
      STEP,
    );
    const bins = items.map((i) => i.bin);
    let lo = bins.length ? Math.min(...bins) - 1 : 0;
    let hi = bins.length ? Math.max(...bins) + 1 : 23;
    // At least 12 points wide, so a few projects don't stand as a few walls.
    while (hi - lo + 1 < 24) {
      lo -= 1;
      if (hi - lo + 1 < 24) hi += 1;
    }
    // Every dot in the pile's order: by DG, then project, so each project is one band in its column; dotsOf already
    // keeps a project's dots together, invoiced first.
    const order = Uint32Array.from({ length: dots.count }, (_, i) => i);
    const median = weightedMedian(items.map((i) => ({ value: num(i.row.expectedRatio), weight: num(i.row.revenue) })));
    return { items, total, unit, dots, lo, hi, order, median };
  }, [rows, projects]);
  const { items, dots } = book;
  const bins = book.hi - book.lo + 1;

  // ── What is chosen, and how it is shown ───────────────────────────────────────────────────────────────────────────
  const [range, setRange] = useState<{ readonly lo: number; readonly hi: number } | null>(null);
  const [view, setView] = useState<View>("pile");
  const [dragging, setDragging] = useState(false);
  // "Vis som tabel", as every other chart has it (the design review of 2026-12-21: Ordrebogen had a table for a screen
  // reader only): the same table, shown in the plot's place.
  const [asTable, setAsTable] = useState(false);
  const [tip, setTip] = useState<{ readonly x: number; readonly y: number; readonly text: ReactNode } | null>(null);
  const [size, setSize] = useState<{ readonly w: number; readonly h: number; readonly dpr: number } | null>(null);
  const chosen = useMemo(() => items.map((i) => range !== null && i.bin >= range.lo && i.bin <= range.hi), [items, range]);
  const picked = items.filter((_, k) => chosen[k]);
  const showing = range === null ? items : picked;

  // ── Geometry ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const layout = useMemo(() => {
    if (!size) return null;
    const { w, h, dpr } = size;
    const to = places(dots.count);
    const looks = new Uint8Array(dots.count);
    const base = h - AXIS;
    if (view === "pile") {
      const grid = stackColumns(
        book.order,
        (i) => (dots.bin[i] ?? 0) - book.lo,
        bins,
        0,
        w,
        base,
        base - HINT - NAMES,
        dpr,
        to,
        PILE,
        true,
      );
      for (let i = 0; i < dots.count; i++) {
        looks[i] = range === null ? LOOK.rest : chosen[dots.project[i] ?? 0] ? LOOK.chosen : LOOK.aside;
      }
      return { to, looks, pile: grid, split: 0, rows: [] as RowPlace[] };
    }
    // By project: the slice's rows above, the pile under them with holes where the slice was.
    const inRows = items.flatMap((_, k) => (chosen[k] ? [k] : []));
    const named = inRows.length > ROWS + 1 ? inRows.slice(0, ROWS) : inRows;
    const rowCount = named.length + (inRows.length > named.length ? 1 : 0);
    // As much room as the rows need, so the pile left behind keeps its height where it can.
    const label = Math.min(240, Math.max(118, Math.round(w * 0.3)));
    const most = label < NAME_ROOM ? BAND_TWO : BAND;
    const split = Math.min(Math.round(base * SPLIT), rowCount * most + 18);
    const pileTo = places(dots.count);
    const pile = stackColumns(
      book.order,
      (i) => (dots.bin[i] ?? 0) - book.lo,
      bins,
      0,
      w,
      base,
      base - split - 14,
      dpr,
      pileTo,
      PILE,
      true,
    );
    const rowOf = new Int16Array(items.length).fill(-1);
    named.forEach((k, r) => {
      rowOf[k] = r;
    });
    const rest = inRows.slice(named.length);
    for (const k of rest) rowOf[k] = named.length;
    const count = named.length + (rest.length > 0 ? 1 : 0);
    const left = label + 12;
    const band = Math.min(most, Math.floor((split - 8) / Math.max(1, count)));
    const order = Array.from(book.order).filter((i) => chosen[dots.project[i] ?? 0]);
    const grid = stackRows(order, (i) => rowOf[dots.project[i] ?? 0] ?? 0, count, left, w - left - 76, 4, band, dpr, to);
    for (let i = 0; i < dots.count; i++) {
      const k = dots.project[i] ?? 0;
      if (chosen[k]) looks[i] = dots.invoiced[i] ? LOOK.invoiced : LOOK.coming;
      else {
        looks[i] = LOOK.quiet;
        to.x[i] = pileTo.x[i] ?? 0;
        to.y[i] = pileTo.y[i] ?? 0;
        to.s[i] = pileTo.s[i] ?? 0;
      }
    }
    const rowsPlaced: RowPlace[] = [];
    for (let r = 0; r < count; r++) {
      const members = r < named.length ? [items[named[r] ?? 0] as Item] : rest.map((k) => items[k] as Item);
      const length = Math.ceil((grid.counts[r] ?? 0) / grid.across) * grid.pitch;
      rowsPlaced.push({ top: 4 + r * band, height: band, end: left + length, members });
    }
    return { to, looks, pile, split, rows: rowsPlaced, label };
  }, [size, view, range, chosen, dots, items, book, bins]);

  // ── The canvas ────────────────────────────────────────────────────────────────────────────────────────────────────
  const plot = useRef<HTMLFieldSetElement>(null);
  const fromSlider = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<HTMLElement>(null);
  const field = useRef<DotField | null>(null);
  const seen = useRef(false);
  const motion = useRef<{ readonly delay: (i: number) => number; readonly ms: number } | undefined>(undefined);
  const flushFrom = useRef<number | null>(null);

  useEffect(() => {
    const c = canvas.current;
    const p = plot.current;
    if (!c || !p) return;
    const f = new DotField(c);
    field.current = f;
    (c as HTMLCanvasElement & { dots?: DotField }).dots = f;
    const measure = () => {
      const r = p.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      f.resize(r.width, r.height, dpr);
      setSize((was) => (was && was.w === r.width && was.h === r.height && was.dpr === dpr ? was : { w: r.width, h: r.height, dpr }));
    };
    const sized = new ResizeObserver(measure);
    sized.observe(p);
    measure();
    // The theme's inks, again whenever the theme or forced colours change.
    const inks = () => f.setInks(inksOf(probe.current));
    inks();
    const themed = new MutationObserver(inks);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const forced = matchMedia("(forced-colors: active)");
    forced.addEventListener("change", inks);
    return () => {
      sized.disconnect();
      themed.disconnect();
      forced.removeEventListener("change", inks);
      f.destroy();
      field.current = null;
    };
  }, []);

  // Each new layout: the dots go there, gliding where a move asked for it.
  useEffect(() => {
    const f = field.current;
    const p = plot.current;
    if (!f || !layout || !p) return;
    if (!seen.current) {
      // The first time the pile is in sight, it settles into place from just above: the bars' draw-in, for dots.
      const shown = layout;
      const watch = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting) || seen.current) return;
        seen.current = true;
        watch.disconnect();
        const above = places(dots.count);
        for (let i = 0; i < dots.count; i++) {
          above.x[i] = shown.to.x[i] ?? 0;
          above.y[i] = (shown.to.y[i] ?? 0) - 14 - (i % 13);
          above.s[i] = shown.to.s[i] ?? 0;
        }
        f.place(above, shown.looks);
        f.place(shown.to, shown.looks, { delay: (i) => (((dots.bin[i] ?? 0) - book.lo) / bins) * 160 + (i % 11) * 4, ms: 520 });
      });
      watch.observe(p);
      f.place(layout.to, layout.looks);
      return () => watch.disconnect();
    }
    if (motion.current) {
      f.place(layout.to, layout.looks, motion.current);
      motion.current = undefined;
    } else if (flushFrom.current !== null) {
      // Chosen by a drag: the colour spreads out from the pointer, a quarter of a second at most.
      const from = flushFrom.current;
      flushFrom.current = null;
      f.relook(layout.looks, (i) => {
        const at = f.at(i);
        return Math.min(260, Math.abs(at.x - from) * 0.5 + ((size?.h ?? 0) - at.y) * 0.2);
      });
    } else f.place(layout.to, layout.looks);
    return undefined;
  }, [layout, dots, book.lo, bins, size]);

  // ── Moving between the pile and the projects ──────────────────────────────────────────────────────────────────────
  const toProjects = () => {
    if (range === null || view === "projects") return;
    motion.current = {
      delay: (i) => {
        const k = dots.project[i] ?? 0;
        return chosen[k]
          ? (items.slice(0, k).filter((_, j) => chosen[j]).length / Math.max(1, picked.length)) * 160 + (i % 7) * 8
          : 30 + (i % 5) * 6;
      },
      ms: 760,
    };
    setTip(null);
    setView("projects");
  };
  const putBack = () => {
    if (view !== "projects") return;
    motion.current = {
      delay: (i) => (chosen[dots.project[i] ?? 0] ? (((dots.bin[i] ?? 0) - book.lo) / bins) * 180 + (i % 7) * 8 : (i % 5) * 6),
      ms: 640,
    };
    setView("pile");
  };

  // ── Choosing by hand ──────────────────────────────────────────────────────────────────────────────────────────────
  const binAt = (x: number) => Math.max(book.lo, Math.min(book.hi, book.lo + Math.floor((x / (size?.w ?? 1)) * bins)));
  const from = useRef<number | null>(null);
  const finger = useRef<Finger | null>(null);
  const settle = useRef(0);
  const choose = (a: number, b: number, x: number | null) => {
    if (x !== null) flushFrom.current = x;
    setRange({ lo: Math.min(a, b), hi: Math.max(a, b) });
  };
  const local = (e: PointerEvent<HTMLFieldSetElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // The keyboard goes on from DG fra once the pointer has chosen, so Escape puts the slice back, where a press on the
  // drawing had left it on the page (the audit of 2026-12-21, charts 3). After the press's own focus change, and only where
  // the focus isn't already in the plot.
  const keepKeys = () =>
    requestAnimationFrame(() => {
      if (!plot.current?.contains(document.activeElement)) fromSlider.current?.focus({ preventScroll: true });
    });
  const down = (e: PointerEvent<HTMLFieldSetElement>) => {
    if (e.button !== 0 || !size) return;
    keepKeys();
    const { x, y } = local(e);
    if (view === "projects") {
      // Below the rows is the pile: pressing it puts the slice back.
      if (y > (layout?.split ?? 0)) putBack();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    window.clearTimeout(settle.current);
    const b = binAt(x);
    from.current = b;
    setDragging(true);
    setTip(null);
    choose(b, b, x);
  };
  const move = (e: PointerEvent<HTMLFieldSetElement>) => {
    const { x, y } = local(e);
    if (from.current !== null) {
      const b = binAt(x);
      const lo = Math.min(from.current, b);
      const hi = Math.max(from.current, b);
      if (!range || range.lo !== lo || range.hi !== hi) choose(lo, hi, x);
      return;
    }
    if (view !== "pile" || !layout || !size) return;
    const b = binAt(x);
    const here = items.filter((i) => i.bin === b);
    if (here.length === 0) {
      setTip(null);
      return;
    }
    const top = Math.min(
      ...Array.from({ length: dots.count }, (_, i) => i)
        .filter((i) => dots.bin[i] === b)
        .map((i) => layout.to.y[i] ?? 0),
    );
    if (y < top - 24) {
      setTip(null);
      return;
    }
    const names = here.map((i) => i.row.name);
    setTip({
      x: ((b - book.lo + 0.5) / bins) * size.w,
      y: top,
      text: (
        <>
          {fill(o.bin, { from: bare(b), to: pct(b + 1) })} · <b className="font-semibold">{compact(sum(here.map((i) => i.row.revenue)))}</b>
          <span className="text-ink-3"> · {names.length > 2 ? `${names.slice(0, 2).join(", ")} …` : names.join(", ")}</span>
        </>
      ),
    });
  };
  // A timeout runs after React has the latest slice: it calls the latest toProjects.
  const later = useRef(toProjects);
  later.current = toProjects;
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const up = () => {
    if (from.current === null) return;
    from.current = null;
    setDragging(false);
    settle.current = window.setTimeout(() => later.current(), 240);
  };

  // The keyboard's way: two native sliders, DG fra and DG til, read by a screen reader as sliders. Enter shows the
  // slice by project, Escape puts it back, then lets go of it.
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (view === "projects") putBack();
      else setRange(null);
    } else if (e.key === "Enter") toProjects();
  };
  const slide = (a: number, b: number) => {
    if (view === "projects") putBack();
    setRange({ lo: a, hi: b - 1 });
  };

  // ── Words and figures ─────────────────────────────────────────────────────────────────────────────────────────────
  const sold = sum(showing.map((i) => i.row.revenue));
  const dg = percentOf(sum(showing.map((i) => i.row.expected)), sold);
  const dgSold = percentOf(sum(showing.map((i) => i.row.sold)), sold);
  const lowest = showing[0];
  const share = shareOf(num(sold), num(book.total));
  const invoicedKnown = picked.filter((i) => i.invoiced !== null);
  const invoiced = sum(invoicedKnown.map((i) => (i.invoiced?.gt(i.row.revenue) ? i.row.revenue : (i.invoiced ?? parseDecimal("0")))));
  const left = sum(invoicedKnown.map((i) => i.row.revenue)).minus(invoiced);
  const unknownCount = picked.length - invoicedKnown.length;
  const sentence =
    view === "projects" ? (
      left.gt(0) ? (
        <>
          <Key />
          {withAmount(o.invoiced, compact(invoiced))}{" "}
          {/* The swatch keeps to its words where the sentence wraps (and still wraps inside where they alone are wider). */}
          <span className="inline-block">
            <Key hollow />
            {withAmount(o.left, compact(left))}
          </span>
          {unknownCount > 0 ? (
            <span className="font-normal text-body text-ink-3"> {fill(o.unknownInvoiced, { count: unknownCount })}</span>
          ) : null}
        </>
      ) : (
        <>
          <Key />
          {o.allInvoiced}
        </>
      )
    ) : range !== null ? (
      <>
        <Key />
        {withAmount(fill(o.chosen, { from: bare(range.lo), to: pct(range.hi + 1) }), compact(sold))}
      </>
    ) : book.median !== null ? (
      fill(o.median, { dg: formatPercent(lang, String(book.median)) })
    ) : null;

  const whole = new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency: "DKK", maximumFractionDigits: 0 }).format(book.unit);
  const unitWords = fill(o.unit, { amount: whole });
  const ticks: number[] = [];
  const perPoint = (size?.w ?? 0) / (bins * STEP);
  const every = [1, 2, 5, 10, 20].find((p) => p * perPoint >= 56) ?? 50;
  for (let b = book.lo; b <= book.hi + 1; b++) if (binStart(b, STEP) % every === 0) ticks.push(b);
  const pileTop = view === "projects" ? (layout?.split ?? 0) : 0;
  const box =
    range !== null && view === "pile" && layout && size
      ? (() => {
          let top = size.h;
          for (let i = 0; i < dots.count; i++) if (chosen[dots.project[i] ?? 0]) top = Math.min(top, layout.to.y[i] ?? top);
          const x0 = ((range.lo - book.lo) / bins) * size.w;
          const x1 = ((range.hi - book.lo + 1) / bins) * size.w;
          return { left: x0, width: x1 - x0, top: Math.max(HINT, top - 10), bottom: AXIS - 4 };
        })()
      : null;

  const table = (
    <table className={asTable ? TABLE : undefined}>
      <caption className={asTable ? "sr-only" : undefined}>{o.table}</caption>
      <thead>
        <tr>
          <th scope="col" className={asTable ? HEAD : undefined}>
            {o.project}
          </th>
          {[o.dg, o.sold, o.invoicedHead].map((h) => (
            <th key={h} scope="col" className={asTable ? cn(HEAD, NUM) : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr key={i.row.key}>
            <th scope="row" className={asTable ? cn(CELL, "text-left font-normal") : undefined}>
              <span className={asTable ? "block min-w-[7em] max-w-[14em]" : undefined}>{i.row.name}</span>
            </th>
            <td className={asTable ? cn(CELL, NUM, "whitespace-nowrap") : undefined}>
              {formatPercent(lang, i.row.expectedRatio.toFixed(1))}
            </td>
            <td className={asTable ? cn(CELL, NUM, "whitespace-nowrap") : undefined}>{exact(i.row.revenue)}</td>
            <td className={asTable ? cn(CELL, NUM, "whitespace-nowrap") : undefined}>{i.invoiced ? exact(i.invoiced) : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <Panel aria-labelledby="kf-order-book" className="kf-order-book">
      <PanelHead
        id="kf-order-book"
        title={o.title}
        info={<p className="m-0">{fill(o.note, { amount: whole })}</p>}
        actions={
          <>
            <span className="inline-flex items-center gap-[7px] text-note text-ink-3">
              <span aria-hidden="true" className="inline-block size-[7px] rounded-[1.5px] bg-[var(--swarm-rest)]" />
              {unitWords}
            </span>
            {view === "projects" && !asTable ? (
              <QuietButton size="sm" onClick={putBack}>
                {o.putBack}
              </QuietButton>
            ) : null}
            <ChartOrTable
              t={t}
              asTable={asTable}
              toggle={() => {
                // As Ind og ud's: the table is every project, so a slice taken is put back, and the sentence with it.
                setRange(null);
                setView("pile");
                setTip(null);
                setAsTable((v) => !v);
              }}
            />
          </>
        }
      />
      <p
        aria-live="polite"
        className="m-0 min-h-[30px] px-5 pt-2 font-semibold text-lead text-ink leading-[1.3] tracking-[-0.018em] tabular-nums"
      >
        {sentence}
      </p>
      <fieldset
        ref={plot}
        hidden={asTable}
        aria-label={o.plot}
        className={cn(
          "order-plot relative m-0 mx-5 mt-1 h-[340px] min-w-0 touch-pan-y select-none rounded-md border-0 p-0 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring has-[input:focus-visible]:ring-offset-4 has-[input:focus-visible]:ring-offset-card @max-[640px]/work:h-[300px] @max-[560px]/work:h-[380px]",
          view === "pile" ? "cursor-crosshair" : "cursor-default",
        )}
        {...sideways<HTMLFieldSetElement>(finger, { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up })}
        onPointerLeave={() => setTip(null)}
      >
        <input
          ref={fromSlider}
          type="range"
          className="sr-only"
          aria-label={o.from}
          aria-valuetext={pct(range?.lo ?? book.lo)}
          min={book.lo}
          max={book.hi + 1}
          value={range?.lo ?? book.lo}
          onChange={(e) => slide(Math.min(Number(e.target.value), (range?.hi ?? book.hi) + 1 - 1), (range?.hi ?? book.hi) + 1)}
          onKeyDown={key}
        />
        <input
          type="range"
          className="sr-only"
          aria-label={o.to}
          aria-valuetext={pct((range?.hi ?? book.hi) + 1)}
          min={book.lo}
          max={book.hi + 1}
          value={(range?.hi ?? book.hi) + 1}
          onChange={(e) => slide(range?.lo ?? book.lo, Math.max(Number(e.target.value), (range?.lo ?? book.lo) + 1))}
          onKeyDown={key}
        />
        {/* Drawing only: the sentence above, the figures under it and the table say what it shows. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <canvas ref={canvas} className="absolute inset-0 size-full" />
        </div>
        <i ref={probe} aria-hidden="true" className="swarm-probe pointer-events-none absolute size-0 opacity-0" />
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0 left-0 text-note text-ink-3 transition-opacity duration-200",
            view === "pile" ? "opacity-100" : "opacity-0",
          )}
        >
          {view === "pile" ? (dragging ? o.release : range === null ? o.hint : "") : ""}
        </span>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          {size
            ? ticks.map((b) => {
                const x = ((b - book.lo) / bins) * size.w;
                // Centred on its line, but held inside the plot at either end: "12 %" centred on the edge was half
                // outside it, under the ring drawn round it while a handle has the keyboard (the review of 2026-12-21).
                const end = x < EDGE_LABEL ? "translate-x-0" : x > size.w - EDGE_LABEL ? "-translate-x-full" : "-translate-x-1/2";
                return (
                  <span
                    key={b}
                    className={cn("absolute text-note text-ink-3 leading-[14px] tabular-nums", end)}
                    style={{ left: x, top: size.h - AXIS + 5 }}
                  >
                    {pct(b)}
                  </span>
                );
              })
            : null}
          {/* At rest each pile is named, so the picture says whose money stands where without pointing (the audit of
              2026-12-22): its name where there is room to the piles beside it, else its number, else nothing. */}
          {view === "pile" && range === null && !dragging && layout && size
            ? pileNames(items, layout.to, dots, size.w / bins, book.lo, size.w).map((n) => (
                <span
                  key={n.bin}
                  className="order-pile-name -translate-y-full absolute z-[1] flex text-note text-ink-2 leading-[15px]"
                  style={{ left: n.left, top: n.top - 4, width: n.room, textAlign: n.side, justifyContent: n.side }}
                  title={n.name}
                >
                  <span className={cn("rounded-[4px] bg-card px-[2px]", n.whole ? "line-clamp-2" : "whitespace-nowrap")}>{n.text}</span>
                </span>
              ))
            : null}
          {view === "projects" && size ? (
            <span className="absolute border-border border-t border-dashed" style={{ left: 0, right: 0, top: pileTop - 2 }} />
          ) : null}
          {/* At rest, the DG the sentence names, where it stands in the pile: a dashed Ink 2 line, as the running totals'
              budget, from under the hint to the axis, its figure at the top, on the panel's colour so the dots under it
              don't cut it; turned to its left near the right edge. A slice has its own figures, so it steps away (the
              review of 2026-12-21: the sentence named a point the picture didn't show). */}
          {view === "pile" && range === null && !dragging && book.median !== null && size
            ? (() => {
                const x = ((book.median / STEP - book.lo) / bins) * size.w;
                if (x < 0 || x > size.w) return null;
                const left = x > size.w - MEDIAN_ROOM;
                return (
                  <span className="order-median absolute" style={{ left: x, top: MEDIAN_TOP, height: size.h - AXIS - MEDIAN_TOP }}>
                    <span className="absolute inset-y-0 left-0 border-ink-2 border-l border-dashed" />
                    <span
                      className={cn(
                        "absolute top-0 whitespace-nowrap rounded-[4px] bg-card px-1 text-note text-ink-2 tabular-nums",
                        left ? "right-1" : "left-1",
                      )}
                    >
                      {formatPercent(lang, String(book.median))}
                    </span>
                  </span>
                );
              })()
            : null}
        </div>
        {box ? (
          <div
            aria-hidden="true"
            className="order-brush pointer-events-none absolute border border-[color-mix(in_srgb,var(--accent)_70%,transparent)] border-dashed bg-[color-mix(in_srgb,var(--accent)_7%,transparent)]"
            style={{ left: box.left, width: box.width, top: box.top, bottom: box.bottom }}
          />
        ) : null}
        {view === "projects" && layout
          ? layout.rows.map((r) => {
              const one = r.members.length === 1 ? r.members[0] : undefined;
              const narrow = (layout.label ?? NAME_ROOM) < NAME_ROOM;
              const twoLines = narrow && r.height >= TWO_LINES;
              const rowSold = sum(r.members.map((m) => m.row.revenue));
              const rowInvoiced = sum(
                r.members.map((m) => (m.invoiced?.gt(m.row.revenue) ? m.row.revenue : (m.invoiced ?? parseDecimal("0")))),
              );
              const name = one ? one.row.name : fill(o.others, { count: r.members.length });
              const said = fill(o.row, { invoiced: exact(rowInvoiced), sold: exact(rowSold) });
              return (
                <div
                  key={one?.row.key ?? "others"}
                  className="absolute flex items-center motion-safe:animate-rows-in"
                  style={{ top: r.top, height: r.height, left: 0, right: 0 }}
                >
                  {one ? (
                    <button
                      type="button"
                      onClick={() => open(one.row.key)}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="flex h-full min-w-0 cursor-pointer items-center gap-2 rounded-[5px] pr-2 text-left text-note hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
                      style={{ width: layout.label }}
                      title={one.row.name}
                    >
                      {/* On a phone the name takes the label's room, two lines if it needs them (it read "Strandv…"); the DG is said, not shown. */}
                      <span
                        className={cn(
                          "min-w-0 font-medium text-ink",
                          twoLines ? "line-clamp-2 break-words text-note leading-[1.12]" : "truncate",
                        )}
                      >
                        {one.row.name}
                      </span>{" "}
                      <span className={cn("ml-auto shrink-0 text-ink-3 tabular-nums", narrow && "sr-only")}>
                        {formatPercent(lang, one.row.expectedRatio.toFixed(1))}
                      </span>
                      <span className="sr-only">
                        , {said}
                        {said.endsWith(".") ? "" : "."} {o.open}
                      </span>
                    </button>
                  ) : (
                    <span className="flex h-full items-center text-note text-ink-3" style={{ width: layout.label }}>
                      {name}
                    </span>
                  )}
                  <span aria-hidden="true" className="absolute text-note text-ink-3 tabular-nums" style={{ left: r.end + 8 }}>
                    {compact(rowSold)}
                  </span>
                </div>
              );
            })
          : null}
        {tip ? (
          <div
            aria-hidden="true"
            className="liquid liquid-tip pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border px-[9px] py-[5px] text-note text-ink tabular-nums"
            style={{ left: Math.min((size?.w ?? 0) - 110, Math.max(110, tip.x)), top: tip.y - 8 }}
          >
            {tip.text}
          </div>
        ) : null}
      </fieldset>
      {/* The plot's table, in its place: for a screen reader always, and shown with "Vis som tabel". Hidden, a table is
          as wide as its cells whatever width it is given, so the box that hides it clips it: it mustn't widen a phone's
          page. Shown, it scrolls sideways in its own box, faded where there is more, as Timer's grid does, a long
          name wrapping. */}
      {asTable ? <ScrollX className="order-table relative mx-5 mt-1">{table}</ScrollX> : <div className="sr-only">{table}</div>}
      {/* Four across, two by two where the work area is narrow, and one under another on a phone, where two across cut
          the sum ("14.155.80…", the audit of 2026-12-21): a figure is never cut, it wraps. */}
      <dl className="m-0 mt-3 grid grid-cols-4 border-border border-t @max-[640px]/work:grid-cols-2 @max-[420px]/work:grid-cols-1">
        <Figure
          label={o.sold}
          value={exact(sold)}
          note={showing.length === 1 ? o.projectsOne : fill(o.projects, { count: showing.length })}
        />
        <Figure
          label={o.share}
          value={
            share.kind === "all" || range === null
              ? o.whole
              : share.kind === "one-in"
                ? fill(o.oneIn, { n: share.n })
                : share.kind === "percent"
                  ? formatPercent(lang, String(share.percent), 0)
                  : "–"
          }
        />
        <Figure
          label={o.dg}
          value={dg ? formatPercent(lang, dg.toFixed(1)) : "–"}
          note={dgSold ? fill(o.soldAt, { dg: formatPercent(lang, dgSold.toFixed(1)) }) : null}
        />
        <Figure
          label={o.lowest}
          value={lowest ? formatPercent(lang, lowest.row.expectedRatio.toFixed(1)) : "–"}
          note={lowest ? lowest.row.name : null}
        />
      </dl>
      {leftOut}
    </Panel>
  );
}

/** The names over the piles: each from halfway to the pile before it to halfway to the one after, so one with room on one
 * side only has all of it (the audit of 2026-12-26: "Amagerbroga…" beside an empty half). The number where the name has no room. */
function pileNames(
  items: readonly Item[],
  to: { readonly y: ArrayLike<number> },
  dots: { readonly count: number; readonly bin: ArrayLike<number> },
  width: number,
  lo: number,
  plot: number,
) {
  const tops = new Map<number, number>();
  for (let i = 0; i < dots.count; i++) {
    const bin = dots.bin[i] ?? 0;
    tops.set(bin, Math.min(tops.get(bin) ?? Number.POSITIVE_INFINITY, to.y[i] ?? 0));
  }
  const bins = [...tops.keys()].sort((a, b) => a - b);
  const most = Math.max(2 * width, 60);
  return bins.flatMap((bin, k) => {
    const x = (bin - lo + 0.5) * width;
    const before = Math.min(most, x, ((bin - (bins[k - 1] ?? Number.NEGATIVE_INFINITY)) * width) / 2);
    const after = Math.min(most, plot - x, (((bins[k + 1] ?? Number.POSITIVE_INFINITY) - bin) * width) / 2);
    const room = before + after;
    const here = items.filter((i) => i.bin === bin);
    const one = here[0];
    if (!one || room < 18) return [];
    const more = here.length > 1 ? ` +${here.length - 1}` : "";
    const name = `${one.row.name || one.row.number}${more}`;
    const side: "center" | "left" | "right" = Math.abs(before - after) < width / 4 ? "center" : before < after ? "left" : "right";
    // Its longest word on a line, at 12px: never one cut in two.
    const whole = Math.max(...name.split(" ").map((w) => w.length)) * LETTER + 6 <= room;
    const at = { bin, name, whole, top: tops.get(bin) ?? 0 };
    // A number is short: over its own pile.
    if (!whole) return [{ ...at, text: `${one.row.number}${more}`, room: 0, side: "center" as const, left: x }];
    return [{ ...at, text: name, room, side, left: x - before }];
  });
}

interface RowPlace {
  readonly top: number;
  readonly height: number;
  /** Where its dots end, to put its amount after them. */
  readonly end: number;
  readonly members: readonly Item[];
}

function Figure({ label, value, note }: { label: string; value: string; note?: string | null | undefined }) {
  return (
    <div className="min-w-0 border-border px-5 pt-3 pb-4 [&:not(:first-child)]:border-l @max-[640px]/work:[&:nth-child(3)]:border-l-0 @max-[640px]/work:[&:nth-child(n+3)]:border-t @max-[420px]/work:[&:not(:first-child)]:border-l-0 @max-[420px]/work:[&:nth-child(2)]:border-t">
      <dt className="text-body text-ink-3">{label}</dt>
      <dd className="m-0 mt-1 font-semibold text-lead text-ink leading-[1.25] tracking-[-0.02em] tabular-nums">{value}</dd>
      {note ? <dd className="m-0 mt-0.5 text-note text-ink-3">{note}</dd> : null}
    </div>
  );
}
