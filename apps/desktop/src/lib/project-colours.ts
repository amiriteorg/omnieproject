// A colour per project (the owner's decision of 2026-12-22), the same on Bemanding and Tidslinje. It knows project numbers
// only: Tidslinje shows no one's plan (crew-reach.test.ts).

/** How many project colours there are (`--project-1` to `--project-8`, index.css): every pair told apart. */
export const PROJECT_COLOURS = 8;

const inOrder = (all: readonly string[]) => [...new Set(all)].sort((x, y) => x.localeCompare(y, "da", { numeric: true }));

/** The colour each project takes, by number among the projects read. A new project is numbered last, so it takes the next
 * colour and changes none; the ninth shares the first's, and every bar has its project's number beside it. */
export function projectColours(known: readonly string[]): ReadonlyMap<string, number> {
  return new Map(inOrder(known).map((n, i) => [n, (i % PROJECT_COLOURS) + 1]));
}

/** The colours on Bemanding: each planned project's own, as above, but no two alike while there are colours left. Where two
 * share one (a ninth project, or one that isn't among those read), the lower number keeps it and the other takes a free
 * one. */
export function plannedColours(known: readonly string[], planned: readonly string[]): ReadonlyMap<string, number> {
  const own = projectColours(known);
  const taken = new Map<number, string>();
  const colours = new Map<string, number>();
  const numbers = inOrder(planned);
  for (const n of numbers) {
    const colour = own.get(n);
    if (colour === undefined || taken.has(colour)) continue;
    taken.set(colour, n);
    colours.set(n, colour);
  }
  for (const [i, n] of numbers.entries()) {
    if (colours.has(n)) continue;
    let free = 1;
    while (taken.has(free)) free++;
    const colour = free <= PROJECT_COLOURS ? free : (own.get(n) ?? (i % PROJECT_COLOURS) + 1);
    taken.set(colour, n);
    colours.set(n, colour);
  }
  return colours;
}
