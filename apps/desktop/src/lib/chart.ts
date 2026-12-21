// Where a chart's marks go. Amounts become numbers here only to place marks: the figures a person reads are
// always the exact decimal strings, formatted, never these.

/** A value axis: its ends and the lines drawn across it, every one a round number. */
export interface Scale {
  readonly top: number;
  readonly bottom: number;
  readonly ticks: readonly number[];
}

/** The smallest round number at or above `x` (x > 0): 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten. Each
 * halves to a round number too (the line drawn halfway: 600 t, 750 t, 1,5 mio.), and the axis is never more than a
 * quarter empty above the largest month, as it was with only 1, 2, 2.5 and 5 (1,02 mio. drew to 2 mio.). */
export function roundUp(x: number): number {
  const power = 10 ** Math.floor(Math.log10(x));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * power >= x * (1 - 1e-12)) ?? 10;
  return step * power;
}

/** An axis from zero that holds every value, or null when there is nothing to draw (no values, or only zeros).
 * A short stretch below zero (a small credit note) gets room but no line of its own, whose label would sit on
 * zero's; with `below`, where what is below zero is the story, it always gets one. An axis with lines both ways has
 * them all one step apart, half its larger side, the other side reaching a whole step: "−500 t · 0 · 500 t · 1 mio.",
 * not "−400 t · 0 · 500 t · 1 mio." (the audit of 2026-12-21, charts 10). */
export function scaleFor(values: readonly number[], { below = false }: { readonly below?: boolean } = {}): Scale | null {
  const finite = values.filter((v) => Number.isFinite(v));
  const high = Math.max(0, ...finite);
  const low = Math.min(0, ...finite);
  if (high === 0 && low === 0) return null;
  const top = high > 0 ? roundUp(high) : 0;
  const bottom = low < 0 ? -roundUp(-low) : 0;
  const labelled = bottom < 0 && (below || -bottom >= 0.15 * (top - bottom));
  if (!labelled) return { top, bottom, ticks: [0, ...(top > 0 ? [top / 2, top] : [])] };
  if (top === 0) return { top, bottom, ticks: [bottom, 0] };
  const step = Math.max(top, -bottom) / 2;
  // Whole steps each way; the tolerance keeps a value on a line (0,3 of 0,15) from reaching one more.
  const steps = (x: number) => Math.max(1, Math.ceil(x / step - 1e-9));
  const up = steps(high);
  const down = steps(-low);
  const ticks = Array.from({ length: up + down + 1 }, (_, i) => (i - down) * step);
  return { top: up * step, bottom: -down * step, ticks };
}

/** Where a value sits on the axis, from 0 (bottom) to 1 (top). */
export function position(scale: Scale, value: number): number {
  return (value - scale.bottom) / (scale.top - scale.bottom);
}

/** A bar from zero to `value`: where it starts and how tall it is, both shares of the axis's height. */
export function bar(scale: Scale, value: number): { readonly from: number; readonly size: number } {
  const zero = position(scale, 0);
  const at = position(scale, Number.isFinite(value) ? value : 0);
  return { from: Math.min(zero, at), size: Math.abs(at - zero) };
}
