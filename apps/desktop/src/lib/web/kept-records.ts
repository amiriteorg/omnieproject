import type { RecordHead, Records, Result, StoredRecord } from "../records.ts";
import { signedInFor } from "../sign-in-again.ts";
import { AT_ONCE, type Fetch, type PortalRecords, webRecords } from "./records.ts";

// What the pages have read of the organization's records, kept in this page's memory so the next page stands at once (the
// owner, 2026-12-28: speed and feel, for who enters one number and for who works in it all day). Measured with a firm of 60
// projects: I dag asked the portal 1,054 times, one record at a time, and was 46 s in coming on a phone.
//
// Every answer has a mark, another after each write anyone makes in the organization. What is kept counts only while the
// mark is what it was as it was read, and the mark is asked for again when it is more than `FRESH` old: so a page shows
// nothing older than that, and a save is still made from a version, refused where someone saved in between. A record's body
// is kept by its version, so a list read again asks only for the records that have changed, and those in one request, not
// one each. Memory only, never the browser's storage (ADR-0010): gone with the page, and at once where the portal says the
// person is signed out, in another organization, or may not.

/** How long what is known of the mark is good for. */
export const FRESH = 15_000;
/** What isn't in the mark, as people joining, is read again after this. */
const PEOPLE = 60_000;

interface Kept {
  readonly result: Result<unknown>;
  readonly mark: string;
  readonly at: number;
}

export interface KeptRecords extends Records {
  /** Asks whether anything has been written, and tells those listening where it has, by someone else. */
  look(): Promise<"signed-out" | null>;
  /** Told when someone else has written: what was read may be old. */
  listen(changed: () => void): () => void;
}

const same = (a: RecordHead, b: RecordHead) =>
  a.version === b.version && a.state === b.state && a.updatedAt === b.updatedAt && a.approvedAt === b.approvedAt;

