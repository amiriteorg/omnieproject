import type { ReactNode } from "react";
import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

export type ChipTone = "bad" | "warn" | "good" | "plain" | "ink";
const TONES: Readonly<Record<ChipTone, string>> = {
  bad: "bg-bad-soft text-bad",
  warn: "bg-warn-soft text-warn",
  good: "bg-good-soft text-ink-2",
  plain: "bg-transparent text-ink-3",
  ink: "bg-ink text-surface",
};

/** Where something stands, as a small filled mark: its icon and its word, in the colour of what it asks for. The icon and
 * the word say it without the colour. */
export function StateChip({
  tone,
  icon,
  className,
  children,
}: {
  tone: ChipTone;
  icon?: IconName | undefined;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "state-chip inline-flex h-[22px] max-w-full min-w-0 items-center gap-1.5 rounded-full px-2 font-medium text-note",
        TONES[tone],
        className,
      )}
    >
      {icon ? <Icon name={icon} size={13} /> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
