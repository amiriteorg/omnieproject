import type { ReactNode } from "react";
import { Label } from "./ui/label.tsx";

/** One setting in Indstillinger: its name and what it does on the left, its control on the right (under it where it's
 * narrow). */
export function Row({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string | undefined;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3 py-4 first:pt-0 last:pb-0 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)] @2xl:items-center @2xl:gap-8">
      <div className="grid gap-1">
        {htmlFor ? (
          <Label htmlFor={htmlFor} className="text-ink">
            {label}
          </Label>
        ) : (
          <span className="font-medium text-ink text-sm leading-none">{label}</span>
        )}
        {hint ? <p className="m-0 text-[12.5px] text-ink-3">{hint}</p> : null}
      </div>
      <div className="min-w-0 @2xl:justify-self-end">{children}</div>
    </div>
  );
}
