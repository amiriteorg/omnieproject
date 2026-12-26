import type { ResponsibleChange } from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import type { GridColumn } from "../components/grid.tsx";
import { choices, notKept, personName, type Responsibles } from "../lib/responsible.ts";

// A person as a column of a sheet: filtered, grouped and changed where it stands, as any choice is.

export type SayDone = (text: string, back?: () => Promise<string>) => void;

export function personColumn<R>(
  t: DesktopUi,
  who: Responsibles,
  rows: readonly R[],
  at: {
    readonly key: "manager" | "seller";
    readonly value: (row: R) => string | null;
    readonly change: (row: R, person: string | null) => ResponsibleChange;
    readonly name: (row: R) => string;
    readonly about?: (row: R) => string | null;
  },
  /** The newest there is: the columns are made once, and a change later. */
  now: () => { readonly who: Responsibles | null | undefined; readonly say: SayDone },
): GridColumn<R> {
  const w = t.responsible;
  const keep = async (change: ResponsibleChange) => {
    const failure = (await now().who?.set(change)) ?? null;
    return failure === null ? null : notKept(t, failure);
  };
  return {
    key: at.key,
    name: w[at.key],
    kind: "choice",
    width: 150,
    options: choices(who.people, rows.map(at.value), w.gone),
    value: at.value,
    ...(at.about ? { about: at.about } : {}),
    edit: {
      may: () => who.may,
      empty: true,
      save: async (row, person) => {
        const change = at.change(row, person);
        const before = now().who?.said(change) ?? null;
        const wrong = await keep(change);
        if (wrong !== null) return wrong;
        const name = person === null ? w.none : personName(who.people, person, w.gone);
        now().say(
          fill(t.grid.changed, { name: at.name(row), value: `${w[at.key]} ${name}` }),
          async () => (await keep({ ...change, person: before })) ?? t.phases.undone,
        );
        return null;
      },
    },
  };
}
