import { type DesktopUi, fill } from "@omnie/localization";
import { Popover } from "radix-ui";
import { type ReactNode, useId, useMemo, useState } from "react";
import { FIELD } from "@/components/page.tsx";
import { QuietButton } from "@/components/panel.tsx";
import { Icon } from "@/icons.tsx";
import { choicesOf, type Facet, type FindIn, type Finding, finds, NOTHING, toggled } from "@/lib/find.ts";
import { fold } from "@/lib/palette.ts";
import type { Begun } from "@/lib/picked.ts";
import { cn } from "@/lib/utils.ts";

// Over a list, in one line, the same on every page: a word (or ">500.000"), and a pill for each thing the rows have in common.
// A pill says what is chosen in it, so what is left out is never a secret; one press clears it all. On a phone the
// pills scroll sideways, and Vælg stands at the end of them.

export function FindBar<R>({
  t,
  rows,
  shown,
  inside,
  find,
  set,
  pick,
  className,
  children,
}: {
  t: DesktopUi;
  rows: readonly R[];
  /** How many are found. */
  shown: number;
  inside: FindIn<R>;
  find: Finding;
  set: (next: Finding) => void;
  /** Where several can be picked. */
  pick?: Begun | undefined;
  className?: string;
  /** The place's own, last in the line. */
  children?: ReactNode;
}) {
  const w = t.find;
  const on = finds(find);
  return (
    <search className={cn("find-bar flex min-w-0 items-center gap-1.5", className)}>
      <span className="relative w-[210px] flex-none @max-[620px]/work:w-auto @max-[620px]/work:min-w-[112px] @max-[620px]/work:flex-[1_1_132px]">
        <Icon name="search" size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
        <input
          type="search"
          className={cn(FIELD, "find-words h-8 rounded-full pl-8 pointer-coarse:h-11 pointer-coarse:text-title")}
          aria-label={w.search}
          placeholder={w.search}
          title={w.amounts}
          autoComplete="off"
          spellCheck={false}
          value={find.text}
          onChange={(e) => set({ ...find, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || find.text === "") return;
            e.preventDefault();
            e.stopPropagation();
            set({ ...find, text: "" });
          }}
        />
      </span>
      <div className="find-pills flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none] @max-[620px]/work:flex-[0_1_auto]">
        {inside.facets.map((f) => (
          <Pill key={f.key} t={t} rows={rows} inside={inside} facet={f} find={find} set={set} />
        ))}
        {on ? (
          <QuietButton
            size="icon-sm"
            className="flex-none text-ink-3 pointer-coarse:size-[44px]"
            aria-label={w.clear}
            title={w.clear}
            onClick={() => set(NOTHING)}
          >
            <Icon name="close" size={15} />
          </QuietButton>
        ) : null}
        <span role="status" className="flex-none px-1 text-note text-ink-3 tabular-nums empty:-ml-1 empty:px-0">
          {on ? fill(w.of, { shown, all: rows.length }) : ""}
        </span>
      </div>
      {children}
      {pick && !pick[0] && shown > 0 ? (
        // A finger has nowhere to hover: Vælg brings the ticks out.
        <QuietButton size="sm" className="pointer-fine:hidden h-11 flex-none" onClick={() => pick[1](true)}>
          {w.pick}
        </QuietButton>
      ) : null}
    </search>
  );
}

const OWN = { onOpenAutoFocus: (e: Event) => e.preventDefault() };
/** From this many choices on, they are searched. */
const MANY = 9;

function Pill<R>({
  t,
  rows,
  inside,
  facet,
  find,
  set,
}: {
  t: DesktopUi;
  rows: readonly R[];
  inside: FindIn<R>;
  facet: Facet<R>;
  find: Finding;
  set: (next: Finding) => void;
}) {
  const w = t.find;
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const panel = useId();
  const chosen = find.chosen[facet.key] ?? [];
  const choices = useMemo(() => choicesOf(rows, find, inside, facet), [rows, find, inside, facet]);
  // Nothing to choose between is no choice.
  if (choices.length < 2 && chosen.length === 0) return null;
  const said = choices.filter((c) => chosen.includes(c.value)).map((c) => c.name);
  const listed = word === "" ? choices : choices.filter((c) => fold(c.name).includes(fold(word)));
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setWord("");
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          data-facet={facet.key}
          data-on={chosen.length > 0 || undefined}
          className="flex h-8 max-w-[230px] flex-none cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface pr-2 pl-3 text-body text-ink-2 hover:border-line-strong hover:text-ink aria-expanded:border-line-strong data-[on]:border-transparent data-[on]:bg-[var(--accent-soft)] data-[on]:font-medium data-[on]:text-ink pointer-coarse:h-11 pointer-coarse:pl-4"
        >
          {said.length === 0 ? (
            facet.label
          ) : (
            <>
              <span className="sr-only">{facet.label}: </span>
              <span className="min-w-0 truncate">{said[0]}</span>
              {said.length > 1 ? <span className="flex-none tabular-nums">+{said.length - 1}</span> : null}
            </>
          )}
          <Icon name="down" size={14} className="text-ink-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          aria-label={facet.label}
          id={panel}
          className="liquid z-50 max-h-[min(420px,var(--radix-popover-content-available-height))] w-[248px] overflow-y-auto rounded-lg border p-1 text-popover-foreground outline-none"
          {...(choices.length >= MANY ? {} : OWN)}
        >
          {choices.length >= MANY ? (
            <input
              type="search"
              className={cn(FIELD, "mb-1 h-8 pointer-coarse:h-11 pointer-coarse:text-title")}
              aria-label={w.search}
              placeholder={w.search}
              autoComplete="off"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => {
                // A word and Enter is all it takes.
                const only = listed[0];
                if (e.key === "Enter" && word !== "" && only) {
                  set(toggled(find, facet.key, only.value));
                  setWord("");
                }
              }}
            />
          ) : null}
          {listed.map((c) => (
            <label
              key={c.value}
              className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-body has-[:focus-visible]:bg-hover hover:bg-hover pointer-coarse:min-h-11 pointer-coarse:text-title"
            >
              <input
                type="checkbox"
                className="size-4 flex-none accent-selected"
                checked={chosen.includes(c.value)}
                onChange={() => set(toggled(find, facet.key, c.value))}
              />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className="text-note text-ink-3 tabular-nums">{c.count}</span>
            </label>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
