import type { DesktopUi } from "@omnie/localization";
import type { Look, MarkName, Restyle } from "@omnie/workbook";
import type { ReactNode } from "react";
import { FIELD } from "../components/page.tsx";
import { ON } from "../components/panel.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Icon } from "../icons.tsx";
import "../icons-sheet.ts";
import { MAC } from "../lib/platform.ts";
import { cn } from "../lib/utils.ts";
import type { Lines } from "../lib/workbooks/desk.ts";
import { decimals, FORMATS, type FormatName, formatNameOf } from "../lib/workbooks/formats.ts";
import type { Markable } from "../lib/workbooks/marks.ts";
import { MarkButton } from "./workbook-marks.tsx";

// How the chosen cells look, changed as in Excel's Home tab: its order, its signs and its keys, in one quiet row.

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];
const FONTS = ["Arial", "Calibri", "Aptos", "Helvetica", "Times New Roman", "Courier New", "Verdana"];
/** Ten a row: greys, then pale to strong. Quiet ones first, as a sheet is read more than it is painted. */
const COLORS = [
  "#000000",
  "#404040",
  "#7f7f7f",
  "#a6a6a6",
  "#d9d9d9",
  "#f2f2f2",
  "#fff8dc",
  "#fde9d9",
  "#dce6f1",
  "#ebf1de",
  "#c00000",
  "#ff0000",
  "#ffc000",
  "#ffff00",
  "#92d050",
  "#00b050",
  "#00b0f0",
  "#0070c0",
  "#002060",
  "#7030a0",
];

/** A look chosen, the keys are the sheet's again. */
const toSheet = (e?: Event) => {
  e?.preventDefault();
  document.getElementById("workbook-sheet")?.focus({ preventScroll: true });
};

function Tool({
  name,
  keys,
  pressed,
  className,
  children,
  onClick,
}: {
  name: string;
  keys?: string;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      title={keys ? `${name} (${keys})` : name}
      aria-pressed={pressed}
      // The sheet keeps the focus, so typing goes on where it was.
      onPointerDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(TOOL, pressed && ["bg-line text-ink", ON], className)}
    >
      {children}
    </button>
  );
}
const TOOL =
  "grid h-7 min-w-7 flex-none cursor-pointer place-items-center rounded-md border-0 bg-transparent px-1.5 text-body text-ink-2 hover:bg-hover hover:text-ink pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:text-lead";

