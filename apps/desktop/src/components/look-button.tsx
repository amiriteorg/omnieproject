import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import type { Look } from "@/lib/look.ts";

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
