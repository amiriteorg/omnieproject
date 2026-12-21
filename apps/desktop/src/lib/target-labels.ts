// Where the names of a chart's dashed target lines go (Solgt, Budget on a project's running totals): each on its line,
// at the plot's left, where the lines run from 0.

/** How far a name sits above its line (to its baseline), and how far under it; the room a name needs. */
const ABOVE = 5;
const UNDER = 13;
const ROOM = 14;

/** The baseline of each line's name, for lines at `at` (from the top) in a plot `plot` tall, in the order given. Every
 * name on the same side: above its line where each has the room, else under it where each has; names on both sides of
 * the gap between two lines read as each other's (the audit of 2026-12-21, charts 14: Solgt's under its line and
 * Budget's above its own, one over the other between them). Where neither side has room for all, each goes above but
 * one with no room there, which goes under. */
export function targetLabels(at: readonly number[], plot: number): number[] {
  const order = at.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const above = order.every(({ y }, k) => y >= ROOM && (k === 0 || y - (order[k - 1]?.y ?? 0) >= ROOM));
  const under = order.every(({ y }, k) => y + UNDER <= plot && (k === order.length - 1 || (order[k + 1]?.y ?? plot) - y >= ROOM));
  const placed = new Array<number>(at.length);
  order.forEach(({ y, i }, k) => {
    const crowded = (k > 0 && y - (order[k - 1]?.y ?? 0) < ROOM) || y < ROOM;
    placed[i] = above ? y - ABOVE : under ? y + UNDER : crowded ? y + UNDER : y - ABOVE;
  });
  return placed;
}
