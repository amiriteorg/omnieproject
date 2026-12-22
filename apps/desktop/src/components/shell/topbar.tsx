import type { DesktopUi } from "@omnie/localization";
import type { Ref } from "react";
import { Icon } from "@/icons.tsx";
import { useInBar } from "@/lib/in-bar.ts";
import { Mark } from "./mark.tsx";
import type { Place } from "./sidebar.tsx";

// The top bar of a narrow window (lib/compact.ts: under 900px, a tablet held upright or a phone), where the sidebar has
// stepped aside into a drawer: the menu button that opens it, the mark and where you are, and Gå til. Wider, it isn't
// drawn at all. It stays at the top while the page scrolls under it, on the sidebar's frosted ground. Its buttons are 44px,
// as a finger needs.

export function TopBar({
  t,
  place,
  open,
  toggle,
  openPalette,
  menuRef,
}: {
  t: DesktopUi;
  place: Place;
  /** Whether the drawer is open. */
  open: boolean;
  toggle: () => void;
  openPalette: () => void;
  menuRef: Ref<HTMLButtonElement>;
}) {
  const names: Record<Place, string> = {
    projects: t.app.projects,
    timeline: t.app.timeline,
    today: t.app.today,
    keyFigures: t.app.keyFigures,
    toFix: t.app.toFix,
    crew: t.app.crew,
    changeOrders: t.app.changeOrders,
    workbooks: t.app.workbooks,
    quotes: t.app.quotes,
    calculations: t.app.calculations,
    budgets: t.app.budgets,
    paymentPlans: t.app.paymentPlans,
    stade: t.app.stade,
    hours: t.app.hours,
    subcontracts: t.app.subcontracts,
    sources: t.app.sources,
    settings: t.app.settings,
  };
  // The record's name once its own title has scrolled away, so that it is always said which one is open.
  const record = useInBar();
  return (
    <header className="topbar">
      <button
        ref={menuRef}
        type="button"
        className="topbar-button"
        aria-expanded={open}
        aria-controls="places-drawer"
        aria-label={open ? t.app.closeMenu : t.app.openMenu}
        onClick={toggle}
      >
        <Icon name={open ? "close" : "menu"} size={20} />
      </button>
      <span className="topbar-where">
        <Mark className="size-[24px]" />
        <span className="truncate">{record ?? names[place]}</span>
      </span>
      <button type="button" className="topbar-button" aria-haspopup="dialog" aria-label={t.palette.open} onClick={openPalette}>
        <Icon name="search" size={19} />
      </button>
    </header>
  );
}
