import { readCalculation, storedFigures } from "@omnie/finance";
import type { Draft, Names, RecordHead, Records, Result, StoredRecord, VersionInfo, Written } from "../records.ts";

// The demo's records (vite --mode demo): the organization's store as the portal keeps it (ADR-0010), in the page's
// memory only, with the portal's rules: a save names the version it was made from and is refused as a conflict if that is
// no longer the newest, an approval freezes a record, nothing is deleted, and a calculation is read and its figures worked
// out by @omnie/finance as the portal does. Two invented calculations to start from. Gone when the page is closed.

const DEMO_PERSON = { id: "demo", name: "Demo" };
const NAMES: Names = { [DEMO_PERSON.id]: DEMO_PERSON.name };

interface Kept {
  head: RecordHead;
  readonly versions: { readonly info: VersionInfo; readonly body: unknown }[];
}

/** What the portal keeps of a body: for a calculation, the calculation as read with its figures; problems otherwise. */
function prepare(
  kind: string,
  body: unknown,
): { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly problems: { path: string; problem: string }[] } {
  if (kind !== "calculation") return { ok: false, problems: [{ path: "", problem: "unknown" }] };
  const read = readCalculation(body);
  if (!read.ok) return { ok: false, problems: [...read.problems] };
  return { ok: true, body: { ...read.calculation, figures: storedFigures(read.figures) } };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- The invented calculations ---------------------------------------------------------------------------------------

// The demo firm's numbered Budgetark lines (demo/portfolio.ts), and its labour line, which the template leaves unnumbered:
// a calculation's budget lines are its own, so it numbers it.
const BUDGET_LINES = [
  { number: "1", name: "Montage altaner (Timeløn)" },
  { number: "2", name: "Stål" },
  { number: "4", name: "Stillads og platform" },
  { number: "8", name: "Container/Byggeplads/Skurvogn/Transport/Kran" },
  { number: "9", name: "Øvrige (statik, landmåler, gebyr, parkering)" },
  { number: "12", name: "Hårdtræ" },
  { number: "13", name: "Håndliste" },
  { number: "14", name: "Glas" },
];

// Project 048's sold calculation agrees with the demo portfolio's figures for it (a cost budget of about 2.08 million, a
// contract of about 2.54 million); the other is an offer not yet tied to a project.
let n = 0;
const line = (text: string, quantity: string, unit: string, unitCost: string, budgetLine: string) => ({
  id: `demo-${++n}`,
  kind: "item" as const,
  text,
  quantity,
  unit,
  unitCost,
  budgetLine,
});

function balconies(typeCount: string, glass: string, dg: string) {
  return {
    format: 1,
    currency: "DKK",
    pricing: { rule: "margin", percent: dg, roundTo: "100" },
    budgetLines: BUDGET_LINES,
    groups: [
      {
        id: `demo-${++n}`,
        name: "Type A",
        count: typeCount,
        lines: [
          line("Stålkonstruktion, galvaniseret", "1", "stk", "18500", "2"),
          line("Glasværn", glass, "m²", "1450", "14"),
          line("Bund, hårdtræ", "3.1", "m²", "890", "12"),
          line("Håndliste", "3.2", "m", "320", "13"),
          line("Montage", "14", "timer", "425", "1"),
          { id: `demo-${++n}`, kind: "percent" as const, text: "Uforudsete udgifter", percent: "5", budgetLine: "9" },
        ],
      },
      {
        id: `demo-${++n}`,
        name: "Fælles",
        count: "1",
        lines: [line("Stillads og platform", "1", "stk", "24000", "4"), line("Container og kran", "1", "stk", "18000", "8")],
      },
    ],
  };
}

export function demoRecords(now: () => Date = () => new Date()): Records {
  const kept = new Map<string, Kept>();
  const key = (kind: string, id: string) => `${kind}/${id}`;
  const stamp = () => now().toISOString();

  async function put(kind: string, draft: Draft, at: string, approve?: string): Promise<Kept> {
    const prepared = prepare(kind, draft.body);
    if (!prepared.ok) throw new Error("demo record");
    const id = crypto.randomUUID();
    const head: RecordHead = {
      kind,
      id,
      project: draft.project,
      title: draft.title,
      version: 1,
      state: approve ? "approved" : "draft",
      createdAt: at,
      createdBy: DEMO_PERSON.id,
      updatedAt: at,
      updatedBy: DEMO_PERSON.id,
      approvedAt: approve ? at : null,
      approvedBy: approve ? DEMO_PERSON.id : null,
      approvedRole: approve ? "finance" : null,
      approvedNote: approve ?? null,
    };
    const info: VersionInfo = {
      version: 1,
      at,
      by: DEMO_PERSON.id,
      byName: DEMO_PERSON.name,
      note: draft.note,
      sha256: await sha256(JSON.stringify(prepared.body)),
    };
    const record = { head, versions: [{ info, body: prepared.body }] };
    kept.set(key(kind, id), record);
    return record;
  }

  const ready = (async () => {
    const day = 86_400_000;
    await put(
      "calculation",
      { title: "Lyngby Hovedgade 22, solgt", project: "048", body: balconies("52", "6.4", "18"), note: null },
      new Date(now().getTime() - 40 * day).toISOString(),
      "Solgt til kunden efter møde",
    );
    await put(
      "calculation",
      { title: "Eksempelvej 7, tilbud", project: null, body: balconies("6", "6.2", "30"), note: null },
      new Date(now().getTime() - 2 * day).toISOString(),
    );
  })();

  const ok = <T>(value: T): Result<T> => ({ ok: true, value });
  const missing = <T>(): Result<T> => ({ ok: false, failure: { code: "not-found" } });

  return {
    async list(kind, project) {
      await ready;
      const records = [...kept.values()]
        .map((r) => r.head)
        .filter((h) => h.kind === kind && (project === undefined || h.project === project))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return ok({ records, names: NAMES });
    },
    async get(kind, id, version) {
      await ready;
      const record = kept.get(key(kind, id));
      const at = record?.versions[(version ?? record.head.version) - 1];
      if (!record || !at) return missing();
      return ok<StoredRecord>({ head: record.head, shown: at.info, body: structuredClone(at.body), names: NAMES });
    },
    async history(kind, id) {
      await ready;
      const record = kept.get(key(kind, id));
      return record ? ok([...record.versions].reverse().map((v) => v.info)) : missing();
    },
    async create(kind, draft) {
      await ready;
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      const record = await put(kind, draft, stamp());
      return ok<Written>({ record: record.head, names: NAMES });
    },
    async save(kind, id, version, draft) {
      await ready;
      const record = kept.get(key(kind, id));
      if (!record) return missing();
      if (record.head.state === "approved") return { ok: false, failure: { code: "approved", head: record.head, names: NAMES } };
      if (record.head.version !== version) return { ok: false, failure: { code: "conflict", head: record.head, names: NAMES } };
      const prepared = prepare(kind, draft.body);
      if (!prepared.ok) return { ok: false, failure: { code: "bad-record", problems: prepared.problems } };
      const at = stamp();
      const next = version + 1;
      record.versions.push({
        info: {
          version: next,
          at,
          by: DEMO_PERSON.id,
          byName: DEMO_PERSON.name,
          note: draft.note,
          sha256: await sha256(JSON.stringify(prepared.body)),
        },
        body: prepared.body,
      });
      record.head = { ...record.head, version: next, title: draft.title, project: draft.project, updatedAt: at, updatedBy: DEMO_PERSON.id };
      return ok<Written>({ record: record.head, names: NAMES });
    },
    async approve(kind, id, version, note) {
      await ready;
      const record = kept.get(key(kind, id));
      if (!record) return missing();
      if (record.head.state === "approved") return { ok: false, failure: { code: "approved", head: record.head, names: NAMES } };
      if (record.head.version !== version) return { ok: false, failure: { code: "conflict", head: record.head, names: NAMES } };
      if (note.trim() === "") return { ok: false, failure: { code: "bad-input" } };
      record.head = {
        ...record.head,
        state: "approved",
        approvedAt: stamp(),
        approvedBy: DEMO_PERSON.id,
        approvedRole: "finance",
        approvedNote: note.trim(),
      };
      return ok<Written>({ record: record.head, names: NAMES });
    },
  };
}

/** The demo person's role: finance, who may change and approve calculations. */
export const DEMO_ROLE = "finance";
