import { type FirstUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { createContext, useContext, useEffect, useState } from "react";
import { Ring } from "@/components/shell/mark.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";

// "Hent nyeste" (the owner's request of 2026-12-25): every page that shows figures has it at its top. A press reads the Excel
// files and e-conomic again, and the button says what that brought: how many projects changed, or that none did. Pressed for,
// never on a schedule (ADR-0002).

export interface Freshness {
  readonly loading: boolean;
  readonly retrievedAt: string | null;
  /** Reads the files and e-conomic again; the names of the projects that changed, or null where the read failed. */
  readonly again: () => Promise<readonly string[] | null>;
}
export const Fresh = createContext<Freshness | null>(null);

/** How long the button says what it brought. */
const SAID = 6000;

export function FreshButton({
  t,
  lang,
  also,
  className,
}: {
  t: FirstUi;
  lang: Lang;
  /** What else the page read itself, read again with it. */
  also?: (() => Promise<unknown>) | undefined;
  className?: string;
}) {
  const fresh = useContext(Fresh);
  const [busy, setBusy] = useState(false);
  const [brought, setBrought] = useState<readonly string[] | null>(null);
  useEffect(() => {
    if (brought === null) return;
    const timer = setTimeout(() => setBrought(null), SAID);
    return () => clearTimeout(timer);
  }, [brought]);
  if (!fresh) return null;
  const reading = busy || fresh.loading;
  const w = t.app;
  const said =
    brought === null
      ? null
      : brought.length === 0
        ? w.changedNone
        : fill(brought.length === 1 ? w.changedOne : w.changed, { count: brought.length });
  const when = fresh.retrievedAt ? fill(w.readAt, { ago: formatAgo(lang, fresh.retrievedAt, new Date()) }) : undefined;
  const press = async () => {
    if (reading) return;
    setBusy(true);
    setBrought(null);
    const [changed] = await Promise.all([fresh.again(), also?.()]);
    setBusy(false);
    setBrought(changed);
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        aria-disabled={reading}
        aria-busy={reading}
        title={said && brought && brought.length > 0 ? brought.join(", ") : when}
        onClick={() => void press()}
        className={cn(
          "fresh h-[36px] gap-2 rounded-full bg-card px-3.5 font-medium text-body text-ink hover:bg-hover pointer-coarse:h-[44px] dark:hover:bg-hover",
          // On a phone it is its sign, until it has something to say.
          said === null && "max-[600px]:size-[44px] max-[600px]:px-0",
          className,
        )}
      >
        {reading ? (
          <Ring className="size-4 motion-safe:animate-spin" />
        ) : said ? (
          <Icon name="check" size={16} className="text-gain" />
        ) : (
          <Icon name="refresh" size={16} />
        )}
        <span className={said === null ? "max-[600px]:sr-only" : undefined}>{reading ? w.reading : (said ?? w.refresh)}</span>
      </Button>
      <span className="sr-only" role="status">
        {said}
      </span>
    </>
  );
}
