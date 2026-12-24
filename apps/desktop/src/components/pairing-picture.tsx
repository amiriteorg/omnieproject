import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";
import { tint } from "./tile.tsx";

// Datakilder's picture (the audit of 2026-12-24: it was three sentences): e-conomic and the Budgetarks as two fields that lie
// over each other. A project both know is where they meet; one only the one knows stands outside, where it is missed. The
// sentences are still told to a screen reader (views/sources.tsx).

export interface Known {
  readonly key: string;
  readonly number: string;
  readonly name: string;
  readonly colour: number | undefined;
  /** Opens its page; null where it has none. */
  readonly open: (() => void) | null;
}

/** Past this many, a project is its number alone. */
const NAMED = 16;

const PILL =
  "pairing-project inline-flex min-h-[32px] max-w-full items-center gap-1.5 rounded-full bg-card px-3 text-body text-ink pointer-coarse:min-h-[44px]";

function Part({ name, all, named, className }: { name: string; all: readonly Known[]; named: boolean; className: string }) {
  const inside = (p: Known): ReactNode => (
    <>
      <span className="size-[9px] shrink-0 rounded-full bg-[var(--tint,var(--rim))]" style={tint(p.colour)} />
      <span className="font-semibold tabular-nums">{p.number}</span>
      {named ? <span className="hidden truncate text-ink-2 @min-[900px]/work:inline">{p.name}</span> : null}
    </>
  );
  return (
    <div className={cn("relative grid content-start gap-3 p-4 min-[900px]:p-5", className)}>
      <p className="m-0 flex items-baseline gap-2 text-ink">
        <span className="font-bold text-[28px] leading-none tracking-[-0.03em] tabular-nums">{all.length}</span>
        <span className="font-medium text-body">{name}</span>
      </p>
      {all.length > 0 ? (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {all.map((p) => (
            <li key={p.key} className="flex min-w-0 max-w-full">
              {p.open ? (
                <button
                  type="button"
                  title={p.name}
                  aria-label={`${p.number} ${p.name}`}
                  onClick={p.open}
                  className={cn(PILL, "cursor-pointer border-0 hover:bg-hover")}
                >
                  {inside(p)}
                </button>
              ) : (
                <span title={p.name} className={PILL}>
                  {inside(p)}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function PairingPicture({
  words,
  economic,
  both,
  sheet,
}: {
  words: { readonly economic: string; readonly both: string; readonly sheet: string };
  economic: readonly Known[];
  both: readonly Known[];
  sheet: readonly Known[];
}) {
  const named = economic.length + both.length + sheet.length <= NAMED;
  // The two fields, then what is in each part of them. Beside each other where there is room, over each other on a phone.
  const field = "rounded-[24px] border-[1.5px]";
  return (
    <div className="pairing-picture grid @min-[700px]/work:grid-cols-[minmax(190px,1fr)_minmax(0,2.4fr)_minmax(190px,1fr)]">
      <span
        aria-hidden="true"
        className={cn(
          field,
          "col-start-1 row-start-1 row-end-3 border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] @min-[700px]/work:col-end-3 @min-[700px]/work:row-end-2",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          field,
          "col-start-1 row-start-2 row-end-4 border-gain bg-[var(--gain-soft)] @min-[700px]/work:col-start-2 @min-[700px]/work:col-end-4 @min-[700px]/work:row-start-1 @min-[700px]/work:row-end-2",
        )}
      />
      <Part name={words.economic} all={economic} named={named} className="col-start-1 row-start-1" />
      <Part
        name={words.both}
        all={both}
        named={named}
        className="col-start-1 row-start-2 @min-[700px]/work:col-start-2 @min-[700px]/work:row-start-1"
      />
      <Part
        name={words.sheet}
        all={sheet}
        named={named}
        className="col-start-1 row-start-3 @min-[700px]/work:col-start-3 @min-[700px]/work:row-start-1"
      />
    </div>
  );
}
