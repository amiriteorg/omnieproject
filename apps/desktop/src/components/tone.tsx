import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// Where something stands, told by colour, weight and an icon together (the owner, 2026-12-23: "using color, bold, highlighting,
// size and icons to visually make understanding easier on mobile"). Five tones, each meaning the same on every page, and never
// the colour alone: the icon and the word beside it say it too.

/** `bad`: past its day or its budget. `warn`: asks for a look. `good`: done, won, signed. `out`: on its way, or with someone.
 * `plain`: the rest. */
export type Tone = "bad" | "warn" | "good" | "out" | "plain";

/** A DG's, from the points it has moved since it was sold: two or more lost is bad, as in Nøgletal's columns; less is only said. */
export const dgTone = (unknown: boolean, moved: number | null): Tone =>
  unknown || moved === null ? "plain" : moved <= -2 ? "bad" : moved < 0 ? "plain" : "good";

const DISC: Readonly<Record<Tone, string>> = {
  bad: "bg-bad text-[var(--surface)]",
  // Amber is read by a dark icon in either theme.
  warn: "bg-[var(--amber)] text-[#17181c]",
  good: "bg-gain text-[var(--surface)]",
  out: "bg-[var(--accent)] text-[var(--surface)]",
  plain: "bg-[var(--track)] text-ink-2",
};
const ON_INK: Readonly<Record<Tone, string>> = {
  bad: "bg-[var(--lead-bad)] text-[var(--lead-ink)]",
  warn: "bg-[var(--lead-warn)] text-[#17181c]",
  good: "bg-[var(--lead-gain)] text-[var(--lead-ink)]",
  out: "bg-[var(--lead-out)] text-[var(--lead-ink)]",
  plain: "bg-[color-mix(in_srgb,currentColor_20%,transparent)]",
};
/** The highlight of a whole tile that asks for something. */
export const WASH: Readonly<Record<Tone, string>> = {
  bad: "bg-[var(--bad-wash)]",
  warn: "bg-[var(--warn-wash)]",
  good: "",
  out: "",
  plain: "",
};

/** The tone's icon on a solid disc. `dark`: on the tile in ink. */
export function ToneDisc({ tone, icon, dark = false, className }: { tone: Tone; icon: IconName; dark?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-tone={tone}
      className={cn(
        "tone-disc grid size-[28px] shrink-0 max-[360px]:size-[24px] place-items-center rounded-full forced-colors:border forced-colors:border-[CanvasText]",
        (dark ? ON_INK : DISC)[tone],
        className,
      )}
    >
      <Icon name={icon} size={16} />
    </span>
  );
}
