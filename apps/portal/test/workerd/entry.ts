// A test-only Worker for store-workerd.ptest.ts: the real OrgStore, run by workerd with a SQLite-backed Durable Object, plus a
// probe that runs SQL straight against its database, so the rules the schema keeps are tried in Cloudflare's SQLite too. Never
// deployed: wrangler.jsonc's entry is src/index.ts.
import { OrgStore } from "../../src/store/object.ts";

export class ProbeStore extends OrgStore {
  /** Runs a statement around the code, and answers what the database said. */
  probe(statement: string): { ok: true; rows: unknown[] } | { ok: false; error: string } {
    try {
      return { ok: true, rows: this.ctx.storage.sql.exec(statement).toArray() };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }

  /** Runs statements in one transaction the way RecordStore's writes run (transactionSync), and answers what the database
   * said: when one is refused, none of them may have happened. */
  probeTransaction(statements: string[]): { ok: true } | { ok: false; error: string } {
    try {
      this.ctx.storage.transactionSync(() => {
        for (const statement of statements) this.ctx.storage.sql.exec(statement);
      });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }
}

interface Call {
  readonly org: string;
  readonly method: string;
  readonly args: unknown[];
}

export default {
  async fetch(request: Request, env: { ORG_STORE: DurableObjectNamespace<ProbeStore> }): Promise<Response> {
    const { org, method, args } = (await request.json()) as Call;
    // Without jurisdiction("eu"): workerd doesn't implement jurisdictions, so the EU choice is tested where it is made
    // (records.ptest.ts, through storeOf) and confirmed on Cloudflare at the first deploy.
    const stub = env.ORG_STORE.get(env.ORG_STORE.idFromName(org)) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    try {
      const fn = stub[method];
      if (!fn) throw new Error(`no method ${method}`);
      return Response.json({ ok: true, value: (await fn(...args)) ?? null });
    } catch (error) {
      return Response.json({ ok: false, error: String(error) });
    }
  },
};
