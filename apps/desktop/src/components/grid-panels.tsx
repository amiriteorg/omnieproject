import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { Popover } from "radix-ui";
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { GridColumn } from "@/components/grid.tsx";
import { isNumber, OWN, shownValue } from "@/components/grid-parts.ts";
import { FIELD } from "@/components/page.tsx";
import { QuietButton } from "@/components/panel.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Icon, type IconName } from "@/icons.tsx";
import { parseTypedNumber } from "@/lib/adjust.ts";
import { type ColumnFilter, choicesIn, columnsIn, type Field, type GridView, plainNumber, sameView } from "@/lib/grid.ts";
import type { GridViews } from "@/lib/grid-view.ts";
import { cn } from "@/lib/utils.ts";

// What opens over the grid (components/grid.tsx): a column's head, as Excel's own list there: its order, its filter, and
// where it stands; what to group by, which columns are seen, the views kept; and the choices of a cell.

const PANEL = "z-50 rounded-lg border liquid p-1 text-popover-foreground outline-none";
const LINE =
  "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-left text-body text-ink hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-11 pointer-coarse:text-title";
/** As many as are drawn of what a column says; the rest are searched for. */
const DRAWN = 200;

function PanelRow({ icon, on, children, ...rest }: { icon?: IconName; on?: boolean } & ComponentProps<"button">) {
  return (
    <button type="button" aria-pressed={on} {...rest} className={cn(LINE, on && "font-semibold")}>
      {icon ? <Icon name={icon} size={16} className={on ? "text-[var(--accent)]" : "text-ink-3"} /> : null}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {on ? <Icon name="check" size={15} className="text-[var(--accent)]" /> : null}
    </button>
  );
}
const Rule = () => <hr className="my-1 border-0 border-line border-t" />;

/** A filter in a few words: what is chosen, or how many; from and to. */
export function filterSaid(t: DesktopUi, lang: Lang, field: Pick<Field<never>, "kind" | "options">, filter: ColumnFilter): string {
  const w = t.grid;
  const say = (v: string) => (v === "" ? w.empty : shownValue(lang, field, v));
  if ("is" in filter) {
    const [one] = filter.is;
    return filter.is.length === 1 && one !== undefined ? say(one) : fill(w.several, { count: filter.is.length });
  }
  const { from, to } = filter;
  if (from !== null && to !== null) return fill(w.between, { from: say(from), to: say(to) });
  return from !== null ? fill(w.atLeast, { from: say(from) }) : fill(w.atMost, { to: say(to ?? "") });
}

const withFilter = (view: GridView, key: string, filter: ColumnFilter | null): GridView => {
  const { [key]: _was, ...others } = view.filters;
  return { ...view, filters: filter === null ? others : { ...others, [key]: filter } };
};

export function ColumnPanel<R>({
  t,
  lang,
  column,
  columns,
  rows,
  view,
  set,
  still,
  move,
  close,
}: {
  t: DesktopUi;
  lang: Lang;
  column: GridColumn<R>;
  columns: readonly GridColumn<R>[];
  rows: readonly R[];
  view: GridView;
  set: (view: GridView) => void;
  /** One that stays at the left, and is never hidden. */
  still: boolean;
  move: (by: -1 | 1) => void;
  close: () => void;
}) {
  const w = t.grid;
  const sorted = view.sort?.key === column.key ? view.sort : null;
  const grouped = view.group === column.key;
  const sort = (descending: boolean) => {
    set({ ...view, sort: sorted?.descending === descending ? null : { key: column.key, descending } });
    close();
  };
  return (
    <div className="grid max-h-[min(560px,calc(100dvh-140px))] overflow-y-auto">
      <PanelRow icon="sortRising" on={sorted?.descending === false} onClick={() => sort(false)}>
        {w.ascending[column.kind]}
      </PanelRow>
      <PanelRow icon="sortFalling" on={sorted?.descending === true} onClick={() => sort(true)}>
        {w.descending[column.kind]}
      </PanelRow>
      {column.kind === "choice" || column.kind === "text" || column.kind === "month" ? (
        <PanelRow
          icon="group"
          on={grouped}
          onClick={() => {
            set({ ...view, group: grouped ? null : column.key });
            close();
          }}
        >
          {w.group}
        </PanelRow>
      ) : null}
      {still ? null : (
        <span className="flex items-center gap-1 px-1 pt-0.5">
          {(
            [
              ["back", w.left, () => move(-1)],
              ["forward", w.right, () => move(1)],
              [
                "hide",
                w.hide,
                () => {
                  set({ ...view, hidden: [...view.hidden, column.key], ...(grouped ? { group: null } : {}) });
                  close();
                },
              ],
            ] as const
          ).map(([icon, label, run]) => (
            <QuietButton key={icon} size="icon-sm" aria-label={label} title={label} className="pointer-coarse:size-[44px]" onClick={run}>
              <Icon name={icon} size={16} />
            </QuietButton>
          ))}
        </span>
      )}
      <Rule />
      {isNumber(column) || column.kind === "date" ? (
        <Between t={t} lang={lang} column={column} filter={view.filters[column.key]} set={(f) => set(withFilter(view, column.key, f))} />
      ) : (
        <Ticks
          t={t}
          lang={lang}
          column={column}
          columns={columns}
          rows={rows}
          view={view}
          set={(f) => set(withFilter(view, column.key, f))}
        />
      )}
    </div>
  );
}

