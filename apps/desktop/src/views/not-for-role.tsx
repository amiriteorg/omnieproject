import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { EmptyForRole } from "../components/empty-place.tsx";
import { PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel } from "../components/panel.tsx";
import type { Place } from "../components/shell/sidebar.tsx";
import type { IconName } from "../icons.tsx";

const WHO = { crew: "plan", hours: "hours", history: "history" } as const;
/** As the menu draws them. */
const ICONS: Partial<Record<Place, IconName>> = {
  workbooks: "sheet",
  quotes: "quote",
  calculations: "calculation",
  budgets: "budget",
  paymentPlans: "paymentPlan",
  stade: "stade",
  hours: "hours",
  subcontracts: "subcontract",
  crew: "crew",
  history: "history",
};

/** A place come to by a link or a shortcut by someone whose role doesn't read it: who it is for, calmly, and
 * nothing asked of the portal. The menu and Gå til leave it out. */
export function NotForRole({ t, place }: { t: DesktopUi; lang: Lang; place: Place }) {
  return (
    <div className={PAGE_BODY}>
      <PageHead title={t.app[place]} />
      <Panel>
        <EmptyForRole
          t={t}
          icon={ICONS[place] ?? "closed"}
          says={fill(t.guide.noAccess, { place: t.app[place] })}
          who={place === "crew" || place === "hours" || place === "history" ? WHO[place] : "office"}
        />
      </Panel>
    </div>
  );
}
