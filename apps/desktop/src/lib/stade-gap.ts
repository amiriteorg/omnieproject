/** A project's bar on Stade, in percent of its contract: what is both done and invoiced, and after it the part that is only one of them. */
export interface StadeGap {
  readonly both: number;
  /** `under`: done and not invoiced; `over`: invoiced ahead of the work. */
  readonly gap: { readonly side: "under" | "over"; readonly size: number } | null;
}

const within = (n: number) => Math.min(100, Math.max(0, n));

/** `done` and `invoiced` in percent of the contract; without the invoicing known, the work done alone. */
export function stadeGap(done: number, invoiced: number | null): StadeGap {
  const [d, i] = [within(done), invoiced === null ? null : within(invoiced)];
  if (i === null || d === i) return { both: d, gap: null };
  return { both: Math.min(d, i), gap: { side: d > i ? "under" : "over", size: Math.abs(d - i) } };
}
