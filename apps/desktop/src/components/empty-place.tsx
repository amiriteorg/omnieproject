import type { DesktopUi } from "@omnie/localization";
import type { ReactNode } from "react";
import { QuietButton } from "@/components/panel.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { useGuide } from "@/lib/guide.ts";
import { cn } from "@/lib/utils.ts";

/** A page with nothing on it yet: its icon, what is missing in bold, and the way on. `says` is a short sentence, and the
 * rest of it a quiet line under it. Where the page's head has the button that starts one, none is repeated here. */
export function EmptyPlace({
  icon,
  says,
  children,
  className,
}: {
  icon: IconName;
  says: string;
  children?: ReactNode;
  className?: string;
}) {
  const [, first = says, rest = ""] = /^(.+?)\.\s+(.+)$/s.exec(says) ?? [];
  return (
    <div className={cn("empty grid justify-items-center gap-1.5 px-6 py-14 text-center", className)}>
      <span
        aria-hidden="true"
        className="mb-2 grid size-[56px] place-items-center rounded-full bg-highlight text-selected forced-colors:border forced-colors:border-[CanvasText]"
      >
        <Icon name={icon} size={26} />
      </span>
      <p className="m-0 max-w-[36ch] text-balance font-semibold text-title text-ink">{first.replace(/\.$/, "")}</p>
      {rest === "" ? null : <p className="m-0 max-w-[46ch] text-balance text-body text-ink-3">{rest}</p>}
      {children}
    </div>
  );
}

/** Who a page's records are made by: whoever sells (`sell`) or whoever runs the projects (`run`); or, for a page a role
 * can't open at all, who it is for (`plan`, `hours`, `history`, `office`). */
export type Makers = "sell" | "run" | "plan" | "hours" | "history" | "office";

/** The same for someone whose role only looks on: who makes them, and for an administrator the way to be one, or to invite one. */
export function EmptyForRole({ t, icon, says, who }: { t: DesktopUi; icon: IconName; says: string; who: Makers }) {
  const { invite, role } = useGuide();
  return (
    <EmptyPlace icon={icon} says={says}>
      <p className="m-0 max-w-[46ch] text-balance text-body text-ink-3">{t.guide.who[who]}</p>
      {role ? (
        <Button type="button" className="mt-2" onClick={role}>
          {t.guide.role}
        </Button>
      ) : null}
      {invite ? (
        <QuietButton size="default" className={cn(!role && "mt-2")} onClick={invite}>
          <Icon name="people" size={16} />
          {t.guide.invite}
        </QuietButton>
      ) : null}
    </EmptyPlace>
  );
}

/** The way to add the Budgetarks, on a page that is made from them. */
export function AddFiles({ t }: { t: DesktopUi }) {
  const { files } = useGuide();
  return files ? (
    <QuietButton size="default" className="mt-2" onClick={files}>
      <Icon name="folder" size={16} />
      {t.guide.files}
    </QuietButton>
  ) : null;
}
