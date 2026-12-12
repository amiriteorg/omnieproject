import type { LiveJson, ProjectLiveJson } from "@omnie/contracts";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useInfo, useLive, useLiveLink, useLiveUnlink, useProjectLive } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { leftToInvoice } from "../lib/live.ts";
import { Button, errorText, Failed, Section } from "./ui.tsx";
import { MoneyFig, Unknown } from "./values.tsx";

// Live e-conomic through Omnie Connect (INT-002), beside the workbooks. When the server has no live
// connection both views render nothing, so the demo on its own looks as before; a read that fails shows as
// a failure, not as nothing.

type Row = Extract<LiveJson["projects"], { known: true }>["value"][number];

// One e-conomic project's pairing: choose a workbook project, then save. Saving moves the pairing in one
// step on the server, so a failure leaves the pairing as it was.
function PairControl({ row, candidates, sources }: { row: Row; candidates: LiveJson["candidates"]; sources: ReadonlyMap<string, string> }) {
  const { t, f } = useI18n();
  const write = useLiveLink();
  const current = row.linkedProject?.id ?? "";
  const [choice, setChoice] = useState(current);
  const select = useRef<HTMLSelectElement>(null);
  // The list is read again after a save: follow what it says now.
  useEffect(() => setChoice(current), [current]);
  const changed = choice !== current;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        ref={select}
        value={choice}
        aria-busy={write.isPending}
        aria-label={f.fill(t.live.pairLabel, { number: row.number })}
        onChange={(e) => setChoice(e.target.value)}
        className="!py-1 w-full max-w-[18rem] text-[13px]"
      >
        <option value="">{t.live.notPaired}</option>
        {candidates.map((c) => {
          const elsewhere =
            c.linkedTo && !(c.linkedTo.connectionId === row.connectionId && c.linkedTo.sourceProjectId === row.sourceProjectId)
              ? ` ${f.fill(t.live.pairedElsewhere, { number: sources.get(`${c.linkedTo.connectionId}/${c.linkedTo.sourceProjectId}`) ?? c.linkedTo.sourceProjectId })}`
              : "";
          return (
            <option key={c.id} value={c.id}>
              {c.number} · {c.name}
              {elsewhere}
            </option>
          );
        })}
      </select>
      {changed ? (
        <Button
          onClick={() =>
            write.mutate(
              {
                link: { connectionId: row.connectionId, sourceProjectId: row.sourceProjectId },
                from: current || null,
                fromNumber: row.linkedProject?.number ?? null,
                to: choice || null,
              },
              // Back to the select either way: the Save button goes away once there's nothing to save.
              { onError: () => setChoice(current), onSettled: () => select.current?.focus() },
            )
          }
          disabled={write.isPending}
        >
          {t.live.save}
        </Button>
      ) : null}
      {row.pairedBy === "number" && !changed ? (
        <span className="text-[11px] text-muted" title={t.live.byNumberHint}>
          {t.live.byNumber}
        </span>
      ) : null}
      <span role="status" className="text-[11px] text-muted">
        {write.isPending ? t.live.saving : ""}
      </span>
      {write.isError ? (
        <span className="w-full text-[11px] text-neg" role="alert">
          {errorText(write.error, t.live.pairFailed)}
        </span>
      ) : null}
    </div>
  );
}

function StalePairings({ stale }: { stale: LiveJson["stale"] }) {
  const { t, f } = useI18n();
  const unlink = useLiveUnlink();
  if (stale.length === 0) return null;
  return (
    <div className="border-t border-line px-4 py-3">
      <h3 className="label">{t.live.stale}</h3>
      <ul className="mt-2 space-y-1.5 text-[13px]">
        {stale.map((s) => (
          <li key={s.projectNumber} className="flex flex-wrap items-center gap-3">
            <span>{f.fill(t.live.staleReasons[s.reason], { number: s.projectNumber, source: s.sourceProjectId })}</span>
            <Button
              onClick={() => unlink.mutate(s.projectNumber)}
              disabled={unlink.isPending}
              ariaLabel={f.fill(t.live.removeLabel, { number: s.projectNumber })}
            >
              {t.live.remove}
            </Button>
          </li>
        ))}
      </ul>
      {unlink.isError ? (
        <p className="mt-2 text-[11px] text-neg" role="alert">
          {errorText(unlink.error, t.live.pairFailed)}
        </p>
      ) : null}
    </div>
  );
}

