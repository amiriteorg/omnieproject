import { type Dec, type PaymentMilestone, parseDecimal } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatPercent, type Lang } from "@omnie/localization";
import { type ReactNode, useMemo } from "react";
import { AddChips, CountTile, LEAD, RingTile, ringsOf } from "../components/record-tiles.tsx";
import { StateChip } from "../components/state-chip.tsx";
import { Ring } from "../components/tile.tsx";
import { Icon } from "../icons.tsx";
import { headlineAmount, headlineMoney } from "../lib/finances.ts";
import { overdueOn } from "../lib/payment-plan-record.ts";
import { rateState } from "../lib/plan-rates.ts";
import { overdueSum } from "../lib/plans-say.ts";
import { projectColours } from "../lib/project-colours.ts";
import { perProject } from "../lib/tile-sums.ts";
import { cn } from "../lib/utils.ts";
import { PlanBeside } from "./rate-track.tsx";

// Betalingsplaner as tiles (the owner's "Go" of 2026-12-23): what should have been invoiced by now, in ink; what is left, with
// how much is invoiced as a ring; and each project's plan as a ring in its colour. The instalments over the months stand
// under them, and the list with every figure is one press away.

export interface PlanTile {
  readonly key: string;
  readonly project: string | null;
  readonly name: string;
  readonly currency: string;
  readonly planned: Dec;
  readonly invoiced: Dec;
  readonly toInvoice: Dec;
  readonly next: PaymentMilestone | null;
  readonly milestones: readonly PaymentMilestone[];
  /** Something in it is to be looked at: said in words. */
  readonly look: string | null;
  readonly open: () => void;
}

const NOTHING = parseDecimal("0");
const share = (part: Dec, whole: Dec): number | null => (whole.gt(0) ? Number(part.div(whole).times(100).toFixed(1)) : null);

