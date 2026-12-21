// The order book as dots (Nøgletal's Ordrebogen): every dot a fixed amount of what is sold, the icon's halftone opened up
// into money. Only geometry lives here, in floating point: where each dot sits and how big it is. Every amount said in
// words is summed exactly elsewhere (Dec), never counted back from the dots.

/** How much money one dot stands for: the smallest of 1, 2½ and 5 times a power of ten at which `total` makes at most
 * `most` dots, so the picture stays fine-grained and fast. At least 1.000 kr. */
export function unitFor(total: number, most = 2400): number {
  if (!(total > 0)) return 1000;
  for (let power = 1000; ; power *= 10) {
    for (const step of [1, 2.5, 5]) {
      const unit = power * step;
      if (total / unit <= most) return unit;
    }
  }
}

/** The half-point DG bin a ratio falls in: 16,4 % and 16,0 % in bin 32, 16,5 % in 33. DG is given to one decimal, so the
 * ratio is rounded to tenths first and no floating-point remainder moves a project across a bin's edge. */
export function binOf(ratio: number, step = 0.5): number {
  return Math.floor(Math.round(ratio * 10) / Math.round(step * 10));
}

/** A bin's lower edge, in percent. */
export const binStart = (bin: number, step = 0.5) => (bin * Math.round(step * 10)) / 10;

export interface DotsInput {
  /** What is sold, in kroner (as a number: geometry only). */
  readonly revenue: number;
  /** Of it, what is invoiced; null where it isn't known. */
  readonly invoiced: number | null;
  /** DG as expected now, in percent. */
  readonly ratio: number;
}

export interface Dots {
  readonly count: number;
  readonly unit: number;
  /** Each dot's project: an index into the input. */
  readonly project: Uint16Array;
  /** 1 where the dot's money is invoiced. */
  readonly invoiced: Uint8Array;
  readonly bin: Int16Array;
}

/** Dots for each project: its revenue in units, rounded, at least one where it sold anything; of them, its invoiced
 * share of its own dots, rounded. Projects that sold nothing (or less than nothing) get none. */
export function dotsOf(projects: readonly DotsInput[], unit: number, step = 0.5): Dots {
  const counts = projects.map((p) => (p.revenue > 0 ? Math.max(1, Math.round(p.revenue / unit)) : 0));
  const count = counts.reduce((a, b) => a + b, 0);
  const project = new Uint16Array(count);
  const invoiced = new Uint8Array(count);
  const bin = new Int16Array(count);
  let at = 0;
  projects.forEach((p, i) => {
    const n = counts[i] ?? 0;
    // Its own dots' share, so a project of one dot, invoiced in full, shows that one dot invoiced.
    const done = p.invoiced === null || !(p.revenue > 0) ? 0 : Math.round(n * Math.min(1, Math.max(0, p.invoiced / p.revenue)));
    const b = binOf(p.ratio, step);
    for (let k = 0; k < n; k++) {
      project[at] = i;
      invoiced[at] = k < done ? 1 : 0;
      bin[at] = b;
      at += 1;
    }
  });
  return { count, unit, project, invoiced, bin };
}

/** A grid's spacing: `pitch` from one dot to the next, `size` the dot's side, both CSS pixels on whole device pixels
 * so every dot is sharp; `across` dots side by side in a column (or stacked in a row's band). */
export interface Grid {
  readonly pitch: number;
  readonly size: number;
  readonly across: number;
}

/** The largest grid, at most `largest` px, at which `most` dots fit in a band `breadth` wide and `length` long. With
 * `narrow`, as few dots across as still fit, so a short pile stands as thin spires rather than walls. */
export function fit(most: number, breadth: number, length: number, dpr: number, largest = 9, narrow = false): Grid {
  const need = Math.max(1, most);
  for (let d = Math.round(largest * dpr); d >= 2; d--) {
    const pitch = d / dpr;
    const room = Math.floor((breadth - 2) / pitch);
    if (room >= 1 && Math.ceil(need / room) * pitch <= length) {
      const across = narrow ? Math.min(room, Math.max(1, Math.ceil(need / Math.floor(length / pitch)))) : room;
      return { pitch, size: (d - (d >= 5 ? Math.max(1, Math.round(dpr)) : 1)) / dpr, across };
    }
  }
  return { pitch: 2 / dpr, size: 1 / dpr, across: Math.max(1, Math.floor((breadth - 2) / (2 / dpr))) };
}