export function keptRecords(
  orgId: string,
  fetcher: Fetch = (url, init) => fetch(url, init),
  now: () => number = Date.now,
  soon: (run: () => void) => void = (run) => void setTimeout(run, 0),
): KeptRecords {
  /** The mark as last heard, and when that was asked. */
  let known: { readonly mark: string; readonly asked: number } | null = null;
  /** The last write of this page's own: what was asked before it says nothing of what came after. */
  let wrote = Number.NEGATIVE_INFINITY;
  /** Another each time everything is let go of, or this page writes: a read under way then is no one else's to share. */
  let round = 0;
  const kept = new Map<string, Kept>();
  const underWay = new Map<string, Promise<Result<unknown>>>();
  const heads = new Map<string, { readonly head: RecordHead; readonly mark: string }>();
  const bodies = new Map<string, StoredRecord>();
  const listeners = new Set<() => void>();

  const forget = () => {
    round++;
    known = null;
    kept.clear();
    underWay.clear();
    heads.clear();
    bodies.clear();
  };
  const heard = (mark: string, asked: number) => {
    // Asked before this page's own write, or before what is known already: old news.
    if (asked <= wrote || (known !== null && asked < known.asked)) return;
    const changed = known !== null && known.mark !== mark;
    known = { mark, asked };
    if (changed) for (const tell of [...listeners]) tell();
  };

  /** Asks the portal through `run`, with the mark of its first answer: what it all is at least as new as. */
  const ask = async <T>(run: (portal: PortalRecords) => Promise<Result<T>>): Promise<{ result: Result<T>; mark: string | null }> => {
    const asked = now();
    let mark: string | null | undefined;
    const portal = webRecords(orgId, async (url, init) => {
      const response = await fetcher(url, init);
      if (mark === undefined) mark = response.headers.get("omnie-mark");
      return response;
    });
    const result = await run(portal);
    if (!result.ok && ["signed-out", "organization-changed"].includes(result.failure.code)) forget();
    else if (mark) heard(mark, asked);
    return { result, mark: mark ?? null };
  };
  let looking: Promise<unknown> | null = null;
  /** Whether everything is as it was at `mark`. */
  const stands = async (mark: string): Promise<boolean> => {
    if (known === null || now() - known.asked > FRESH) {
      looking ??= ask((portal) => portal.mark()).finally(() => {
        looking = null;
      });
      await looking;
    }
    return known !== null && known.mark === mark && now() - known.asked <= FRESH;
  };

  /** A read, from memory where nothing has changed since; one asked for twice at once is asked once. */
  const read = async <T>(key: string, run: (portal: PortalRecords) => Promise<Result<T>>, most = Number.POSITIVE_INFINITY) => {
    const had = kept.get(key);
    if (had && now() - had.at <= most && (await stands(had.mark))) return had.result as Result<T>;
    const at = `${round}/${key}`;
    const going = underWay.get(at);
    if (going) return going as Promise<Result<T>>;
    const asked = now();
    const asking = ask(run)
      .then(({ result, mark }) => {
        if (result.ok && mark && asked > wrote) kept.set(key, { result, mark, at: asked });
        // Read before and refused now: the person's role is another, and nothing kept by the old one is shown again.
        if (!result.ok && result.failure.code === "forbidden" && had) forget();
        return result;
      })
      .finally(() => underWay.delete(at));
    underWay.set(at, asking);
    return asking;
  };
  const listed = (key: string, records: readonly RecordHead[]) => {
    const mark = kept.get(key)?.mark;
    if (mark) for (const head of records) heads.set(`${head.kind}/${head.id}`, { head, mark });
  };

  // ── Records by ID, those asked for together in one request ──
  type Waiting = { readonly id: string; readonly done: (got: Result<StoredRecord>) => void };
  const queues = new Map<string, Waiting[]>();
  const keep = (record: StoredRecord, mark: string | null) => {
    const { kind, id } = record.head;
    bodies.set(`${kind}/${id}`, record);
    if (mark) heads.set(`${kind}/${id}`, { head: record.head, mark });
  };
  const fetchThem = async (kind: string, waiting: readonly Waiting[]) => {
    const settle = new Map<string, Waiting[]>();
    for (const w of waiting) settle.set(w.id, [...(settle.get(w.id) ?? []), w]);
    const answer = (id: string, got: Result<StoredRecord>) => {
      for (const w of settle.get(id) ?? []) w.done(got);
      settle.delete(id);
    };
    const ids = [...settle.keys()];
    const [only] = ids;
    if (only !== undefined && ids.length === 1) {
      const begun = round;
      const { result, mark } = await ask((portal) => portal.get(kind, only));
      if (result.ok && begun === round) keep(result.value, mark);
      return answer(only, result);
    }
    const parts: string[][] = [];
    for (let i = 0; i < ids.length; i += AT_ONCE) parts.push(ids.slice(i, i + AT_ONCE));
    await Promise.all(
      parts.map(async (part) => {
        for (let left = part; left.length > 0; ) {
          const begun = round;
          const { result, mark } = await ask((portal) => portal.many(kind, left));
          if (!result.ok) {
            for (const id of left) answer(id, result);
            return;
          }
          for (const record of result.value.records) {
            if (begun === round) keep(record, mark);
            answer(record.head.id, { ok: true, value: record });
          }
          const before = left.length;
          left = left.filter((id) => settle.has(id));
          // Whole, or no further on: what is left isn't there.
          if (!result.value.cut || left.length === before) break;
        }
        for (const id of part) answer(id, { ok: false, failure: { code: "not-found" } });
      }),
    );
  };
  const one = (kind: string, id: string): Promise<Result<StoredRecord>> =>
    new Promise((done) => {
      const queue = queues.get(kind);
      if (queue) {
        queue.push({ id, done });
        return;
      }
      const waiting: Waiting[] = [{ id, done }];
      queues.set(kind, waiting);
      soon(() => {
        queues.delete(kind);
        void fetchThem(kind, waiting);
      });
    });

  /** This page's own write: what was read before it is asked about again, and the news of it isn't told as another's. */
  const write = async <T>(run: (portal: PortalRecords) => Promise<Result<T>>): Promise<Result<T>> => {
    const portal = webRecords(orgId, signedInFor(fetcher));
    const got = await run(portal);
    round++;
    wrote = now();
    // The next mark has it in it, and isn't told as someone else's.
    known = null;
    if (!got.ok && ["signed-out", "organization-changed"].includes(got.failure.code)) forget();
    return got;
  };

  return {
    async list(kind, project, subject) {
      const key = `list/${kind}/${project ?? ""}/${project === undefined}/${subject ?? ""}`;
      const got = await read(key, (portal) => portal.list(kind, project, subject));
      if (got.ok) listed(key, got.value.records);
      return got;
    },
    async whole(kind) {
      const key = `whole/${kind}`;
      const got = await read(key, (portal) => portal.whole(kind));
      if (got.ok)
        listed(
          key,
          got.value.records.map((r) => r.head),
        );
      return got;
    },
    async get(kind, id, version) {
      // An older version is read for the history, not for a page to stand on.
      if (version !== undefined) return (await ask((portal) => portal.get(kind, id, version))).result;
      const key = `${kind}/${id}`;
      const body = bodies.get(key);
      const at = heads.get(key);
      if (body && at && same(at.head, body.head) && (await stands(at.mark))) return { ok: true, value: { ...body, head: at.head } };
      return one(kind, id);
    },
    history: async (kind, id) => (await ask((portal) => portal.history(kind, id))).result,
    create: (kind, draft) => write((portal) => portal.create(kind, draft)),
    save: (kind, id, version, draft) => write((portal) => portal.save(kind, id, version, draft)),
    approve: (kind, id, version, note) => write((portal) => portal.approve(kind, id, version, note)),
    myWork: () => read("my-work", (portal) => portal.myWork(), PEOPLE),
    crewPlan: () => read("crew-plan", (portal) => portal.crewPlan(), PEOPLE),
    keepCrewPlan: (revision, plan) => write((portal) => portal.keepCrewPlan(revision, plan)),
    fitters: () => read("fitters", (portal) => portal.fitters(), PEOPLE),
    office: () => read("office", (portal) => portal.office(), PEOPLE),
    hoursCost: (project) => read(`hours-cost/${project}`, (portal) => portal.hoursCost(project)),
    quotes: async () => {
      const got = await read("quotes", (portal) => portal.quotes());
      if (got.ok)
        listed(
          "quotes",
          got.value.quotes.map((q) => q.head),
        );
      return got;
    },
    audit: (before) => read(`audit/${before ?? ""}`, (portal) => portal.audit(before)),
    offerNumber: (calculation) => read(`offer-number/${calculation}`, (portal) => portal.offerNumber(calculation)),
    giveOfferNumber: (calculation) => write((portal) => portal.giveOfferNumber(calculation)),
    customer: (calculation) => read(`customer/${calculation}`, (portal) => portal.customer(calculation)),
    keepCustomer: (calculation, revision, text) => write((portal) => portal.keepCustomer(calculation, revision, text)),
    async look() {
      const { result } = await ask((portal) => portal.mark());
      return !result.ok && result.failure.code === "signed-out" ? "signed-out" : null;
    },
    listen(changed) {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}
