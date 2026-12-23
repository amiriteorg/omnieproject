import type { DesktopUi, Lang } from "@omnie/localization";
import { EmptyForRole } from "../components/empty-place.tsx";
import { PAGE_BODY, PageHead } from "../components/page.tsx";
import { Panel } from "../components/panel.tsx";

/** Bemanding or Timer, come to by a link or a shortcut by someone whose role doesn't read it: who it is for, calmly, and
 * nothing asked of the portal. The menu and Gå til leave it out. */
export function NotForRole({ t, place }: { t: DesktopUi; lang: Lang; place: "crew" | "hours" }) {
  return (
    <div className={PAGE_BODY}>
      <PageHead title={t.app[place]} />
      <Panel>
        <EmptyForRole t={t} icon={place} says={t.guide[place]} who={place === "crew" ? "plan" : "hours"} />
      </Panel>
    </div>
  );
}
