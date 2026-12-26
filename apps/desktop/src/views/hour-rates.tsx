import { type HourRates, readRates } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatMoney, type Lang } from "@omnie/localization";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { FIELD, FIELD_LABEL, LINK } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton, Reading } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { amountForInput } from "../lib/adjust.ts";
import { newRates, parseRate, type RateRow, rateRows, withoutRate, withoutRates, withRate } from "../lib/hour-rates.ts";
import type { Fitter, RecordHead, Records, RecordsFailure } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./calculation-editor.tsx";

// Timesatser (module 7), on Timer for management and finance: what an hour of each person's costs, from a day. Everyone
// who registers hours is listed by name with their rate now and any set ahead; one with none is said above the list,
// with the way to set it, as their hours are left out of every project's cost until then. A change is one entry from its
// day, saved at once, with Fortryd. The rates never leave these two roles: a project's cost is worked out on the portal.

type Read =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  | { readonly state: "ready"; readonly head: RecordHead | null; readonly rates: HourRates | null; readonly fitters: readonly Fitter[] };

/** A sentence ending on an abbreviated date: its full stop is the abbreviation's, not a second one. */
const sentence = (text: string) => text.replace(/\.\.$/, ".");

async function readAll(records: Records): Promise<Read> {
  const [list, fitters] = await Promise.all([records.list("rates"), records.fitters()]);
  if (!list.ok) return { state: "failed", failure: list.failure };
  const head = list.value.records[0] ?? null;
  let rates: HourRates | null = null;
  if (head) {
    const got = await records.get("rates", head.id);
    if (!got.ok) return { state: "failed", failure: got.failure };
    const read = readRates(got.value.body);
    if (!read.ok) return { state: "failed", failure: { code: "bad-record", problems: read.problems } };
    rates = read.rates;
  }
  return { state: "ready", head, rates, fitters: fitters.ok ? fitters.value : [] };
}

