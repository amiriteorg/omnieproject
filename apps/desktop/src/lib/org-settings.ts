import {
  type Company,
  DEFAULT_SETTINGS,
  NO_COMPANY,
  type OrganizationSettings,
  type PaidFrom,
  type Period,
  readSettings,
} from "@omnie/finance";
import { type Lang, LOCALES } from "@omnie/localization";
import { useEffect, useState } from "react";
import type { RecordHead, RecordKind, Records, RecordsFailure, Result, Written } from "./records.ts";

// How the organization works (docs/plans/org-settings.md): its one `settings` record in the store, read by the office.
// An organization that never set them has the defaults, which are how Omnie worked before: hours approved by the
// calendar month, and e-conomic's word first for "Betalt".

export const SETTINGS_KIND = "settings" satisfies RecordKind;

export type SettingsRead =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly failure: RecordsFailure }
  /** `head` is null where the organization has none kept: the defaults hold. */
  | { readonly state: "ready"; readonly head: RecordHead | null; readonly settings: OrganizationSettings };

/** The organization's settings as kept, or the defaults where it has none. */
export async function readOrgSettings(records: Records): Promise<SettingsRead> {
  const list = await records.list(SETTINGS_KIND);
  if (!list.ok) return { state: "failed", failure: list.failure };
  const head = list.value.records[0] ?? null;
  if (!head) return { state: "ready", head: null, settings: DEFAULT_SETTINGS };
  const got = await records.get(SETTINGS_KIND, head.id);
  if (!got.ok) return { state: "failed", failure: got.failure };
  const read = readSettings(got.value.body);
  if (!read.ok) return { state: "failed", failure: { code: "bad-record", problems: read.problems } };
  return { state: "ready", head: got.value.head, settings: read.settings };
}

/** Keeps `next` as the settings: made where the organization has none (`head` null), otherwise saved from `head`. */
export function saveOrgSettings(
  records: Records,
  head: RecordHead | null,
  next: OrganizationSettings,
  title: string,
): Promise<Result<Written>> {
  const draft = { title, project: null, body: next, note: null };
  return head ? records.save(SETTINGS_KIND, head.id, head.version, draft) : records.create(SETTINGS_KIND, draft);
}

/** Whose word counts for "Betalt": the settings', or e-conomic's, the default, while they are being read or where they
 * can't be. */
export const paidFromOf = (read: SettingsRead): PaidFrom => (read.state === "ready" ? read.settings.paid.from : "economic");

/** The organization's settings, read once `records` are had (null: none in this build, or not yet). */
export function useOrgSettings(records: Records | null): SettingsRead {
  const [read, setRead] = useState<SettingsRead>({ state: "loading" });
  useEffect(() => {
    if (!records) return;
    let alive = true;
    void readOrgSettings(records).then((got) => {
      if (alive) setRead(got);
    });
    return () => {
      alive = false;
    };
  }, [records]);
  return read;
}

/** What the organization is on its own paper; null where none of it is given; undefined while it isn't known. */
export const companyOf = (read: SettingsRead): Company | null | undefined =>
  read.state === "ready" ? (read.settings.company ?? null) : undefined;

/** The lines under the organization's name on its paper, as a letterhead has them. */
export function senderLines(company: Company | null | undefined): string[] {
  const { cvr, address, city, phone, email } = company ?? NO_COMPANY;
  return [address, city, cvr && `CVR ${cvr.replace(/(\d{2})(?=\d)/g, "$1 ")}`, phone, email].filter((line) => line !== "");
}

/** The settings' hours, or the defaults while they are being read or where they can't be. */
export const hoursOf = (read: SettingsRead): OrganizationSettings["hours"] =>
  read.state === "ready" ? read.settings.hours : DEFAULT_SETTINGS.hours;

/** A period as a short span: "14.–20. dec.", "28. dec.–3. jan."; "14–20 Dec" in English; with the year where asked. */
export function periodSpan(lang: Lang, p: Period, year = false): string {
  const at = (d: string) => new Date(`${d}T00:00:00Z`);
  const format = new Intl.DateTimeFormat(LOCALES[lang], {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(year ? { year: "numeric" } : {}),
  });
  return format.formatRange(at(p.from), at(p.to));
}
