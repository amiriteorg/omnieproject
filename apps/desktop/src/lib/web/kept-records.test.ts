import { describe, expect, it } from "vitest";
import type { RecordHead } from "../records.ts";
import { FRESH, keptRecords } from "./kept-records.ts";

// What the pages keep of the organization's records, against a small portal of invented ones: how often it is asked, and
// that nothing old is ever shown past what the module promises.

const ORG = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;

function firm(records: number) {
  let time = 1_000_000;
  let mark = 1;
  let refuse: { status: number; body: unknown } | null = null;
  const asked: string[] = [];
  const kept = new Map<string, { head: RecordHead; body: unknown }>();
  const put = (n: number, version: number) => {
    const at = `2026-12-01T10:00:0${version}.000Z`;
    const head = { kind: "stade", id: id(n), project: "017", title: `T${n}`, version, state: "draft", createdAt: at, createdBy: "u1", updatedAt: at, updatedBy: "u1", approvedAt: null, approvedBy: null, approvedRole: null, approvedNote: null } as RecordHead; // biome-ignore format: one record
    kept.set(id(n), { head, body: { n, version } });
  };
  for (let n = 0; n < records; n++) put(n, 1);
  const portal = keptRecords(
    ORG,
    async (url, init) => {
      asked.push(`${init.method ?? "GET"} ${url}`);
      if (refuse) return new Response(JSON.stringify(refuse.body), { status: refuse.status });
      const answer = (body: unknown) =>
        new Response(JSON.stringify(body), { headers: { "omnie-organization": ORG, "omnie-mark": String(mark) } });
      const at = new URL(url, "https://portal.invalid");
      if (init.method === "PUT") {
        const which = at.pathname.split("/").at(-1) ?? "";
        const n = Number(which.slice(-12));
        put(n, (kept.get(which)?.head.version ?? 0) + 1);
        mark++;
        return new Response(JSON.stringify({ record: kept.get(which)?.head, names: {} }), { headers: { "omnie-organization": ORG } });
      }
      const ids = at.searchParams.get("ids")?.split(",");
      if (ids) return answer({ records: ids.flatMap((x) => kept.get(x) ?? []), names: {}, cut: false });
      const one = kept.get(at.pathname.split("/").at(-1) ?? "");
      if (one) return answer({ ...one, names: {} });
      if (at.pathname === "/api/records/stade") return answer({ records: [...kept.values()].map((k) => k.head), names: {} });
      if (at.pathname === "/api/records-mark") return answer({ ok: true });
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    },
    () => time,
  );
  /** As a page reads a list: its heads, then each record. */
  const open = async () => {
    const heads = await portal.list("stade");
    if (!heads.ok) return heads.failure.code;
    const all = await Promise.all(heads.value.records.map((h) => portal.get("stade", h.id)));
    return all.map((r) => (r.ok ? (r.value.body as { version: number }).version : r.failure.code));
  };
  return {
    portal,
    asked,
    open,
    later: (ms: number) => {
      time += ms;
    },
    /** A colleague saves one. */
    colleague: (n: number) => {
      put(n, (kept.get(id(n))?.head.version ?? 0) + 1);
      mark++;
    },
    remove: (n: number) => kept.delete(id(n)),
    refuse: (status: number, body: unknown) => {
      refuse = { status, body };
    },
    since: () => asked.splice(0),
  };
}

describe("what the pages keep of the records", () => {
  it("asks for a list and its records in two requests, not one for each", async () => {
    const f = firm(60);
    expect(await f.open()).toHaveLength(60);
    expect(f.since()).toHaveLength(2);
    // More than one answer has room to be asked for: in parts.
    const many = firm(230);
    expect(await many.open()).toHaveLength(230);
    expect(many.since()).toHaveLength(4);
  });

  it("opened again, asks for nothing while the mark is known; then only for the mark", async () => {
    const f = firm(20);
    await f.open();
    f.since();
    f.later(FRESH - 1);
    expect(await f.open()).toHaveLength(20);
    expect(f.since()).toEqual([]);
    f.later(2);
    expect(await f.open()).toHaveLength(20);
    expect(f.since()).toEqual(["GET /api/records-mark"]);
  });

  it("a colleague's change is there once the mark is asked for, and only that record is read again", async () => {
    const f = firm(20);
    await f.open();
    f.since();
    f.colleague(3);
    f.later(FRESH + 1);
    const versions = await f.open();
    expect(Array.isArray(versions) && versions.filter((v) => v === 2)).toHaveLength(1);
    expect(f.since()).toEqual(["GET /api/records-mark", "GET /api/records/stade", `GET /api/records/stade/${id(3)}`]);
  });

  it("this page's own save is in what it reads next, at once", async () => {
    const f = firm(5);
    await f.open();
    f.since();
    f.later(1);
    await f.portal.save("stade", id(2), 1, { title: "T", project: "017", body: {}, note: null });
    f.later(1);
    expect(await f.open()).toEqual([1, 1, 2, 1, 1]);
    expect(f.since().filter((x) => x.startsWith("GET /api/records/stade"))).toEqual([
      "GET /api/records/stade",
      `GET /api/records/stade/${id(2)}`,
    ]);
  });

  it("a list being read as this page saves is never kept as if it had the save in it", async () => {
    const f = firm(5);
    const before = f.portal.list("stade");
    await f.portal.save("stade", id(2), 1, { title: "T", project: "017", body: {}, note: null });
    await before;
    f.later(1);
    expect(await f.open()).toEqual([1, 1, 2, 1, 1]);
  });

  it("tells who listens of another's change, and not of its own", async () => {
    const f = firm(3);
    let told = 0;
    f.portal.listen(() => told++);
    await f.open();
    f.later(1);
    await f.portal.look();
    expect(told).toBe(0);
    await f.portal.save("stade", id(1), 1, { title: "T", project: "017", body: {}, note: null });
    f.later(1);
    await f.portal.look();
    expect(told).toBe(0);
    f.colleague(0);
    f.later(1);
    await f.portal.look();
    expect(told).toBe(1);
  });

  it("two parts of a page asking for the same at once ask once", async () => {
    const f = firm(3);
    const [a, b] = await Promise.all([f.portal.list("stade"), f.portal.list("stade")]);
    expect(a).toBe(b);
    expect(f.since()).toHaveLength(1);
  });

  it("one that isn't there any more says so, and the others are read", async () => {
    const f = firm(3);
    const heads = await f.portal.list("stade");
    f.remove(1);
    const all = await Promise.all((heads.ok ? heads.value.records : []).map((h) => f.portal.get("stade", h.id)));
    expect(all.map((r) => (r.ok ? "read" : r.failure.code))).toEqual(["read", "not-found", "read"]);
  });

  it("signed out, or in another organization, nothing kept is shown", async () => {
    for (const [status, error, code] of [
      [401, "unauthenticated", "signed-out"],
      [409, "organization_changed", "organization-changed"],
    ] as const) {
      const f = firm(3);
      await f.open();
      f.refuse(status, { error });
      f.later(FRESH + 1);
      expect(await f.open()).toBe(code);
      // Nor by a record asked for on its own.
      const one = await f.portal.get("stade", id(0));
      expect(one.ok ? "read" : one.failure.code).toBe(code);
    }
  });

  it("a role taken away takes what was read with it", async () => {
    const f = firm(3);
    await f.open();
    f.refuse(403, { error: "forbidden" });
    f.later(FRESH + 1);
    expect(await f.open()).toBe("forbidden");
    const one = await f.portal.get("stade", id(0));
    expect(one.ok ? "read" : one.failure.code).toBe("forbidden");
  });
});
