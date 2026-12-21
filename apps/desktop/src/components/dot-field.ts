import type { Places } from "../lib/swarm.ts";

// A canvas of square dots that glide from where they are to where they are sent (the Ordrebogen's pile and its
// projects). Plain Canvas 2D on typed arrays: a few thousand dots in a handful of fill calls a frame, and no frame at all
// while nothing moves. Every dot has a look; a look is a colour read from the theme's tokens (--swarm-*, --accent), so it
// follows light and night glass and forced colours. Under reduced motion nothing travels: the dots are simply there.

export const LOOK = {
  /** The pile at rest. */
  rest: 0,
  /** Beside what is chosen: stepped back. */
  aside: 1,
  /** Left in the pile while the chosen are laid out above: quieter still. */
  quiet: 2,
  /** Chosen: deep glass blue, solid. */
  chosen: 3,
  /** Chosen, laid out by project, and still to invoice: invoicing's violet, paler, and hollow where the dot is big enough
   * to show it. */
  coming: 4,
  /** Chosen, laid out by project, and invoiced: invoicing's violet, solid, as Faktureret is in every chart. */
  invoiced: 5,
} as const;

interface Inks {
  readonly rest: string;
  readonly aside: string;
  readonly quiet: string;
  readonly chosen: string;
  readonly coming: string;
  readonly invoiced: string;
}

