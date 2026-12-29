import { type Calculation, type CalculationFigures, OFFER_LIMITS, type OfferText } from "@omnie/finance";
import { type DesktopUi, fill, formatAmount, formatPercent, type Lang } from "@omnie/localization";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { FIELD_LABEL, H3, LINK } from "../components/page.tsx";
import { Panel, PanelHead, QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { CALCULATION_TEXT, calculate, updateGroup } from "../lib/calculation.ts";
import { CustomerField } from "../lib/customer.ts";
import { api, errorCode } from "../lib/ipc.ts";
import {
  freeName,
  type OfferFlaw,
  type OfferSource,
  offerDocument,
  offerFlaws,
  offerOf,
  RECIPIENT_LIMITS,
  recipientLines,
  recipientText,
  today,
} from "../lib/offer-document.ts";
import { companyOf, useOrgSettings } from "../lib/org-settings.ts";
import type { Records, RecordsFailure } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { NumberField, TextArea, TextField } from "./calculation-fields.tsx";

// Tilbud on a calculation's page (module 2): the offer's words, who it is to, what to look at before it is sent, and one
// press for the PDF (lib/offer-document.ts, written by Rust). Saved changes make a numbered offer: with changes not
// saved, the press saves first, so what is sent is what is kept; a draft without a number is there for a look first.
//
// Who it is to is a customer's name and address: kept beside the calculation, never in it, so it can be blanked for good
// (ADR-0010 amendment 2). It keeps itself as it is typed (lib/customer.ts).

/** A calculation as saved: what an offer made after saving is made from. */
export interface SavedOffer {
  readonly saved: { readonly id: string; readonly version: number };
  readonly calculation: Calculation;
  readonly title: string;
}

type Status = { readonly text: string; readonly alert: boolean } | null;

/** An amount in a sentence, to the krone where it is whole and to the øre where it isn't. */
const kroner = (lang: Lang, a: string): string => formatAmount(lang, a, /\.\d*[1-9]/.test(a) ? 2 : 0).replace(/^-/, "\u2212");

export function OfferPanel({
  t,
  lang,
  calc,
  title,
  figures,
  editable,
  change,
  shown,
  sender,
  customer,
  failure,
  saveFirst,
}: {
  t: DesktopUi;
  lang: Lang;
  calc: Calculation;
  /** The calculation's own title: the offer's where the offer has none. */
  title: string;
  figures: CalculationFigures;
  editable: boolean;
  change: (fn: (c: Calculation) => Calculation, key?: string | null) => void;
  /** The saved version the page shows unchanged, or null: then an offer made now is a draft. */
  shown: { readonly id: string; readonly version: number } | null;
  /** The organization's name: who the offer is from. */
  sender: string;
  /** Where the recipient is kept: the calculation as opened, its record once it has one, and what this person may do. */
  customer: {
    readonly records: Records;
    readonly place: string;
    readonly id: string | null;
    readonly writes: boolean;
    readonly erases: boolean;
    /** Indstillinger, where what the organization is on its paper is written; null for who may not write it. */
    readonly toCompany: (() => void) | null;
  };
  /** Why the store didn't do what was asked, in words. */
  failure: (f: RecordsFailure) => string;
  /** Saves the changes, answering with what was saved, or why it wasn't; null where there is nothing to save, or it
   * can't be. */
  saveFirst: (() => Promise<SavedOffer | { readonly failed: string }>) | null;
}) {
  const o = t.calculation.offer;
  const p = o.panel;
  const offer = offerOf(o, calc);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one for the calculation as it was opened.
  const kept = useMemo(() => new CustomerField(customer.records, customer.writes, customer.place, draw), []);
  const { text: to, status: keeping, theirs, byName } = kept.state;
  useEffect(() => {
    if (customer.id !== null) void kept.on(customer.id);
  }, [kept, customer.id]);
  useEffect(() => {
    const now = () => void kept.keep();
    window.addEventListener("pagehide", now);
    return () => {
      window.removeEventListener("pagehide", now);
      now();
    };
  }, [kept]);
  /** The number the calculation's offers have, once one is made. */
  const [number, setNumber] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    if (customer.id !== null)
      void customer.records.offerNumber(customer.id).then((got) => {
        if (here && got.ok) setNumber(got.value);
      });
    return () => {
      here = false;
    };
  }, [customer.records, customer.id]);
  const company = companyOf(useOrgSettings(customer.records));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const toField = useRef<HTMLTextAreaElement>(null);
  const toNote = useId();

  const words = (patch: Partial<OfferText>, key: string) =>
    change((x) => {
      const now = offerOf(o, x);
      const next = { ...now, ...patch };
      const same = Object.entries(patch).every(([k, v]) => now[k as keyof OfferText] === v);
      return same && x.offer ? x : { ...x, offer: next };
    }, `offer:${key}`);

  const source = (calculation: Calculation, saved: OfferSource["saved"], ownTitle: string, given = number): OfferSource => ({
    title: ownTitle,
    calculation,
    figures: calculation === calc ? figures : calculate(calculation),
    sender,
    company,
    to: recipientLines(to),
    saved,
    number: given,
    today: today(),
  });
  const flaws = offerFlaws(o, source(calc, shown, title));
  const stopped = flaws.some((f) => f.level === "stop");
  const checks = flaws.filter((f) => f.level !== "stop" && f.code !== "draft");

  const make = async (from: { calculation: Calculation; saved: OfferSource["saved"]; title: string }) => {
    // A numbered offer has its number before it is made: given by the store, the same however often it is made. Someone who
    // may only read gets the one it has.
    let given = number;
    if (from.saved && given === null) {
      const { records, writes } = customer;
      const got = await (writes ? records.giveOfferNumber(from.saved.id) : records.offerNumber(from.saved.id));
      if (!got.ok) {
        setStatus({ text: failure(got.failure), alert: true });
        return;
      }
      given = got.value;
      setNumber(given);
    }
    const made = offerDocument(o, lang, source(from.calculation, from.saved, from.title, given));
    if (!made.ok) {
      setStatus({ text: p.flaws[made.reason], alert: true });
      return;
    }
    try {
      const saved = await api.saveDocument(made.name, made.document);
      if (typeof saved === "string") setStatus({ text: fill(t.export.saved, { name: saved }), alert: false });
      else if (saved) setStatus({ text: fill(t.export.downloaded, { name: saved.downloaded }), alert: false });
      else setStatus(null);
    } catch (error) {
      const code = errorCode(error);
      setStatus({ text: code === "export-too-large" ? p.tooLong : errorText(t, code), alert: true });
    }
  };
  const press = async (draft: boolean) => {
    if (busy || stopped) return;
    setBusy(true);
    setStatus({ text: p.making, alert: false });
    try {
      if (saveFirst && !draft) {
        const done = await saveFirst();
        if ("failed" in done) {
          setStatus({ text: done.failed, alert: true });
          return;
        }
        await make(done);
      } else {
        await make({ calculation: calc, saved: draft ? null : shown, title });
      }
    } finally {
      setBusy(false);
    }
  };

  const groupName = (id: string) => calc.groups.find((g) => g.id === id)?.name.trim() || "–";
  /** The type in view, and its name to type in where it can be changed. */
  const goTo = (id: string) => {
    const type = document.querySelector<HTMLElement>(`[aria-labelledby="calc-group-${CSS.escape(id)}"]`);
    type?.scrollIntoView({ block: "center" });
    const name = type?.querySelector<HTMLInputElement>("input");
    if (name && !name.disabled) name.focus({ preventScroll: true });
  };
  const said = (f: OfferFlaw): { text: string; fix?: { label: string; run: () => void } } => {
    switch (f.code) {
      case "no-lines":
      case "no-price":
        return { text: p.flaws[f.code] };
      case "off-agreed":
        return {
          text: fill(p.flaws["off-agreed"], { price: kroner(lang, f.price), agreed: kroner(lang, f.agreed) }),
          ...(editable
            ? {
                fix: {
                  label: p.toRounding,
                  run: () => {
                    const at = document.querySelector<HTMLSelectElement>("select.calc-round-to");
                    at?.scrollIntoView({ block: "center" });
                    at?.focus({ preventScroll: true });
                  },
                },
              }
            : {}),
        };
      case "loss":
      case "high-margin": {
        const text =
          f.code === "loss"
            ? fill(p.flaws.loss, { amount: kroner(lang, f.amount) })
            : fill(p.flaws["high-margin"], { ratio: formatPercent(lang, f.ratio, 1) });
        const toPrice = () => {
          const at = document.querySelector<HTMLInputElement>("input.calc-price-rule");
          at?.scrollIntoView({ block: "center" });
          at?.focus({ preventScroll: true });
        };
        return { text, ...(editable ? { fix: { label: p.toPrice, run: toPrice } } : {}) };
      }
      case "no-company":
        return {
          text: p.flaws["no-company"],
          ...(customer.toCompany ? { fix: { label: p.toCompany, run: customer.toCompany } } : {}),
        };
      case "no-recipient":
        return { text: p.flaws["no-recipient"], fix: { label: p.writeTo, run: () => toField.current?.focus() } };
      case "zero-price":
        return { text: fill(p.flaws["zero-price"], { name: groupName(f.group) }), fix: { label: p.goTo, run: () => goTo(f.group) } };
      case "unnamed":
        return { text: p.flaws.unnamed, fix: { label: p.goTo, run: () => goTo(f.group) } };
      case "default-name": {
        // The one type of an offer is what the offer is for; where there are more, only the person can tell them apart.
        const name = (offer.title.trim() || title.trim()).slice(0, CALCULATION_TEXT);
        return {
          text: fill(p.flaws["default-name"], { name: f.name }),
          fix:
            editable && f.only && name !== "" && name !== t.calculation.newTitle
              ? { label: fill(p.rename, { name }), run: () => change((x) => updateGroup(x, f.group, { name })) }
              : { label: p.goTo, run: () => goTo(f.group) },
        };
      }
      case "same-name": {
        const name = freeName(calc, f.name, CALCULATION_TEXT);
        return {
          text: fill(p.flaws["same-name"], { name: f.name }),
          ...(editable
            ? { fix: { label: fill(p.rename, { name }), run: () => change((x) => updateGroup(x, f.group, { name })) } }
            : { fix: { label: p.goTo, run: () => goTo(f.group) } }),
        };
      }
      case "unprintable":
        return { text: fill(p.flaws.unprintable, { letters: f.letters }) };
      case "left-out":
        return { text: fill(p.flaws["left-out"], { names: f.names.join(", ") }) };
      case "draft":
        return { text: p.flaws.draft };
    }
  };

  const shownFlaws = [...flaws.filter((f) => f.level === "stop"), ...checks, ...flaws.filter((f) => f.code === "draft")];
  return (
    <Panel aria-labelledby="calc-offer" className="calc-offer">
      <PanelHead id="calc-offer" title={p.heading} description={number ? fill(t.offer.number, { number }) : undefined} info={p.note} />
      <div className="grid gap-5 px-5 pt-1 pb-5 @min-[760px]/work:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid content-start gap-3">
          <div className="grid gap-1.5">
            <span className={FIELD_LABEL} aria-hidden="true">
              {p.titleLabel}
            </span>
            <TextField
              value={offer.title}
              label={p.titleLabel}
              max={OFFER_LIMITS.title}
              disabled={!editable}
              placeholder={title.trim()}
              className="h-9"
              onValue={(v) => words({ title: v }, "title")}
            />
          </div>
          <div className="grid gap-1.5">
            <span className={FIELD_LABEL} aria-hidden="true">
              {p.intro}
            </span>
            <TextArea
              value={offer.intro}
              label={p.intro}
              max={OFFER_LIMITS.intro}
              disabled={!editable}
              rows={3}
              onValue={(v) => words({ intro: v }, "intro")}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 @min-[760px]/work:max-w-[320px]">
            <div className="grid gap-1.5">
              <span className={FIELD_LABEL} aria-hidden="true">
                {p.validDays}
              </span>
              <NumberField
                t={t}
                lang={lang}
                field="days"
                value={String(offer.validDays)}
                label={p.validDays}
                disabled={!editable}
                className="h-9"
                range={{ min: "1", max: String(OFFER_LIMITS.validDays) }}
                onValue={(v) => words({ validDays: Number(v) }, "validDays")}
              />
            </div>
            <div className="grid gap-1.5">
              <span className={FIELD_LABEL} aria-hidden="true">
                {p.vat}
              </span>
              <NumberField
                t={t}
                lang={lang}
                field="vat"
                value={offer.vatPercent}
                label={p.vat}
                disabled={!editable}
                className="h-9"
                range={{ min: "0", max: "100" }}
                onValue={(v) => words({ vatPercent: v }, "vat")}
              />
            </div>
          </div>
          {/* Locked and empty, it says nothing. */}
          {editable || offer.payment !== "" ? (
            <div className="grid gap-1.5">
              <span className={FIELD_LABEL} aria-hidden="true">
                {p.payment}
              </span>
              <TextArea
                value={offer.payment}
                label={p.payment}
                max={OFFER_LIMITS.payment}
                disabled={!editable}
                onValue={(v) => words({ payment: v }, "payment")}
              />
            </div>
          ) : null}
          {editable || offer.terms !== "" ? (
            <div className="grid gap-1.5">
              <span className={FIELD_LABEL} aria-hidden="true">
                {p.terms}
              </span>
              <TextArea
                value={offer.terms}
                label={p.terms}
                max={OFFER_LIMITS.terms}
                disabled={!editable}
                rows={3}
                onValue={(v) => words({ terms: v }, "terms")}
              />
            </div>
          ) : null}
        </div>

        <div className="grid content-start gap-4">
          <div className="grid gap-1.5">
            <label className={FIELD_LABEL} htmlFor={`${toNote}-to`}>
              {p.to}
            </label>
            <textarea
              ref={toField}
              id={`${toNote}-to`}
              aria-describedby={toNote}
              rows={4}
              maxLength={RECIPIENT_LIMITS.lines * (RECIPIENT_LIMITS.chars + 1)}
              className="calc-offer-to h-auto w-full min-w-0 resize-y rounded-md border border-input bg-field px-3 py-1.5 text-body text-ink leading-snug placeholder:text-ink-3 focus-visible:border-ring focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [field-sizing:content]"
              value={to}
              onChange={(e) => kept.type(recipientText(e.target.value))}
              onBlur={() => void kept.keep()}
            />
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span id={toNote} className="text-note text-ink-3 leading-snug">
                {p.toNote}
              </span>
              {to !== "" && customer.id !== null && (customer.writes || customer.erases) && keeping !== "theirs" ? (
                <Confirm
                  trigger={
                    <button type="button" className={cn(LINK, "text-note")}>
                      {p.erase}
                    </button>
                  }
                  title={p.eraseTitle}
                  body={p.eraseBody}
                  action={p.erase}
                  cancel={t.calculation.cancel}
                  onConfirm={() => void kept.erase()}
                />
              ) : null}
            </div>
            {theirs ? (
              <div role="alert" className="grid gap-2 border-warn border-l-2 pl-3 text-body text-ink-2">
                <p className="m-0">
                  {fill(theirs.text === null ? p.theyErased : p.theyWrote, { name: theirs.byName ?? t.calculation.someone })}
                </p>
                {theirs.text === null ? null : <p className="m-0 whitespace-pre-wrap text-ink">{theirs.text}</p>}
                <div className="flex flex-wrap gap-2">
                  <QuietButton onClick={() => void kept.choose(true)}>{p.useTheirs}</QuietButton>
                  <QuietButton onClick={() => void kept.choose(false)}>{p.keepMine}</QuietButton>
                </div>
              </div>
            ) : (
              <p
                role={keeping === "failed" ? "alert" : undefined}
                className={cn("calc-offer-kept m-0 min-h-[1.35em] text-note", keeping === "failed" ? "text-bad" : "text-ink-3")}
              >
                {keeping === "theirs" || (to === "" && keeping !== "failed")
                  ? ""
                  : fill(p.keeping[keeping], { name: byName ?? t.calculation.someone })}
              </p>
            )}
          </div>

          <section aria-labelledby={`${toNote}-checks`} className="calc-offer-checks grid gap-2">
            <h3 id={`${toNote}-checks`} className={H3}>
              {p.checks}
            </h3>
            {/* Ready only when there is nothing to look at and it isn't a draft: a draft is never "ready to send". */}
            {checks.length === 0 && !stopped && shown !== null ? (
              <p className="m-0 flex items-center gap-1.5 text-body text-good">
                <Icon name="check" size={15} />
                {p.ready}
              </p>
            ) : null}
            <ul className="m-0 grid list-none gap-1.5 p-0">
              {shownFlaws.map((f, i) => {
                const { text, fix } = said(f);
                return (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: the flaws have no ids, and are said again each time.
                    key={`${f.code}:${i}`}
                    data-flaw={f.code}
                    className={cn(
                      "flex items-start gap-1.5 text-body leading-snug",
                      f.level === "stop" ? "text-bad" : f.level === "check" ? "text-ink" : "text-ink-3",
                    )}
                  >
                    <Icon name={f.level === "note" ? "pending" : "attention"} size={15} className="mt-[1px] shrink-0" />
                    <span>
                      {text}
                      {fix ? (
                        <>
                          {" "}
                          <button type="button" className={LINK} onClick={fix.run}>
                            {fix.label}
                          </button>
                        </>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="button" size="sm" onClick={() => void press(false)} disabled={busy || stopped} className="calc-offer-make">
              <Icon name="export" />
              {saveFirst ? p.saveAndMake : p.make}
            </Button>
            {saveFirst ? (
              <button type="button" className={cn(LINK, "text-body")} onClick={() => void press(true)} disabled={busy || stopped}>
                {p.draftInstead}
              </button>
            ) : null}
          </div>
          {status ? (
            <p className={cn("m-0 text-body", status.alert ? "text-bad" : "text-ink-2")} role={status.alert ? "alert" : "status"}>
              {status.text}
            </p>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
