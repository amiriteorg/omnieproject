import type { FirstUi } from "@omnie/localization";
import { useLayoutEffect, useRef } from "react";
import { DEMO_PEOPLE, type DemoPerson } from "@/lib/demo-people.ts";

/** Chosen just now: the fitter's page has the line of its own, and the keyboard goes along to it. */
let chosen = false;

/** Who the demo is seen as, in its line over every page: one of the firm's people, each in their own role. A native select, so
 * the system's own list opens on a phone. */
export function DemoAs({ t, as, choose }: { t: FirstUi; as: DemoPerson; choose: (person: DemoPerson) => void }) {
  const roles: Readonly<Record<string, string>> = t.portal.roles;
  const field = useRef<HTMLSelectElement>(null);
  // Before the page is painted, so nothing else takes the focus meanwhile.
  useLayoutEffect(() => {
    if (chosen) field.current?.focus({ preventScroll: true });
    chosen = false;
  }, []);
  return (
    <select
      ref={field}
      className="demo-as"
      aria-label={t.app.seeAs}
      value={as.id}
      onChange={(e) => {
        const person = DEMO_PEOPLE.find((p) => p.id === e.target.value);
        if (!person) return;
        chosen = true;
        choose(person);
      }}
    >
      {DEMO_PEOPLE.map((p) => (
        <option key={p.id} value={p.id}>
          {roles[p.role]} · {p.name}
        </option>
      ))}
    </select>
  );
}
