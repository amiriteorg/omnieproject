import type { ReactNode } from "react";
import { QuietButton } from "@/components/panel.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// Everything else that can be done on a page, behind one press (the owner's references, 2026-12-22: Raycast's actions and
// Linear's ⋯): the page's bar keeps the one thing it is for, and the rest is here, each with its icon and its shortcut.

export interface MoreAction {
  readonly icon: IconName;
  readonly label: string;
  readonly run: () => void;
  readonly keys?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Starts a new group: a line above it. */
  readonly apart?: boolean | undefined;
}

export function MoreMenu({
  label,
  actions,
  className,
}: {
  /** What the button is called: "Mere", or "Mere om Type A" in a list of them. */
  label: string;
  actions: readonly (MoreAction | null | false)[];
  className?: string;
}): ReactNode {
  const shown = actions.filter((a): a is MoreAction => Boolean(a));
  if (shown.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <QuietButton size="icon-sm" aria-label={label} title={label} className={cn("pointer-coarse:size-[36px]", className)}>
          <Icon name="more" />
        </QuietButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {shown.map((a, i) => (
          <MoreRow key={a.label} action={a} first={i === 0} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MoreRow({ action, first }: { action: MoreAction; first: boolean }) {
  return (
    <>
      {action.apart && !first ? <DropdownMenuSeparator /> : null}
      <DropdownMenuItem disabled={action.disabled ?? false} onSelect={action.run}>
        <Icon name={action.icon} />
        {action.label}
        {action.keys ? <DropdownMenuShortcut>{action.keys}</DropdownMenuShortcut> : null}
      </DropdownMenuItem>
    </>
  );
}
