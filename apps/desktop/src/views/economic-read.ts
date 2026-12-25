import { useCallback, useEffect, useRef, useState } from "react";
import { api, type EconomicProject, errorCode, type Portfolio, type ProjectRow } from "../lib/ipc.ts";
import { localToday } from "../lib/phases.ts";

// One project read in e-conomic, live, for every part of its page that shows it: Kalkyle's Realiseret, Fra e-conomic, and
// the payment plan's invoices. Read when the person opens Kalkyle or presses for it (ADR-0002: never on a schedule), up to
// today; not kept, and never sent to an AI (economic.rs).

export interface EconomicRead {
  readonly read: EconomicProject | null;
  readonly reading: boolean;
  /** The error code of the last read, where it failed. */
  readonly error: string | null;
  /** What the project's connection lets be read; null where it isn't paired, or its connection gives neither. */
  readonly gives: { readonly costs: boolean; readonly invoiced: boolean } | null;
  readonly fetchNow: () => Promise<void>;
}

export function useEconomicRead(row: ProjectRow, data: Portfolio): EconomicRead {
  const connection = data.connections.find((c) => c.id === row.economic?.connectionId);
  const gives =
    row.economic && connection && (connection.canReadCosts || connection.canReadInvoiced)
      ? { costs: connection.canReadCosts, invoiced: connection.canReadInvoiced }
      : null;
  // A read is for the pairing it was made for: one that ends after the project was paired anew, or with nothing, is never
  // shown as the new pairing's.
  const pairing = `${row.key} ${row.economic?.connectionId ?? ""}/${row.economic?.sourceProjectId ?? ""}`;
  const now = useRef(pairing);
  now.current = pairing;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const [got, setGot] = useState<{
    readonly pairing: string;
    readonly read: EconomicProject | null;
    readonly error: string | null;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const invoices = connection?.canReadInvoices === true;
  const { key } = row;
  const fetchNow = useCallback(async () => {
    setBusy(pairing);
    let next: { read: EconomicProject | null; error: string | null };
    try {
      // Its invoices one by one too, where the connection gives them, for the payment plan (module 5d).
      next = { read: await api.economicProject(key, localToday(), invoices), error: null };
    } catch (e) {
      // Figures from an earlier read aren't left under a read that failed.
      next = { read: null, error: errorCode(e) };
    }
    if (!live.current || now.current !== pairing) return;
    setGot({ pairing, ...next });
    setBusy(null);
  }, [key, pairing, invoices]);
  const mine = got?.pairing === pairing ? got : null;
  return { read: mine?.read ?? null, reading: busy === pairing, error: mine?.error ?? null, gives, fetchNow };
}
