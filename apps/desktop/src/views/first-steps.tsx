import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useId, useState } from "react";
import { Panel, QuietButton } from "../components/panel.tsx";
import { Icon, type IconName } from "../icons.tsx";
import type { Portfolio } from "../lib/ipc.ts";
import { recall, remember } from "../lib/remember.ts";
import { cn } from "../lib/utils.ts";
import type { PortalSession } from "../lib/web/portal.ts";
import type { Section } from "./settings.tsx";

// Kom i gang (W7): on the portal, the first steps for someone just invited, at the top of Projekter. Each step is ticked off
// by what is actually there, never by a click: e-conomic by a connection read for the organization, the Budgetark by one read
// in this browser, the colleagues by another member or an open invitation. A step the person's role can't take says who can.
// It goes away when every step is done, or when the person hides it (remembered in this browser, for that person).

/** Where hiding it is remembered: per person, so a shared browser still shows it to the next one. */
export const hiddenKey = (userId: string) => `omnie.firstSteps.${userId}`;

/** Whether the organization has another member or an open invitation: still asking, or the portal's answer (false when it
 * couldn't be read, so the step stays offered rather than claimed). */
type Colleagues = "asking" | boolean;

export function FirstSteps({
  t,
  session,
  data,
  toSettings,
  onShown,
}: {
  t: DesktopUi;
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
  const [colleagues, setColleagues] = useState<Colleagues>(invites ? "asking" : false);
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

  const org = session.orgName;
  const economic = data.connections.length > 0;
  const budgetark = data.files.read > 0;
  const steps: readonly {
    key: string;
    icon: IconName;
    name: string;
    done: boolean;
    hint: string;
    action: { label: string; section: Section } | null;
  }[] = [
    {
      key: "economic",
      icon: "sources",
      name: t.firstSteps.economic,
      done: economic,
      hint: economic
        ? fill(t.firstSteps.economicDone, { org })
        : session.admin
          ? fill(t.firstSteps.economicHint, { org })
          : fill(t.firstSteps.economicWait, { org }),
      action: session.admin ? { label: t.firstSteps.economicGo, section: "connect" } : null,
    },
    {
      key: "budgetark",
      icon: "folder",
      name: t.firstSteps.budgetark,
      done: budgetark,
      hint: budgetark ? fill(t.firstSteps.budgetarkDone, { count: String(data.files.read) }) : t.firstSteps.budgetarkHint,
      action: { label: t.firstSteps.budgetarkGo, section: "budgetark" },
    },
    ...(invites
      ? [
          {
            key: "people",
            icon: "people" as const,
            name: t.firstSteps.people,
            done: colleagues === true,
            hint: colleagues === true ? fill(t.firstSteps.peopleDone, { org }) : t.firstSteps.peopleHint,
            action: { label: t.firstSteps.peopleGo, section: "people" as const },
          },
        ]
      : []),
  ];
  const done = steps.filter((s) => s.done).length;
  // Not while the colleagues are still asked for: it would show, then go, when they turn out to be there.
  const shown = !hidden && colleagues !== "asking" && done < steps.length;
  useEffect(() => onShown(shown), [shown, onShown]);
  if (!shown) return null;

  const hide = () => {
    remember(key, "hidden");
    setHidden(true);
  };
  return (
    <Panel className="first-steps grid max-w-[760px] gap-4 px-6 pt-5 pb-3" aria-labelledby={titleId}>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="grid gap-1">
          <h2 id={titleId} className="m-0 font-semibold text-[15px] text-ink tracking-[-0.005em]">
            {fill(t.firstSteps.title, { org })}
          </h2>
          <p className="m-0 max-w-[68ch] text-[13px] text-ink-3">
            {t.firstSteps.intro} {fill(t.firstSteps.progress, { done: String(done), all: String(steps.length) })}
          </p>
        </div>
        <QuietButton aria-label={t.firstSteps.hideLabel} onClick={hide}>
          {t.firstSteps.hide}
        </QuietButton>
      </header>
      <ol className="m-0 list-none divide-y divide-border p-0">
        {steps.map((step) => (
          <li key={step.key} className={cn("step flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5", step.done && "done")}>
            <div className="flex min-w-0 max-w-[52ch] items-start gap-2.5">
              <Icon name={step.done ? "check" : step.icon} size={16} className={cn("mt-[2px]", step.done ? "text-good" : "text-ink-2")} />
              <div className="grid min-w-0 gap-0.5">
                <p className={cn("m-0 font-medium", step.done ? "text-ink-2" : "text-ink")}>
                  {step.done ? <span className="sr-only">{t.firstSteps.done}: </span> : null}
                  {step.name}
                </p>
                <p className="m-0 text-[13px] text-ink-3 [overflow-wrap:anywhere]">{step.hint}</p>
              </div>
            </div>
            {!step.done && step.action ? (
              <QuietButton size="default" onClick={() => step.action && toSettings(step.action.section)}>
                {step.action.label}
                <Icon name="forward" size={15} />
              </QuietButton>
            ) : null}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
