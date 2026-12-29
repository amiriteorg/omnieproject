import { type FirstUi, fill } from "@omnie/localization";
import { type ReactElement, useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip.tsx";
import { Icon } from "@/icons.tsx";
import { SETTINGS_HINT } from "@/lib/platform.ts";
import type { Section } from "@/views/settings.tsx";
import { Mark } from "./mark.tsx";

// What opens over the sidebar: the menu under the organization, and the theme's tips. Nothing of them is seen until a press
// or a pointer asks, and with what they are drawn by (Radix's menu, its placing and its focus, 33 kB gzipped) they were a
// sixth of the first screen's JavaScript, so they load once it is drawn (sidebar.tsx).

export function OrgMenu({
  t,
  name,
  open,
  close,
  back,
  go,
  sources,
  reading,
  read,
  organizations,
  me,
  signOut,
}: {
  t: FirstUi;
  /** The menu's name, its button's. */
  name: string;
  open: boolean;
  close: () => void;
  /** Where the keyboard goes as it closes: where a line led, or back to its button. */
  back: () => void;
  go: (to: "settings" | "sources", section?: Section) => void;
  /** Datakilder's shortcut. */
  sources: string;
  reading: boolean;
  read: () => void;
  organizations: readonly { readonly id: string; readonly name: string }[];
  /** Who is signed in. */
  me: { readonly name: string; readonly role: string } | null;
  signOut: (() => void) | undefined;
}) {
  return (
    <DropdownMenu open={open} onOpenChange={(next) => (next ? undefined : close())}>
      {/* Where it is placed: at the foot of the sidebar's own button, which is there from the start and opens it. */}
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" className="pointer-events-none absolute bottom-0 left-0 h-0 w-full" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-56"
        aria-label={name}
        aria-labelledby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          back();
        }}
      >
        {me ? (
          <>
            <DropdownMenuLabel className="grid font-normal">
              <span className="truncate font-medium text-ink">{me.name}</span>
              <span className="truncate text-ink-3 text-note">{me.role}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onSelect={() => go("settings")}>
          <Icon name="settings" />
          {t.app.settings}
          <DropdownMenuShortcut>{SETTINGS_HINT}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go("sources")}>
          <Icon name="sources" />
          {t.app.sources}
          <DropdownMenuShortcut>{sources}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={reading} onSelect={read}>
          <Icon name="refresh" />
          {t.app.readEconomic}
        </DropdownMenuItem>
        {organizations.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="font-normal text-note text-ink-3">{t.app.organizations}</DropdownMenuLabel>
            {organizations.map((o) => (
              <DropdownMenuItem
                key={o.id}
                onSelect={() => {
                  void import("@/lib/web/portal.ts")
                    .then((portal) => portal.switchOrganization(o.id))
                    // Everything on the page is the active organization's: it is loaded again for the new one.
                    .then(() => window.location.assign("/"))
                    .catch(() => window.alert(t.app.switchFailed));
                }}
              >
                <Icon name="forward" />
                <span className="truncate">{fill(t.app.switchOrganization, { name: o.name })}</span>
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => go("settings", "about")}>
          <Mark className="size-4" />
          {t.settings.about}
        </DropdownMenuItem>
        {signOut ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={signOut}>{t.portal.signOut}</DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A segment with only an icon, its word above it as the pointer or the focus comes. */
export function Tip({
  word,
  shown,
  children,
}: {
  word: string /** From the start: the pointer is there. */;
  shown: boolean;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(shown);
  const segment = useRef<HTMLButtonElement>(null);
  // Shown from the start, its segment has not seen the pointer come, and a quick one would leave unseen too.
  useEffect(() => {
    if (!shown) return;
    const moved = (e: PointerEvent) => {
      document.removeEventListener("pointermove", moved);
      if (!(e.target instanceof Node && segment.current?.contains(e.target))) setOpen(false);
    };
    document.addEventListener("pointermove", moved);
    return () => document.removeEventListener("pointermove", moved);
  }, [shown]);
  return (
    <TooltipProvider delayDuration={400}>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger ref={segment} asChild>
          {children}
        </TooltipTrigger>
        {/* Above its own segment, compact (as the system's own tips are), so it fits between the segments and the e-conomic
            card's Læs igen without covering it. */}
        <TooltipContent side="top" sideOffset={3} className="px-2 py-0 leading-4">
          {word}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
