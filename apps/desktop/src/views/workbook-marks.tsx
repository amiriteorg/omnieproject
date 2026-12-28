import type { DesktopUi } from "@omnie/localization";
import type { MarkName, Icon as SignOf } from "@omnie/workbook";
import { type ReactNode, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Icon } from "../icons.tsx";
import { cn } from "../lib/utils.ts";
import type { Markable } from "../lib/workbooks/marks.ts";

// "Fremhæv": figures marked so a person sees them before reading them, each choice drawn as what it does. And the signs
// Excel's own rules put beside a figure, drawn as Excel's are: by their shape as well as their colour.

const INKS = ["text-[#c8321c] dark:text-[#f0716a]", "text-[#c98a00] dark:text-[#e0ad4c]", "text-[#2c8a53] dark:text-[#5cc487]"] as const;

/** Where a figure lies among the others: a light, an arrow, a tick, a share filled. */
export function Sign({ sign, size = 12, className }: { sign: SignOf; size?: number; className?: string }) {
  const part = sign.of > 1 ? sign.nth / (sign.of - 1) : 0;
  const ink = INKS[part < 0.34 ? 0 : part > 0.66 ? 2 : 1];
  const { set } = sign;
  const grey = /Gray|Rating|Quarters/.test(set);
  let drawn: ReactNode;
  if (/Arrows/.test(set))
    drawn = <path d="M6 1.500 10.200 6H7.500v4.500h-3V6H1.800Z" fill="currentColor" transform={`rotate(${180 - part * 180} 6 6)`} />;
  else if (/Symbols|Signs/.test(set))
    drawn = (
      <path
        d={part < 0.34 ? "m3 3 6 6m0-6-6 6" : part > 0.66 ? "m2.500 6.500 2.500 2.500 4.500-6" : "M6 2.200v4.600M6 9.300v.1"}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.900"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  else if (/Rating/.test(set))
    drawn = Array.from({ length: sign.of - 1 }, (_, i) => {
      const wide = 11 / (sign.of - 1);
      const high = 3 + (8 * (i + 1)) / (sign.of - 1);
      return (
        <rect
          key={high}
          x={0.5 + i * wide}
          y={11.5 - high}
          width={wide - 0.8}
          height={high}
          fill="currentColor"
          opacity={i < sign.nth ? 1 : 0.25}
        />
      );
    });
  else if (/Quarters/.test(set)) {
    const [x, y] = [6 + 5 * Math.sin(part * 2 * Math.PI), 6 - 5 * Math.cos(part * 2 * Math.PI)];
    drawn = (
      <>
        <circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" />
        {part >= 1 ? (
          <circle cx="6" cy="6" r="5" fill="currentColor" />
        ) : part > 0 ? (
          <path d={`M6 6V1A5 5 0 ${part > 0.5 ? 1 : 0} 1 ${x} ${y}Z`} fill="currentColor" />
        ) : null}
      </>
    );
  } else if (/Flags/.test(set)) drawn = <path d="M3 1v10.500M3 1.500h6.500L7.500 4l2 2.500H3Z" fill="currentColor" stroke="currentColor" />;
  else drawn = <circle cx="6" cy="6" r="4.500" fill="currentColor" />;
  return (
    <svg
      viewBox="0 0 12 12"
      width={size}
      height={size}
      aria-hidden="true"
      data-sign={`${sign.nth}/${sign.of}`}
      className={cn("flex-none", grey ? "text-ink-2" : ink, className)}
    >
      {drawn}
    </svg>
  );
}

/** Three rows of a column with the mark on them. */
function Preview({ mark }: { mark: MarkName }) {
  const box = "h-[34px] w-11 flex-none rounded-[4px] border border-line-strong bg-surface p-[3px] grid gap-[2px]";
  const parts = [1, 0.35, 0.7];
  const row = (i: number, children: ReactNode, className?: string) => (
    <span key={i} className={cn("relative flex items-center rounded-[1px]", className)}>
      {children}
    </span>
  );
  const figure = (wide: number, className = "bg-ink-3") => (
    <i className={cn("ml-auto h-[2px] rounded-full", className)} style={{ width: wide }} />
  );
  const lights = mark === "high-good" ? [2, 0, 1] : [0, 2, 1];
  return (
    <span aria-hidden="true" className={box}>
      {parts.map((p, i) => {
        if (mark === "bars")
          return row(i, <i className="h-full rounded-[1px] bg-[#a9c1f2] dark:bg-[#3c559a]" style={{ width: `${p * 100}%` }} />);
        if (mark === "shades") return row(i, figure(14), ["bg-[#8fb0ee] dark:bg-[#3c559a]", "", "bg-[#cddcf8] dark:bg-[#2b3757]"][i]);
        if (mark === "high-good" || mark === "low-good")
          return row(
            i,
            <>
              <i className={cn("size-[7px] rounded-full bg-current", INKS[lights[i] ?? 0])} />
              {figure(14)}
            </>,
          );
        if (mark === "below-zero") return row(i, figure(i === 1 ? 20 : 14, i === 1 ? "bg-bad" : undefined));
        const on = mark === "largest" ? i === 0 : mark === "smallest" ? i === 1 : i !== 1;
        const wash = {
          largest: "bg-[#fce8bd] dark:bg-[#5a4616]",
          smallest: "bg-[#d9e4f7] dark:bg-[#2b3757]",
          same: "bg-[#fbdcd5] dark:bg-[#5e2a22]",
        }[mark];
        return row(i, figure(mark === "same" ? (on ? 18 : 12) : 10 + p * 12, on ? "bg-ink" : undefined), on ? wash : undefined);
      })}
    </span>
  );
}

const GROUPS: readonly (readonly MarkName[])[] = [
  ["bars", "shades", "high-good", "low-good"],
  ["largest", "smallest", "below-zero", "same"],
];

export function MarkButton({
  t,
  className,
  find,
  mark,
  done,
}: {
  t: DesktopUi;
  className: string;
  /** What there is to mark, asked as the menu opens. */
  find: () => Markable | null;
  mark: (what: Markable, mark: MarkName | null) => void;
  done: (e: Event) => void;
}) {
  const w = t.workbooks.mark;
  const [what, setWhat] = useState<Markable | null>(null);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        // Asked as it is opened: what is being typed is kept first, so the figures are the ones in sight.
        if (open) setWhat(find());
      }}
    >
      <DropdownMenuTrigger asChild>
        <button type="button" title={w.hint} className={cn(className, "px-2")}>
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="currentColor">
              <rect x="2" y="2.500" width="12" height="3" rx="1" />
              <rect x="2" y="6.500" width="5" height="3" rx="1" opacity=".55" />
              <rect x="2" y="10.500" width="8.500" height="3" rx="1" opacity=".75" />
            </svg>
            {w.title}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64" onCloseAutoFocus={done}>
        <Choices t={t} what={what} mark={mark} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Choices({ t, what, mark }: { t: DesktopUi; what: Markable | null; mark: (what: Markable, mark: MarkName | null) => void }) {
  const w = t.workbooks.mark;
  if (!what) return <p className="m-0 px-2 py-1.5 text-body text-ink-3">{w.none}</p>;
  return (
    <>
      {GROUPS.map((names, i) => (
        <div key={names[0]}>
          {i > 0 ? <DropdownMenuSeparator /> : null}
          {names.map((m) => (
            <DropdownMenuItem key={m} disabled={!what.figures && m !== "same"} onSelect={() => mark(what, m)}>
              <Preview mark={m} />
              <span className="flex-1">{w.marks[m]}</span>
              {what.has.includes(m) ? (
                <>
                  <Icon name="check" size={15} />
                  <span className="sr-only">{w.on}</span>
                </>
              ) : null}
            </DropdownMenuItem>
          ))}
        </div>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => mark(what, null)}>
        <Icon name="close" />
        {w.clear}
      </DropdownMenuItem>
    </>
  );
}