/** From and to, both part of it: kept as each is left. */
function Between<R>({
  t,
  lang,
  column,
  filter,
  set,
}: {
  t: DesktopUi;
  lang: Lang;
  column: GridColumn<R>;
  filter: ColumnFilter | undefined;
  set: (filter: ColumnFilter | null) => void;
}) {
  const w = t.grid;
  const now = filter && "from" in filter ? filter : { from: null, to: null };
  const date = column.kind === "date";
  const read = (text: string): string | null => {
    if (text.trim() === "") return null;
    if (date) return text;
    const got = parseTypedNumber(text.replace(/\s*%$/, ""), lang, { whole: 15, decimals: 4, negative: true });
    return got.ok ? got.amount : null;
  };
  // Both as they stand in the fields: keeping one drew the list again, and what was being typed in the other was lost (the
  // audit of 2026-12-26).
  const fields = useRef<HTMLDivElement>(null);
  const keep = () => {
    const said = (side: "from" | "to") => read(fields.current?.querySelector<HTMLInputElement>(`[name="${side}"]`)?.value ?? "");
    const next = { from: said("from"), to: said("to") };
    if (next.from === now.from && next.to === now.to) return;
    set(next.from === null && next.to === null ? null : next);
  };
  return (
    <div ref={fields} className="grid grid-cols-2 gap-2 p-1.5">
      {(["from", "to"] as const).map((side) => (
        <label key={side} className="grid gap-1 text-ink-3 text-note">
          {side === "from" ? w.from : w.to}
          <input
            name={side}
            type={date ? "date" : "text"}
            inputMode={date ? undefined : "decimal"}
            autoComplete="off"
            defaultValue={now[side] === null ? "" : date ? (now[side] ?? "") : plainNumber(lang, now[side] ?? "")}
            className={cn(FIELD, "h-8 min-w-0 px-2 text-body tabular-nums pointer-coarse:h-11 pointer-coarse:text-title")}
            onBlur={keep}
            onKeyDown={(e) => {
              if (e.key === "Enter") keep();
            }}
          />
        </label>
      ))}
      {filter ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="col-span-2 justify-start"
          onClick={() => {
            for (const field of fields.current?.querySelectorAll("input") ?? []) field.value = "";
            set(null);
          }}
        >
          <Icon name="close" size={14} />
          {w.clear}
        </Button>
      ) : null}
    </div>
  );
}

