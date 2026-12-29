import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useEffect, useId, useState } from "react";
import { QuietButton } from "../components/panel.tsx";
import { type Step, StepTiles } from "../components/step-tiles.tsx";
import { Ring } from "../components/tile.tsx";
import { unbroken } from "../components.tsx";
import { useGuide } from "../lib/guide.ts";
import { heldRole } from "../lib/held.ts";
import type { Portfolio } from "../lib/ipc.ts";
import { mayWrite, recordsHere } from "../lib/records.ts";
import { recall, remember } from "../lib/remember.ts";
import type { PortalSession } from "../lib/web/portal.ts";
import type { Section } from "./settings.tsx";

// Kom i gang (W7): on the portal, the first steps for someone just invited, at the top of Projekter. Each step is ticked off
// by what is actually there, never by a click: e-conomic by a connection read for the organization, the Budgetark by one read
// in this browser, an administrator's own work by an office role beside theirs, the first offer by one kept, the colleagues by another member or an open invitation. A step the person's
// role can't take says who can.
// Once there are projects from Omnie's own budgets, e-conomic and the Budgetark are no longer steps: a firm may have neither.
// It goes away when every step is done, or when the person hides it (remembered in this browser, for that person).

/** Where hiding it is remembered: per person, so a shared browser still shows it to the next one. */
export const hiddenKey = (userId: string) => `omnie.firstSteps.${userId}`;

/** Whether something is there (another member or an open invitation; an offer): still asking, or the portal's answer
 * (false when it couldn't be read, so the step stays offered rather than claimed). */
type Found = "asking" | boolean;

export function FirstSteps({
  t,
  session,
  data,
  toSettings,
  onShown,
}: {
  t: DesktopUi;
  /** Asked for by the view's loader (views/worded.ts). */
  lang: Lang;
  session: PortalSession;
  data: Portfolio;
  toSettings: (section: Section) => void;
  /** Says whether it is shown, so the empty list doesn't say the same things a second time below it. */
  onShown: (shown: boolean) => void;
}) {
  const titleId = useId();
  const key = hiddenKey(session.userId);
  const [hidden, setHidden] = useState(() => recall(key, ["hidden"], "shown") === "hidden");
  const invites = session.role === "organization-admin";
  const [colleagues, setColleagues] = useState<Found>(invites ? "asking" : false);
  const { quotes: toQuotes, role: toRole } = useGuide();
  const sells = mayWrite(heldRole(session)) && toQuotes !== null;
  const [offers, setOffers] = useState<Found>(sells ? "asking" : false);
  useEffect(() => {
    if (!invites || hidden) return;
    let alive = true;
    void import("../lib/web/portal.ts")
      .then((portal) => Promise.all([portal.members(session.orgId), portal.pendingInvitations(session.orgId)]))
      .then(([members, pending]) => alive && setColleagues(members.length > 1 || pending.length > 0))
      .catch(() => alive && setColleagues(false));
    return () => {
      alive = false;
    };
  }, [invites, hidden, session.orgId]);
  useEffect(() => {
    if (!sells || hidden) return;
    let alive = true;
    void recordsHere(session.orgId)
      .then((records) => records?.quotes())
      .then((got) => alive && setOffers(got?.ok === true && got.value.quotes.length > 0))
      .catch(() => alive && setOffers(false));
    return () => {
      alive = false;
    };
  }, [sells, hidden, session.orgId]);

  const org = session.orgName;
  const economic = data.connections.length > 0;
  const budgetark = data.files.read > 0;
  // A firm at work in Omnie alone has shown it needs neither e-conomic nor a Budgetark to begin: those aren't asked for.
  const alone = !economic && !budgetark && data.projects.some((p) => p.plan === null && p.economic === null);
  const every: readonly Step[] = [
    // First: without an office role an administrator can open little more than this page.
    ...(invites
      ? [
          {
            key: "role",
            icon: "people" as const,
            name: t.firstSteps.role,
            done: Boolean(session.officeRole),
            hint: session.officeRole ? t.firstSteps.roleDone : t.firstSteps.roleHint,
            go: toRole,
          },
        ]
      : []),
    {
      key: "economic",
      icon: "sources",
      name: t.firstSteps.economic,
      done: economic,
      hint: economic
        ? fill(t.firstSteps.economicDone, { org })
        : session.admin
          ? t.firstSteps.economicHint
          : unbroken(fill(t.firstSteps.economicWait, { org })),
      go: session.admin ? () => toSettings("connect") : null,
    },
    ...(sells
      ? [
          {
            key: "offer",
            icon: "quote" as const,
            name: t.firstSteps.offer,
            done: offers === true,
            hint: offers === true ? t.firstSteps.offerDone : t.firstSteps.offerHint,
            go: toQuotes,
          },
        ]
      : []),
    {
      key: "budgetark",
      icon: "folder",
      name: t.firstSteps.budgetark,
      done: budgetark,
      hint: budgetark ? fill(t.firstSteps.budgetarkDone, { count: String(data.files.read) }) : t.firstSteps.budgetarkHint,
      go: () => toSettings("budgetark"),
    },
    ...(invites
      ? [
          {
            key: "people",
            icon: "people" as const,
            name: t.firstSteps.people,
            done: colleagues === true,
            hint: colleagues === true ? fill(t.firstSteps.peopleDone, { org }) : t.firstSteps.peopleHint,
            go: () => toSettings("people"),
          },
        ]
      : []),
  ];
  const steps = alone ? every.filter((s) => s.key !== "economic" && s.key !== "budgetark") : every;
  const done = steps.filter((s) => s.done).length;
  // Not while the colleagues or the offers are still asked for: it would show, then go, when they turn out to be there.
  const shown = !hidden && colleagues !== "asking" && offers !== "asking" && done < steps.length;
  useEffect(() => onShown(shown), [shown, onShown]);
  if (!shown) return null;

  const hide = () => {
    remember(key, "hidden");
    setHidden(true);
  };
  const progress = fill(t.firstSteps.progress, { done: String(done), all: String(steps.length) });
  return (
    <section className="first-steps mb-4 grid gap-4" aria-labelledby={titleId}>
      <header className="flex items-center gap-3">
        <Ring
          percent={(done / steps.length) * 100}
          stroke={12}
          className="size-[52px] shrink-0 [--tint-soft:var(--track)] [--tint:var(--accent)]"
        >
          <span className="font-semibold text-body text-ink tabular-nums" aria-hidden="true">
            {done}/{steps.length}
          </span>
        </Ring>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id={titleId} className="m-0 font-semibold text-ink text-title tracking-[-0.005em]">
            {fill(t.firstSteps.title, { org })}
          </h2>
          <p className="sr-only">{progress}</p>
        </div>
        <QuietButton aria-label={t.firstSteps.hideLabel} onClick={hide}>
          {t.firstSteps.hide}
        </QuietButton>
      </header>
      <StepTiles steps={steps} doneWord={t.firstSteps.done} />
    </section>
  );
}
