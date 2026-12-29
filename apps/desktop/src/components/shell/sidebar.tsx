import { type FirstUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { Children, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Loaded } from "@/app.tsx";
import { Segment, Segmented } from "@/components/segmented.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Kbd } from "@/components/ui/kbd.tsx";
import { UpdateNotice, type Updater } from "@/components/update.tsx";
import { unbroken } from "@/components.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { capabilities } from "@/lib/ipc.ts";
import { followPlace } from "@/lib/lens.ts";
import { hint, MAC, SETTINGS_HINT, SETTINGS_SHORTCUT, shortcut } from "@/lib/platform.ts";
import { cn } from "@/lib/utils.ts";
import type { Section } from "@/views/settings.tsx";
import { Mark, Ring } from "./mark.tsx";

/** A company's name without its legal form, which a tooltip and a screen reader have. */
const shortName = (name: string) => name.replace(/\s+(A\/S|ApS|P\/S|K\/S|I\/S|IVS|AB|AS|GmbH|Ltd\.?)$/i, "");

// The sidebar: the mark and the organization, Gå til, the places in two groups (Overblik, Opsætning), and at its
// foot a newer version of Omnie while one is on offer, when e-conomic was read, the language and the theme. The window's darkest edge, as the icon's ground is.

/** Tillæg's and Kilder's numbers among the places: one less where Bemanding isn't offered (`capabilities.editing`). */
const CHANGE_ORDERS_AT = capabilities.editing ? 5 : 4;
const SOURCES_AT = CHANGE_ORDERS_AT + 1;

export type Place =
  | "today"
  | "projects"
  | "timeline"
  | "keyFigures"
  | "toFix"
  | "crew"
  | "changeOrders"
  | "workbooks"
  | "quotes"
  | "calculations"
  | "budgets"
  | "paymentPlans"
  | "stade"
  | "hours"
  | "subcontracts"
  | "history"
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
  plain = false,
  folded = false,
  long = false,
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
  /** The count only says how many there are, and asks for nothing: quiet, with no chip round it. */
  plain?: boolean;
  /** The menu is folded to its icons: the name is the icon's tip, and still what a screen reader says. */
  folded?: boolean;
  /** A name too long for half a phone, or for half the narrowest one (index.css). */
  long?: boolean | "narrowest";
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
      title={folded ? (title ? `${label} ${title}` : label) : title}
      onClick={onClick}
      onPointerEnter={warm}
      onFocus={warm}
      className={cn(
        // Ink and fill change at once, as the mark itself does: the place left is never seen chosen beside the one gone to.
        folded ? "h-[38px] justify-center px-0" : "h-[34px] justify-start px-2.5",
        long && (long === "narrowest" ? "place-long-narrowest" : "place-long"),
        "group/nav relative w-full gap-2.5 rounded-[12px] font-normal text-ink-2 transition-none hover:bg-hover hover:text-ink dark:hover:bg-hover",
        // Where you are: in ink, 500, under the places' glass lens (index.css's .lens-place: a pane of clear glass on the
        // frosted sidebar, white in the light theme, ringed in a strong hairline with the panels' light and fall),
        // there at once from place to place; under forced colours, where the lens is gone, outlined.
        "aria-[current=page]:font-medium aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground aria-[current=page]:hover:bg-primary dark:aria-[current=page]:hover:bg-primary",
        "forced-colors:aria-[current=page]:not-focus-visible:-outline-offset-1 forced-colors:aria-[current=page]:not-focus-visible:outline-1 forced-colors:aria-[current=page]:not-focus-visible:outline-[CanvasText] forced-colors:aria-[current=page]:not-focus-visible:outline-solid",
      )}
    >
      <Icon
        name={icon}
        size={folded ? 18 : 15}
        className={cn(folded ? "size-[18px]" : "size-[15px]", "text-ink-3 group-aria-[current=page]/nav:text-primary-foreground")}
      />
      <span
        className={
          folded
            ? "sr-only"
            : // In the phone's sheet a name of two words takes two lines before it is cut.
              "min-w-0 flex-1 truncate text-left in-[.drawer]:whitespace-normal in-[.drawer]:leading-[18px]"
        }
      >
        {label}
      </span>
      {folded && count !== undefined && !plain ? (
        <span
          className={cn(
            "absolute top-0.5 min-w-[15px] rounded-full bg-primary text-center font-semibold text-note text-primary-foreground tabular-nums leading-[15px]",
            // Three signs start further out, beside the icon and not over it.
            count > 99 ? "-right-1.5 px-0.5" : "right-0.5 px-1",
          )}
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
      {count !== undefined && !folded ? (
        <span
          className={cn(
            "min-w-6 px-1.5 text-center text-note tabular-nums leading-5",
            plain ? "text-ink-3" : "font-medium text-ink-2",
            current && "text-primary-foreground",
          )}
        >
          {count}
        </span>
      ) : null}
    </Button>
  );
}

/** The places that belong together, under what they are for. None offered: no heading either. */
function Group({ label, folded, children }: { label: string; folded: boolean; children: ReactNode }) {
  if (Children.toArray(children).length === 0) return null;
  return folded ? (
    <>
      <hr className="mx-3 my-2 border-0 border-border border-t" />
      {children}
    </>
  ) : (
    <>
      <p className="mx-2.5 mt-5 mb-1 text-note text-ink-3">{label}</p>
      {children}
    </>
  );
}

function ReadCard({ t, lang, loaded, folded }: { t: FirstUi; lang: Lang; loaded: Loaded; folded: boolean }) {
  const data = loaded.data;
  const problem = data?.readProblem ?? data?.liveProblem ?? null;
  const again = (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={t.app.refresh}
      title={t.app.refresh}
      className="shrink-0 text-ink-2 hover:bg-hover hover:text-ink dark:hover:bg-hover"
      onClick={() => void loaded.reload()}
      disabled={loaded.loading}
    >
      {loaded.loading ? <Ring className="size-3.5 motion-safe:animate-spin" /> : <Icon name="refresh" size={15} />}
    </Button>
  );
  if (folded) return <div className="grid justify-items-center">{again}</div>;
  return (
    <div className="read-card flex items-center gap-2 pl-2.5 text-note">
      <span className="grid min-w-0 flex-1 leading-[1.35]">
        <span className="text-ink-2">{unbroken(t.project.economic)}</span>
        {loaded.loading ? (
          <span className="text-ink-3">{t.app.reading}</span>
        ) : data?.retrievedAt ? (
          <time className="freshness text-ink-3" dateTime={data.retrievedAt}>
            {fill(t.app.readAt, { ago: formatAgo(lang, data.retrievedAt, new Date()) })}
          </time>
        ) : (
          <span className="freshness flex items-center gap-1.5 text-ink-3">
            {problem && problem !== "not-connected" ? <Icon name="attention" size={14} className="text-warn" /> : null}
            {problem === "not-connected" ? t.app.notConnected : t.app.notRead}
          </span>
        )}
      </span>
      {again}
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
  waits = null,
  openPalette,
  warm,
  updater,
  drawer = false,
  open = false,
  folded = false,
  fold,
  people = false,
  clients = false,
  calculations = false,
  tasks = false,
  hours = false,
  crew = true,
  history = false,
  organizations = [],
  me = null,
  signOut,
  at,
}: {
  t: FirstUi;
  lang: Lang;
  setLang: (lang: Lang) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  place: Place;
  go: (place: Place, section?: Section) => void;
  loaded: Loaded;
  /** How many Budgetarks have something to fix; null where there is no Budgetark at all. */
  toFix: number | null;
  /** How many things wait on I dag; null until it has been read. */
  waits?: number | null;
  openPalette: () => void;
  warm: (place: Place) => void;
  updater: Updater;
  /** A narrow window (lib/compact.ts): the sidebar is a drawer over the page, shown while `open`, out of reach while not. */
  drawer?: boolean;
  open?: boolean;
  /** Folded to its icons, so the page has the room; `fold` turns it over. Never as a drawer, which is out of the way. */
  folded?: boolean;
  fold: () => void;
  /** An organization administrator on the portal: Brugere is offered, which opens Indstillinger → Brugere. */
  people?: boolean;
  /** The platform operator on the portal: Kunder is offered, which opens Indstillinger → Kunder. */
  clients?: boolean;
  /** Where the organization's records can be had (the portal, signed in; the demo): Kalkulationer is offered. It has no
   * ⌘ number, so the places' numbers stay as they were. */
  calculations?: boolean;
  /** Whether I dag is offered: to who has something to do there. */
  tasks?: boolean;
  /** Where the person reads everyone's timesheets (module 7): Timer is offered. */
  hours?: boolean;
  /** False where the person's role doesn't read the crew plan: Bemanding is left out. */
  crew?: boolean;
  /** On the portal, the person's other organizations: the menu offers to switch to each, which loads the page again for it. */
  organizations?: readonly { readonly id: string; readonly name: string }[];
  /** Where the person reads what has been done to the records: Historik is offered. */
  history?: boolean;
  /** Who is signed in, under the company's name: theirs, and what they are here. */
  me?: { readonly name: string; readonly role: string } | null;
  /** Ends the session, where there is one to end. */
  signOut?: (() => void) | undefined;
  /** The section of Indstillinger shown, if it is shown. */
  at?: Section | undefined;
}) {
  const org = loaded.data?.organizationName ?? null;
  // Gone somewhere from the menu, the keyboard starts there (the page's heading, or the section's), not back on the
  // menu's button.
  const went = useRef<string | null>(null);
  // The menu and the theme's tips (menus.tsx) come once the page is drawn, or at once when the menu is pressed before that.
  const [menus, setMenus] = useState<typeof import("./menus.tsx") | null>(null);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const themes = useRef<HTMLDivElement>(null);
  /** The theme the pointer rests on: a tip that comes meanwhile is shown, without waiting for the pointer to move. */
  const over = useRef<Theme | null>(null);
  // A tip is put around its segment, which is drawn anew: not while the keyboard is on it, which would lose its place.
  const [tips, setTips] = useState(false);
  const askMenus = useCallback(
    () =>
      import("./menus.tsx").then((m) => {
        setMenus(m);
        if (!themes.current?.contains(document.activeElement)) setTips(true);
      }),
    [],
  );
  useEffect(() => {
    const ask = () => void askMenus().catch(() => {});
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(ask, 500);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(ask, { timeout: 2000 });
    return () => cancelIdleCallback(idle);
  }, [askMenus]);
  const openMenu = () => {
    setMenu(true);
    if (menus) return;
    askMenus().catch(() => {
      setMenu(false);
      window.alert(t.app.loadFailed);
    });
  };
  const goFromMenu = (to: Place, section?: Section) => {
    went.current = section ? `#settings-${section} h2` : "main h1";
    go(to, section);
  };
  // Opened as a drawer, the keyboard starts on the place you are at, as a menu does.
  const aside = useRef<HTMLElement>(null);
  // The place you are at is in sight, however low the window.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again as the place changes, or the menu opens or folds.
  useEffect(() => {
    const here = aside.current?.querySelector<HTMLElement>(".places [aria-current=page]");
    here?.scrollIntoView({ block: "nearest" });
    if (drawer && open) here?.focus({ preventScroll: true });
  }, [drawer, open, folded, place]);
  // In the sheet it is a round button beside the company, so the places have the room (the recording of 2026-12-24: half the
  // sheet was left for them).
  const search = (
    <button
      type="button"
      className={cn("goto flex-none", (folded || drawer) && "justify-center px-0", drawer && "goto-round")}
      title={folded || drawer ? t.palette.open : undefined}
      aria-haspopup="dialog"
      // Named by what it shows, the shortcut included, so a voice command saying what is seen reaches it
      // (WCAG 2.5.3); aria-keyshortcuts says the shortcut too.
      aria-keyshortcuts={MAC ? "Meta+K" : "Control+K"}
      onClick={openPalette}
    >
      <Icon name="search" size={drawer ? 18 : 15} />
      <span className={folded || drawer ? "sr-only" : undefined}>{t.palette.open}</span>
      {folded || drawer ? null : <Kbd className="ml-auto bg-transparent text-ink-3">{MAC ? "⌘K" : "Ctrl K"}</Kbd>}
    </button>
  );
  // Under the places: in sight at the foot of the sidebar, after the last of them in the sheet.
  const foot = (
    <div className={cn("grid flex-none gap-2.5", drawer ? "mt-4" : "pt-2")}>
      {folded ? null : <UpdateNotice t={t} updater={updater} open={() => go("settings", "about")} />}
      <ReadCard t={t} lang={lang} loaded={loaded} folded={folded} />
      {/* Folded, the language and the theme are in Indstillinger. */}
      <div className={cn("flex flex-wrap gap-2", folded && "hidden")}>
        <Segmented label={t.app.language}>
          {(["da", "en"] as const).map((l) => (
            <Segment key={l} pressed={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </Segment>
          ))}
        </Segmented>
        <div ref={themes} className="contents">
          <Segmented label={t.app.appearance}>
            {(
              [
                ["dark", "moon", t.app.dark],
                ["light", "sun", t.app.light],
              ] as const
            ).map(([th, icon, word]) => {
              const segment = (
                <Segment
                  key={th}
                  pressed={theme === th}
                  onClick={() => setTheme(th)}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") over.current = th;
                  }}
                  onPointerLeave={() => {
                    over.current = null;
                  }}
                  onBlur={(e) => {
                    if (!themes.current?.contains(e.relatedTarget)) setTips(true);
                  }}
                >
                  <Icon name={icon} size={14} />
                  <span className="sr-only">{word}</span>
                </Segment>
              );
              return menus && tips ? (
                <menus.Tip key={th} word={word} shown={over.current === th}>
                  {segment}
                </menus.Tip>
              ) : (
                segment
              );
            })}
          </Segmented>
        </div>
      </div>
    </div>
  );
  return (
    <aside
      ref={aside}
      id="places-drawer"
      // Closed, the drawer is out of reach: not seen, not tabbed to, not read.
      inert={drawer && !open}
      aria-label={drawer ? t.app.name : undefined}
      className={cn(
        "z-[31] flex min-w-0 flex-col bg-[var(--sidebar)] px-3 pt-3.5 pb-3",
        drawer
          ? "drawer fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[min(92dvh,960px)] w-full max-w-[560px] rounded-t-[20px] px-4 pt-3 pb-0"
          : "sticky top-0 h-dvh",
        !drawer && folded && "items-stretch px-2",
        drawer && !open && "drawer-closed",
      )}
    >
      <div className={cn("flex flex-none items-center gap-0.5", folded && "flex-col gap-1.5")}>
        <div className="relative flex min-w-0 flex-1">
          <Button
            ref={menuButton}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu && menus !== null}
            onClick={openMenu}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown") return;
              e.preventDefault();
              openMenu();
            }}
            variant="ghost"
            className={cn(
              // The mark is over the places' icons, and the name has the rest: a firm sees its own whole.
              "h-auto min-w-0 flex-1 justify-start gap-2 py-1.5 pr-1 pl-2.5 text-left hover:bg-hover has-[>svg]:pr-1 has-[>svg]:pl-2.5 dark:hover:bg-hover",
              folded && "justify-center px-0 has-[>svg]:px-0",
            )}
          >
            <Mark className="size-[24px]" />
            {/* The mark stands for the word, which only a screen reader is given. */}
            <span className="sr-only">Omnie</span>
            {/* As high with the person under it as before they are known, so the menu stays where it is. */}
            <span className={folded ? "sr-only" : "grid min-h-[35px] min-w-0 flex-1 content-center"}>
              <span className="truncate font-semibold text-body tracking-[-0.012em]" title={org ?? undefined}>
                <span aria-hidden="true">{org ? shortName(org) : null}</span>
                <span className="sr-only">{org}</span>
              </span>
              {me ? (
                <span className="signed-in truncate font-normal text-ink-3 text-note leading-[1.3]" title={`${me.name} · ${me.role}`}>
                  <span className="sr-only">, </span>
                  {drawer ? me.name : me.name.split(" ")[0]} · {me.role}
                </span>
              ) : null}
            </span>
            {/* Only where there is room for the company's name too. */}
            {drawer ? <Icon name="sortBoth" size={14} className="text-ink-3" /> : null}
          </Button>
          {menus ? (
            <menus.OrgMenu
              t={t}
              name={org ? `Omnie ${org}` : "Omnie"}
              open={menu}
              close={() => setMenu(false)}
              back={() => {
                const target = went.current;
                went.current = null;
                (target ? document.querySelector<HTMLElement>(target) : menuButton.current)?.focus();
              }}
              go={goFromMenu}
              sources={hint(SOURCES_AT)}
              reading={loaded.loading}
              read={() => void loaded.reload()}
              organizations={organizations}
              me={me}
              signOut={signOut}
            />
          ) : null}
        </div>
        {drawer ? (
          search
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={folded ? t.app.unfoldMenu : t.app.foldMenu}
            aria-expanded={!folded}
            aria-controls="places"
            title={folded ? t.app.unfoldMenu : t.app.foldMenu}
            className="fold shrink-0 text-ink-3 hover:bg-hover hover:text-ink dark:hover:bg-hover"
            onClick={fold}
          >
            <Icon name="panel" size={16} />
          </Button>
        )}
      </div>
      {drawer ? null : search}
      {/* The places scroll by themselves where the window is too low for them all, as an iPad on its side is: Indstillinger
          was out of reach there. In a sidebar what is under them stays in sight. */}
      <div
        className={cn(
          "-mx-1 min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-1 pt-2 [scrollbar-width:thin]",
          // The sheet's go on under the bar of places, as a page does, so it shows there are more; the last one clears it.
          drawer ? "scroll-pb-[calc(88px+env(safe-area-inset-bottom))] pb-[calc(88px+env(safe-area-inset-bottom))]" : "pb-2",
        )}
      >
        <nav id="places" ref={followPlace} className="places lens lens-place grid gap-0.5 [--lens-r:10px]" aria-label={t.app.name}>
          {tasks ? (
            <NavItem
              folded={folded}
              icon="today"
              label={t.app.today}
              current={place === "today"}
              count={waits ? waits : undefined}
              onClick={() => go("today")}
              warm={() => warm("today")}
            />
          ) : null}
          {calculations ? (
            <NavItem
              folded={folded}
              icon="sheet"
              label={t.app.workbooks}
              current={place === "workbooks"}
              onClick={() => go("workbooks")}
              warm={() => warm("workbooks")}
            />
          ) : null}
          <Group label={t.app.sales} folded={folded}>
            {calculations ? (
              <NavItem
                folded={folded}
                icon="quote"
                label={t.app.quotes}
                current={place === "quotes"}
                onClick={() => go("quotes")}
                warm={() => warm("quotes")}
              />
            ) : null}
            {calculations ? (
              <NavItem
                folded={folded}
                icon="calculation"
                label={t.app.calculations}
                current={place === "calculations"}
                onClick={() => go("calculations")}
                warm={() => warm("calculations")}
              />
            ) : null}
          </Group>
          <Group label={t.app.execution} folded={folded}>
            <NavItem
              folded={folded}
              icon="tiles"
              label={t.app.projects}
              current={place === "projects"}
              keys={shortcut(1)}
              title={hint(1)}
              count={loaded.data?.projects.length}
              plain
              onClick={() => go("projects")}
              warm={() => warm("projects")}
            />
            <NavItem
              folded={folded}
              icon="timeline"
              label={t.app.timeline}
              current={place === "timeline"}
              keys={shortcut(2)}
              title={hint(2)}
              onClick={() => go("timeline")}
              warm={() => warm("timeline")}
            />
            {capabilities.editing && crew ? (
              <NavItem
                folded={folded}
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
              folded={folded}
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
                folded={folded}
                icon="stade"
                label={t.app.stade}
                current={place === "stade"}
                onClick={() => go("stade")}
                warm={() => warm("stade")}
              />
            ) : null}
            {calculations && hours ? (
              <NavItem
                folded={folded}
                icon="hours"
                label={t.app.hours}
                current={place === "hours"}
                onClick={() => go("hours")}
                warm={() => warm("hours")}
              />
            ) : null}
            {calculations ? (
              <NavItem
                folded={folded}
                icon="subcontract"
                long
                label={t.app.subcontracts}
                current={place === "subcontracts"}
                onClick={() => go("subcontracts")}
                warm={() => warm("subcontracts")}
              />
            ) : null}
          </Group>
          <Group label={t.app.finance} folded={folded}>
            <NavItem
              folded={folded}
              icon="keyFigures"
              label={t.app.keyFigures}
              current={place === "keyFigures"}
              onClick={() => go("keyFigures")}
              warm={() => warm("keyFigures")}
            />
            {calculations ? (
              <NavItem
                folded={folded}
                icon="budget"
                label={t.app.budgets}
                current={place === "budgets"}
                onClick={() => go("budgets")}
                warm={() => warm("budgets")}
              />
            ) : null}
            {calculations ? (
              <NavItem
                folded={folded}
                icon="paymentPlan"
                long="narrowest"
                label={t.app.paymentPlans}
                current={place === "paymentPlans"}
                onClick={() => go("paymentPlans")}
                warm={() => warm("paymentPlans")}
              />
            ) : null}
            {toFix === null ? null : (
              <NavItem
                folded={folded}
                icon="attention"
                long="narrowest"
                label={t.app.toFix}
                current={place === "toFix"}
                keys={shortcut(3)}
                title={hint(3)}
                count={toFix > 0 ? toFix : undefined}
                onClick={() => go("toFix")}
                warm={() => warm("toFix")}
              />
            )}
          </Group>
          <Group label={t.app.setup} folded={folded}>
            <NavItem
              folded={folded}
              icon="sources"
              label={t.app.sources}
              current={place === "sources"}
              keys={shortcut(SOURCES_AT)}
              title={hint(SOURCES_AT)}
              onClick={() => go("sources")}
              warm={() => warm("sources")}
            />
            {history ? (
              <NavItem
                folded={folded}
                icon="history"
                label={t.app.history}
                current={place === "history"}
                onClick={() => go("history")}
                warm={() => warm("history")}
              />
            ) : null}
            {people ? (
              <NavItem
                folded={folded}
                icon="people"
                label={t.app.people}
                current={place === "settings" && at === "people"}
                onClick={() => go("settings", "people")}
                warm={() => warm("settings")}
              />
            ) : null}
            {clients ? (
              <NavItem
                folded={folded}
                icon="internet"
                label={t.app.clients}
                current={place === "settings" && at === "clients"}
                onClick={() => go("settings", "clients")}
                warm={() => warm("settings")}
              />
            ) : null}
            <NavItem
              folded={folded}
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
        {drawer ? foot : null}
      </div>
      {drawer ? null : foot}
    </aside>
  );
}