/** Each thing the column says, ticked where its rows are shown, and how many: at once, as it is pressed. */
function Ticks<R>({
  t,
  lang,
  column,
  columns,
  rows,
  view,
  set,
}: {
  t: DesktopUi;
  lang: Lang;
  column: GridColumn<R>;
  columns: readonly GridColumn<R>[];
  rows: readonly R[];
  view: GridView;
  set: (filter: ColumnFilter | null) => void;
}) {
  const w = t.grid;
  const f = t.workbooks.filter;
  const [search, setSearch] = useState("");
  const choices = useMemo(() => choicesIn(rows, columns, column, view.filters), [rows, columns, column, view.filters]);
  const filter = view.filters[column.key];
  const on = filter && "is" in filter ? new Set(filter.is) : null;
  const say = (v: string) => (v === "" ? w.empty : shownValue(lang, column, v));
  const word = search.trim().toLocaleLowerCase("da");
  const found = word === "" ? choices : choices.filter((c) => say(c.value).toLocaleLowerCase("da").includes(word));
  const keep = (next: ReadonlySet<string>) => {
    // Every one of them, or none, is no filter: a grid of nothing helps nobody.
    set(next.size === 0 || choices.every((c) => next.has(c.value)) ? null : { is: [...next] });
  };
  return (
    <div className="grid gap-1 p-0.5">
      {choices.length > 7 ? (
        <input
          type="search"
          aria-label={f.search}
          placeholder={f.search}
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            // What is found is what is shown: a word and Enter is all it takes, as in Excel.
            if (e.key === "Enter" && word !== "" && found.length > 0) keep(new Set(found.map((c) => c.value)));
          }}
          className={cn(FIELD, "h-8 text-body pointer-coarse:h-11 pointer-coarse:text-title")}
        />
      ) : null}
      <div className="max-h-[260px] overflow-y-auto overscroll-contain">
        {found.length === 0 ? <p className="m-0 px-2 py-3 text-body text-ink-3">{f.none}</p> : null}
        {found.slice(0, DRAWN).map((c) => {
          const label = say(c.value);
          return (
            <div key={c.value} className="group/tick flex items-center rounded-md hover:bg-hover">
              <label className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-body pointer-coarse:min-h-11 pointer-coarse:text-title">
                <input
                  type="checkbox"
                  className="accent-selected"
                  checked={on === null || on.has(c.value)}
                  onChange={() => {
                    const next = new Set(on ?? choices.map((x) => x.value));
                    if (!next.delete(c.value)) next.add(c.value);
                    keep(next);
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
              </label>
              <span className="pr-2 text-ink-3 text-note tabular-nums group-focus-within/tick:hidden group-hover/tick:hidden">
                {c.count}
              </span>
              <button
                type="button"
                aria-label={fill(w.onlyThis, { value: label })}
                onClick={() => keep(new Set([c.value]))}
                className="mr-1 h-6 w-0 cursor-pointer overflow-hidden rounded-md border-0 bg-transparent p-0 font-medium text-[var(--accent)] text-note group-focus-within/tick:w-auto group-focus-within/tick:px-1.5 group-hover/tick:w-auto group-hover/tick:px-1.5"
              >
                {w.only}
              </button>
            </div>
          );
        })}
        {found.length > DRAWN ? (
          <p className="m-0 px-2 py-2 text-ink-3 text-note">{fill(f.more, { count: found.length - DRAWN })}</p>
        ) : null}
      </div>
      {on === null ? null : (
        <Button type="button" variant="ghost" size="sm" className="justify-start" onClick={() => set(null)}>
          <Icon name="close" size={14} />
          {w.clear}
        </Button>
      )}
    </div>
  );
}

// ── Over the grid ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The place's own filters, and at the right how the grid is seen: what it is grouped by, its columns, and the views kept.
 * Under them, only where there is one, each filter as a chip that a press takes off. */
