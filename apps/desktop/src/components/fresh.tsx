import { type FirstUi, fill, formatAgo, type Lang } from "@omnie/localization";
import { createContext, useContext, useEffect, useState } from "react";
import { Ring } from "@/components/shell/mark.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";
import { oldBy } from "../lib/old-by.ts";

// "Hent nyeste" (the owner's request of 2026-12-25): every page that shows figures has it at its top. A press reads the Excel
// files and e-conomic again, and the button says what that brought: how many projects changed, that none did, or that there was
// no answer. Pressed for, never on a schedule (ADR-0002).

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
  tight = false,
  className,
}: {
  t: FirstUi;
  lang: Lang;
  /** What else the page read itself, read again with it. */
  also?: (() => Promise<unknown>) | undefined;
  /** Beside a record's name, which has the room first: its sign alone in a window that isn't wide. */
  tight?: boolean;
  className?: string;
}) {
  const fresh = useContext(Fresh);
  const [busy, setBusy] = useState(false);
  const [brought, setBrought] = useState<readonly string[] | "nothing" | null>(null);
  useEffect(() => {
    if (brought === null) return;
    const timer = setTimeout(() => setBrought(null), SAID);
    return () => clearTimeout(timer);
  }, [brought]);
  // Its age is told as the window stays open, too.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!fresh) return null;
  const reading = busy || fresh.loading;
  const w = t.app;
  const failed = brought === "nothing";
  const said =
    brought === null
      ? null
      : failed
        ? w.noAnswer
        : brought.length === 0
          ? w.changedNone
          : fill(brought.length === 1 ? w.changedOne : w.changed, { count: brought.length });
  const when = fresh.retrievedAt ? fill(w.readAt, { ago: formatAgo(lang, fresh.retrievedAt, new Date()) }) : undefined;
  const old = fresh.retrievedAt ? oldBy(lang, fresh.retrievedAt, now) : null;
  const press = async () => {
    if (reading) return;
    setBusy(true);
    setBrought(null);
    const [changed] = await Promise.all([fresh.again(), also?.()]);
    setBusy(false);
    setBrought(changed ?? "nothing");
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={reading}
        aria-busy={reading}
        title={Array.isArray(brought) && brought.length > 0 ? brought.join(", ") : when}
        onClick={() => void press()}
        className={cn(
          "fresh bg-card text-ink hover:bg-hover dark:hover:bg-hover",
          // On a phone it is its sign, until it has something to say.
          said === null && (old ? "max-[600px]:px-2" : "max-[600px]:min-w-[40px] max-[600px]:px-0"),
          said === null && tight && "max-[1100px]:px-2 max-[1100px]:pointer-coarse:min-w-[44px]",
          className,
        )}
      >
        {reading ? (
          <Ring className="size-4 motion-safe:animate-spin" />
        ) : said ? (
          <Icon name={failed ? "attention" : "check"} size={16} className={failed ? "text-warn" : "text-gain"} />
        ) : (
          <Icon name="refresh" size={16} />
        )}
        <span className={said === null ? (tight ? "max-[1100px]:sr-only" : "max-[600px]:sr-only") : undefined}>
          {reading ? w.reading : (said ?? w.refresh)}
        </span>
        {old && !reading && !said ? <span className="fresh-old font-normal text-ink-3 text-note tabular-nums">{old}</span> : null}
      </Button>
      <span className="sr-only" role="status">
        {said}
      </span>
    </>
  );
}
