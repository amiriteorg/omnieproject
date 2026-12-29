import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { DoneBar } from "../components/done-bar.tsx";
import { PickBar } from "../components/pick.tsx";
import { useDone } from "../components/use-done.ts";
import { heldRole } from "../lib/held.ts";
import { capabilities, type ProjectRow } from "../lib/ipc.ts";
import { currentPhase, localToday, PHASES, type Phase, phaseName } from "../lib/phases.ts";
import type { Picked } from "../lib/picked.ts";
import { demoPerson } from "../lib/records.ts";
import { choices, notKept, personName, useResponsible } from "../lib/responsible.ts";
import { saveReport } from "../lib/save-report.ts";
import type { PortalSession } from "../lib/web/portal.ts";
import { exportPhaseOf, type Phasing } from "./phase.tsx";

// What can be done to several projects at once: their phase, who runs them, who sold them, and an Excel file of them. Loaded
// when the first one is ticked, so the first screen doesn't wait for it.

export function ProjectsBar({
  t,
  lang,
  picked,
  shown,
  phasing,
  session,
  retrievedAt,
}: {
  t: DesktopUi;
  lang: Lang;
  picked: Picked;
  shown: readonly ProjectRow[];
  phasing: Phasing;
  session: PortalSession | null;
  retrievedAt: string | null;
}) {
  const w = t.responsible;
  const { hand, say } = useDone();
  const who = useResponsible(
    { orgId: session?.orgId ?? null, role: session ? heldRole(session) : capabilities.demo ? demoPerson().role : null },
    w.title,
  );
  const of = shown.filter((p) => picked.has(p.key));

  const toPhase = async (phase: Phase) => {
    // One that is there already isn't set again: its history says when it came there.
    const moved = of.filter((p) => currentPhase(phasing.changes, p.number)?.phase !== phase);
    if (moved.length === 0) return;
    const { wrong, count, back } = await phasing.setSeveral(moved, phase, localToday());
    const text = `${fill(t.find.picked, { count })}: ${phaseName(lang, phase)}`;
    if (count === 0) return say(t.phases.notRead);
    picked.clear();
    say(wrong === null ? text : `${text}. ${t.phases.notRead}`, async () =>
      (await back()) === null ? fill(t.find.undone, { count }) : t.phases.notRead,
    );
  };
  const toPerson = async (role: "manager" | "seller", person: string | null) => {
    if (!who) return;
    const did: { readonly project: string; readonly before: string | null }[] = [];
    let wrong: string | null = null;
    for (const { number } of of) {
      const change = { of: "project", project: number, role, person } as const;
      const before = who.said(change);
      if (before === person) continue;
      const failure = await who.set(change);
      if (failure === null) did.push({ project: number, before });
      else wrong ??= notKept(t, failure);
    }
    if (did.length === 0) return wrong === null ? undefined : say(wrong);
    picked.clear();
    const name = person === null ? w.none : personName(who.people, person, w.gone);
    const text = `${fill(t.find.picked, { count: did.length })}: ${w[role]} ${name}`;
    say(wrong === null ? text : `${text}. ${wrong}`, async () => {
      let count = 0;
      for (const { project, before } of did) {
        if ((await who.set({ of: "project", project, role, person: before })) === null) count += 1;
      }
      return fill(t.find.undone, { count });
    });
  };
  const people = (role: "manager" | "seller", used: readonly (string | null | undefined)[]) =>
    who?.may
      ? {
          key: role,
          icon: "crew" as const,
          label: w[role],
          choices: [
            ...choices(who.people, used, w.gone).map(({ key, name }) => ({ key, name, run: () => void toPerson(role, key) })),
            { key: "none", name: w.none, run: () => void toPerson(role, null), apart: true },
          ],
        }
      : null;

  return (
    <>
      <PickBar
        t={t}
        picked={picked}
        of={shown.length}
        actions={[
          phasing.may && phasing.ready && phasing.problem === null
            ? {
                key: "phase",
                icon: "timeline",
                label: t.phases.column,
                disabled: phasing.busy,
                choices: PHASES.map((phase) => ({ key: phase, name: phaseName(lang, phase), run: () => void toPhase(phase) })),
              }
            : null,
          people(
            "manager",
            of.map((p) => who?.manager(p.number)),
          ),
          people(
            "seller",
            of.map((p) => who?.seller(p.number)?.person),
          ),
          {
            key: "export",
            icon: "export",
            label: t.find.export,
            run: () =>
              void import("../lib/export.ts")
                .then(({ portfolioReport }) =>
                  saveReport(t, [t.export.projects], portfolioReport(t, of, retrievedAt, [], lang, exportPhaseOf(t, lang, phasing))),
                )
                .then((said) => (said ? say(said) : undefined)),
          },
        ]}
      />
      <DoneBar t={t} hand={hand} />
    </>
  );
}
