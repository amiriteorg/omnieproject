// The organization store as Cloudflare runs it (ADR-0010): the real OrgStore class, a SQLite-backed Durable Object in workerd
// (wrangler's unstable_startWorker on test/workerd/), called over RPC. store.ptest.ts tries the same code on Node's SQLite; this
// shows the Durable Object's adapter (sql.exec, transactionSync, the migration in blockConcurrencyWhile) and the schema's
// triggers hold in Cloudflare's SQLite too. Local only: no network beyond localhost. Invented data only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_startWorker } from "wrangler";

let worker: Awaited<ReturnType<typeof unstable_startWorker>>;
beforeAll(async () => {
  worker = await unstable_startWorker({
    config: join(import.meta.dirname, "workerd", "wrangler.jsonc"),
    dev: { server: { hostname: "127.0.0.1", port: 0 }, inspector: false, watch: false, logLevel: "warn", persist: false },
  });
  await worker.ready;
});
afterAll(() => worker?.dispose());

type Answer =
  | { ok: true; value: Record<string, unknown> & { ok?: boolean; error?: string; head?: Record<string, unknown> } }
  | { ok: false; error: string };

/** One RPC call on an organization's store. Each test names its own organizations, so tests don't share a store. */
async function call(org: string, method: string, ...args: unknown[]) {
  const answer = (await (
    await worker.fetch("http://store/", { method: "POST", body: JSON.stringify({ org, method, args }) })
  ).json()) as Answer;
  if (!answer.ok) throw new Error(answer.error);
  return answer.value;
}

const anna = { id: "user-anna", name: "Anna Invented" };
const bo = { id: "user-bo", name: "Bo Invented" };
const AT = "2026-12-14T09:00:00.000Z";

async function calculation(org: string): Promise<string> {
  const made = await call(org, "create", {
    kind: "calculation",
    project: "017",
    title: "T",
    body: { n: 1 },
    note: null,
    actor: anna,
    at: AT,
  });
  expect(made).toMatchObject({ ok: true, head: { version: 1, state: "draft" } });
  return made.head?.id as string;
}

describe("the store in workerd", () => {
  it("keeps versions, refuses a stale save, and freezes on approval", async () => {
    const id = await calculation("org-versions");
    const save = (expected: number, body: unknown) =>
      call("org-versions", "save", { kind: "calculation", id, expected, project: "017", title: "T", body, note: null, actor: bo, at: AT });
    expect(await save(1, { n: 2 })).toMatchObject({ ok: true, head: { version: 2 } });
    expect(await save(1, { n: 3 })).toMatchObject({ ok: false, error: "conflict", head: { version: 2 } });
    expect(await call("org-versions", "get", "calculation", id, 1)).toMatchObject({ body: { n: 1 } });
    // The kind read whole, in one call: each record at its head, with that version's body.
    expect(await call("org-versions", "newest", "calculation")).toEqual({
      records: [
        expect.objectContaining({
          head: expect.objectContaining({ id, version: 2 }),
          shown: expect.objectContaining({ version: 2 }),
          body: { n: 2 },
        }),
      ],
      cut: false,
    });
    // By project (json_each) and by the month its body names (json_extract), as Cloudflare's SQLite runs them.
    expect(await call("org-versions", "newest", "calculation", { projects: ["017"] })).toMatchObject({ records: [{ body: { n: 2 } }] });
    expect(await call("org-versions", "newest", "calculation", { projects: ["018"] })).toEqual({ records: [], cut: false });
    expect(await call("org-versions", "newest", "calculation", { month: "2026-12" })).toEqual({ records: [], cut: false });
    expect(await call("org-versions", "projects", ["calculation"])).toEqual({ numbers: ["017"], cut: false });
    expect(
      await call("org-versions", "approve", { kind: "calculation", id, expected: 2, actor: bo, role: "finance", note: "Solgt", at: AT }),
    ).toMatchObject({
      ok: true,
      head: { state: "approved" },
    });
    expect(await save(2, { n: 4 })).toMatchObject({ ok: false, error: "approved" });
    const audit = (await call("org-versions", "audit", 10)) as unknown as { action: string; actor: string; role: string | null }[];
    expect(audit.map((e) => [e.action, e.actor, e.role])).toEqual([
      ["approve", bo.id, "finance"],
      ["save", bo.id, null],
      ["create", anna.id, null],
    ]);
  });

  it("gives each organization its own database", async () => {
    await calculation("org-one");
    expect(await call("org-one", "list", "calculation")).toHaveLength(1);
    expect(await call("org-two", "list", "calculation")).toHaveLength(0);
  });

  it("keeps the schema's rules against SQL that goes around the code", async () => {
    const id = await calculation("org-rules");
    const refused = async (statement: string, code: string) =>
      expect(await call("org-rules", "probe", statement)).toMatchObject({ ok: false, error: expect.stringContaining(code) });
    await refused("DELETE FROM audit_event", "OMN04");
    await refused("UPDATE audit_event SET actor = 'x'", "OMN04");
    await refused(`UPDATE record_version SET body = '{}' WHERE id = '${id}'`, "OMN04");
    await refused(`DELETE FROM record_version WHERE id = '${id}'`, "OMN04");
    await refused(`DELETE FROM record WHERE id = '${id}'`, "OMN05");
    await refused(`UPDATE record SET version = 3 WHERE id = '${id}'`, "OMN03");
    await call("org-rules", "approve", { kind: "calculation", id, expected: 1, actor: bo, role: "finance", note: "Solgt", at: AT });
    await refused(`UPDATE record SET version = 2, title = 'x' WHERE id = '${id}'`, "OMN01");
    expect(await call("org-rules", "probe", "SELECT n FROM schema_migration")).toEqual({
      ok: true,
      rows: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }],
    });
  });

  it("undoes a whole write when one of its statements is refused", async () => {
    const id = await calculation("org-rollback");
    const answer = await call("org-rollback", "probeTransaction", [
      `UPDATE record SET version = 2, updated_at = '${AT}', updated_by = 'x' WHERE id = '${id}'`,
      `DELETE FROM record WHERE id = '${id}'`,
    ]);
    expect(answer).toMatchObject({ ok: false, error: expect.stringContaining("OMN05") });
    expect(await call("org-rollback", "get", "calculation", id)).toMatchObject({ head: { version: 1 } });
  });
});
