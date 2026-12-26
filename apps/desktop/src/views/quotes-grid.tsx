import { LOST_REASONS, type LostReason, QUOTE_SOURCES, QUOTE_STAGES, type Quote, type QuoteSource, type QuoteStage } from "@omnie/finance";
import { type DesktopUi, fill, formatDateShort, type Lang } from "@omnie/localization";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { DoneBar } from "../components/done-bar.tsx";
import { Grid, type GridColumn } from "../components/grid.tsx";
import { type ChipTone, StateChip } from "../components/state-chip.tsx";
import { useDone } from "../components/use-done.ts";
import type { Sale } from "../lib/quotes.ts";
import { useResponsible } from "../lib/responsible.ts";
import { useUndoKey } from "../lib/undo-key.ts";
import { type SalesHand, StageMark } from "./quote-card.tsx";
import { personColumn } from "./responsible-columns.tsx";

// Tilbud on a computer (components/grid.tsx): every quote a row, its stage, its day to follow up, why it was lost and where it
// came from each changed where it stands, as it is in its own fields. Fortryd is the page's own.

const TONE: Readonly<Record<QuoteStage, ChipTone>> = { draft: "plain", sent: "good", won: "good", lost: "plain" };

export function QuotesGrid({
  t,
  lang,
  sales,
  hand,
  writes,
  tools,
  open,
  orgId,
  role,
}: {
  t: DesktopUi;
  lang: Lang;
  sales: readonly Sale[];
  hand: SalesHand;
  writes: boolean;
  tools?: ReactNode;
  open: (calculation: string) => void;
  /** Whose people sell; `orgId` is null in the demo. */
  orgId: string | null;
  role: string | null;
}) {
  const now = useRef(hand);
  now.current = hand;
  useUndoKey(hand.undo, hand.done?.before !== undefined);
  // Who has each is kept apart from the quote, with its own way back: one thing done last is said at a time.
  const who = useResponsible({ orgId, role }, t.responsible.title);
  const responsible = useRef(who);
  responsible.current = who;
  const own = useDone();
  const { say } = own;
  const forget = useRef(own.hand.dismiss);
  forget.current = own.hand.dismiss;
  useEffect(() => {
    if (hand.done) forget.current();
  }, [hand.done]);
  const columns = useMemo((): GridColumn<Sale>[] => {
    const q = t.quotes;
    const w = t.grid.quotes;
    const may = (s: Sale) => writes && !s.unread;
    const set = (s: Sale, quote: Quote, value: string): undefined => {
      now.current.change(s.head.id, quote, fill(t.grid.changed, { name: s.head.title, value }));
    };
    const lost = (s: Sale) => (s.quote.decided?.outcome === "lost" ? s.quote.decided : null);
    return [
      {
        key: "title",
        name: w.quote,
        kind: "text",
        width: 220,
        grow: true,
        opens: true,
        strong: true,
        value: (s) => s.head.title,
      },
      {
        key: "stage",
        name: w.stage,
        kind: "choice",
        width: 152,
        options: QUOTE_STAGES.map((key) => ({ key, name: q.stages[key] })),
        value: (s) => s.stage,
        cell: (s) => (
          <StateChip tone={s.due ? "warn" : TONE[s.stage]} className="-ml-1">
            <span className="flex items-center gap-1.5">
              <StageMark stage={s.stage} due={s.due} className="size-[13px]" />
              {s.due ? q.groups.due : q.stages[s.stage]}
            </span>
          </StateChip>
        ),
        about: (s) => (s.unread ? q.card.unread : s.toApprove ? q.card.toApprove : s.changed ? q.card.changed : null),
        // One approved is sold: its calculation is the way to anything else.
        edit: {
          may: (s) => may(s) && s.head.state !== "approved",
          save: (s, stage) => {
            if (stage !== null) now.current.move(s, stage as QuoteStage);
            return undefined;
          },
        },
      },
      {
        key: "price",
        name: w.price,
        kind: "amount",
        width: 124,
        strong: true,
        // Kroner alone are added up; another currency is shown as what it is.
        value: (s) => s.value,
        about: (s) => (s.price === null ? q.card.noPrice : s.price.currency === "DKK" ? null : `${s.price.amount} ${s.price.currency}`),
      },
      ...(who
        ? [
            personColumn<Sale>(
              t,
              who,
              sales,
              {
                key: "seller",
                value: (s) => who.quoteSeller(s.head.id),
                change: (s, person) => ({ of: "quote", calculation: s.head.id, person }),
                name: (s) => s.head.title,
              },
              () => ({
                who: responsible.current,
                say: (text, back) => {
                  now.current.dismiss();
                  say(text, back);
                },
              }),
            ),
          ]
        : []),
      { key: "customer", name: w.customer, kind: "text", width: 210, value: (s) => s.customer },
      {
        key: "followUp",
        name: w.followUp,
        kind: "date",
        width: 122,
        value: (s) => s.quote.followUp,
        tone: (s) => (s.due ? "warn" : null),
        edit: {
          may: (s) => may(s) && s.stage === "sent",
          empty: true,
          save: (s, day) => set(s, { ...s.quote, followUp: day }, `${w.followUp} ${day === null ? "–" : formatDateShort(lang, day)}`),
        },
      },
      { key: "sent", name: w.sent, kind: "date", width: 116, value: (s) => s.quote.sent?.on ?? null },
      { key: "decided", name: w.decided, kind: "date", width: 116, value: (s) => s.decidedOn },
      {
        key: "reason",
        name: w.reason,
        kind: "choice",
        width: 140,
        options: LOST_REASONS.map((key) => ({ key, name: q.reasons[key] })),
        value: (s) => lost(s)?.reason ?? null,
        edit: {
          may: (s) => may(s) && lost(s) !== null,
          empty: true,
          save: (s, reason) => {
            const decided = lost(s);
            if (decided === null) return undefined;
            return set(
              s,
              { ...s.quote, decided: { ...decided, reason: reason as LostReason | null } },
              reason === null ? "–" : q.reasons[reason as LostReason],
            );
          },
        },
      },
      {
        key: "source",
        name: w.source,
        kind: "choice",
        width: 140,
        options: QUOTE_SOURCES.map((key) => ({ key, name: q.sources[key] })),
        value: (s) => s.quote.source,
        edit: {
          may,
          empty: true,
          save: (s, source) =>
            set(s, { ...s.quote, source: source as QuoteSource | null }, source === null ? "–" : q.sources[source as QuoteSource]),
        },
      },
      { key: "number", name: w.number, kind: "text", width: 96, value: (s) => s.number },
    ];
  }, [t, lang, writes, sales, who, say]);
  return (
    <>
      <Grid
        t={t}
        lang={lang}
        place="quotes"
        label={t.quotes.title}
        columns={columns}
        rows={sales}
        rowKey={(s) => s.head.id}
        rowName={(s) => s.head.title}
        open={(s) => open(s.head.id)}
        plain={{ group: "stage" }}
        tools={tools}
      />
      <DoneBar t={t} hand={own.hand} />
    </>
  );
}