// Integrations: the organization's e-conomic projects, their figures to date, and which workbook each is paired with.
export function LiveSection() {
  const { t, f } = useI18n();
  const q = useLive();
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.enabled) return null;
  const d = q.data;
  const rows = d.projects.known ? d.projects.value : [];
  const paired = rows.filter((r) => r.linkedProject).length;
  const sources = new Map(rows.map((r) => [`${r.connectionId}/${r.sourceProjectId}`, r.number] as const));
  return (
    <Section
      title={t.live.title}
      aside={
        d.projects.known ? <span className="text-[12px] text-muted">{f.fill(t.live.paired, { n: paired, total: rows.length })}</span> : null
      }
      className="[&>div]:p-0"
    >
      <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.live.intro}</p>
      {d.connections.known ? (
        <ul className="border-b border-line px-4 py-2 text-[12px] text-ink-2">
          {d.connections.value.map((x) => (
            <li key={x.id}>
              {f.fill(t.live.connection, {
                name: x.displayName,
                time: x.lastSuccessfulReadAt ? f.ago(x.lastSuccessfulReadAt) : t.integrations.never,
              })}
              {x.problem ? <span className="ml-2 text-neg">· {t.live.problems[x.problem]}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!d.projects.known ? (
        <p className="p-4 text-[13px]" role="status">
          <Unknown reason={d.projects.reason} /> {t.live.unavailable}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th scope="col">{t.live.number}</th>
                <th scope="col">{t.live.name}</th>
                <th scope="col" className="r">
                  {t.live.cost}
                </th>
                <th scope="col" className="r">
                  {t.live.invoiced}
                </th>
                <th scope="col" className="r">
                  {t.live.agreedPrice}
                </th>
                <th scope="col">{t.live.pairedWith}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.connectionId}/${r.sourceProjectId}`}>
                  <td className="num font-mono text-[12px] text-muted">{r.number}</td>
                  <th scope="row">
                    {r.name}
                    {r.closed ? <span className="ml-2 text-[11px] text-muted">({t.live.closed})</span> : null}
                  </th>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.cost} /> : <Unknown reason="not-provided" />}</td>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.invoiced} /> : <Unknown reason="not-provided" />}</td>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.agreedPrice} /> : <Unknown reason="not-provided" />}</td>
                  <td>
                    <PairControl row={r} candidates={d.candidates} sources={sources} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <StalePairings stale={d.stale} />
      {d.retrievedAt ? (
        <p className="border-t border-line px-4 py-2 text-[11px] text-muted">
          {f.fill(t.live.readAt, { time: f.dateTime(d.retrievedAt) })} · {t.app.kr} {t.app.exclVat}
        </p>
      ) : null}
    </Section>
  );
}

// A project's e-conomic figures beside its own, both to date: cost and invoiced, and the fixed price against
// the approved revenue, with the difference (e-conomic minus the workbook).
export function LiveCard({ projectId }: { projectId: string }) {
  const { t, f } = useI18n();
  const q = useProjectLive(projectId);
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.enabled) return null;
  const d: ProjectLiveJson = q.data;
  if (!d.link) {
    return (
      <Section title={t.live.card.title}>
        <p className="text-[13px] text-muted">
          {t.live.card.notPaired}{" "}
          <Link to="/integrations" className="text-ember underline-offset-4 hover:underline">
            {t.live.card.pairOn}
          </Link>
        </p>
      </Section>
    );
  }
  if (!d.source.known || !d.sheet || !d.difference) {
    const gone = !d.source.known && d.source.reason === "not-provided";
    return (
      <Section title={t.live.card.title}>
        <p className="text-[13px]" role="status">
          <Unknown reason={d.source.known ? "source-unavailable" : d.source.reason} />{" "}
          {gone ? t.live.card.gone : d.problem ? `${t.live.problems[d.problem]}.` : t.live.unavailable}{" "}
          {gone ? (
            <Link to="/integrations" className="text-ember underline-offset-4 hover:underline">
              {t.live.card.pairOn}
            </Link>
          ) : null}
        </p>
      </Section>
    );
  }
  const s = d.source.value;
  const none = { known: false, reason: "not-provided" } as const;
  const rows = [
    { key: "cost", label: t.live.card.cost, sheet: d.sheet.cost, source: s.toDate?.cost ?? none, diff: d.difference.cost },
    {
      key: "invoiced",
      label: t.live.card.invoiced,
      sheet: d.sheet.invoiced,
      source: s.toDate?.invoiced ?? none,
      diff: d.difference.invoiced,
    },
    {
      key: "agreed",
      label: t.live.card.agreed,
      sheet: { known: true, value: d.sheet.approvedRevenue } as const,
      source: s.toDate?.agreedPrice ?? none,
      diff: d.difference.agreedPrice,
    },
  ];
  return (
    <Section title={f.fill(t.live.card.project, { number: s.number, name: s.name })} className="[&>div]:p-0">
      <table className="grid-table">
        <thead>
          <tr>
            <td />
            <th scope="col" className="r">
              {t.live.card.sheet}
            </th>
            <th scope="col" className="r">
              {t.live.card.economic}
            </th>
            <th scope="col" className="r">
              {t.live.card.difference}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              <td className="r">
                <MoneyFig f={r.sheet} />
              </td>
              <td className="r">
                <MoneyFig f={r.source} />
              </td>
              <td className="r">
                <MoneyFig f={r.diff} signed />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-line px-4 py-2 text-[11px] text-muted">
        {d.pairedBy === "number" ? <>{t.live.byNumberHint} </> : null}
        {f.fill(t.live.card.basis, { period: f.month(d.sheet.through), time: f.dateTime(s.retrievedAt) })} · {t.app.kr} {t.app.exclVat}
      </p>
    </Section>
  );
}

const unpaired = (d: LiveJson) => (d.projects.known ? d.projects.value.filter((r) => !r.linkedProject) : []);
// Whether the list of e-conomic projects is complete: every connection's projects were read.
const complete = (d: LiveJson) => d.projects.known && d.connections.known && d.connections.value.every((x) => x.problem === null);

// Projects: the organization's e-conomic projects that have no Budgetark yet, with what e-conomic knows of them.
// Only for an organization run (`bun run live`): the demo, also with live e-conomic beside it, is unchanged.
export function EconomicOnly() {
  const { t, f } = useI18n();
  const info = useInfo();
  const organization = info.data?.actuals === "workbooks";
  const q = useLive(organization);
  if (!organization) return null;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.enabled) return null;
  const rows = unpaired(q.data);
  const whole = complete(q.data);
  if (rows.length === 0 && whole) return null;
  return (
    <div id="e-conomic">
      {/* While the list is incomplete, no count: an unknown never reads as a number. */}
      <Section
        title={whole ? f.fill(t.live.economicOnly.title, { n: rows.length }) : t.live.economicOnly.titleIncomplete}
        className="[&>div]:p-0"
      >
        <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.live.economicOnly.intro}</p>
        {whole ? null : (
          <p className="border-b border-line px-4 py-2.5 text-[12px]" role="status">
            <Unknown reason="source-unavailable" /> {t.live.economicOnly.incomplete}
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead>
              <tr>
                <th scope="col">{t.live.number}</th>
                <th scope="col">{t.live.name}</th>
                <th scope="col" className="r">
                  {t.live.agreedPrice}
                </th>
                <th scope="col" className="r">
                  {t.live.cost}
                </th>
                <th scope="col" className="r">
                  {t.live.invoiced}
                </th>
                <th scope="col" className="r">
                  {t.live.economicOnly.leftToInvoice}
                </th>
                <td />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.connectionId}/${r.sourceProjectId}`}>
                  <td className="num font-mono text-[12px] text-muted">{r.number}</td>
                  <th scope="row">
                    {r.name}
                    {r.closed ? <span className="ml-2 text-[11px] text-muted">({t.live.closed})</span> : null}
                  </th>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.agreedPrice} /> : <Unknown reason="not-provided" />}</td>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.cost} /> : <Unknown reason="not-provided" />}</td>
                  <td className="r">{r.toDate ? <MoneyFig f={r.toDate.invoiced} /> : <Unknown reason="not-provided" />}</td>
                  <td className="r">
                    {r.toDate ? <MoneyFig f={leftToInvoice(r.toDate.agreedPrice, r.toDate.invoiced)} /> : <Unknown reason="not-provided" />}
                  </td>
                  <td className="r">
                    <Link to="/imports" className="text-[12px] text-ember underline-offset-4 hover:underline">
                      {t.live.economicOnly.import}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {q.data.retrievedAt ? (
          <p className="border-t border-line px-4 py-2 text-[11px] text-muted">
            {f.fill(t.live.readAt, { time: f.dateTime(q.data.retrievedAt) })} · {t.app.kr} {t.app.exclVat}
          </p>
        ) : null}
      </Section>
    </div>
  );
}

// Overview: how many e-conomic projects have no Budgetark yet, with a way to them.
export function EconomicOnlyNotice() {
  const { t, f } = useI18n();
  const info = useInfo();
  const organization = info.data?.actuals === "workbooks";
  const q = useLive(organization);
  if (!organization || !q.data?.enabled) return null;
  const n = unpaired(q.data).length;
  const whole = complete(q.data);
  if (n === 0 && whole) return null;
  return (
    <p className="text-[13px] text-ink-2">
      {whole ? (
        n === 1 ? (
          t.live.economicOnly.noticeOne
        ) : (
          f.fill(t.live.economicOnly.notice, { n })
        )
      ) : (
        <>
          <Unknown reason="source-unavailable" /> {t.live.economicOnly.incomplete}
        </>
      )}{" "}
      ·{" "}
      <Link to="/projects" hash="e-conomic" className="text-ember underline-offset-4 hover:underline">
        {t.live.economicOnly.noticeLink}
      </Link>
    </p>
  );
}