export function HourRatesPanel({
  t,
  lang,
  records,
  today,
  quiet = false,
}: {
  t: DesktopUi;
  lang: Lang;
  records: Records;
  today: string;
  /** Under the tiles: only who has no rate is said, and the rest are a press away. A rate is set once a year. */
  quiet?: boolean;
}) {
  const r = t.hourRates;
  const id = useId();
  const [read, setRead] = useState<Read>({ state: "loading" });
  const [before, setBefore] = useState<HourRates | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Null until the person chooses: under the tiles a few, as a sheet or a list all of them, also when that is changed here.
  const [chosen, setAll] = useState<boolean | null>(null);
  const all = quiet ? (chosen ?? false) : true;

  const reread = useCallback(async () => setRead(await readAll(records)), [records]);
  useEffect(() => {
    void reread();
  }, [reread]);

  const ready = read.state === "ready" ? read : null;
  const rows = ready ? rateRows(ready.rates, ready.fitters, today) : [];
  const listed = all ? rows : rows.filter((row) => row.user === editing);
  const missing = ready ? withoutRates(rows, ready.fitters) : [];
  const currency = ready?.rates?.currency ?? "DKK";
  const money = (amount: string) => formatMoney(lang, amount, currency);

  /** Saves `next` as the rates, saying `text` once saved; Fortryd then takes them back to what they were. */
  const save = async (next: HourRates, text: string, undoing = false): Promise<boolean> => {
    if (!ready || busy) return false;
    setBusy(true);
    const draft = { title: r.recordTitle, project: null, body: next, note: null };
    const got = ready.head ? await records.save("rates", ready.head.id, ready.head.version, draft) : await records.create("rates", draft);
    setBusy(false);
    if (!got.ok) {
      setSaid({ text: got.failure.code === "conflict" ? r.conflict : failureText(t, got.failure, "rates"), bad: true });
      if (got.failure.code === "conflict") void reread();
      return false;
    }
    setBefore(undoing ? null : (ready.rates ?? newRates()));
    setRead({ ...ready, head: got.value.record, rates: next });
    setSaid({ text });
    return true;
  };

  return (
    <Panel aria-labelledby={id} className="hour-rates">
      <PanelHead
        id={id}
        title={r.title}
        info={r.intro}
        actions={
          quiet && rows.length > 0 ? (
            <QuietButton className="rates-all" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? r.showFew : fill(r.showAll, { count: rows.length })}
            </QuietButton>
          ) : null
        }
      />
      {read.state === "loading" ? (
        <Reading className="px-5 pt-3 pb-4">{r.reading}</Reading>
      ) : read.state === "failed" ? (
        <p className="banner critical m-0 mx-5 mt-3 mb-4" role="alert">
          {failureText(t, read.failure, "rates")}{" "}
          <button type="button" className={LINK} onClick={() => void reread()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : rows.length === 0 ? (
        <p className="m-0 px-5 pt-3 pb-4 text-body text-ink-3">{t.fitters.noFitters}</p>
      ) : (
        <>
          {missing.length > 0 && missing[0] ? (
            <p className="banner warning m-0 mx-5 mt-3" role="note">
              {missing.length === 1
                ? fill(r.missingOne, { name: missing[0].name })
                : fill(r.missing, { names: missing.map((m) => m.name).join(", ") })}{" "}
              {editing === null ? (
                <button type="button" className={LINK} onClick={() => setEditing(missing[0]?.user ?? null)}>
                  {fill(r.missingGo, { name: missing[0].name })}
                </button>
              ) : null}
            </p>
          ) : null}
          <ul className="m-0 mt-3 grid list-none gap-0 p-0 empty:hidden" aria-label={r.caption}>
            {listed.map((row) => (
              <RateLine
                key={row.user}
                t={t}
                lang={lang}
                row={row}
                today={today}
                money={money}
                busy={busy}
                editing={editing === row.user}
                edit={() => {
                  setEditing(row.user);
                  setSaid(null);
                }}
                close={() => setEditing(null)}
                set={async (rate, from) => {
                  const done = await save(
                    withRate(ready?.rates ?? newRates(), { user: row.user, name: row.name }, rate, from),
                    sentence(fill(r.saved, { name: row.name, amount: money(rate), date: formatDate(lang, from) })),
                  );
                  if (done) setEditing(null);
                }}
                removeNext={() =>
                  row.next &&
                  ready?.rates &&
                  void save(
                    withoutRate(ready.rates, row.user, row.next.from),
                    sentence(fill(r.removed, { name: row.name, date: formatDate(lang, row.next.from) })),
                  )
                }
              />
            ))}
          </ul>
          {said ? (
            <p
              className={cn(
                "m-0 flex flex-wrap items-center gap-x-3 border-border border-t px-5 py-3 text-body",
                said.bad ? "text-bad" : "text-ink-2",
              )}
              role={said.bad ? "alert" : "status"}
            >
              {said.text}
              {before && !said.bad ? (
                <button
                  type="button"
                  className={LINK}
                  disabled={busy}
                  onClick={() => {
                    const back = before;
                    setBefore(null);
                    void save(back, r.undone, true);
                  }}
                >
                  {r.undo}
                </button>
              ) : null}
            </p>
          ) : (
            <div className="pb-2" />
          )}
        </>
      )}
    </Panel>
  );
}

/** A person's rate: now and from when, the next set ahead, and the way to change it, which opens in the line. */
function RateLine({
  t,
  lang,
  row,
  today,
  money,
  busy,
  editing,
  edit,
  close,
  set,
  removeNext,
}: {
  t: DesktopUi;
  lang: Lang;
  row: RateRow;
  today: string;
  money: (amount: string) => string;
  busy: boolean;
  editing: boolean;
  edit: () => void;
  close: () => void;
  set: (rate: string, from: string) => Promise<void>;
  removeNext: () => void;
}) {
  const r = t.hourRates;
  const opener = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(editing);
  // Back to the line's button once its form closes, so the keyboard stays where it was.
  useEffect(() => {
    if (wasEditing.current && !editing) opener.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-border border-t px-5 py-2.5">
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium text-body text-ink">{row.name}</span>
        <span className="text-note text-ink-3 tabular-nums">
          {row.now ? (
            fill(t.fitters.from, { date: formatDate(lang, row.now.from) })
          ) : (
            <span className="font-medium text-warn">{r.none}</span>
          )}
          {row.next ? (
            <>
              {" · "}
              {r.columns.next}: {fill(r.nextText, { amount: money(row.next.rate), date: formatDate(lang, row.next.from) })}{" "}
              <button
                type="button"
                className={LINK}
                disabled={busy}
                aria-label={fill(r.removeNextLabel, { date: formatDate(lang, row.next.from), name: row.name })}
                onClick={removeNext}
              >
                {r.removeNext}
              </button>
            </>
          ) : null}
        </span>
      </span>
      {row.now ? <span className="font-medium text-body tabular-nums">{money(row.now.rate)}</span> : null}
      {editing ? null : (
        <QuietButton
          ref={opener}
          aria-label={fill(row.now ? r.changeLabel : r.setLabel, { name: row.name })}
          disabled={busy}
          onClick={edit}
        >
          {row.now ? r.change : r.set}
        </QuietButton>
      )}
      {editing ? (
        <RateForm t={t} lang={lang} name={row.name} start={row.now?.rate ?? null} today={today} busy={busy} set={set} close={close} />
      ) : null}
    </li>
  );
}

/** A rate from a day, typed in the language's own way; Enter saves, Escape leaves it as it was. */
function RateForm({
  t,
  lang,
  name,
  start,
  today,
  busy,
  set,
  close,
}: {
  t: DesktopUi;
  lang: Lang;
  name: string;
  start: string | null;
  today: string;
  busy: boolean;
  set: (rate: string, from: string) => Promise<void>;
  close: () => void;
}) {
  const r = t.hourRates;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(start === null ? "" : amountForInput(start, lang));
  const [from, setFrom] = useState(today);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const read = parseRate(text, lang);
    if (!read.ok) {
      setProblem(r.problems[read.problem]);
      input.current?.focus();
      return;
    }
    if (!from) return;
    void set(read.rate, from);
  };
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  return (
    <form
      onSubmit={submit}
      onKeyDown={onEscape}
      className="rate-form grid basis-full gap-2.5 pt-1.5 pb-1"
      aria-label={fill(r.changeLabel, { name })}
    >
      <div className="flex flex-wrap items-start gap-3">
        <label className="grid w-[11rem] gap-1" htmlFor={`${id}-rate`}>
          <span className={FIELD_LABEL}>{r.rate}</span>
          <input
            ref={input}
            id={`${id}-rate`}
            className={cn(FIELD, "text-right tabular-nums")}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            aria-invalid={problem !== null}
            aria-describedby={problem ? `${id}-hint ${id}-problem` : `${id}-hint`}
          />
          <span id={`${id}-hint`} className="text-note text-ink-3">
            {r.rateHint}
          </span>
        </label>
        <label className="grid w-[11rem] gap-1" htmlFor={`${id}-from`}>
          <span className={FIELD_LABEL}>{r.from}</span>
          <input
            id={`${id}-from`}
            type="date"
            className={FIELD}
            value={from}
            required
            onChange={(e) => setFrom(e.target.value)}
            aria-describedby={`${id}-from-hint`}
          />
        </label>
        <p id={`${id}-from-hint`} className="m-0 min-w-[12rem] flex-1 self-center text-note text-ink-3">
          {r.fromHint}
        </p>
      </div>
      {problem ? (
        <p id={`${id}-problem`} className="banner critical m-0" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {r.save}
        </Button>
        <QuietButton onClick={close}>{r.cancel}</QuietButton>
      </div>
    </form>
  );
}
