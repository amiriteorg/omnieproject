import { type DesktopUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import type { Loaded } from "@/app.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Kbd } from "@/components/ui/kbd.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip.tsx";
import { UpdateNotice, type Updater } from "@/components/update.tsx";
import { unbroken } from "@/components.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { capabilities } from "@/lib/ipc.ts";
import { followLens, followPlace } from "@/lib/lens.ts";
import { hint, MAC, SETTINGS_HINT, SETTINGS_SHORTCUT, shortcut } from "@/lib/platform.ts";
import { cn } from "@/lib/utils.ts";
import type { Section } from "@/views/settings.tsx";
import { Hook, Mark } from "./mark.tsx";

// The sidebar: the octopus and the organization, Gå til, the places in two groups (Overblik, Opsætning), and at its
// foot a newer version of Omnie while one is on offer, when e-conomic was read, the language and the theme. The window's darkest edge, as the icon's ground is.

/** Tillæg's and Kilder's numbers among the places: one less where Bemanding isn't offered (`capabilities.editing`). */
const CHANGE_ORDERS_AT = capabilities.editing ? 5 : 4;
const SOURCES_AT = CHANGE_ORDERS_AT + 1;

export type Place =
  | "projects"
  | "timeline"
  | "keyFigures"
  | "toFix"
  | "crew"
  | "changeOrders"
  | "calculations"
  | "budgets"
  | "paymentPlans"
  | "stade"
  | "hours"
  | "subcontracts"
  | "sources"
  | "settings";
export type Theme = "dark" | "light";

function NavItem({
  icon,
  label,
  current,
  keys,
  title,
  count,
  onClick,
  warm,
}: {
  icon: IconName;
  label: string;
  current: boolean;
  /** The place's shortcut and its hint; a place without one (Brugere) has neither. */
  keys?: string | undefined;
  title?: string | undefined;
  count?: number | undefined;
  onClick: () => void;
  /** Loads the place ahead of its being opened (views/lazy.ts). */
  warm: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      aria-current={current ? "page" : undefined}
      aria-keyshortcuts={keys}
      title={title}
      onClick={onClick}
      onPointerEnter={warm}
      onFocus={warm}
      className={cn(
        // The ink changes at once (only the fill eases): the place left is never in the chosen ink beside the lens that
        // has already arrived (the motion review: ~4 frames).
        "group/nav relative h-8 w-full justify-start gap-2.5 px-2.5 font-normal text-ink-2 transition-[background-color,border-color,box-shadow] hover:bg-hover hover:text-ink dark:hover:bg-hover",
        // Where you are: in ink, 500, under the places' glass lens (index.css's .lens-place: a pane of clear glass on the
        // frosted sidebar, white in the light theme, ringed in a strong hairline with the panels' light and fall), which
        // slides from place to place; under forced colours, where the lens is gone, outlined.
        "aria-[current=page]:font-medium aria-[current=page]:text-ink aria-[current=page]:hover:bg-transparent dark:aria-[current=page]:hover:bg-transparent",
        "forced-colors:aria-[current=page]:not-focus-visible:-outline-offset-1 forced-colors:aria-[current=page]:not-focus-visible:outline-1 forced-colors:aria-[current=page]:not-focus-visible:outline-[CanvasText] forced-colors:aria-[current=page]:not-focus-visible:outline-solid",
      )}
    >
      {/* And the arm's hook beside it, its accent, in the sidebar's gutter rather than a bar down the item's side:
          12px with a stroke heavy enough to read as the arm it is (11px and hairline-thin, it read as a stray glyph),
          clear of the window's edge (3px) and of the item (3px). */}
      <Hook weight={2.5} className="-left-[15px] absolute size-[12px] text-selected opacity-0 group-aria-[current=page]/nav:opacity-100" />
      <Icon name={icon} />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {count !== undefined ? (
        <span className="min-w-6 rounded-sm border border-border bg-surface px-1.5 text-center text-[11.5px] text-ink-2 tabular-nums leading-5">
          {count}
        </span>
      ) : null}
    </Button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <p className="mx-2.5 mt-5 mb-1.5 font-medium text-[11px] text-ink-3 uppercase tracking-[0.07em]">{label}</p>
      {children}
    </>
  );
}

/** Two or three choices side by side, the chosen one pressed under the glass lens that slides between them: the
 * language, the theme. */
function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset
      ref={followLens}
      aria-label={label}
      className="lens inline-flex rounded-[9px] border border-border bg-surface p-0.5 [--lens-r:7px]"
    >
      {children}
    </fieldset>
  );
}

