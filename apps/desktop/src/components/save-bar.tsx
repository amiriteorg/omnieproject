import type { DesktopUi } from "@omnie/localization";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FIELD, LINK } from "@/components/page.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon } from "@/icons.tsx";
import { plain } from "@/lib/calculation.ts";
import { MAC } from "@/lib/platform.ts";
import { cn } from "@/lib/utils.ts";

/** What a record's page holds that isn't saved (a calculation, a budget, a payment plan, a stade, a change order), over the foot of
 * the window: put it back, say what changed, save it. One row at every width. Where it is narrow the note, which nobody has to
 * write, is behind a pencil and opens over the row (it took a phone's bar to 103px, and 192 at 320px). */
export function SaveBar({
  t,
  busy,
  saving = busy,
  note,
  setNote,
  save,
  discard,
  children,
}: {
  t: DesktopUi;
  busy: boolean;
  /** Being saved now, where it can be busy with something else. */
  saving?: boolean;
  note: string;
  setNote: (note: string) => void;
  save: () => void;
  discard: () => void;
  /** Said beside "Ikke gemt": how much there is to look at. */
  children?: ReactNode;
}) {
  const c = t.calculation;
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement | null>(null);
  const shown = open || note !== "";
  return (
    <form
      className="save-bar liquid sticky bottom-[max(12px,env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 @max-[620px]/work:gap-x-2 @max-[620px]/work:gap-y-1.5 @max-[620px]/work:px-3 @max-[620px]/work:py-1.5"
      onSubmit={(ev: FormEvent) => {
        ev.preventDefault();
        save();
      }}
    >
      <span className="font-medium text-body text-ink-2">{c.unsaved}</span>
      {children}
      <button type="button" className={cn(LINK, "text-body @max-[620px]/work:ml-auto")} aria-label={c.discard} onClick={discard}>
        <span className="@max-[620px]/work:hidden">{c.discard}</span>
        <span className="@min-[620px]/work:hidden">{c.discardShort}</span>
      </button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="save-note text-ink-2 @max-[340px]/work:-mx-1.5 @min-[340px]/work:pointer-coarse:w-11 aria-expanded:text-ink @min-[620px]/work:hidden"
        aria-label={c.writeNote}
        aria-expanded={shown}
        onClick={() => {
          // In the press itself, or a phone's keyboard doesn't come up. A note that is written stays in sight.
          flushSync(() => setOpen(!shown || note !== ""));
          field.current?.focus();
        }}
      >
        <Icon name="rename" size={16} />
      </Button>
      <input
        ref={field}
        type="text"
        className={cn(
          FIELD,
          "h-8 min-w-[200px] flex-1 text-body @max-[620px]/work:order-first @max-[620px]/work:mt-1 @max-[620px]/work:basis-full",
          !shown && "@max-[620px]/work:hidden",
        )}
        aria-label={c.saveNote}
        placeholder={c.saveNote}
        maxLength={500}
        value={note}
        onChange={(ev) => setNote(plain(ev.target.value, 500))}
      />
      <Button type="submit" size="sm" disabled={busy} aria-keyshortcuts={MAC ? "Meta+S" : "Control+S"}>
        {saving ? c.saving : c.save}
      </Button>
    </form>
  );
}
