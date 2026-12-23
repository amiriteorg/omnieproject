import type { DesktopUi } from "@omnie/localization";
import type { Ref } from "react";
import { Icon, type IconName } from "@/icons.tsx";
import { useInBar } from "@/lib/in-bar.ts";
import type { Place } from "./sidebar.tsx";

// A narrow window (lib/compact.ts: under 900px, a tablet held upright or a phone): the sidebar has stepped aside. The
// places most used float in a bar at the foot, under the thumb, its last button opening the sheet with all of them; and the
// page's name is in a strip at the top once its own has scrolled away. Every button is 44px or more, as a finger needs.

/** The page's name, once its title has scrolled away, with the way back from a record. */
export function TopBar() {
  const said = useInBar();
  if (!said) return null;
  return (
    <header className="topbar">
      {said.back ? (
        <button type="button" className="topbar-button" aria-label={said.back.label} onClick={said.back.go}>
          <Icon name="back" size={20} />
        </button>
      ) : null}
      {/* The page's own heading says it to a screen reader. */}
      <span className="topbar-where" aria-hidden="true">
        {said.title}
      </span>
    </header>
  );
}

/** The places that Økonomi in the bar stands for. */
const FINANCE: readonly Place[] = ["keyFigures", "budgets", "paymentPlans", "toFix"];

export function TabBar({
  t,
  place,
  go,
  warm,
  records,
  waits,
  open,
  toggle,
  menuRef,
}: {
  t: DesktopUi;
  place: Place;
  go: (place: Place) => void;
  /** Loads a place ahead of its being opened. */
  warm: (place: Place) => void;
  /** Where the organization's records can be had: I dag is offered. */
  records: boolean;
  /** How many tasks wait on I dag, or null where that isn't known. */
  waits: number | null;
  /** Whether the sheet with every place is open. */
  open: boolean;
  toggle: () => void;
  menuRef: Ref<HTMLButtonElement>;
}) {
  const tabs: readonly { readonly to: Place; readonly icon: IconName; readonly name: string; readonly here: boolean }[] = [
    ...(records ? [{ to: "today" as const, icon: "today" as const, name: t.app.today, here: place === "today" }] : []),
    { to: "projects", icon: "tiles", name: t.app.projects, here: place === "projects" },
    { to: "timeline", icon: "timeline", name: t.app.timeline, here: place === "timeline" },
    { to: "keyFigures", icon: "bars", name: t.app.finance, here: FINANCE.includes(place) },
  ];
  return (
    <nav className="tabbar" aria-label={t.app.name}>
      {tabs.map((tab) => (
        <button
          key={tab.to}
          type="button"
          className="tab"
          // Pressed on another of its places, Økonomi goes to its first.
          aria-current={tab.here && !open ? (tab.to === place ? "page" : "true") : undefined}
          aria-label={tab.name}
          title={tab.name}
          onPointerDown={() => warm(tab.to)}
          onClick={() => go(tab.to)}
        >
          <Icon name={tab.icon} size={22} />
          {tab.to === "today" && waits ? <span className="tab-dot" aria-hidden="true" /> : null}
        </button>
      ))}
      <button
        ref={menuRef}
        type="button"
        className="tab"
        aria-expanded={open}
        // A place with no sign of its own here is one of the menu's.
        data-here={tabs.some((tab) => tab.here) ? undefined : ""}
        aria-controls="places-drawer"
        aria-label={open ? t.app.closeMenu : t.app.openMenu}
        onClick={toggle}
      >
        <Icon name={open ? "close" : "menu"} size={22} />
      </button>
    </nav>
  );
}
