import type { ReactNode } from "react";
import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";
import type { Tone } from "./tone.tsx";

export type ChipTone = Tone | "ink";
/** The highlight, and the icon's hue: the words stay in ink, so a page of them is read (index.css, "A status is its mark"). */
const TONES: Readonly<Record<ChipTone, readonly [string, string]>> = {
  bad: ["bg-[var(--bad-wash)] font-semibold text-ink", "text-bad"],
  warn: ["bg-[var(--warn-wash)] font-semibold text-ink", "text-warn"],
  good: ["bg-[var(--gain-soft)] text-ink-2", "text-gain"],
  out: ["bg-[var(--accent-soft)] text-ink", "text-[var(--accent)]"],
  plain: ["bg-transparent text-ink-3", ""],
  ink: ["bg-ink text-surface", ""],
};

/** Where something stands, as a small filled mark: its icon and its word, highlighted in the colour of what it asks for. The icon and
 * the word say it without the colour. */
export function StateChip({
  tone,
  icon,
  wrap = false,
  className,
  children,
}: {
  tone: ChipTone;
  icon?: IconName | undefined;
  /** On a tile: a long word takes two lines on the narrowest phone, never cut. */
  wrap?: boolean;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "state-chip inline-flex max-w-full min-w-0 items-center gap-1.5 px-2 font-medium text-note",
        wrap ? "min-h-[22px] rounded-[11px] py-[2px] text-left leading-[1.3]" : "h-[22px] rounded-full",
        TONES[tone][0],
        className,
      )}
    >
      {icon ? <Icon name={icon} size={13} className={TONES[tone][1]} /> : null}
      <span className={cn("min-w-0", !wrap && "truncate")}>{children}</span>
    </span>
  );
}
