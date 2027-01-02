// The project a page shows. The list names a project by where it is known from (crates/omnie-core/src/overview.rs): one made in
// Omnie (lib/own-projects.ts) gets another name the day it is in e-conomic, or gets a Budgetark, and the page it is open on would
// close on the person. So its number is remembered, and the project is found by that.

interface Named {
  readonly key: string;
  readonly number: string;
}

/** The project known by `key`; or, where there is none now, the one and only with the number `key` had when it was last seen. */
export function projectShown<P extends Named>(projects: readonly P[], key: string, had: string | undefined): P | undefined {
  const known = projects.find((p) => p.key === key);
  if (known || had === undefined) return known;
  const same = projects.filter((p) => p.number === had);
  return same.length === 1 ? same[0] : undefined;
}