/** The draw-in's curve (cubic-bezier(0.16, 1, 0.3, 1)): a quick start, then a long glide, as the bars draw in. */
function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x) => {
    let t = x;
    for (let k = 0; k < 6; k++) {
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= (sx(t) - x) / d;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
}
export const glide = bezier(0.16, 1, 0.3, 1);

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export class DotField {
  private readonly ctx: CanvasRenderingContext2D | null;
  private count = 0;
  private x = new Float32Array(0);
  private y = new Float32Array(0);
  private s = new Float32Array(0);
  private fx = new Float32Array(0);
  private fy = new Float32Array(0);
  private fs = new Float32Array(0);
  private tx = new Float32Array(0);
  private ty = new Float32Array(0);
  private ts = new Float32Array(0);
  private delay = new Float32Array(0);
  private looks = new Uint8Array(0);
  /** When each dot takes its new look (performance.now() ms): a choice spreads from the pointer. */
  private turn = new Float64Array(0);
  private width = 0;
  private height = 0;
  private dpr = 1;
  private frame = 0;
  private start = 0;
  private ms = 0;
  private moving = false;
  private held = false;
  private inks: Inks = {
    rest: "#6b8096",
    aside: "#b4c0cc",
    quiet: "rgba(64, 86, 114, 0.2)",
    chosen: "#335f91",
    coming: "#ded8f8",
    invoiced: "#7a62d6",
  };

  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
  }

  /** The canvas's size in CSS pixels; the dots stay where they are. */
  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.paint();
  }

  setInks(inks: Inks): void {
    this.inks = inks;
    this.paint();
  }

  /**
   * Sends every dot to its place with its look. With `motion`, each sets out `delay(i)` ms from now and glides there in
   * `ms`, its side growing or shrinking on the way; without it, or under reduced motion, or where the number of dots has
   * changed, it is simply there.
   */
  place(to: Places, looks: Uint8Array, motion?: { readonly delay: (i: number) => number; readonly ms: number }): void {
    const n = looks.length;
    const fresh = n !== this.count;
    if (fresh) this.grow(n);
    this.fx.set(this.x);
    this.fy.set(this.y);
    this.fs.set(this.s);
    this.tx.set(to.x.subarray(0, n));
    this.ty.set(to.y.subarray(0, n));
    this.ts.set(to.s.subarray(0, n));
    this.looks.set(looks);
    this.turn.fill(0);
    if (!motion || fresh || still()) {
      this.moving = false;
      this.paint();
      return;
    }
    for (let i = 0; i < n; i++) this.delay[i] = motion.delay(i);
    this.start = performance.now();
    this.ms = motion.ms;
    this.moving = true;
    this.paint();
  }

  /** New looks where the dots are: a dot whose look changes takes it `at(i)` ms from now (none under reduced motion). */
  relook(looks: Uint8Array, at?: (i: number) => number): void {
    const now = performance.now();
    const calm = !at || still();
    for (let i = 0; i < this.count; i++) {
      const next = looks[i] ?? LOOK.rest;
      if (next !== this.looks[i]) this.turn[i] = calm ? 0 : now + (at?.(i) ?? 0);
      this.looks[i] = next;
    }
    this.paint();
  }

  /** Where dot `i` is drawn now: for hit-testing and for tests. */
  at(i: number): { readonly x: number; readonly y: number; readonly s: number } {
    return { x: this.x[i] ?? 0, y: this.y[i] ?? 0, s: this.s[i] ?? 0 };
  }

  /** For a review frame by frame: draws the motion as it is `ms` after it set out, and holds it there. */
  hold(ms: number): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.held = true;
    this.draw(this.start + ms);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private grow(n: number): void {
    this.count = n;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.s = new Float32Array(n);
    this.fx = new Float32Array(n);
    this.fy = new Float32Array(n);
    this.fs = new Float32Array(n);
    this.tx = new Float32Array(n);
    this.ty = new Float32Array(n);
    this.ts = new Float32Array(n);
    this.delay = new Float32Array(n);
    this.looks = new Uint8Array(n);
    this.turn = new Float64Array(n);
  }

  private paint(): void {
    if (this.held || this.frame) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      this.draw(now);
    });
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    let busy = false;
    const n = this.count;
    const { x, y, s, fx, fy, fs, tx, ty, ts } = this;
    if (this.moving) {
      const t = now - this.start;
      for (let i = 0; i < n; i++) {
        const p = Math.min(1, Math.max(0, (t - (this.delay[i] ?? 0)) / this.ms));
        if (p < 1) busy = true;
        const e = glide(p);
        const u = 1 - e;
        const x0 = fx[i] ?? 0;
        const y0 = fy[i] ?? 0;
        const x1 = tx[i] ?? 0;
        const y1 = ty[i] ?? 0;
        // A light arc, the same way round for every dot, so they travel like a school turning, not in straight lines.
        const cx = (x0 + x1) / 2 - (y1 - y0) * 0.22;
        const cy = (y0 + y1) / 2 + (x1 - x0) * 0.08;
        x[i] = u * u * x0 + 2 * u * e * cx + e * e * x1;
        y[i] = u * u * y0 + 2 * u * e * cy + e * e * y1;
        s[i] = (fs[i] ?? 0) + ((ts[i] ?? 0) - (fs[i] ?? 0)) * e;
      }
      if (!busy) this.moving = false;
    } else {
      x.set(tx);
      y.set(ty);
      s.set(ts);
    }
    // One pass a look, so the colour is set six times a frame and not once a dot. A dot whose new look hasn't reached
    // it yet is drawn as it was: at rest.
    const lookOf = (i: number) => (now < (this.turn[i] ?? 0) ? LOOK.rest : (this.looks[i] ?? LOOK.rest));
    for (let i = 0; i < n; i++) if (now < (this.turn[i] ?? 0)) busy = true;
    const fills: readonly [number, string][] = [
      [LOOK.quiet, this.inks.quiet],
      [LOOK.aside, this.inks.aside],
      [LOOK.rest, this.inks.rest],
      [LOOK.chosen, this.inks.chosen],
      [LOOK.coming, this.inks.coming],
      [LOOK.invoiced, this.inks.invoiced],
    ];
    for (const [look, ink] of fills) {
      ctx.fillStyle = ink;
      for (let i = 0; i < n; i++) if (lookOf(i) === look) ctx.fillRect(x[i] ?? 0, y[i] ?? 0, s[i] ?? 0, s[i] ?? 0);
    }
    // Still to invoice, where the dot is big enough: also hollow, a line one device pixel wide (two on a dense screen)
    // inside the dot's edge, with the paler blue inside it. On a dot four lines wide or less the line would cover all
    // but a pixel or two and read as solid, so there the paler blue alone tells it from an invoiced dot.
    ctx.strokeStyle = this.inks.invoiced;
    const line = Math.max(1, Math.round(this.dpr * 0.75)) / this.dpr;
    ctx.lineWidth = line;
    for (let i = 0; i < n; i++) {
      if (lookOf(i) !== LOOK.coming) continue;
      const side = s[i] ?? 0;
      if (side <= line * 4) continue;
      ctx.strokeRect((x[i] ?? 0) + line / 2, (y[i] ?? 0) + line / 2, Math.max(0, side - line), Math.max(0, side - line));
    }
    if (busy && !this.held) this.paint();
  }
}
