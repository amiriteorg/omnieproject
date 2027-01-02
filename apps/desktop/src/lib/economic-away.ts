import type { Portfolio } from "./ipc.ts";

/** What is the matter with e-conomic's part of the list, for the words that say it (t.readProblem), or null where it was read:
 * - `held`: it doesn't answer, and the figures are the ones it last gave;
 * - `away`: it doesn't answer, and there are none from it;
 * - `reconnect`: the agreement is to be approved again, and there are none from it until it is.
 * A list without e-conomic's projects looks like one that is whole, with other figures: it is said over every page
 * (a full case, 2027-01-02: 96 projects became 37, and eight over budget became 24, without a word). */
export function economicAway(data: Pick<Portfolio, "held" | "connections"> | null): "held" | "away" | "reconnect" | null {
  if (!data) return null;
  if (data.held) return "held";
  const problems = data.connections.map((c) => c.problem);
  return problems.includes("unavailable") ? "away" : problems.includes("needs-reconnect") ? "reconnect" : null;
}
