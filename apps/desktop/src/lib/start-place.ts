// Where Omnie opens (the owner, 2026-12-21: the office opens on I dag). The first time each day on I dag, what needs the
// person now; later the same day where it was left, as before.

export interface Opening<P extends string> {
  /** I dag is offered here: where the organization's records can be had. */
  readonly offered: boolean;
  /** The demo, which has its records and projects from the start. */
  readonly demo: boolean;
  /** The place it was left at, or null where it was never opened. */
  readonly left: P | null;
  /** The day it was last opened ("YYYY-MM-DD"), or null. */
  readonly day: string | null;
  readonly today: string;
}

/** The place to open at. Never opened before on the portal, Projekter: a new organization's Kom i gang is there. */
export function startPlace<P extends string>({ offered, demo, left, day, today }: Opening<P>): P | "projects" | "today" {
  if (!offered || day === today || (left === null && !demo)) return left ?? "projects";
  return "today";
}
