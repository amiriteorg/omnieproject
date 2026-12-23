import { Icon, type IconName } from "@/icons.tsx";
import { cn } from "@/lib/utils.ts";
import { Tile } from "./tile.tsx";

/** One thing to set up: done, still to do (`go`), or someone else's to do (neither). */
export interface Step {
  readonly key: string;
  readonly icon: IconName;
  readonly name: string;
  readonly hint: string;
  readonly done?: boolean;
  /** What its tile says it opens, where that isn't its name. */
  readonly action?: string;
  readonly go: (() => void) | null;
}

/** What is to be set up, a tile each: the next one on ink, what is done with a green tick. */
export function StepTiles({ steps, doneWord }: { steps: readonly Step[]; doneWord?: string }) {
  const next = steps.find((s) => !s.done && s.go)?.key;
  return (
    <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-2.5 p-0 @min-[860px]/work:gap-4">
      {steps.map((step) => {
        const dark = step.key === next;
        return (
          <li key={step.key} className={cn("step grid min-w-0", step.done && "done")}>
            <Tile
              name={
                <>
                  {step.done && doneWord ? <span className="sr-only">{doneWord}: </span> : null}
                  <span className={cn("font-semibold text-[16px]", !dark && "text-ink")}>{step.name}</span>
                </>
              }
              icon={step.done ? "check" : step.icon}
              tone={step.done ? "good" : dark ? "out" : "plain"}
              dark={dark}
              go={step.done ? undefined : (step.go ?? undefined)}
              className="min-h-[100px] w-full gap-3 min-[900px]:min-h-[132px]"
            >
              <span className="mt-auto flex min-w-0 items-end justify-between gap-3">
                <span className={cn("grid min-w-0 gap-1 text-body [overflow-wrap:anywhere]", dark ? "opacity-80" : "text-ink-3")}>
                  <span>{step.hint}</span>
                  {step.action ? <span className={cn("font-medium", !dark && "text-ink")}>{step.action}</span> : null}
                </span>
                {!step.done && step.go ? <Icon name="forward" size={18} className="shrink-0" /> : null}
              </span>
            </Tile>
          </li>
        );
      })}
    </ol>
  );
}