function Palette({
  name,
  none,
  current,
  custom,
  mark,
  choose,
}: {
  name: string;
  none: string;
  current: string | null;
  custom: string;
  mark: ReactNode;
  choose: (color: string | null) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={name} title={name} className={TOOL}>
          <span className="grid justify-items-center gap-px leading-none">
            {mark}
            <span className="h-[3px] w-4 rounded-[2px] border border-line-strong" style={{ background: current ?? "transparent" }} />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto p-2" onCloseAutoFocus={toSheet}>
        <DropdownMenuItem onSelect={() => choose(null)}>{none}</DropdownMenuItem>
        <div className="grid grid-cols-10 gap-1 px-1 py-1.5">
          {COLORS.map((c) => (
            <DropdownMenuItem
              key={c}
              aria-label={c}
              className={cn(
                "size-5 min-h-0 rounded-[4px] border border-line-strong p-0 pointer-coarse:size-8",
                current === c && "outline-2 outline-selected outline-offset-1",
              )}
              style={{ background: c }}
              onSelect={() => choose(c)}
            />
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-body hover:bg-hover">
          <input
            type="color"
            className="size-5 cursor-pointer border-0 bg-transparent p-0"
            value={current ?? "#000000"}
            onChange={(e) => choose(e.target.value)}
          />
          {custom}
        </label>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Five short lines, drawn to the side text is set to. */
const Aligned = ({ to }: { to: "left" | "center" | "right" }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    {[
      [3, 12],
      [6.33, 7],
      [9.66, 12],
      [13, 7],
    ].map(([y = 0, w = 0]) => {
      const x = to === "left" ? 2 : to === "right" ? 14 - w : 8 - w / 2;
      return <path key={y} d={`M${x} ${y}h${w}`} />;
    })}
  </svg>
);
/** A comma and the figures after it, drawn: "0" as an oval, so it is a sign and not a word to say. */
const Figures = ({ after }: { after: 1 | 2 }) => (
  <svg
    viewBox="0 0 18 16"
    width="17"
    height="15"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
  >
    <path d="M3 12.5c.3 1 0 1.800-.8 2.500" />
    {Array.from({ length: after }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: one figure after another.
      <rect key={i} x={5.5 + i * 6} y="4" width="4" height="8.500" rx="2" />
    ))}
  </svg>
);
const LINES: readonly Lines[] = ["none", "all", "around", "under", "total"];
/** A little of what each choice of lines draws. */
const LineIcon = ({ lines }: { lines: Lines }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor">
    <path d="M2.5 2.5h11v11h-11ZM8 2.5v11M2.5 8h11" strokeWidth="1" strokeDasharray="1 1.6" opacity=".45" />
    {lines === "all" ? <path d="M2.5 2.5h11v11h-11ZM8 2.5v11M2.5 8h11" strokeWidth="1.5" /> : null}
    {lines === "around" ? <path d="M2.5 2.5h11v11h-11Z" strokeWidth="1.5" /> : null}
    {lines === "under" ? <path d="M2.5 13.5h11" strokeWidth="1.5" /> : null}
    {lines === "total" ? <path d="M2.5 2.5h11M2.5 11.7h11M2.5 14h11" strokeWidth="1.2" /> : null}
  </svg>
);

/** A title, a line and rows of a name and a figure: what the sheet becomes. */
const TidyIcon = () => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round">
    <path d="M2 3h6" strokeWidth="2.200" />
    <path d="M2 6.750h12" strokeWidth="1.500" />
    <path d="M2 10h5M11 10h3M2 13h4M10 13h4" strokeWidth="1.200" />
  </svg>
);

export function LookTools({
  t,
  look,
  dress,
  line,
  tidy,
  marking,
}: {
  t: DesktopUi;
  /** The look of the cell the block starts from. */
  look: Look;
  dress: (change: Restyle | ((look: Look) => Restyle)) => void;
  line: (lines: Lines) => void;
  /** The whole sheet dressed at once. */
  tidy: () => void;
  /** Figures marked so they are seen before they are read. */
  marking: { readonly find: () => Markable | null; readonly mark: (what: Markable, mark: MarkName | null) => void };
}) {
  const w = t.workbooks.look;
  const held = MAC ? "⌘" : "Ctrl ";
  const select = cn(FIELD, "h-7 flex-none cursor-pointer appearance-none px-2 text-note pointer-coarse:h-11 pointer-coarse:text-lead");
  const named = formatNameOf(look.format);
  const rule = <span aria-hidden="true" className="mx-1 h-4 w-px flex-none bg-line-strong" />;
  return (
    <div
      role="toolbar"
      aria-label={w.title}
      className="workbook-tools flex flex-none items-center gap-0.5 overflow-x-auto border-line border-b px-1.5 py-1 [scrollbar-width:none]"
    >
      <button type="button" title={w.tidyHint} onPointerDown={(e) => e.preventDefault()} onClick={tidy} className={cn(TOOL, "px-2")}>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <TidyIcon />
          {w.tidy}
        </span>
      </button>
      <MarkButton t={t} className={TOOL} {...marking} done={toSheet} />
      {rule}
      <select
        aria-label={w.font}
        className={cn(select, "w-[108px]")}
        value={look.font}
        onChange={(e) => {
          dress({ font: e.target.value });
          toSheet();
        }}
      >
        {[...new Set([look.font, ...FONTS])].map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
      <select
        aria-label={w.size}
        className={cn(select, "w-[52px]")}
        value={look.size}
        onChange={(e) => {
          dress({ size: Number(e.target.value) });
          toSheet();
        }}
      >
        {[...new Set([look.size, ...SIZES])]
          .sort((a, b) => a - b)
          .map((s) => (
            <option key={s}>{s}</option>
          ))}
      </select>
      {rule}
      <Tool name={w.bold} keys={`${held}B`} pressed={look.bold} className="font-semibold" onClick={() => dress({ bold: !look.bold })}>
        {w.boldSign}
      </Tool>
      <Tool name={w.italic} keys={`${held}I`} pressed={look.italic} className="italic" onClick={() => dress({ italic: !look.italic })}>
        {w.italicSign}
      </Tool>
      <Tool
        name={w.underline}
        keys={`${held}U`}
        pressed={look.underline}
        className="underline underline-offset-2"
        onClick={() => dress({ underline: !look.underline })}
      >
        U
      </Tool>
      {rule}
      <Palette
        name={w.color}
        none={w.colorNone}
        custom={w.colorOther}
        current={look.color}
        mark={<span className="font-semibold text-body">A</span>}
        choose={(color) => dress({ color })}
      />
      <Palette
        name={w.fill}
        none={w.fillNone}
        custom={w.colorOther}
        current={look.fill}
        mark={<Icon name="fill" size={14} />}
        choose={(fill) => dress({ fill })}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={w.lines} title={w.lines} className={TOOL}>
            <LineIcon lines="around" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={toSheet}>
          {LINES.map((l) => (
            <DropdownMenuItem key={l} onSelect={() => line(l)}>
              <LineIcon lines={l} />
              {w.line[l]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {rule}
      {(["left", "center", "right"] as const).map((to) => (
        <Tool key={to} name={w.align[to]} pressed={look.across === to} onClick={() => dress({ across: look.across === to ? null : to })}>
          <Aligned to={to} />
        </Tool>
      ))}
      <Tool name={w.wrap} pressed={look.wraps} onClick={() => dress({ wraps: !look.wraps })}>
        <Icon name="wrap" size={15} />
      </Tool>
      {rule}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${w.format}: ${w.formats[named]}`}
            title={w.format}
            className={cn(TOOL, "min-w-[92px] grid-flow-col justify-between gap-1 border border-input pl-2")}
          >
            {w.formats[named]}
            <Icon name="down" size={12} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={toSheet}>
          {(Object.keys(FORMATS) as FormatName[]).map((f) => (
            <DropdownMenuItem key={f} onSelect={() => dress({ format: FORMATS[f] })}>
              <span className="min-w-[8.5rem]">{w.formats[f]}</span>
              <span className="text-ink-3 tabular-nums">{w.examples[f]}</span>
            </DropdownMenuItem>
          ))}
          {named === "custom" ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="font-mono font-normal text-note text-ink-3">{look.format}</DropdownMenuLabel>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tool name={w.percent} onClick={() => dress({ format: FORMATS.percent })}>
        %
      </Tool>
      <Tool name={w.fewer} className="tabular-nums" onClick={() => dress((l) => ({ format: decimals(l.format, false) }))}>
        <Figures after={1} />
      </Tool>
      <Tool name={w.more} className="tabular-nums" onClick={() => dress((l) => ({ format: decimals(l.format, true) }))}>
        <Figures after={2} />
      </Tool>
    </div>
  );
}