function Segment({ pressed, children, ...rest }: { pressed: boolean; children: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Button
      {...rest}
      type="button"
      variant="ghost"
      size="sm"
      aria-pressed={pressed}
      className={cn(
        // Pressed, it is in ink under the row's lens (index.css's .lens), which draws its glass.
        "h-6 min-w-7 rounded-[7px] px-2 has-[>svg]:px-2 font-medium text-ink-3 text-xs hover:bg-transparent hover:text-ink aria-pressed:text-ink dark:hover:bg-transparent",
        "forced-colors:aria-pressed:not-focus-visible:-outline-offset-1 forced-colors:aria-pressed:not-focus-visible:outline-1 forced-colors:aria-pressed:not-focus-visible:outline-[CanvasText] forced-colors:aria-pressed:not-focus-visible:outline-solid",
      )}
    >
      {children}
    </Button>
  );
}

function ReadCard({ t, lang, loaded }: { t: DesktopUi; lang: Lang; loaded: Loaded }) {
  const data = loaded.data;
  const problem = data?.readProblem ?? data?.liveProblem ?? null;
  return (
    <div className="grid gap-1 rounded-xl border border-border bg-surface p-3 text-[12.5px] shadow-[var(--shadow)]">
      <span className="font-semibold text-[13px] text-ink">{unbroken(t.project.economic)}</span>
      {loaded.loading ? (
        <span className="flex items-center gap-1.5 text-ink-3">
          <Hook className="size-3.5 motion-safe:animate-spin" />
          {t.app.reading}
        </span>
      ) : data?.retrievedAt ? (
        <time className="freshness text-ink-3" dateTime={data.retrievedAt}>
          {fill(t.app.readAt, { ago: formatAgo(lang, data.retrievedAt, new Date()) })}
        </time>
      ) : (
        <span className="freshness flex items-center gap-1.5 text-ink-3">
          {problem ? <Icon name="attention" size={14} className="text-warn" /> : null}
          {t.app.notRead}
        </span>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-1.5 h-7 border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2 dark:hover:bg-hover"
        onClick={() => void loaded.reload()}
        disabled={loaded.loading}
      >
        <Icon name="refresh" size={14} />
        {t.app.refresh}
      </Button>
    </div>
  );
}

export function Sidebar({
  t,
  lang,
  setLang,
  theme,
  setTheme,
  place,
  go,
  loaded,
  toFix,
  openPalette,
  warm,
  updater,
  drawer = false,
  open = false,
  people = false,
  clients = false,
  calculations = false,
  hours = false,
  organizations = [],
  seeAsFitter,
  at,
}: {
  t: DesktopUi;
  lang: Lang;
  setLang: (lang: Lang) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  place: Place;
  go: (place: Place, section?: Section) => void;
  loaded: Loaded;
  toFix: number;
  openPalette: () => void;
  warm: (place: Place) => void;
  updater: Updater;
  /** A narrow window (lib/compact.ts): the sidebar is a drawer over the page, shown while `open`, out of reach while not. */
  drawer?: boolean;
  open?: boolean;
  /** An organization administrator on the portal: Brugere is offered, which opens Indstillinger → Brugere. */
  people?: boolean;
  /** The platform operator on the portal: Kunder is offered, which opens Indstillinger → Kunder. */
  clients?: boolean;
  /** Where the organization's records can be had (the portal, signed in; the demo): Kalkulationer is offered. It has no
   * ⌘ number, so the places' numbers stay as they were. */
  calculations?: boolean;
  /** Where the person reads everyone's timesheets (module 7): Timer is offered. */
  hours?: boolean;
  /** On the portal, the person's other organizations: the menu offers to switch to each, which loads the page again for it. */
  organizations?: readonly { readonly id: string; readonly name: string }[];
  /** The demo: the menu offers to see it as one of its fitters, whose page is Mine timer (module 7). */
  seeAsFitter?: (() => void) | undefined;
  /** The section of Indstillinger shown, if it is shown. */
  at?: Section | undefined;
}) {
  const org = loaded.data?.organizationName ?? null;
  // Gone somewhere from the menu, the keyboard starts there (the page's heading, or the section's), not back on the
  // menu's button.
  const went = useRef<string | null>(null);
  const goFromMenu = (to: Place, section?: Section) => {
    went.current = section ? `#settings-${section} h2` : "main h1";
    go(to, section);
  };
  // Opened as a drawer, the keyboard starts on the place you are at, as a menu does.
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    if (drawer && open) aside.current?.querySelector<HTMLElement>(".places [aria-current=page]")?.focus({ preventScroll: true });
  }, [drawer, open]);
  return (
    <aside
      ref={aside}
      id="places-drawer"
      // Closed, the drawer is out of reach: not seen, not tabbed to, not read.
      inert={drawer && !open}
      aria-label={drawer ? t.app.name : undefined}
      className={cn(
        "frost flex min-w-0 flex-col border-border border-r bg-[var(--sidebar)] shadow-[var(--sidebar-edge)] pt-4 pr-3 pb-3.5 pl-[18px]",
        drawer
          ? "drawer fixed inset-y-0 left-0 z-50 h-dvh w-[min(300px,86vw)] overflow-y-auto overscroll-contain pt-[max(16px,env(safe-area-inset-top))] pb-[max(14px,env(safe-area-inset-bottom))]"
          : "sticky top-0 h-screen",
        drawer && !open && "drawer-closed",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="h-auto w-full justify-start gap-2.5 px-1.5 py-1.5 text-left hover:bg-hover dark:hover:bg-hover"
          >
            <Mark className="size-10" />
            <span className="grid min-w-0 flex-1">
              <span className="font-bold text-[17px] leading-tight tracking-[-0.02em]">Omnie</span>
              {org ? (
                <span className="truncate font-normal text-[12.5px] text-ink-3" title={org}>
                  {org}
                </span>
              ) : null}
            </span>
            <Icon name="sortBoth" size={14} className="text-ink-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-56"
          onCloseAutoFocus={(e) => {
            const target = went.current;
            went.current = null;
            if (!target) return;
            e.preventDefault();
            document.querySelector<HTMLElement>(target)?.focus();
          }}
        >
          <DropdownMenuItem onSelect={() => goFromMenu("settings")}>
            <Icon name="settings" />
            {t.app.settings}
            <DropdownMenuShortcut>{SETTINGS_HINT}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => goFromMenu("sources")}>
            <Icon name="sources" />
            {t.app.sources}
            <DropdownMenuShortcut>{hint(SOURCES_AT)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={loaded.loading} onSelect={() => void loaded.reload()}>
            <Icon name="refresh" />
            {t.app.readEconomic}
          </DropdownMenuItem>
          {organizations.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="font-normal text-[12px] text-ink-3">{t.app.organizations}</DropdownMenuLabel>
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
          {seeAsFitter ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={seeAsFitter}>
                <Icon name="people" />
                {t.myHours.asFitter}
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => goFromMenu("settings", "about")}>
            <Hook />
            {t.settings.about}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        className="goto"
        aria-haspopup="dialog"
        // Named by what it shows, the shortcut included, so a voice command saying what is seen reaches it
        // (WCAG 2.5.3); aria-keyshortcuts says the shortcut too.
        aria-keyshortcuts={MAC ? "Meta+K" : "Control+K"}
        onClick={openPalette}
      >
        <Icon name="search" size={15} />
        {t.palette.open}
        <Kbd className="ml-auto border border-input bg-transparent">{MAC ? "⌘K" : "Ctrl K"}</Kbd>
      </button>
      <nav ref={followPlace} className="places lens lens-place grid gap-0.5 [--lens-r:9px]" aria-label={t.app.name}>
        <Group label={t.app.overview}>
          <NavItem
            icon="projects"
            label={t.app.projects}
            current={place === "projects"}
            keys={shortcut(1)}
            title={hint(1)}
            count={loaded.data?.projects.length}
            onClick={() => go("projects")}
            warm={() => warm("projects")}
          />
          <NavItem
            icon="timeline"
            label={t.app.timeline}
            current={place === "timeline"}
            keys={shortcut(2)}
            title={hint(2)}
            onClick={() => go("timeline")}
            warm={() => warm("timeline")}
          />
          <NavItem
            icon="keyFigures"
            label={t.app.keyFigures}
            current={place === "keyFigures"}
            onClick={() => go("keyFigures")}
            warm={() => warm("keyFigures")}
          />
          <NavItem
            icon="attention"
            label={t.app.toFix}
            current={place === "toFix"}
            keys={shortcut(3)}
            title={hint(3)}
            count={toFix > 0 ? toFix : undefined}
            onClick={() => go("toFix")}
            warm={() => warm("toFix")}
          />
          {capabilities.editing ? (
            <NavItem
              icon="crew"
              label={t.app.crew}
              current={place === "crew"}
              keys={shortcut(4)}
              title={hint(4)}
              onClick={() => go("crew")}
              warm={() => warm("crew")}
            />
          ) : null}
          <NavItem
            icon="signature"
            label={t.app.changeOrders}
            current={place === "changeOrders"}
            keys={shortcut(CHANGE_ORDERS_AT)}
            title={hint(CHANGE_ORDERS_AT)}
            onClick={() => go("changeOrders")}
            warm={() => warm("changeOrders")}
          />
          {calculations ? (
            <NavItem
              icon="calculation"
              label={t.app.calculations}
              current={place === "calculations"}
              onClick={() => go("calculations")}
              warm={() => warm("calculations")}
            />
          ) : null}
          {calculations ? (
            <NavItem
              icon="budget"
              label={t.app.budgets}
              current={place === "budgets"}
              onClick={() => go("budgets")}
              warm={() => warm("budgets")}
            />
          ) : null}
          {calculations ? (
            <NavItem
              icon="paymentPlan"
              label={t.app.paymentPlans}
              current={place === "paymentPlans"}
              onClick={() => go("paymentPlans")}
              warm={() => warm("paymentPlans")}
            />
          ) : null}
          {calculations ? (
            <NavItem icon="stade" label={t.app.stade} current={place === "stade"} onClick={() => go("stade")} warm={() => warm("stade")} />
          ) : null}
          {calculations && hours ? (
            <NavItem icon="hours" label={t.app.hours} current={place === "hours"} onClick={() => go("hours")} warm={() => warm("hours")} />
          ) : null}
          {calculations ? (
            <NavItem
              icon="subcontract"
              label={t.app.subcontracts}
              current={place === "subcontracts"}
              onClick={() => go("subcontracts")}
              warm={() => warm("subcontracts")}
            />
          ) : null}
        </Group>
        <Group label={t.app.setup}>
          <NavItem
            icon="sources"
            label={t.app.sources}
            current={place === "sources"}
            keys={shortcut(SOURCES_AT)}
            title={hint(SOURCES_AT)}
            onClick={() => go("sources")}
            warm={() => warm("sources")}
          />
          {people ? (
            <NavItem
              icon="people"
              label={t.app.people}
              current={place === "settings" && at === "people"}
              onClick={() => go("settings", "people")}
              warm={() => warm("settings")}
            />
          ) : null}
          {clients ? (
            <NavItem
              icon="internet"
              label={t.app.clients}
              current={place === "settings" && at === "clients"}
              onClick={() => go("settings", "clients")}
              warm={() => warm("settings")}
            />
          ) : null}
          <NavItem
            icon="settings"
            label={t.app.settings}
            current={place === "settings" && !(people && at === "people") && !(clients && at === "clients")}
            keys={SETTINGS_SHORTCUT}
            title={SETTINGS_HINT}
            onClick={() => go("settings")}
            warm={() => warm("settings")}
          />
        </Group>
      </nav>
      <div className="mt-auto grid gap-2.5">
        <UpdateNotice t={t} updater={updater} open={() => go("settings", "about")} />
        <ReadCard t={t} lang={lang} loaded={loaded} />
        <div className="flex flex-wrap gap-2">
          <Segmented label={t.app.language}>
            {(["da", "en"] as const).map((l) => (
              <Segment key={l} pressed={lang === l} onClick={() => setLang(l)}>
                {l.toUpperCase()}
              </Segment>
            ))}
          </Segmented>
          <Segmented label={t.app.appearance}>
            {(
              [
                ["dark", "moon", t.app.dark],
                ["light", "sun", t.app.light],
              ] as const
            ).map(([th, icon, word]) => (
              <Tooltip key={th}>
                <TooltipTrigger asChild>
                  <Segment pressed={theme === th} onClick={() => setTheme(th)}>
                    <Icon name={icon} size={14} />
                    <span className="sr-only">{word}</span>
                  </Segment>
                </TooltipTrigger>
                {/* Above its own segment, compact (as the system's own tips are), so it fits between the segments and the
                    e-conomic card's Læs igen without covering it. */}
                <TooltipContent side="top" sideOffset={3} className="px-2 py-0 leading-4">
                  {word}
                </TooltipContent>
              </Tooltip>
            ))}
          </Segmented>
        </div>
      </div>
    </aside>
  );
}