/** Where the dots go: x and y of each one's top left corner, and its side. */
export interface Places {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly s: Float32Array;
}

export const places = (count: number): Places => ({
  x: new Float32Array(count),
  y: new Float32Array(count),
  s: new Float32Array(count),
});

const snap = (v: number, dpr: number) => Math.round(v * dpr) / dpr;

/** Dots stacked up in `columns` columns across `width` from `left`, standing on `base`, at most `height` tall: `column(i)`
 * picks each dot's column, and within a column they stack in the order given, left to right, then up. One grid for every
 * column, so a column's height is its money. */
export function stackColumns(
  order: ArrayLike<number>,
  column: (i: number) => number,
  columns: number,
  left: number,
  width: number,
  base: number,
  height: number,
  dpr: number,
  out: Places,
  largest = 9,
  narrow = false,
): Grid & { readonly columnWidth: number; readonly counts: readonly number[] } {
  const counts = new Array<number>(columns).fill(0);
  for (let k = 0; k < order.length; k++) {
    const c = column(order[k] as number);
    counts[c] = (counts[c] ?? 0) + 1;
  }
  const columnWidth = width / columns;
  const grid = fit(Math.max(0, ...counts), columnWidth, height, dpr, largest, narrow);
  const seen = new Array<number>(columns).fill(0);
  const inner = grid.across * grid.pitch;
  const floor = snap(base, dpr);
  for (let k = 0; k < order.length; k++) {
    const i = order[k] as number;
    const c = column(i);
    const n = seen[c] ?? 0;
    seen[c] = n + 1;
    out.x[i] = snap(left + c * columnWidth + (columnWidth - inner) / 2, dpr) + (n % grid.across) * grid.pitch;
    out.y[i] = floor - (Math.floor(n / grid.across) + 1) * grid.pitch;
    out.s[i] = grid.size;
  }
  return { ...grid, columnWidth, counts };
}

/** Dots laid out in `rows` horizontal bands from `top`, each `band` tall, from `left` at most `width` long: `row(i)` picks
 * each dot's band, and within a band they fill top to bottom, then left to right, in the order given, so a band's
 * length is its money. */
export function stackRows(
  order: ArrayLike<number>,
  row: (i: number) => number,
  rows: number,
  left: number,
  width: number,
  top: number,
  band: number,
  dpr: number,
  out: Places,
): Grid & { readonly counts: readonly number[] } {
  const counts = new Array<number>(rows).fill(0);
  for (let k = 0; k < order.length; k++) {
    const r = row(order[k] as number);
    counts[r] = (counts[r] ?? 0) + 1;
  }
  const grid = fit(Math.max(0, ...counts), band, width, dpr);
  const seen = new Array<number>(rows).fill(0);
  const inner = grid.across * grid.pitch;
  const x0 = snap(left, dpr);
  for (let k = 0; k < order.length; k++) {
    const i = order[k] as number;
    const r = row(i);
    const n = seen[r] ?? 0;
    seen[r] = n + 1;
    out.x[i] = x0 + Math.floor(n / grid.across) * grid.pitch;
    out.y[i] = snap(top + r * band + (band - inner) / 2, dpr) + (n % grid.across) * grid.pitch;
    out.s[i] = grid.size;
  }
  return { ...grid, counts };
}

/** The value at which half the weight is reached, going up: half the money earns more than it. Null for no weight. */
export function weightedMedian(items: readonly { readonly value: number; readonly weight: number }[]): number | null {
  const sorted = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value);
  const whole = sorted.reduce((s, i) => s + i.weight, 0);
  if (whole <= 0) return null;
  let run = 0;
  for (const i of sorted) {
    run += i.weight;
    if (run * 2 >= whole) return i.value;
  }
  return sorted.at(-1)?.value ?? null;
}

/** How big a part is of the whole, as people say it: "1 kr. af 5" where it is a fifth or less, else a percentage; all of
 * it, or nothing, said as such. */
export type Share =
  | { readonly kind: "all" }
  | { readonly kind: "none" }
  | { readonly kind: "one-in"; readonly n: number }
  | { readonly kind: "percent"; readonly percent: number };

export function shareOf(part: number, whole: number): Share {
  if (!(whole > 0) || !(part > 0)) return { kind: "none" };
  if (part >= whole) return { kind: "all" };
  const n = whole / part;
  return n >= 3 ? { kind: "one-in", n: Math.round(n) } : { kind: "percent", percent: Math.round((part / whole) * 100) };
}