export function GridTools<R>({
  t,
  lang,
  columns,
  kept,
  rows,
  views,
  back,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  columns: readonly GridColumn<R>[];
  kept: number;
  rows: readonly R[];
  views: GridViews;
  back: () => void;
  children?: ReactNode;
}) {
  const w = t.grid;
  const { view, set } = views;
  const groups = columns.filter((c) => c.kind === "choice" || c.kind === "month" || (c.kind === "text" && !c.opens));
  const grouped = columns.find((c) => c.key === view.group);
  const filters = Object.entries(view.filters).flatMap(([key, filter]) => {
    const column = columns.find((c) => c.key === key);
    return column ? [{ column, filter }] : [];
  });
  const changed = !sameView(view, views.plain);
  const hidden = columns.filter((c) => view.hidden.includes(c.key)).length;
  const ordered = [...columns.slice(0, kept), ...columnsIn(columns, { order: view.order, hidden: [] }, kept).slice(kept)];
  return (
    <div className="grid-tools flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
      <div className="flex shrink-0 items-center gap-0.5">
        {groups.length > 0 ? (
          <Tool icon="group" label={w.groupBy} said={grouped?.name} on={grouped !== undefined} back={back}>
            {(close) => (
              <>
                {groups.map((c) => (
                  <PanelRow
                    key={c.key}
                    on={view.group === c.key}
                    onClick={() => {
                      set({ ...view, group: view.group === c.key ? null : c.key });
                      close();
                    }}
                  >
                    {c.name}
                  </PanelRow>
                ))}
              </>
            )}
          </Tool>
        ) : null}
        <Tool icon="columns" label={w.columns} on={hidden > 0} back={back}>
          {() => (
            <>
              {ordered.map((c, i) => (
                <label key={c.key} className={cn(LINE, i < kept && "text-ink-3")}>
                  <input
                    type="checkbox"
                    className="accent-selected"
                    checked={!view.hidden.includes(c.key)}
                    disabled={i < kept}
                    onChange={() =>
                      set({
                        ...view,
                        hidden: view.hidden.includes(c.key) ? view.hidden.filter((k) => k !== c.key) : [...view.hidden, c.key],
                      })
                    }
                  />
                  <span className="truncate">{c.name}</span>
                </label>
              ))}
              {hidden > 0 ? (
                <>
                  <Rule />
                  <PanelRow onClick={() => set({ ...view, hidden: [] })}>{w.showAll}</PanelRow>
                </>
              ) : null}
            </>
          )}
        </Tool>
        <Tool icon="views" label={w.views} on={changed} back={back}>
          {(close) => <Views t={t} views={views} columns={columns} changed={changed} close={close} />}
        </Tool>
      </div>
      {filters.length > 0 ? (
        <ul className="grid-filters m-0 flex basis-full list-none flex-wrap gap-1.5 p-0 pb-0.5">
          {filters.map(({ column, filter }) => (
            <li key={column.key}>
              <button
                type="button"
                aria-label={`${fill(w.unfilter, { column: column.name })}: ${filterSaid(t, lang, column, filter)}`}
                title={fill(w.unfilter, { column: column.name })}
                onClick={() => {
                  set(withFilter(view, column.key, null));
                  back();
                }}
                className="flex h-7 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-[var(--accent-soft)] px-2.5 text-ink text-note hover:opacity-80 pointer-coarse:h-11 pointer-coarse:px-4"
              >
                <Icon name="filter" size={12} />
                <span>{column.name}</span>
                <span className="max-w-[220px] truncate font-semibold">{filterSaid(t, lang, column, filter)}</span>
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <span className="sr-only">{rows.length === 0 ? w.none : ""}</span>
    </div>
  );
}

function Tool({
  icon,
  label,
  said,
  on,
  back,
  children,
}: {
  icon: IconName;
  label: string;
  /** What is chosen by it, beside its icon. */
  said?: string | undefined;
  on: boolean;
  back: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <QuietButton
          size={said ? "sm" : "icon-sm"}
          aria-label={said ? `${label}: ${said}` : label}
          title={label}
          data-on={on || undefined}
          className={cn(
            "grid-tool text-ink-3 data-[on]:text-[var(--accent)] pointer-coarse:min-h-[44px]",
            !said && "pointer-coarse:w-[44px]",
          )}
        >
          <Icon name={icon} size={17} />
          {said ? <span className="max-w-[140px] truncate font-medium text-note">{said}</span> : null}
        </QuietButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          collisionPadding={12}
          aria-label={label}
          className={cn(PANEL, "max-h-[min(520px,var(--radix-popover-content-available-height))] w-[232px] overflow-y-auto")}
          {...OWN}
        >
          <p className="m-0 px-2 pt-1 pb-1 font-medium text-ink-3 text-note">{label}</p>
          {children(() => {
            setOpen(false);
            requestAnimationFrame(back);
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The views kept, the one it is without any, and giving the one it is now a name. */
function Views<R>({
  t,
  views,
  columns,
  changed,
  close,
}: {
  t: DesktopUi;
  views: GridViews;
  columns: readonly GridColumn<R>[];
  changed: boolean;
  close: () => void;
}) {
  const w = t.grid;
  const [name, setName] = useState("");
  const words = columns.some((c) => c.kind === "text" && views.view.filters[c.key] !== undefined);
  const named = views.named.some((n) => sameView(n.view, views.view));
  const show = (view: GridView) => {
    // The widths are the screen's, not the view's.
    views.set({ ...view, widths: views.view.widths });
    close();
  };
  return (
    <>
      <PanelRow on={!changed} onClick={() => show(views.plain)}>
        {w.plain}
      </PanelRow>
      {views.named.map((n) => (
        <div key={n.name} className="flex items-center">
          <PanelRow on={sameView(n.view, views.view)} onClick={() => show(n.view)}>
            {n.name}
          </PanelRow>
          <QuietButton
            size="icon-sm"
            aria-label={fill(w.remove, { name: n.name })}
            title={fill(w.remove, { name: n.name })}
            onClick={() => views.remove(n.name)}
          >
            <Icon name="remove" size={14} />
          </QuietButton>
        </div>
      ))}
      {changed && !named ? (
        <form
          className="mt-1 grid gap-1.5 border-line border-t p-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() === "") return;
            views.save(name.trim());
            close();
          }}
        >
          <span className="flex gap-1.5">
            <input
              aria-label={w.saveName}
              placeholder={w.saveName}
              maxLength={40}
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={cn(FIELD, "h-8 min-w-0 flex-1 text-body pointer-coarse:h-11 pointer-coarse:text-title")}
            />
            <Button
              type="submit"
              size="icon-sm"
              aria-label={w.save}
              title={w.save}
              disabled={name.trim() === ""}
              className="pointer-coarse:size-11"
            >
              <Icon name="check" size={15} />
            </Button>
          </span>
          {words ? <span className="text-ink-3 text-note">{w.notKept}</span> : null}
        </form>
      ) : null}
    </>
  );
}

// ── A cell's choices ────────────────────────────────────────────────────────────────────────────────────────────────

/** What a cell can be, under it: the arrows move, a letter goes to the next that begins with it, Enter takes it. */
export function GridChoices<R>({
  t,
  column,
  value,
  typed,
  empty,
  done,
}: {
  t: DesktopUi;
  column: GridColumn<R>;
  value: string | null;
  typed: string | null;
  empty: boolean;
  done: (value: string | null | undefined, then?: "down" | "right" | "left") => void;
}) {
  const options = [...(empty ? [{ key: "", name: t.grid.empty }] : []), ...(column.options ?? [])];
  const list = useRef<HTMLDivElement>(null);
  const begins = (letter: string, after: number) => {
    const same = (i: number) => options[i]?.name.toLocaleLowerCase("da").startsWith(letter.toLocaleLowerCase("da"));
    for (let n = 1; n <= options.length; n++) if (same((after + n) % options.length)) return (after + n) % options.length;
    return -1;
  };
  const first = typed === null ? options.findIndex((o) => o.key === (value ?? "")) : begins(typed, -1);
  const [at, setAt] = useState(Math.max(0, first));
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-option="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const take = (i: number, then?: "down" | "right" | "left") => {
    const o = options[i];
    done(o === undefined ? undefined : o.key === "" ? null : o.key, then);
  };
  return (
    <Popover.Root open onOpenChange={(o) => (o ? undefined : done(undefined))}>
      <Popover.Anchor asChild>
        <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={2}
          collisionPadding={12}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            list.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={cn(PANEL, "min-w-[max(180px,var(--radix-popover-trigger-width))]")}
          {...OWN}
        >
          <div
            ref={list}
            role="listbox"
            tabIndex={0}
            aria-label={column.name}
            aria-activedescendant={`grid-option-${at}`}
            className="max-h-[min(360px,50vh)] overflow-y-auto outline-none"
            onKeyDown={(e) => {
              const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              if (step !== 0) {
                e.preventDefault();
                setAt(Math.max(0, Math.min(options.length - 1, at + step)));
              } else if (e.key === "Home" || e.key === "End") {
                e.preventDefault();
                setAt(e.key === "Home" ? 0 : options.length - 1);
              } else if (e.key === "Enter" || e.key === " " || e.key === "Tab") {
                e.preventDefault();
                take(at, e.key === "Tab" ? (e.shiftKey ? "left" : "right") : undefined);
              } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
                const found = begins(e.key, at);
                if (found >= 0) setAt(found);
              }
            }}
          >
            {options.map((o, i) => (
              // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: the list holds the focus and names the one it is at.
              <div
                key={o.key}
                id={`grid-option-${i}`}
                role="option"
                data-option={i}
                aria-selected={o.key === (value ?? "")}
                className={cn(LINE, "hover:bg-transparent", i === at && "bg-[var(--accent-soft)] hover:bg-[var(--accent-soft)]")}
                onPointerMove={() => setAt(i)}
                onClick={() => take(i)}
              >
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                {o.key === (value ?? "") ? <Icon name="check" size={15} className="text-[var(--accent)]" /> : null}
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