export function PaymentPlansTiles({
  t,
  lang,
  plans,
  without,
  numbers,
  currency,
  today,
  children,
}: {
  t: DesktopUi;
  lang: Lang;
  plans: readonly PlanTile[];
  /** Projects sold without a plan, each made into one in a press; `title`, the calculation it is made from. */
  without: readonly { readonly key: string; readonly name: string; readonly title: string; readonly make: () => void }[];
  /** Every project's number, for its colour. */
  numbers: readonly string[];
  /** The currency added up; plans in another are rings of their own and in no sum. */
  currency: string;
  today: string;
  /** The instalments over the months. */
  children: ReactNode;
}) {
  const p = t.paymentPlans;
  const colours = useMemo(() => projectColours(numbers), [numbers]);
  const counted = plans.filter((r) => r.currency === currency);
  const sum = (of: (r: PlanTile) => Dec) => counted.reduce<Dec>((a, r) => a.plus(of(r)), NOTHING);
  const [left, planned, invoiced, overdue] = [
    sum((r) => r.toInvoice),
    sum((r) => r.planned),
    sum((r) => r.invoiced),
    sum((r) => overdueSum(r.milestones, today)),
  ];
  const late = plans.filter((r) => overdueOn(r.next, today));
  // With nothing overdue, the next one dated is what comes.
  const dated = plans.filter((r) => r.next?.due != null).sort((a, b) => (a.next?.due ?? "").localeCompare(b.next?.due ?? ""));
  const soon = late[0] ?? dated[0];
  const large = (d: Dec) => (currency === "DKK" ? headlineMoney(lang, d) : `${headlineAmount(lang, d, d)} ${currency}`);
  const done = share(invoiced, planned);
  return (
    <>
      <div className={cn("tiles plans-lead", LEAD)}>
        {soon ? (
          <CountTile
            // What to do, as I dag says it: "Forfalden" alone read as a customer who hasn't paid.
            name={late.length > 0 ? t.today.invoice.title : p.tiles.soon}
            icon={late.length > 0 ? "attention" : "paymentPlan"}
            tone={late.length > 0 ? "bad" : "out"}
            dark={late.length > 0}
            go={soon.open}
            marks={late.length > 0 ? [] : [colours.get(soon.project ?? "")]}
            parts={
              late.length === 0
                ? undefined
                : perProject(
                    late
                      .filter((r) => r.currency === currency)
                      .map((r) => [r.project ?? "", Number(overdueSum(r.milestones, today))] as const),
                  ).map(([n, size]) => ({ colour: colours.get(n), size, name: late.find((r) => r.project === n)?.name }))
            }
            // One plan late: the plan itself, with the late one in it.
            beside={
              late.length === 1 && soon.next?.due ? (
                <PlanBeside
                  of={soon.next.id}
                  says={formatDate(lang, soon.next.due).replace(/\s?\d{4}$/, "")}
                  parts={soon.milestones.map((m) => ({ key: m.id, amount: m.amount, state: rateState(m, today) }))}
                />
              ) : undefined
            }
            className="plans-late col-span-2"
          >
            {late.length > 0 ? large(overdue) : formatDate(lang, soon.next?.due ?? "").replace(/\s?\d{4}$/, "")}
          </CountTile>
        ) : null}
        <CountTile
          name={p.columns.toInvoice}
          icon="paymentPlan"
          className={cn("plans-left every", soon ? "col-span-2" : "col-span-2 @min-[860px]/work:col-span-4")}
          beside={
            done === null ? undefined : (
              <Ring
                percent={done}
                stroke={13}
                className="[--tint:var(--series-invoiced)] absolute! inset-y-0 right-4 my-auto w-[76px] min-[900px]:right-5"
              />
            )
          }
        >
          {large(left)}
          {/* What the ring beside it is of, in words: "73 %" on its own beside what is left read as what is left. */}
          {done === null ? null : (
            <span className="mt-1.5 block font-medium text-body text-ink-2 tracking-normal">
              <span className="@max-[560px]/work:sr-only">{fill(p.tiles.share, { percent: formatPercent(lang, String(done), 0) })}</span>
              <span aria-hidden="true" className="@min-[560px]/work:hidden">
                {formatPercent(lang, String(done), 0)} {p.tiles.of}
              </span>
            </span>
          )}
          {/* Of how many: the projects without a plan have more to invoice than this. */}
          {without.length === 0 ? null : (
            <span className="plans-counted mt-0.5 block font-normal text-note text-ink-3 tracking-normal">
              {counted.length === 1 ? p.countOne : fill(p.count, { count: counted.length })}
            </span>
          )}
        </CountTile>
      </div>
      <ul className={cn("tiles plans-rings", ringsOf(plans.length))}>
        {plans.map((r) => {
          const part = share(r.invoiced, r.planned);
          const percent = part === null ? null : formatPercent(lang, String(part), 0);
          const behind = overdueOn(r.next, today);
          const plain = (d: Dec) => (r.currency === "DKK" ? headlineAmount(lang, d, d) : `${headlineAmount(lang, d, d)} ${r.currency}`);
          return (
            <RingTile
              key={r.key}
              name={r.name}
              colour={colours.get(r.project ?? "")}
              percent={part}
              centre={percent ?? "–"}
              of={p.tiles.of}
              said={percent === null ? undefined : fill(p.tiles.share, { percent })}
              tone={behind ? "bad" : "plain"}
              go={r.open}
              line={
                <>
                  {behind || r.look ? (
                    <span title={behind ? p.rates.overdue : (r.look ?? undefined)} className="flex">
                      <Icon name="attention" size={14} className={behind ? "text-bad" : "text-warn"} />
                      <span className="sr-only">{[behind ? p.rates.overdue : null, r.look].filter(Boolean).join(", ")}</span>
                    </span>
                  ) : null}
                  {r.toInvoice.isZero() ? (
                    <StateChip wrap tone="good" icon="check">
                      <span className="@max-[560px]/work:sr-only">{p.nextNone}</span>
                    </StateChip>
                  ) : (
                    <span className={cn(behind && "font-semibold text-bad")}>
                      {/* Overdue, how much of it is: in red, all that is left read as if all of it were. */}
                      {behind
                        ? fill(p.tiles.late, { amount: plain(overdueSum(r.milestones, today)) })
                        : fill(p.tiles.left, { amount: plain(r.toInvoice) })}
                    </span>
                  )}
                </>
              }
            />
          );
        })}
      </ul>
      <AddChips
        chips={without.map((s) => ({ key: s.key, name: s.name, said: fill(p.waiting.makeLabel, { title: s.title }), make: s.make }))}
      />
      {children}
    </>
  );
}
