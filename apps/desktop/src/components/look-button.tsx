import type { FirstUi } from "@omnie/localization";
import { Segment, Segmented } from "@/components/segmented.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { useCompact } from "@/lib/compact.ts";
import { type Look, shownLook, useListed } from "@/lib/look.ts";

/** From tiles to the list, or back: the look it leads to, as its icon, its words on its tip and for a screen reader. */
export function LookButton({ to, label, press }: { to: Look; label: string; press: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={press}
      className="look size-8 bg-card text-ink-2 hover:bg-card hover:text-ink pointer-coarse:size-[44px] dark:hover:bg-card"
    >
      <Icon name={to === "tiles" ? "tiles" : "projects"} size={18} />
    </Button>
  );
}

const LOOK_ICON = { grid: "grid", tiles: "tiles", list: "projects" } as const satisfies Record<Look, IconName>;

/** A place's looks side by side, the grid only where there is room for one (lib/look.ts). A phone has two, so there it is one
 * button to the other, and the page's name keeps its line. */
export function LookPicker({ t, look, set }: { t: Pick<FirstUi, "tiles">; look: Look; set: (next: Look) => void }) {
  const compact = useCompact();
  const listed = useListed(look);
  const words = { grid: t.tiles.asGrid, tiles: t.tiles.asTiles, list: t.tiles.asList };
  if (compact) {
    const to = look === "tiles" ? "list" : "tiles";
    return <LookButton to={to} label={words[to]} press={() => set(to)} />;
  }
  return (
    <Segmented label={t.tiles.look}>
      {(["grid", "tiles", "list"] as const)
        .filter((l) => shownLook(l, listed, compact))
        .map((l) => (
          <Segment key={l} pressed={look === l} aria-label={words[l]} title={words[l]} data-look={l} onClick={() => set(l)}>
            <Icon name={LOOK_ICON[l]} size={16} />
          </Segment>
        ))}
    </Segmented>
  );
}
