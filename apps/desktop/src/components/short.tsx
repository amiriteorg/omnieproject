import type { ReactNode } from "react";
import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

/** Said by an icon and a figure where the eye has the rest from where it stands ("Sendt 6. dec." under Sendt is a date): the
 * words in full are there for who hears the page, and under the pointer. */
export function Short({ said, icon, className, children }: { said: string; icon?: IconName; className?: string; children?: ReactNode }) {
  return (
    <span title={said} className={cn("inline-flex items-center gap-1", className)}>
      <span className="sr-only">{said}</span>
      {icon ? <Icon name={icon} size={children === undefined ? 16 : 13} /> : null}
      {children === undefined ? null : <span aria-hidden="true">{children}</span>}
    </span>
  );
}
