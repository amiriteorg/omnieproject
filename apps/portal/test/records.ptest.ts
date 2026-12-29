// The organization's records over HTTP (ADR-0010): who may read, write and approve each kind, that a request reaches only its
// session's organization's store, and how a save that lost a race or came after approval is answered. Invented data only.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RECORD_BODY_BYTES } from "../src/records.ts";
import { createWorld, type Person, type World } from "./world.ts";

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());
beforeEach(() => world.reset());

/** A calculation in module 1's format (@omnie/finance): one group of the given lines, counted twice, at a markup of 1.6. */
function calculationBody(lines: readonly Record<string, unknown>[]) {
  return {
    format: 1,
    currency: "DKK",
    pricing: { rule: "markup", factor: "1.6", roundTo: "1" },
    budgetLines: [{ number: "1", name: "Stål" }],
    groups: [{ id: "a", name: "Type A", count: "2", lines }],
  };
}
const EMPTIED = calculationBody([]);

const CALCULATION = {
  title: "Testvej 1, tilbud",
  project: "017",
  body: calculationBody([{ id: "a1", kind: "item", text: "Værn", quantity: "7.1", unit: "m", unitCost: "1550", budgetLine: "1" }]),
};

async function team() {
  const { orgId, admin } = await world.organization("Alpha", "admin@alpha.test");
  const sales = await world.join(admin, orgId, "sales@alpha.test", "sales", "Sara Sales");
  const finance = await world.join(admin, orgId, "finance@alpha.test", "finance", "Finn Finance");
  return { orgId, admin, sales, finance };
}

async function created(person: Person) {
  const r = await person.client.post("/api/records/calculation", CALCULATION);
  expect(r.status).toBe(201);
  return r.json.record as { id: string; version: number };
}

describe("reading many at once, and only when something has changed", () => {
  it("gives the records asked for by ID in one answer, and no one else's", async () => {
    const { sales, admin } = await team();
    const other = await world.organization("Beta", "admin@beta.test");
    const [one, two] = [await created(sales), await created(sales)];
    const path = `/api/records/calculation?ids=${one.id},${two.id}`;
    const got = await admin.client.get(path);
    expect(got.status).toBe(200);
    expect(got.json.records.map((r: { head: { id: string } }) => r.head.id).sort()).toEqual([one.id, two.id].sort());
    // The same as each on its own.
    const alone = await admin.client.get(`/api/records/calculation/${one.id}`);
    const { names, ...record } = alone.json;
    expect(got.json.records.find((r: { head: { id: string } }) => r.head.id === one.id)).toEqual(record);
    expect([got.json.names, got.json.cut]).toEqual([names, false]);
    expect((await other.admin.client.get(path)).json.records).toEqual([]);
    expect((await admin.client.get("/api/records/calculation?ids=x")).json.error).toBe("bad_ids");
    const many = Array.from({ length: 101 }, () => crypto.randomUUID()).join(",");
    expect((await admin.client.get(`/api/records/calculation?ids=${many}`)).json.error).toBe("bad_ids");
  });

  it("a fitter gets their own hours by ID, never a colleague's", async () => {
    const { orgId, admin } = await team();
    const anna = await world.join(admin, orgId, "anna@alpha.test", "fitter", "Anna Fitter");
    const bo = await world.join(admin, orgId, "bo@alpha.test", "fitter", "Bo Fitter");
    const sheet = async (who: typeof anna, name: string) => {
      const body = { format: 1, person: who.userId, name, month: "2026-11", days: [] };
      const made = await who.client.post("/api/records/timesheet", { title: "Timer", project: null, body });
      expect(made.status).toBe(201);
      return made.json.record.id as string;
    };
    const [hers, his] = [await sheet(anna, "Anna Fitter"), await sheet(bo, "Bo Fitter")];
    const got = await anna.client.get(`/api/records/timesheet?ids=${hers},${his}`);
    expect(got.json.records.map((r: { head: { id: string } }) => r.head.id)).toEqual([hers]);
    expect((await anna.client.get(`/api/records/calculation?ids=${hers}`)).status).toBe(403);
  });

  it("an answer has the organization's mark: the same until someone writes, and another's writing never shows in it", async () => {
    const { sales, finance } = await team();
    const other = await world.organization("Beta", "admin@beta.test");
    const markOf = async (person: Person, path = "/api/records-mark") => {
      const got = await person.client.get(path);
      expect(got.status).toBe(200);
      return got.headers.get("omnie-mark");
    };
    const first = await markOf(sales);
    expect(first).toMatch(/^[\d.]+$/);
    expect(await markOf(finance, "/api/records/budget")).toBe(first);
    const theirs = await markOf(other.admin);
    await created(sales);
    const second = await markOf(finance);
    expect(second).not.toBe(first);
    expect(await markOf(sales, "/api/quotes")).toBe(second);
    expect(await markOf(other.admin)).toBe(theirs);
  });
});

describe("a calculation", () => {
  it("is made by sales, read back with who made it, and listed by project", async () => {
    const { sales, admin } = await team();
    const record = await created(sales);
    expect(record).toMatchObject({ version: 1, state: "draft", project: "017", title: "Testvej 1, tilbud" });

    const got = await admin.client.get(`/api/records/calculation/${record.id}`);
    expect(got.status).toBe(200);
    expect(got.json.body).toEqual({ ...CALCULATION.body, figures: expect.objectContaining({ cost: "22010", price: "35216" }) });
    expect(got.json.names).toEqual({ [sales.userId]: "Sara Sales" });

    expect((await admin.client.get("/api/records/calculation?project=017")).json.records).toHaveLength(1);
    expect((await admin.client.get("/api/records/calculation?project=018")).json.records).toHaveLength(0);
  });

  it("a save from the head adds a version; one from an older version is answered 409 with who saved in between", async () => {
    const { sales, finance } = await team();
    const { id } = await created(sales);
    const path = `/api/records/calculation/${id}`;
    const first = await finance.client.request(path, {
      method: "PUT",
      json: { ...CALCULATION, version: 1, body: EMPTIED, note: "Ryddet" },
    });
    expect(first).toMatchObject({ status: 200, json: { record: { version: 2, updatedBy: finance.userId } } });

    const late = await sales.client.request(path, { method: "PUT", json: { ...CALCULATION, version: 1 } });
    expect(late.status).toBe(409);
    expect(late.json).toMatchObject({ error: "version_conflict", record: { version: 2, updatedBy: finance.userId } });
    expect(late.json.names[finance.userId]).toBe("Finn Finance");

    expect((await sales.client.get(path)).json.body).toMatchObject({ ...EMPTIED, figures: { cost: "0", price: "0" } });
    expect((await sales.client.get(`${path}?version=1`)).json.body).toMatchObject(CALCULATION.body);
    const history = await sales.client.get(`${path}/history`);
    expect(history.json.versions.map((v: { version: number; note: string | null }) => [v.version, v.note])).toEqual([
      [2, "Ryddet"],
      [1, null],
    ]);
  });

  it("is made and approved by an administrator who is management as well, and by one who isn't, neither", async () => {
    const { orgId, admin, sales } = await team();
    const as = async (officeRole?: string) =>
      expect(
        (await admin.client.patch(`/api/organizations/${orgId}/members/${admin.userId}`, { role: "organization-admin", officeRole }))
          .status,
      ).toBe(200);
    const make = () => admin.client.post("/api/records/calculation", CALCULATION);
    const { id } = await created(sales);
    const approve = (version = 1) => admin.client.post(`/api/records/calculation/${id}/approve`, { version, note: "Solgt" });
    expect([(await make()).status, (await approve()).status]).toEqual([403, 403]);
    // Sales as well: a calculation of their own, but no approval.
    await as("sales");
    expect([(await make()).status, (await approve()).status]).toEqual([201, 403]);
    await as("management");
    expect((await make()).status).toBe(201);
    expect((await admin.client.get("/api/crew-plan")).status).toBe(200);
    // The approval keeps the role that let them.
    expect(await approve()).toMatchObject({
      status: 200,
      json: { record: { state: "approved", approvedBy: admin.userId, approvedRole: "management" } },
    });
    await as();
    expect([(await make()).status, (await admin.client.get("/api/crew-plan")).status]).toEqual([403, 403]);
  });

  it("approved by finance at the version they saw, it is frozen", async () => {
    const { sales, finance } = await team();
    const { id } = await created(sales);
    const path = `/api/records/calculation/${id}`;
    expect((await sales.client.post(`${path}/approve`, { version: 1, note: "Solgt" })).status).toBe(403);
    expect((await finance.client.post(`${path}/approve`, { version: 2, note: "Solgt" })).json.error).toBe("version_conflict");
    expect((await finance.client.post(`${path}/approve`, { version: 1 })).json.error).toBe("bad_note");
    expect((await finance.client.post(`${path}/approve`, { version: 1, note: "  " })).json.error).toBe("bad_note");
    expect(await finance.client.post(`${path}/approve`, { version: 1, note: " Solgt til kunden " })).toMatchObject({
      status: 200,
      json: { record: { state: "approved", approvedBy: finance.userId, approvedRole: "finance", approvedNote: "Solgt til kunden" } },
    });
    const after = await sales.client.request(path, { method: "PUT", json: { ...CALCULATION, version: 1 } });
    expect(after).toMatchObject({ status: 409, json: { error: "record_approved" } });
  });
});

describe("where a quote stands (ADR-0010 amendment 3)", () => {
  // The world's clock says which day it is: long past for these days.
  const quote = (calculation: string, over: object = {}) => ({
    title: "Testvej 1, tilbud",
    project: null,
    body: { format: 1, calculation, sent: null, followUp: null, decided: null, source: null, ...over },
  });
  const SENT = { sent: { on: "2026-01-05", version: 1 }, followUp: "2026-01-19" };

  it("is kept beside its calculation by who writes one, on an approved one too, and listed with its price and customer", async () => {
    const { orgId, admin, sales, finance } = await team();
    const { id } = await created(sales);
    const auditor = await world.join(admin, orgId, "auditor@alpha.test", "auditor", "Rie Revisor");
    expect((await sales.client.get("/api/quotes")).json).toMatchObject({
      cut: false,
      quotes: [{ head: { id, title: "Testvej 1, tilbud" }, price: "35216", currency: "DKK", quote: null, customer: null }],
      names: { [sales.userId]: "Sara Sales" },
    });
    const made = await sales.client.post("/api/records/quote", quote(id, SENT));
    expect(made).toMatchObject({ status: 201, json: { record: { version: 1, project: null } } });
    await sales.client.request(`/api/customers/${id}`, {
      method: "PUT",
      json: { text: "Eksempel Boligforening\nPrøvevej 12", revision: 0 },
    });
    await finance.client.post(`/api/records/calculation/${id}/approve`, { version: 1, note: "Solgt" });
    const path = `/api/records/quote/${made.json.record.id}`;
    const won = { ...quote(id, { ...SENT, decided: { outcome: "won", on: "2026-01-08" } }), version: 1 };
    expect((await auditor.client.request(path, { method: "PUT", json: won })).status).toBe(403);
    expect((await sales.client.request(path, { method: "PUT", json: won })).status).toBe(200);
    expect((await finance.client.post(`${path}/approve`, { version: 2, note: "Solgt" })).status).toBe(403);
    const listed = (await auditor.client.get("/api/quotes")).json;
    // The first line of the customer, never the address; and none of the calculation's lines.
    expect(listed.quotes).toMatchObject([
      { head: { state: "approved" }, customer: "Eksempel Boligforening", quote: { id: made.json.record.id, version: 2, body: won.body } },
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/Prøvevej|Værn/);
  });

  it("is one for each calculation there is, of a version it has, on a day that has come", async () => {
    const { sales } = await team();
    const { id } = await created(sales);
    const post = (json: object) => sales.client.post("/api/records/quote", json);
    expect((await post(quote("00000000-0000-4000-8000-000000000000"))).json).toEqual({
      error: "bad_basis",
      problem: "quote-no-calculation",
    });
    expect((await post(quote(id, { sent: { on: "2026-01-05", version: 2 } }))).json).toEqual({
      error: "bad_basis",
      problem: "quote-no-version",
    });
    expect((await post(quote(id, { sent: { on: "2099-01-05", version: 1 } }))).json).toEqual({
      error: "bad_basis",
      problem: "quote-ahead",
    });
    // Who it is to has no place in a record that keeps every version.
    expect((await post(quote(id, { customer: "Eksempel Boligforening" }))).json).toMatchObject({ error: "bad_record" });
    expect((await post(quote(id))).status).toBe(201);
    expect((await post(quote(id))).json).toEqual({ error: "bad_basis", problem: "quote-exists" });
  });

  it("is the organization's own, and never a fitter's", async () => {
    const { orgId, admin, sales } = await team();
    const { id } = await created(sales);
    await sales.client.post("/api/records/quote", quote(id, SENT));
    const other = await world.organization("Beta", "admin@beta.test");
    expect((await other.admin.client.get("/api/quotes")).json.quotes).toEqual([]);
    const fitter = await world.join(admin, orgId, "fitter@alpha.test", "fitter", "Mads Montør");
    expect((await fitter.client.get("/api/quotes")).status).toBe(403);
    expect((await fitter.client.get("/api/records/quote")).status).toBe(403);
  });
});

describe("a calculation's offer number (ADR-0010 amendment 5)", () => {
  it("is given once by who writes calculations, and read by the office", async () => {
    const { orgId, admin, sales, finance } = await team();
    const auditor = await world.join(admin, orgId, "auditor@alpha.test", "auditor", "Rie Revisor");
    const first = await created(sales);
    const second = await created(sales);
    const path = (id: string) => `/api/offer-number/${id}`;
    // The year the world's clock is in, in Denmark.
    const listed = async () =>
      Object.fromEntries(
        (await sales.client.get("/api/quotes")).json.quotes.map((q: { head: { id: string }; number: unknown }) => [q.head.id, q.number]),
      );
    expect((await sales.client.get(path(first.id))).json).toEqual({ number: null });
    expect(await listed()).toEqual({ [first.id]: null, [second.id]: null });
    expect((await auditor.client.post(path(first.id), {})).status).toBe(403);
    const given = await sales.client.post(path(first.id), {});
    expect(given.status).toBe(200);
    expect(given.json.number).toMatch(/^20\d\d-001$/);
    const year = given.json.number.slice(0, 4);
    // Asked again, by anyone: the same. The next offer: the next number.
    expect((await finance.client.post(path(first.id), {})).json).toEqual({ number: `${year}-001` });
    expect((await finance.client.post(path(second.id), {})).json).toEqual({ number: `${year}-002` });
    expect((await auditor.client.get(path(second.id))).json).toEqual({ number: `${year}-002` });
    expect(await listed()).toEqual({ [first.id]: `${year}-001`, [second.id]: `${year}-002` });
  });

  it("is the organization's own series, of its own calculations, and never a fitter's", async () => {
    const { orgId, admin, sales } = await team();
    const { id } = await created(sales);
    const mine = await sales.client.post(`/api/offer-number/${id}`, {});
    const other = await world.organization("Beta", "admin@beta.test");
    const theirs = await world.join(other.admin, other.orgId, "sales@beta.test", "sales", "Sofie Sales");
    // Another organization's calculation is not found, read or numbered.
    expect((await theirs.client.get(`/api/offer-number/${id}`)).status).toBe(404);
    expect((await theirs.client.post(`/api/offer-number/${id}`, {})).status).toBe(404);
    const own = await created(theirs);
    expect((await theirs.client.post(`/api/offer-number/${own.id}`, {})).json).toEqual({ number: mine.json.number });
    const fitter = await world.join(admin, orgId, "fitter@alpha.test", "fitter", "Mads Montør");
    expect((await fitter.client.get(`/api/offer-number/${id}`)).status).toBe(403);
    expect((await fitter.client.post(`/api/offer-number/${id}`, {})).status).toBe(403);
  });
});

describe("who a calculation's offer is to", () => {
  const WHO = "Eksempel Boligforening\nPrøvevej 12";
  const put = (person: Person, id: string, json: unknown) => person.client.request(`/api/customers/${id}`, { method: "PUT", json });

  it("is written by who writes calculations, read by the office, and blanked by an administrator too", async () => {
    const { orgId, admin, sales, finance } = await team();
    const auditor = await world.join(admin, orgId, "auditor@alpha.test", "auditor", "Rie Revisor");
    const { id } = await created(sales);
    expect(await finance.client.get(`/api/customers/${id}`)).toMatchObject({
      status: 200,
      json: { customer: { text: null, revision: 0 } },
    });
    expect(await put(sales, id, { text: ` ${WHO} `, revision: 0 })).toMatchObject({
      status: 200,
      json: { customer: { text: WHO, revision: 1 } },
    });
    expect((await auditor.client.get(`/api/customers/${id}`)).json.customer).toMatchObject({ text: WHO, byName: "Sara Sales" });
    expect((await put(auditor, id, { text: null, revision: 1 })).status).toBe(403);
    expect((await put(admin, id, { text: "En anden", revision: 1 })).status).toBe(403);
    expect(await put(finance, id, { text: "Fra en ældre", revision: 0 })).toMatchObject({
      status: 409,
      json: { error: "customer_conflict", customer: { text: WHO } },
    });
    expect(await put(admin, id, { text: null, revision: 1 })).toMatchObject({
      status: 200,
      json: { customer: { text: null, revision: 2 } },
    });
  });

  it("isn't in the calculation, its history or the audit trail", async () => {
    const { sales, finance } = await team();
    const { id } = await created(sales);
    await put(sales, id, { text: WHO, revision: 0 });
    for (const path of [
      `/api/records/calculation/${id}`,
      `/api/records/calculation/${id}/history`,
      "/api/records/calculation",
      "/api/records-audit",
    ])
      expect(JSON.stringify((await finance.client.get(path)).json)).not.toContain("Boligforening");
  });

  it("is the organization's own, and never a fitter's", async () => {
    const { orgId, admin, sales } = await team();
    const { id } = await created(sales);
    await put(sales, id, { text: WHO, revision: 0 });
    const other = await world.organization("Beta", "admin@beta.test");
    expect((await other.admin.client.get(`/api/customers/${id}`)).status).toBe(404);
    const fitter = await world.join(admin, orgId, "fitter@alpha.test", "fitter", "Mads Montør");
    expect((await fitter.client.get(`/api/customers/${id}`)).status).toBe(403);
  });

  it("refuses what isn't a name and an address", async () => {
    const { sales } = await team();
    const { id } = await created(sales);
    for (const bad of [
      { text: "x".repeat(726), revision: 0 },
      { text: "a\tb", revision: 0 },
      { text: 5, revision: 0 },
      { text: WHO },
      { text: WHO, revision: -1 },
    ])
      expect((await put(sales, id, bad)).status).toBe(400);
  });
});

describe("a calculation's body", () => {
  it("is checked field by field, and refused with where it can't be read", async () => {
    const { sales } = await team();
    const body = calculationBody([{ id: "a1", kind: "item", text: "Værn", quantity: "7,1", unit: "m", unitCost: 1550, budgetLine: "1" }]);
    const r = await sales.client.post("/api/records/calculation", { ...CALCULATION, body });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe("bad_record");
    expect(r.json.problems).toEqual(
      expect.arrayContaining([
        { path: "groups.0.lines.0.quantity", problem: "not-a-number" },
        { path: "groups.0.lines.0.unitCost", problem: "not-a-number" },
      ]),
    );
    expect((await sales.client.post("/api/records/calculation", { ...CALCULATION, body: { types: [] } })).json.error).toBe("bad_record");
    expect((await sales.client.get("/api/records/calculation")).json.records).toEqual([]);
  });

  it("is kept with the figures the server worked out, never the ones it was sent", async () => {
    const { sales } = await team();
    const forged = { ...CALCULATION.body, figures: { cost: "1", price: "999999999", ratio: "99" } };
    const made = await sales.client.post("/api/records/calculation", { ...CALCULATION, body: forged });
    expect(made.status).toBe(201);
    const got = await sales.client.get(`/api/records/calculation/${made.json.record.id}`);
    // 7.1 × 1 550 = 11 005 a unit, two units: 22 010. At 1.6: 17 608 a unit, 35 216 in all.
    expect(got.json.body.figures).toMatchObject({ engine: "calc-1", cost: "22010", price: "35216", margin: "13206" });
    expect(got.json.body.figures.groups).toEqual([{ id: "a", unitCost: "11005", cost: "22010", unitPrice: "17608", price: "35216" }]);
  });
});

describe("who may do what", () => {
  it("an auditor and an organization administrator read but don't write", async () => {
    const { orgId, admin, sales } = await team();
    const auditor = await world.join(admin, orgId, "audit@alpha.test", "auditor");
    const { id } = await created(sales);
    for (const reader of [auditor, admin]) {
      expect((await reader.client.get(`/api/records/calculation/${id}`)).status).toBe(200);
      expect((await reader.client.post("/api/records/calculation", CALCULATION)).status).toBe(403);
      expect(
        (await reader.client.request(`/api/records/calculation/${id}`, { method: "PUT", json: { ...CALCULATION, version: 1 } })).status,
      ).toBe(403);
      expect((await reader.client.post(`/api/records/calculation/${id}/approve`, { version: 1, note: "Solgt" })).status).toBe(403);
    }
  });

  it("an integration administrator doesn't see records", async () => {
    const { orgId, admin, sales } = await team();
    const integration = await world.join(admin, orgId, "int@alpha.test", "integration-admin");
    const { id } = await created(sales);
    expect((await integration.client.get("/api/records/calculation")).status).toBe(403);
    expect((await integration.client.get(`/api/records/calculation/${id}`)).status).toBe(403);
  });

  it("the audit trail is for administration, management, finance and auditors, not sales", async () => {
    const { sales, finance, admin } = await team();
    const { id } = await created(sales);
    await finance.client.post(`/api/records/calculation/${id}/approve`, { version: 1, note: "Solgt" });
    expect((await sales.client.get("/api/records-audit")).status).toBe(403);
    const trail = await admin.client.get("/api/records-audit");
    expect(trail.status).toBe(200);
    expect(
      trail.json.events.map((e: { action: string; actor: string; role: string | null; note: string | null }) => [
        e.action,
        e.actor,
        e.role,
        e.note,
      ]),
    ).toEqual([
      ["approve", finance.userId, "finance", "Solgt"],
      ["create", sales.userId, null, null],
    ]);
  });

  it("without a session nothing is answered", async () => {
    const r = await world.anonymous().get("/api/records/calculation");
    expect(r.status).toBe(401);
    expect(world.stores.asked).toEqual([]);
  });

  it("an unknown kind is not found", async () => {
    const { sales } = await team();
    expect((await sales.client.get("/api/records/invoice")).status).toBe(404);
    expect((await sales.client.post("/api/records/invoice", CALCULATION)).status).toBe(404);
  });
});

describe("one organization's records", () => {
  it("are reached only through its own sessions, whatever the request names", async () => {
    const alpha = await team();
    const beta = await world.organization("Beta", "admin@beta.test");
    const betaSales = await world.join(beta.admin, beta.orgId, "sales@beta.test", "sales");
    const { id } = await created(alpha.sales);

    world.stores.asked.length = 0;
    expect((await betaSales.client.get(`/api/records/calculation/${id}`)).status).toBe(404);
    expect((await betaSales.client.get("/api/records/calculation")).json.records).toEqual([]);
    const put = await betaSales.client.request(`/api/records/calculation/${id}`, { method: "PUT", json: { ...CALCULATION, version: 1 } });
    expect(put.status).toBe(404);
    expect((await betaSales.client.get(`/api/records/calculation?org=${alpha.orgId}`)).json.records).toEqual([]);
    expect(new Set(world.stores.asked)).toEqual(new Set([beta.orgId]));
  });

  it("a page that names another organization than the session's (switched in another tab) is refused, and nothing is written", async () => {
    const alpha = await team();
    const beta = await world.organization("Beta", "admin@beta.test");
    await world.env.DB.prepare("INSERT INTO memberships (user_id, org_id, role, created_at) VALUES (?1, ?2, 'finance', ?3)")
      .bind(alpha.finance.userId, beta.orgId, world.time + 1)
      .run();
    const { id } = await created(alpha.finance);
    // The page shows Alpha; another tab switches the session to Beta.
    expect((await alpha.finance.client.post("/api/session/organization", { organizationId: beta.orgId })).status).toBe(200);
    const page = { "omnie-organization": alpha.orgId };

    world.stores.asked.length = 0;
    const create = await alpha.finance.client.post("/api/records/calculation", CALCULATION, page);
    expect(create).toMatchObject({ status: 409, json: { error: "organization_changed" } });
    expect(create.headers.get("omnie-organization")).toBe(beta.orgId);
    for (const r of [
      await alpha.finance.client.get("/api/records/calculation", page),
      await alpha.finance.client.request(`/api/records/calculation/${id}`, {
        method: "PUT",
        json: { ...CALCULATION, version: 1 },
        headers: page,
      }),
      await alpha.finance.client.post(`/api/records/calculation/${id}/approve`, { version: 1, note: "Solgt" }, page),
    ]) {
      expect(r).toMatchObject({ status: 409, json: { error: "organization_changed" } });
    }
    expect(world.stores.asked).toEqual([]);

    // Named as the session's, it is answered, and says whose it is.
    const listed = await alpha.finance.client.get("/api/records/calculation", { "omnie-organization": beta.orgId });
    expect(listed).toMatchObject({ status: 200, json: { records: [] } });
    expect(listed.headers.get("omnie-organization")).toBe(beta.orgId);
  });
});

describe("what a write must be", () => {
  it("is refused without the portal's Origin, and nothing is written", async () => {
    const { sales } = await team();
    const r = await sales.client.request("/api/records/calculation", { json: CALCULATION, bare: true });
    expect(r.status).toBe(403);
    expect((await sales.client.get("/api/records/calculation")).json.records).toEqual([]);
  });

  it("a body past the bound, or nested past the bound, is refused", async () => {
    const { sales } = await team();
    const big = { ...CALCULATION, body: { text: "x".repeat(RECORD_BODY_BYTES) } };
    expect(await sales.client.post("/api/records/calculation", big)).toMatchObject({ status: 400, json: { error: "bad_body" } });
    let deep: Record<string, unknown> = {};
    for (let i = 0; i < 30; i++) deep = { d: deep };
    expect(await sales.client.post("/api/records/calculation", { ...CALCULATION, body: deep })).toMatchObject({
      status: 400,
      json: { error: "bad_body" },
    });
    // Larger than the portal's other writes may be, and still within a record's bound: two groups of 150 long lines.
    const groups = [0, 1].map((g) => ({
      id: `g${g}`,
      name: "Type",
      count: "1",
      lines: Array.from({ length: 150 }, (_, i) => ({
        id: `l${g}-${i}`,
        kind: "item",
        text: "x".repeat(180),
        quantity: "1",
        unit: "stk",
        unitCost: "10",
        budgetLine: "1",
      })),
    }));
    const large = { ...CALCULATION, body: { ...calculationBody([]), groups } };
    expect(JSON.stringify(large).length).toBeGreaterThan(64 * 1024);
    expect((await sales.client.post("/api/records/calculation", large)).status).toBe(201);
  });

  it("a title, project, note and version are checked", async () => {
    const { sales } = await team();
    const post = (json: unknown) => sales.client.post("/api/records/calculation", json);
    expect((await post({ ...CALCULATION, title: " " })).json.error).toBe("bad_title");
    expect((await post({ ...CALCULATION, title: "a\u0000b" })).json.error).toBe("bad_title");
    expect((await post({ ...CALCULATION, project: 17 })).json.error).toBe("bad_project");
    expect((await post({ ...CALCULATION, body: [1] })).json.error).toBe("bad_body");
    expect((await post({ ...CALCULATION, note: "x".repeat(501) })).json.error).toBe("bad_note");
    const { id } = await created(sales);
    const put = (json: unknown) => sales.client.request(`/api/records/calculation/${id}`, { method: "PUT", json });
    expect((await put({ ...CALCULATION })).json.error).toBe("bad_version");
    expect((await put({ ...CALCULATION, version: 0 })).json.error).toBe("bad_version");
    expect((await sales.client.get(`/api/records/calculation/${id}?version=x`)).json.error).toBe("bad_version");
  });

  it("without the store's binding, the records answer 503 and the rest of the portal works", async () => {
    const { sales } = await team();
    delete world.env.ORG_STORE;
    expect(await sales.client.get("/api/records/calculation")).toMatchObject({ status: 503, json: { error: "store_unavailable" } });
    expect((await sales.client.get("/api/session")).status).toBe(200);
  });
});

/** A budget in module 3's format (@omnie/finance): made from `basis`, with one budget line. */
function budgetBody(basis: { kind: string; id: string; version: number }, revenue = "35216", cost = "22010", reason = "") {
  return {
    format: 1,
    currency: "DKK",
    stage: basis.kind === "calculation" ? "original" : "revision",
    basis,
    revenue,
    lines: [{ number: "1", name: "Stål", cost }],
    reason,
  };
}

describe("a project's budget (module 3)", () => {
  async function sold() {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const calc = await created(t.sales);
    expect((await t.finance.client.post(`/api/records/calculation/${calc.id}/approve`, { version: 1, note: "Solgt" })).status).toBe(200);
    return { ...t, manager, calc: { kind: "calculation", id: calc.id, version: 1 } };
  }
  const make = (person: Person, body: unknown, project: string | null = "017") =>
    person.client.post("/api/records/budget", { title: "Testvej 1, budget", project, body });

  it("is made from the sold calculation by who runs the project, kept with the figures the server worked out", async () => {
    const { manager, sales, calc } = await sold();
    expect((await make(sales, budgetBody(calc))).status).toBe(403);
    const r = await make(manager, { ...budgetBody(calc), figures: { cost: "1", ratio: "99" } });
    expect(r.status).toBe(201);
    const got = await sales.client.get(`/api/records/budget/${r.json.record.id}`);
    expect(got.json.body.figures).toEqual({ engine: "omnie-budget-1", cost: "22010", margin: "13206", ratio: "37.5" });
  });

  it("belongs to a project, and is made only from that project's approved calculation", async () => {
    const { manager, sales, calc } = await sold();
    expect(await make(manager, budgetBody(calc), null)).toMatchObject({ status: 400, json: { error: "bad_project" } });
    const draft = await created(sales);
    const refused = async (body: unknown, project = "017") => (await make(manager, body, project)).json;
    expect(await refused(budgetBody({ kind: "calculation", id: draft.id, version: 1 }))).toEqual({
      error: "bad_basis",
      problem: "basis-not-approved",
    });
    expect((await refused(budgetBody(calc), "018")).problem).toBe("basis-other-project");
    expect((await refused(budgetBody({ ...calc, version: 2 }))).problem).toBe("basis-not-approved");
    expect((await refused(budgetBody({ ...calc, id: "0b9e41aa-0000-4000-8000-000000000009" }))).problem).toBe("basis-missing");
    expect((await refused({ ...budgetBody(calc), revenue: "-1" })).error).toBe("bad_record");
    expect((await manager.client.get("/api/records/budget?project=017")).json.records).toHaveLength(0);
  });

  it("approved, it is revised by a new budget that names it and says why; the chain can't fork", async () => {
    const { manager, finance, calc } = await sold();
    const first = (await make(manager, budgetBody(calc))).json.record;
    expect((await manager.client.post(`/api/records/budget/${first.id}/approve`, { version: 1, note: "Overdraget" })).status).toBe(403);
    expect((await finance.client.post(`/api/records/budget/${first.id}/approve`, { version: 1, note: "Overdraget" })).status).toBe(200);
    // The project has its budget: another original is refused, a revision is how it changes.
    expect((await make(manager, budgetBody(calc))).json.problem).toBe("budget-exists");
    const basis = { kind: "budget", id: first.id, version: 1 };
    expect((await make(manager, budgetBody(basis, "40000", "25000"))).json.error).toBe("bad_record");
    const a = (await make(manager, budgetBody(basis, "40000", "25000", "Tillæg 1"))).json.record;
    const b = (await make(manager, budgetBody(basis, "36000", "23000", "Tillæg 2"))).json.record;
    expect(a.version).toBe(1);
    // Two revisions of the same budget: the first approved is the project's budget, the other is refused as it is
    // approved, and saved again, never a fork.
    expect((await finance.client.post(`/api/records/budget/${a.id}/approve`, { version: 1, note: "Tillæg 1 godkendt" })).status).toBe(200);
    const late = await finance.client.post(`/api/records/budget/${b.id}/approve`, { version: 1, note: "Tillæg 2" });
    expect(late).toMatchObject({ status: 409, json: { error: "bad_basis", problem: "basis-not-newest" } });
    const resave = await manager.client.request(`/api/records/budget/${b.id}`, {
      method: "PUT",
      json: { title: "Testvej 1, budget", project: "017", version: 1, body: budgetBody(basis, "36000", "23000", "Tillæg 2") },
    });
    expect(resave.json.problem).toBe("basis-not-newest");
    const onTop = budgetBody({ kind: "budget", id: a.id, version: 1 }, "44000", "27000", "Tillæg 2, oven på 1");
    expect((await make(manager, onTop)).status).toBe(201);
    // An approved one is answered as approved, not checked again.
    expect((await finance.client.post(`/api/records/budget/${a.id}/approve`, { version: 1, note: "Igen" })).json.error).toBe(
      "record_approved",
    );
  });

  it("approved at a version it doesn't have yet, it is answered as any record is: with the head", async () => {
    const { manager, finance, calc } = await sold();
    const first = (await make(manager, budgetBody(calc))).json.record;
    const ahead = await finance.client.post(`/api/records/budget/${first.id}/approve`, { version: 2, note: "Overdraget" });
    expect(ahead).toMatchObject({ status: 409, json: { error: "version_conflict", record: { id: first.id, version: 1 } } });
    const missing = await finance.client.post(`/api/records/budget/${crypto.randomUUID()}/approve`, { version: 1, note: "Ja" });
    expect(missing.status).toBe(404);
  });
});

/** A change order in module 4's format (@omnie/finance): its number, where it stands, and one budget line's cost. */
function changeOrderBody(number: string, state = "submitted", revenue = "12000", cost = "8000") {
  return {
    format: 1,
    currency: "DKK",
    number,
    state,
    description: "Ekstra værn på altan 3.",
    revenue,
    lines: [{ number: "1", name: "Stål", cost }],
  };
}

describe("a project's change orders (module 4)", () => {
  async function crew() {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const auditor = await world.join(t.admin, t.orgId, "audit@alpha.test", "auditor", "Aud Itor");
    return { ...t, manager, auditor };
  }
  const make = (person: Person, body: unknown, project: string | null = "017") =>
    person.client.post("/api/records/change-order", { title: "Aftaleseddel, ekstra værn", project, body });
  const save = (person: Person, id: string, version: number, body: unknown, project = "017") =>
    person.client.request(`/api/records/change-order/${id}`, {
      method: "PUT",
      json: { title: "Aftaleseddel, ekstra værn", project, version, body },
    });
  const sign = (person: Person, id: string, version: number) =>
    person.client.post(`/api/records/change-order/${id}/approve`, { version, note: "Underskrevet af bygherren" });

  it("is made by who runs the project, read by the auditor, kept with the figures the server worked out", async () => {
    const { manager, sales, auditor } = await crew();
    expect((await make(sales, changeOrderBody("1"))).status).toBe(403);
    expect((await make(auditor, changeOrderBody("1"))).status).toBe(403);
    const r = await make(manager, { ...changeOrderBody("1"), figures: { cost: "1", ratio: "99" } });
    expect(r.status).toBe(201);
    const got = await auditor.client.get(`/api/records/change-order/${r.json.record.id}`);
    expect(got.json.body.figures).toEqual({ engine: "omnie-change-order-1", cost: "8000", margin: "4000", ratio: "33.333333333333" });
    expect((await auditor.client.get("/api/records/change-order?project=017")).json.records).toHaveLength(1);
  });

  it("belongs to a project, and its number is the project's one: another project may have it", async () => {
    const { manager } = await crew();
    expect(await make(manager, changeOrderBody("1"), null)).toMatchObject({ status: 400, json: { error: "bad_project" } });
    expect((await make(manager, { ...changeOrderBody("1"), state: "approved" })).json.error).toBe("bad_record");
    const first = (await make(manager, changeOrderBody("AS-1"))).json.record;
    expect(await make(manager, changeOrderBody("as-1 "))).toMatchObject({
      status: 409,
      json: { error: "bad_basis", problem: "number-taken" },
    });
    expect((await make(manager, changeOrderBody("AS-1"), "018")).status).toBe(201);
    // Saved again under its own number, it is no rival to itself; under another's, it is refused.
    expect((await save(manager, first.id, 1, changeOrderBody("AS-1", "disputed"))).status).toBe(200);
    const second = (await make(manager, changeOrderBody("AS-2"))).json.record;
    expect((await save(manager, second.id, 1, changeOrderBody("AS-1"))).json.problem).toBe("number-taken");
    expect((await manager.client.get("/api/records/change-order?project=017")).json.records).toHaveLength(2);
  });

  it("signed, it is frozen with who recorded it; one rejected is signed only once it is reopened", async () => {
    const { manager, finance, sales } = await crew();
    const one = (await make(manager, changeOrderBody("1"))).json.record;
    expect((await sign(sales, one.id, 1)).status).toBe(403);
    const signed = await sign(manager, one.id, 1);
    expect(signed.status).toBe(200);
    expect(signed.json.record).toMatchObject({ state: "approved", approvedRole: "project-manager" });
    expect((await save(manager, one.id, 1, changeOrderBody("1", "submitted", "13000"))).json.error).toBe("record_approved");

    const no = (await make(manager, changeOrderBody("2", "rejected"))).json.record;
    expect(await sign(finance, no.id, 1)).toMatchObject({ status: 409, json: { error: "bad_basis", problem: "closed" } });
    expect((await save(manager, no.id, 1, changeOrderBody("2", "submitted"))).status).toBe(200);
    expect((await sign(finance, no.id, 2)).status).toBe(200);
  });
});

describe("a budget's signed change orders (module 4)", () => {
  it("a revision takes in only the project's, signed, as they were signed, in its currency, and is kept naming them", async () => {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const calc = await created(t.sales);
    expect((await t.finance.client.post(`/api/records/calculation/${calc.id}/approve`, { version: 1, note: "Solgt" })).status).toBe(200);
    const budget = (body: unknown) => manager.client.post("/api/records/budget", { title: "Testvej 1, budget", project: "017", body });
    const first = (await budget(budgetBody({ kind: "calculation", id: calc.id, version: 1 }))).json.record;
    expect((await t.finance.client.post(`/api/records/budget/${first.id}/approve`, { version: 1, note: "Overdraget" })).status).toBe(200);
    const changeOrder = async (body: unknown, project = "017", signed = true) => {
      const made = (await manager.client.post("/api/records/change-order", { title: "Aftaleseddel", project, body })).json.record;
      if (!signed) return made as { id: string; version: number };
      const r = await manager.client.post(`/api/records/change-order/${made.id}/approve`, { version: 1, note: "Underskrevet" });
      expect(r.status).toBe(200);
      return r.json.record as { id: string; version: number };
    };
    const signed = await changeOrder(changeOrderBody("AS-1"));
    const unsigned = await changeOrder(changeOrderBody("AS-2"), "017", false);
    const elsewhere = await changeOrder(changeOrderBody("AS-1"), "018");
    const inEuro = await changeOrder({ ...changeOrderBody("AS-3"), currency: "EUR" });
    // The sold 35,216 at a cost of 22,010, with AS-1's 12,000 at a cost of 8,000.
    const revision = (...refs: { id: string; version: number }[]) => ({
      ...budgetBody({ kind: "budget", id: first.id, version: 1 }, "47216", "30010", "Aftaleseddel AS-1"),
      changeOrders: refs.map((r) => ({ id: r.id, version: r.version })),
    });
    const refused = async (body: unknown) => (await budget(body)).json;
    expect(await refused(revision(unsigned))).toEqual({ error: "bad_basis", problem: "change-order-unsigned" });
    expect((await refused(revision({ id: signed.id, version: 2 }))).problem).toBe("change-order-unsigned");
    expect((await refused(revision(elsewhere))).problem).toBe("change-order-missing");
    expect((await refused(revision({ id: crypto.randomUUID(), version: 1 }))).problem).toBe("change-order-missing");
    expect((await refused(revision(first))).problem).toBe("change-order-missing");
    expect((await refused(revision(inEuro))).problem).toBe("change-order-currency");
    expect((await refused(revision(signed, signed))).error).toBe("bad_record");

    const taking = await budget(revision(signed));
    expect(taking.status).toBe(201);
    const kept = await manager.client.get(`/api/records/budget/${taking.json.record.id}`);
    expect(kept.json.body.changeOrders).toEqual([{ id: signed.id, version: signed.version }]);
    expect((await t.finance.client.post(`/api/records/budget/${taking.json.record.id}/approve`, { version: 1, note: "AS-1" })).status).toBe(
      200,
    );
    // A budget kept before change orders were, naming none, is answered as it was: without the field.
    expect((await manager.client.get(`/api/records/budget/${first.id}`)).json.body).not.toHaveProperty("changeOrders");
  });
});

/** A payment plan in module 5's format (@omnie/finance): what it invoices, and its rows. */
function paymentPlanBody(contract: unknown, milestones: readonly Record<string, unknown>[] = []) {
  return { format: 1, currency: "DKK", contract, vatPercent: "25", termsDays: 8, milestones, note: "" };
}
const planRow = (id: string, amount: string, changeOrder: string | null = null) => ({
  id,
  name: `Rate ${id}`,
  phase: "byggetilladelse",
  due: null,
  amount,
  changeOrder,
  invoice: null,
});

describe("a project's payment plan (module 5)", () => {
  async function sold() {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const auditor = await world.join(t.admin, t.orgId, "audit@alpha.test", "auditor", "Aud Itor");
    const calc = await created(t.sales);
    expect((await t.finance.client.post(`/api/records/calculation/${calc.id}/approve`, { version: 1, note: "Solgt" })).status).toBe(200);
    return { ...t, manager, auditor, contract: { kind: "calculation", id: calc.id, version: 1 } };
  }
  const make = (person: Person, body: unknown, project: string | null = "017") =>
    person.client.post("/api/records/payment-plan", { title: "Testvej 1, betalingsplan", project, body });
  const save = (person: Person, id: string, version: number, body: unknown, project = "017") =>
    person.client.request(`/api/records/payment-plan/${id}`, {
      method: "PUT",
      json: { title: "Testvej 1, betalingsplan", project, version, body },
    });

  it("is kept by who runs the project and who invoices, read by the auditor, with the totals the server worked out", async () => {
    const { manager, sales, auditor, finance, contract } = await sold();
    expect((await make(sales, paymentPlanBody(contract))).status).toBe(403);
    expect((await make(auditor, paymentPlanBody(contract))).status).toBe(403);
    const r = await make(manager, {
      ...paymentPlanBody(contract, [planRow("m1", "10000.03"), planRow("m2", "25216")]),
      figures: { total: "1" },
    });
    expect(r.status).toBe(201);
    const got = await auditor.client.get(`/api/records/payment-plan/${r.json.record.id}`);
    // 2,500.0075 rounded half up as it is invoiced: 2,500.01; and 6,304.
    expect(got.json.body.figures).toEqual({
      engine: "omnie-payment-plan-1",
      planned: "35216.03",
      vat: "8804.01",
      total: "44020.04",
      invoiced: "0",
      toInvoice: "35216.03",
    });
    expect(
      (await save(finance, r.json.record.id, 1, paymentPlanBody(contract, [{ ...planRow("m1", "10000.03"), invoice: "1042" }]))).status,
    ).toBe(200);
    // Never approved: it is kept as it changes.
    for (const person of [manager, finance]) {
      const approve = await person.client.post(`/api/records/payment-plan/${r.json.record.id}/approve`, { version: 2, note: "Aftalt" });
      expect(approve.status).toBe(403);
    }
  });

  it("is the project's one, invoicing its sold calculation and its signed change orders", async () => {
    const { manager, sales, contract } = await sold();
    expect(await make(manager, paymentPlanBody(contract), null)).toMatchObject({ status: 400, json: { error: "bad_project" } });
    const refused = async (body: unknown, project = "017") => (await make(manager, body, project)).json;
    expect(await refused(paymentPlanBody(contract), "018")).toEqual({ error: "bad_basis", problem: "basis-other-project" });
    expect((await refused(paymentPlanBody({ ...contract, version: 2 }))).problem).toBe("basis-not-approved");
    expect((await refused(paymentPlanBody({ ...contract, id: crypto.randomUUID() }))).problem).toBe("basis-missing");
    const offer = await created(sales);
    expect((await refused(paymentPlanBody({ ...contract, id: offer.id }))).problem).toBe("basis-not-approved");
    expect((await refused({ ...paymentPlanBody(contract), currency: "EUR" })).problem).toBe("contract-currency");
    expect((await refused(paymentPlanBody(contract, [planRow("m1", "1", "x")]))).error).toBe("bad_record");

    const changeOrder = (
      await manager.client.post("/api/records/change-order", { title: "AS-1", project: "017", body: changeOrderBody("AS-1") })
    ).json.record;
    const withOrder = paymentPlanBody(contract, [planRow("m1", "35216"), planRow("m2", "12000", changeOrder.id)]);
    expect((await refused(withOrder)).problem).toBe("change-order-unsigned");
    expect(
      (await manager.client.post(`/api/records/change-order/${changeOrder.id}/approve`, { version: 1, note: "Underskrevet" })).status,
    ).toBe(200);
    const plan = await make(manager, withOrder);
    expect(plan.status).toBe(201);
    // The project's one: a second is refused; the plan saved again isn't.
    expect((await refused(paymentPlanBody(contract))).problem).toBe("plan-exists");
    expect((await save(manager, plan.json.record.id, 1, withOrder)).status).toBe(200);
    // Another project's, sold before Omnie: the contract sum stated.
    expect((await make(manager, paymentPlanBody({ kind: "stated", amount: "900000" }), "018")).status).toBe(201);
  });
});

/** A stade in module 6's format (@omnie/finance): its parts, and each month's completion. */
function stadeBody(months: readonly Record<string, unknown>[] = []) {
  return {
    format: 1,
    currency: "DKK",
    parts: [
      { id: "a", name: "Opgang A", value: "200000" },
      { id: "b", name: "Opgang B", value: "300000.01" },
    ],
    months,
    note: "",
  };
}

describe("a project's stade (module 6)", () => {
  const make = (person: Person, body: unknown, project: string | null = "017") =>
    person.client.post("/api/records/stade", { title: "Testvej 1, stade", project, body });

  it("is kept by who runs the project and finance, read by the auditor, with each month's work done worked out", async () => {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const auditor = await world.join(t.admin, t.orgId, "audit@alpha.test", "auditor", "Aud Itor");
    expect((await make(t.sales, stadeBody())).status).toBe(403);
    expect((await make(auditor, stadeBody())).status).toBe(403);
    const r = await make(manager, {
      ...stadeBody([{ month: "2026-11", percents: { a: "50", b: "33.33" }, note: "" }]),
      figures: { value: "1" },
    });
    expect(r.status).toBe(201);
    const got = await auditor.client.get(`/api/records/stade/${r.json.record.id}`);
    // 100,000 + 33.33 % of 300,000.01 (99,990.00333, to the øre 99,990.00).
    expect(got.json.body.figures).toEqual({
      engine: "omnie-stade-1",
      value: "500000.01",
      months: [{ month: "2026-11", earned: "199990", percent: "40" }],
    });
    const december = stadeBody([
      { month: "2026-11", percents: { a: "50", b: "33.33" }, note: "" },
      { month: "2026-12", percents: { a: "100", b: "60" }, note: "A er færdig." },
    ]);
    const saved = await t.finance.client.request(`/api/records/stade/${r.json.record.id}`, {
      method: "PUT",
      json: { title: "Testvej 1, stade", project: "017", version: 1, body: december },
    });
    expect(saved.status).toBe(200);
    // Never approved: each month adds to it.
    for (const person of [manager, t.finance]) {
      expect((await person.client.post(`/api/records/stade/${r.json.record.id}/approve`, { version: 2, note: "Ok" })).status).toBe(403);
    }
  });

  it("is the project's one, and a project's", async () => {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    expect(await make(manager, stadeBody(), null)).toMatchObject({ status: 400, json: { error: "bad_project" } });
    expect((await make(manager, { ...stadeBody(), parts: [] })).json.error).toBe("bad_record");
    const first = await make(manager, stadeBody());
    expect(first.status).toBe(201);
    expect((await make(manager, stadeBody())).json).toEqual({ error: "bad_basis", problem: "stade-exists" });
    expect((await make(manager, stadeBody(), "018")).status).toBe(201);
    const again = await manager.client.request(`/api/records/stade/${first.json.record.id}`, {
      method: "PUT",
      json: { title: "Testvej 1, stade", project: "017", version: 1, body: stadeBody() },
    });
    expect(again.status).toBe(200);
  });
});

describe("hours (module 7)", () => {
  /** A team with a project manager, a fitter on project 017 from 1 December, and another fitter on no project. */
  async function crewed() {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const fitter = await world.join(t.admin, t.orgId, "ada@alpha.test", "fitter", "Ada Montør");
    const other = await world.join(t.admin, t.orgId, "bo@alpha.test", "fitter", "Bo Montør");
    const crew = await manager.client.post("/api/records/crew", {
      title: "Testvej 1, montører",
      project: "017",
      body: {
        format: 1,
        projectName: "Testvej 1",
        people: [{ user: fitter.userId, name: "Ada Montør", from: "2026-12-01", to: null }],
        note: "",
      },
    });
    expect(crew.status).toBe(201);
    return { ...t, manager, fitter, other, crewId: crew.json.record.id as string };
  }
  const sheet = (person: Person, days: unknown[], month = "2026-12") => ({
    title: `Timer ${month}`,
    project: null,
    body: { format: 1, person: person.userId, name: "Montør", month, days, note: "" },
  });
  const day = (date: string, project = "017", hours = "7.5") => ({ date, lines: [{ project, hours, note: "" }] });

  const onPlan = (id: string, who: string, project: string, from: string, weeks: number) => ({
    id,
    person: who,
    project,
    projectName: `Testvej ${project}`,
    from,
    weeks,
  });
  const putPlan = (person: Person, revision: number, plan: unknown) =>
    person.client.request("/api/crew-plan", { method: "PUT", json: { revision, plan } });

  it("the crew plan is the office's one, with every fitter in it; a second save over a colleague's is refused with theirs", async () => {
    const t = await crewed();
    const first = await t.manager.client.get("/api/crew-plan");
    expect(first.json).toEqual({
      plan: {
        format: 1,
        people: [
          { id: t.fitter.userId, name: "Ada Montør", role: "", user: t.fitter.userId },
          { id: t.other.userId, name: "Bo Montør", role: "", user: t.other.userId },
        ],
        assignments: [],
        away: [],
      },
      revision: 0,
      at: null,
      byName: null,
    });
    const plan = { ...first.json.plan, assignments: [onPlan("a1", t.other.userId, "018", "2026-12-07", 2)] };
    const saved = await putPlan(t.manager, 0, plan);
    expect(saved).toMatchObject({ status: 200, json: { revision: 1, byName: "Pia Projekt", plan } });
    const late = await putPlan(t.finance, 0, first.json.plan);
    expect(late).toMatchObject({ status: 409, json: { error: "crew_plan_conflict", revision: 1, plan } });
    // Read by the office; written by who plans; no one else's, a fitter's least.
    const sales = await world.join(t.admin, t.orgId, "sales2@alpha.test", "sales", "Sara Salg");
    const auditor = await world.join(t.admin, t.orgId, "aud2@alpha.test", "auditor", "Rie Revisor");
    expect((await sales.client.get("/api/crew-plan")).status).toBe(200);
    expect((await putPlan(sales, 1, plan)).status).toBe(403);
    for (const person of [auditor, t.admin, t.fitter]) {
      expect((await person.client.get("/api/crew-plan")).status).toBe(403);
      expect((await putPlan(person, 1, plan)).status).toBe(403);
    }
    // Another organization's plan is its own.
    const other = await world.organization("Beta", "admin@beta.test");
    expect((await other.admin.client.get("/api/crew-plan")).status).toBe(403);
  });

  it("says no to a plan that breaks a rule, and keeps no word of why someone is away", async () => {
    const t = await crewed();
    const { plan } = (await t.manager.client.get("/api/crew-plan")).json;
    const away = { id: "f1", person: t.other.userId, kind: "absent", from: "2026-12-07", to: "2026-12-08" };
    expect(await putPlan(t.manager, 0, { ...plan, away: [{ ...away, reason: "x" }] })).toMatchObject({
      status: 400,
      json: { error: "bad_record", problems: [{ path: "away.0.reason", problem: "unknown" }] },
    });
    expect((await putPlan(t.manager, -1, plan)).status).toBe(400);
    // Days away that ended more than a year ago are dropped as it is saved.
    const old = { ...away, id: "f0", from: "2025-01-06", to: "2025-01-10" };
    expect((await putPlan(t.manager, 0, { ...plan, away: [old, away] })).json.plan.away).toEqual([away]);
    // Theirs to see, as the office has it; a colleague's never.
    expect((await t.other.client.get("/api/my-work")).json.away).toEqual([{ kind: "absent", from: "2026-12-07", to: "2026-12-08" }]);
    expect((await t.fitter.client.get("/api/my-work")).json.away).toEqual([]);
  });

  it("a fitter planned on a project registers hours on it those weeks, and what they kept stands when the plan moves", async () => {
    const t = await crewed();
    const { plan } = (await t.manager.client.get("/api/crew-plan")).json;
    const hours = sheet(t.other, [day("2026-12-08", "018")]);
    expect((await t.other.client.post("/api/records/timesheet", hours)).json).toEqual({ error: "bad_basis", problem: "not-on-crew" });
    await putPlan(t.manager, 0, { ...plan, assignments: [onPlan("a1", t.other.userId, "018", "2026-12-07", 1)] });
    expect((await t.other.client.get("/api/my-work")).json.work).toEqual([
      { project: "018", projectName: "Testvej 018", from: "2026-12-07", to: "2026-12-13" },
    ]);
    const made = await t.other.client.post("/api/records/timesheet", hours);
    expect(made.status).toBe(201);
    await putPlan(t.manager, 1, { ...plan, assignments: [] });
    const save = (days: unknown[], version: number) =>
      t.other.client.request(`/api/records/timesheet/${made.json.record.id}`, {
        method: "PUT",
        json: { ...sheet(t.other, days), version },
      });
    expect((await save([day("2026-12-08", "018", "6")], 1)).status).toBe(200);
    expect((await save([day("2026-12-08", "018", "6"), day("2026-12-09", "018")], 2)).json.problem).toBe("not-on-crew");
  });

  it("a fitter is shown the projects whose crew names them, and nothing else of the organization's", async () => {
    const t = await crewed();
    expect((await t.fitter.client.get("/api/my-work")).json).toEqual({
      work: [{ project: "017", projectName: "Testvej 1", from: "2026-12-01", to: null }],
      away: [],
    });
    expect((await t.other.client.get("/api/my-work")).json).toEqual({ work: [], away: [] });
    for (const kind of [
      "calculation",
      "budget",
      "change-order",
      "payment-plan",
      "stade",
      "crew",
      "rates",
      "subcontract",
      "subcontract-invoice",
    ]) {
      expect((await t.fitter.client.get(`/api/records/${kind}`)).status, kind).toBe(403);
    }
    expect((await t.fitter.client.get(`/api/records/crew/${t.crewId}`)).status).toBe(403);
    expect((await t.fitter.client.get("/api/records-audit")).status).toBe(403);
    expect((await t.fitter.client.post("/api/records/crew", { title: "x", project: "018", body: {} })).status).toBe(403);
  });

  it("the office is given the organization's fitters by ID and name, nothing more; a fitter isn't", async () => {
    const t = await crewed();
    const listed = await t.manager.client.get("/api/fitters");
    expect(listed.json).toEqual({
      fitters: [
        { user: t.fitter.userId, name: "Ada Montør" },
        { user: t.other.userId, name: "Bo Montør" },
      ],
    });
    expect((await t.admin.client.get("/api/fitters")).status).toBe(200);
    expect((await t.fitter.client.get("/api/fitters")).status).toBe(403);
    expect((await t.manager.client.post("/api/fitters", {})).status).toBe(404);
  });

  it("who runs a project and who sold it: the organization's one record, by the office's own people", async () => {
    const t = await crewed();
    const sales = await world.join(t.admin, t.orgId, "resp-sales@alpha.test", "sales", "Sara Salg");
    const auditor = await world.join(t.admin, t.orgId, "resp-audit@alpha.test", "auditor", "Rie Revisor");
    // The office by ID and name: no fitter, no auditor, no administrator without an office role, no address, no role.
    const office = await t.manager.client.get("/api/office");
    expect(office.status).toBe(200);
    const people = office.json.people as { user: string; name: string; active: boolean }[];
    const ids = people.map((p) => p.user);
    expect(ids).toContain(t.manager.userId);
    expect(ids).toContain(sales.userId);
    for (const other of [t.fitter, auditor, t.admin]) expect(ids).not.toContain(other.userId);
    for (const p of people) expect(Object.keys(p).sort()).toEqual(["active", "name", "user"]);
    expect((await t.fitter.client.get("/api/office")).status).toBe(403);
    expect((await t.manager.client.post("/api/office", {})).status).toBe(404);

    const body = { format: 1, projects: [{ project: "017", manager: t.manager.userId, seller: sales.userId }], quotes: [] };
    const draft = { title: "Ansvarlige", project: null, body };
    expect((await t.fitter.client.get("/api/records/responsible")).status).toBe(403);
    expect((await auditor.client.post("/api/records/responsible", draft)).status).toBe(403);
    const made = await sales.client.post("/api/records/responsible", draft);
    expect(made.status).toBe(201);
    const id = made.json.record.id as string;
    expect((await auditor.client.get(`/api/records/responsible/${id}`)).json.body).toEqual(body);
    // One only; a name is refused, so none is kept in a version; a project's own it never is; no one approves it.
    expect(await t.manager.client.post("/api/records/responsible", draft)).toMatchObject({
      status: 409,
      json: { error: "bad_basis", problem: "responsible-exists" },
    });
    const named = { ...draft, body: { ...body, projects: [{ project: "017", manager: "Pia Projekt", seller: null }] }, version: 1 };
    expect((await t.manager.client.request(`/api/records/responsible/${id}`, { method: "PUT", json: named })).status).toBe(400);
    expect(
      (await t.manager.client.request(`/api/records/responsible/${id}`, { method: "PUT", json: { ...draft, project: "017", version: 1 } }))
        .status,
    ).toBe(400);
    expect((await t.manager.client.post(`/api/records/responsible/${id}/approve`, { version: 1, note: "x" })).status).toBe(403);
    // Saved from a version a colleague has saved since: refused, with the newest.
    const put = (version: number) =>
      t.manager.client.request(`/api/records/responsible/${id}`, { method: "PUT", json: { ...draft, version } });
    expect((await put(1)).status).toBe(200);
    expect(await put(1)).toMatchObject({ status: 409, json: { error: "version_conflict" } });
  });

  it("what the office shares: one record a project or an organization, read whole, by its own roles", async () => {
    const t = await crewed();
    const sales = await world.join(t.admin, t.orgId, "off-sales@alpha.test", "sales", "Sara Salg");
    const order = {
      project: "plan:017",
      id: "o1",
      description: "Glas",
      amount: "38500.5",
      line: { number: "14", name: "Glas" },
      month: "2027-01",
    };
    const orders = (list: unknown[]) => ({ title: "017", project: "017", body: { format: 1, orders: list } });
    expect((await t.fitter.client.get("/api/records/orders?after=")).status).toBe(403);
    expect((await sales.client.post("/api/records/orders", orders([order]))).status).toBe(403);
    expect((await t.manager.client.post("/api/records/orders", { ...orders([order]), project: null })).json.error).toBe("bad_project");
    expect((await t.manager.client.post("/api/records/orders", orders([{ ...order, amount: "0" }]))).status).toBe(400);
    const made = await t.manager.client.post("/api/records/orders", orders([order]));
    expect(made.status).toBe(201);
    // The project has its one: another is answered with it, so the page puts its change into that.
    expect(await t.manager.client.post("/api/records/orders", orders([]))).toMatchObject({
      status: 409,
      json: { error: "version_conflict", record: { id: made.json.record.id } },
    });
    const other = await t.manager.client.post("/api/records/orders", { ...orders([]), project: "018" });
    expect(other.status).toBe(201);
    // And it stays that project's, or the other could be given two.
    const moved = { ...orders([order]), project: "018", version: 1 };
    const at = `/api/records/orders/${made.json.record.id}`;
    expect((await t.manager.client.request(at, { method: "PUT", json: moved })).json.error).toBe("bad_project");
    // Read whole, with who changed it last; after the last there are none.
    const whole = await sales.client.get("/api/records/orders?after=");
    expect(whole.json.cut).toBe(false);
    expect(whole.json.records.map((r: { head: { project: string } }) => r.head.project).sort()).toEqual(["017", "018"]);
    expect(whole.json.records.find((r: { head: { project: string } }) => r.head.project === "017").body.orders).toEqual([order]);
    expect(whole.json.names[t.manager.userId]).toBeTruthy();
    const last = [made.json.record.id, other.json.record.id].sort().at(-1);
    expect((await sales.client.get(`/api/records/orders?after=${last}`)).json.records).toEqual([]);
    expect((await sales.client.get("/api/records/orders?after=x")).json.error).toBe("bad_after");
    // Sales sets a phase; the lines cost types are on are the organization's, and never sales'.
    const phase = { id: 1, projectName: "Testvej 1", phase: "opstart", from: "2026-12-01", at: "2026-12-14T08:00:00Z" };
    const phases = { title: "017", project: "017", body: { format: 1, nextId: 2, changes: [phase] } };
    expect((await sales.client.post("/api/records/phases", phases)).status).toBe(201);
    const types = { title: "Omkostningstyper", project: null, body: { format: 1, types: [{ type: "1090", line: "14" }] } };
    expect((await sales.client.post("/api/records/cost-types", types)).status).toBe(403);
    expect((await t.manager.client.post("/api/records/cost-types", types)).status).toBe(201);
    expect((await t.manager.client.post("/api/records/cost-types", types)).json.error).toBe("version_conflict");
    // A budget revised in Omnie: a project's one, by who runs it, and read by the office.
    const edit = {
      projectName: "Testvej 1",
      file: "017.xlsx",
      line: { number: "14", name: "Glas " },
      amount: "9",
      note: "",
      sheet: null,
      at: phase.at,
    };
    const edits = { title: "017", project: "017", body: { format: 1, edits: [edit] } };
    expect((await sales.client.post("/api/records/budget-edits", edits)).status).toBe(403);
    expect((await t.manager.client.post("/api/records/budget-edits", { ...edits, project: null })).json.error).toBe("bad_project");
    expect((await t.manager.client.post("/api/records/budget-edits", edits)).status).toBe(201);
    expect((await t.manager.client.post("/api/records/budget-edits", edits)).json.error).toBe("version_conflict");
    expect((await sales.client.get("/api/records/budget-edits?after=")).json.records[0].body).toEqual(edits.body);
    expect((await t.fitter.client.get("/api/records/budget-edits?after=")).status).toBe(403);
    const source = { title: "Budget", project: null, body: { format: 1, omnie: ["017"] } };
    expect((await t.manager.client.post("/api/records/budget-source", source)).status).toBe(403);
  });

  it("a month's close is made by management or finance, never changed, and restated only from the last", async () => {
    const t = await crewed();
    const finance = await world.join(t.admin, t.orgId, "close-fin@alpha.test", "finance", "Finn Finans");
    const figure = { known: "1000.5" };
    const project = {
      key: "plan:017",
      number: "017",
      expectedCost: figure,
      expectedResult: figure,
      ratio: { missing: "no-revenue" },
      budget: figure,
      edited: figure,
      revenue: figure,
      ordered: figure,
      lines: [["0123456789abcdef", "1000.5"]],
      onOrder: [{ line: null, amount: "20" }],
      economic: { fingerprint: { scheme: "hmac-sha256/1", keyId: "0123456789abcdef", mac: "a".repeat(64), count: 3 } },
    };
    const close = (id: string, restates: string | null) => ({
      title: "x",
      project: null,
      body: { format: 1, id, period: "2026-11", calculation: 1, restates, projects: [project] },
    });
    const post = (id: string, restates: string | null) => finance.client.post("/api/records/month-close", close(id, restates));
    expect((await t.manager.client.post("/api/records/month-close", close("c1", null))).status).toBe(403);
    const first = await post("c1", null);
    expect(first.status).toBe(201);
    expect(first.json.record.title).toBe("2026-11");
    // Two at once: the second isn't the month's first, nor does it restate a close that was restated.
    expect(await post("c2", null)).toMatchObject({
      status: 409,
      json: { error: "version_conflict", record: { id: first.json.record.id } },
    });
    expect((await post("c2", "c1")).status).toBe(201);
    expect((await post("c3", "c1")).json.error).toBe("version_conflict");
    expect((await post("c3", "nothing")).json.error).toBe("version_conflict");
    const at = `/api/records/month-close/${first.json.record.id}`;
    expect((await finance.client.request(at, { method: "PUT", json: { ...close("c1", null), version: 1 } })).status).toBe(403);
    expect((await t.manager.client.get(at)).json.body.projects).toEqual([project]);
    // An amount of e-conomic's has no place in it.
    const leaked = close("c4", "c2");
    leaked.body.projects = [{ ...project, economic: { ...project.economic, total: "1" } } as never];
    expect((await finance.client.post("/api/records/month-close", leaked)).status).toBe(400);
    // One key, for good.
    const key = { title: "Nøgle", project: null, body: { format: 1, id: "0123456789abcdef", key: "b".repeat(64) } };
    const kept = await finance.client.post("/api/records/close-key", key);
    expect(kept.status).toBe(201);
    expect((await finance.client.post("/api/records/close-key", key)).json.error).toBe("version_conflict");
    expect(
      (await finance.client.request(`/api/records/close-key/${kept.json.record.id}`, { method: "PUT", json: { ...key, version: 1 } }))
        .status,
    ).toBe(403);
  });

  it("a fitter keeps their own month, on the projects they are on, up to today", async () => {
    const t = await crewed();
    const made = await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-01"), day("2026-12-14")]));
    expect(made.status).toBe(201);
    expect(made.json.record).toMatchObject({ subject: t.fitter.userId, project: null, version: 1 });
    // The hours added up by the server.
    const got = await t.fitter.client.get(`/api/records/timesheet/${made.json.record.id}`);
    expect(got.json.body.figures).toEqual({ total: "15", projects: [{ project: "017", hours: "15" }] });
    // Tomorrow, in Denmark; a project they aren't on; a month twice; someone else's.
    expect((await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-15")], "2026-12"))).json).toEqual({
      error: "bad_basis",
      problem: "timesheet-exists",
    });
    expect((await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-11-30")], "2026-11"))).json.problem).toBe(
      "not-on-crew",
    );
    expect((await t.other.client.post("/api/records/timesheet", sheet(t.other, [day("2026-12-10")]))).json.problem).toBe("not-on-crew");
    expect((await t.fitter.client.post("/api/records/timesheet", sheet(t.other, [day("2026-12-10")]))).status).toBe(403);
    const saved = await t.fitter.client.request(`/api/records/timesheet/${made.json.record.id}`, {
      method: "PUT",
      json: { ...sheet(t.fitter, [day("2026-12-01"), day("2026-12-14"), day("2026-12-15")]), version: 1 },
    });
    expect(saved.json).toEqual({ error: "bad_basis", problem: "future-day" });
    // A timesheet belongs to no one project.
    expect((await t.fitter.client.post("/api/records/timesheet", { ...sheet(t.fitter, [], "2026-10"), project: "017" })).json.error).toBe(
      "bad_project",
    );
  });

  it("a fitter reaches no one else's hours, whatever they ask", async () => {
    const t = await crewed();
    const theirs = await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-02")]));
    // The project manager puts the other fitter on the project and keeps their month for them.
    await t.manager.client.request(`/api/records/crew/${t.crewId}`, {
      method: "PUT",
      json: {
        title: "Testvej 1, montører",
        project: "017",
        version: 1,
        body: {
          format: 1,
          projectName: "Testvej 1",
          people: [
            { user: t.fitter.userId, name: "Ada Montør", from: "2026-12-01", to: null },
            { user: t.other.userId, name: "Bo Montør", from: "2026-12-01", to: null },
          ],
          note: "",
        },
      },
    });
    const others = await t.manager.client.post("/api/records/timesheet", sheet(t.other, [day("2026-12-03")]));
    expect(others.status).toBe(201);
    const id = others.json.record.id as string;
    const listed = async (path: string) => (await t.fitter.client.get(path)).json.records.map((r: { id: string }) => r.id);
    expect(await listed("/api/records/timesheet")).toEqual([theirs.json.record.id]);
    expect(await listed(`/api/records/timesheet?subject=${t.other.userId}`)).toEqual([theirs.json.record.id]);
    expect((await t.fitter.client.get(`/api/records/timesheet/${id}`)).status).toBe(404);
    expect((await t.fitter.client.get(`/api/records/timesheet/${id}?version=1`)).status).toBe(404);
    expect((await t.fitter.client.get(`/api/records/timesheet/${id}/history`)).status).toBe(404);
    const taken = await t.fitter.client.request(`/api/records/timesheet/${id}`, {
      method: "PUT",
      json: { ...sheet(t.fitter, [day("2026-12-03")]), version: 1 },
    });
    expect(taken.status).toBe(404);
    expect((await t.fitter.client.post(`/api/records/timesheet/${id}/approve`, { version: 1, note: "Ok" })).status).toBe(403);
    // The office reads everyone's, and lists a person's.
    expect(await (async () => (await t.manager.client.get(`/api/records/timesheet?subject=${t.other.userId}`)).json.records.length)()).toBe(
      1,
    );
    expect((await t.manager.client.get("/api/records/timesheet")).json.records).toHaveLength(2);
    expect((await t.manager.client.get("/api/records/timesheet?subject=not%20an%20id")).json.error).toBe("bad_subject");
  });

  it("who runs the project corrects a fitter's month, saying who changed it, never whose it is; approved, it is frozen", async () => {
    const t = await crewed();
    const made = await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-02")]));
    const path = `/api/records/timesheet/${made.json.record.id}`;
    const corrected = await t.manager.client.request(path, {
      method: "PUT",
      json: { ...sheet(t.fitter, [day("2026-12-02", "017", "8")]), version: 1, note: "8 timer, ikke 7,5" },
    });
    expect(corrected.json.record).toMatchObject({ version: 2, updatedBy: t.manager.userId, subject: t.fitter.userId });
    const history = await t.fitter.client.get(`${path}/history`);
    expect(history.json.versions.map((v: { version: number; by: string; note: string | null }) => [v.version, v.by, v.note])).toEqual([
      [2, t.manager.userId, "8 timer, ikke 7,5"],
      [1, t.fitter.userId, null],
    ]);
    const moved = await t.manager.client.request(path, { method: "PUT", json: { ...sheet(t.other, [day("2026-12-02")]), version: 2 } });
    expect(moved.json.error).toBe("bad_subject");
    // Finance and the auditor read it; finance doesn't change it.
    expect((await t.finance.client.get(path)).status).toBe(200);
    expect((await t.finance.client.request(path, { method: "PUT", json: { ...sheet(t.fitter, []), version: 2 } })).status).toBe(403);
    expect((await t.manager.client.post(`${path}/approve`, { version: 2, note: "December godkendt" })).status).toBe(200);
    const late = await t.fitter.client.request(path, { method: "PUT", json: { ...sheet(t.fitter, [day("2026-12-03")]), version: 2 } });
    expect(late.json.error).toBe("record_approved");
  });

  it("hours approved by a period: made once it is over, by who approves a month, never over another, changed or unlike the timesheets; the days frozen (2026-12-21)", async () => {
    const t = await crewed();
    const made = await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-01"), day("2026-12-02")]));
    expect(made.status).toBe(201);
    const approval = (person: Person, from: string, to: string, days: unknown[]) => ({
      title: `Timer ${from} til ${to}`,
      project: null,
      body: { format: 1, person: person.userId, name: "Montør", from, to, days, note: "" },
    });
    // The week of Monday 30 November, with Ada's two days as her timesheet holds them.
    const week = approval(t.fitter, "2026-11-30", "2026-12-06", [day("2026-12-01"), day("2026-12-02", "017", "7.50")]);
    expect((await t.fitter.client.post("/api/records/hours-approval", week)).status).toBe(403);
    expect((await t.finance.client.post("/api/records/hours-approval", week)).status).toBe(403);
    const given = await t.manager.client.post("/api/records/hours-approval", week);
    expect(given.status).toBe(201);
    expect(given.json.record).toMatchObject({ subject: t.fitter.userId, project: null, version: 1, state: "draft" });
    const id = given.json.record.id as string;
    const refused = async (body: unknown) => (await t.manager.client.post("/api/records/hours-approval", body)).json;
    // Today is the 14th: a period ending today isn't over; one over the week approved, or unlike the timesheet, is refused.
    expect(await refused(approval(t.fitter, "2026-12-08", "2026-12-14", []))).toEqual({ error: "bad_basis", problem: "period-open" });
    expect(await refused(approval(t.fitter, "2026-12-06", "2026-12-12", []))).toEqual({ error: "bad_basis", problem: "approval-overlaps" });
    expect(await refused(approval(t.fitter, "2026-12-07", "2026-12-13", [day("2026-12-08")]))).toEqual({
      error: "bad_basis",
      problem: "approval-differs",
    });
    expect((await refused({ ...week, body: { ...week.body, days: [{ date: "2026-12-01", lines: [] }] } })).error).toBe("bad_record");
    // Kept as made: never saved again, and never approved again.
    const again = await t.manager.client.request(`/api/records/hours-approval/${id}`, { method: "PUT", json: { ...week, version: 1 } });
    expect(again.json).toEqual({ error: "bad_basis", problem: "approval-kept" });
    expect((await t.manager.client.post(`/api/records/hours-approval/${id}/approve`, { version: 1, note: "Ok" })).status).toBe(403);
    // The days approved are frozen in the timesheet, whoever saves it; a day after the week is not.
    const path = `/api/records/timesheet/${made.json.record.id}`;
    for (const person of [t.fitter, t.manager]) {
      const changed = await person.client.request(path, {
        method: "PUT",
        json: { ...sheet(t.fitter, [day("2026-12-01"), day("2026-12-02", "017", "8")]), version: 1 },
      });
      expect(changed.json).toEqual({ error: "bad_basis", problem: "period-approved" });
    }
    const after = await t.fitter.client.request(path, {
      method: "PUT",
      json: { ...sheet(t.fitter, [day("2026-12-01"), day("2026-12-02"), day("2026-12-07")]), version: 1 },
    });
    expect(after.status).toBe(200);
    // Bo's week, without hours; Ada reads her own approvals only, the office and the auditor everyone's.
    expect((await t.manager.client.post("/api/records/hours-approval", approval(t.other, "2026-11-30", "2026-12-06", []))).status).toBe(
      201,
    );
    const auditor = await world.join(t.admin, t.orgId, "audit@alpha.test", "auditor", "Aud Itor");
    const ids = async (person: Person) =>
      (await person.client.get("/api/records/hours-approval")).json.records.map((r: { id: string }) => r.id);
    expect(await ids(t.fitter)).toEqual([id]);
    expect(await ids(t.other)).toHaveLength(1);
    expect(await ids(t.manager)).toHaveLength(2);
    expect(await ids(auditor)).toHaveLength(2);
    expect((await t.other.client.get(`/api/records/hours-approval/${id}`)).status).toBe(404);
    expect((await t.fitter.client.get(`/api/records/hours-approval/${id}`)).json.body.days).toHaveLength(2);
  });

  it("a project has one crew, kept by who runs it; the rates are one list, for management and finance only", async () => {
    const t = await crewed();
    const again = await t.manager.client.post("/api/records/crew", {
      title: "Testvej 1, montører",
      project: "017",
      body: { format: 1, projectName: "Testvej 1", people: [], note: "" },
    });
    expect(again.json).toEqual({ error: "bad_basis", problem: "crew-exists" });
    const rates = {
      title: "Timesatser",
      project: null,
      body: { format: 1, currency: "DKK", people: [{ user: t.fitter.userId, name: "Ada Montør", rate: "425", from: "2026-01-01" }] },
    };
    expect((await t.manager.client.post("/api/records/rates", rates)).status).toBe(403);
    expect((await t.manager.client.get("/api/records/rates")).status).toBe(403);
    expect((await t.finance.client.post("/api/records/rates", { ...rates, project: "017" })).json.error).toBe("bad_project");
    expect((await t.finance.client.post("/api/records/rates", rates)).status).toBe(201);
    expect((await t.finance.client.post("/api/records/rates", rates)).json).toEqual({ error: "bad_basis", problem: "rates-exist" });
  });

  it("a project's hours cost each person's rate on each day: who runs it sees the cost, never the rates", async () => {
    const t = await crewed();
    // Bo joins the crew on the 7th; he has no rate, so his hours are said apart and cost nothing here.
    const crew = {
      title: "Testvej 1, montører",
      project: "017",
      body: {
        format: 1,
        projectName: "Testvej 1",
        people: [
          { user: t.fitter.userId, name: "Ada Montør", from: "2026-12-01", to: null },
          { user: t.other.userId, name: "Bo Montør", from: "2026-12-07", to: null },
        ],
        note: "",
      },
    };
    expect((await t.manager.client.request(`/api/records/crew/${t.crewId}`, { method: "PUT", json: { ...crew, version: 1 } })).status).toBe(
      200,
    );
    expect((await t.fitter.client.post("/api/records/timesheet", sheet(t.fitter, [day("2026-12-01"), day("2026-12-14")]))).status).toBe(
      201,
    );
    expect((await t.other.client.post("/api/records/timesheet", sheet(t.other, [day("2026-12-08")]))).status).toBe(201);
    // Ada's rate rises on the 10th: the 1st at 400, the 14th at 420.
    const rates = {
      title: "Timesatser",
      project: null,
      body: {
        format: 1,
        currency: "DKK",
        people: [
          { user: t.fitter.userId, name: "Ada Montør", rate: "400", from: "2026-01-01" },
          { user: t.fitter.userId, name: "Ada Montør", rate: "420", from: "2026-12-10" },
        ],
      },
    };
    expect((await t.finance.client.post("/api/records/rates", rates)).status).toBe(201);
    const cost = await t.manager.client.get("/api/hours-cost?project=017");
    expect(cost.json).toMatchObject({
      project: "017",
      currency: "DKK",
      hours: "22.5",
      cost: "6150.00",
      unpriced: "7.5",
      months: [{ month: "2026-12", hours: "22.5", cost: "6150.00", unpriced: "7.5" }],
    });
    // By person, hours only: no cost, so no rate, of anyone.
    expect(cost.json.people).toHaveLength(2);
    expect(cost.json.people.find((p: { user: string }) => p.user === t.fitter.userId)).toEqual({
      user: t.fitter.userId,
      name: "Montør",
      hours: "15",
    });
    expect(JSON.stringify(cost.json)).not.toMatch(/"rate"|"400"|"420"/);
    // A project with no hours is nothing, at nothing.
    expect((await t.finance.client.get("/api/hours-cost?project=018")).json).toEqual({
      project: "018",
      currency: "DKK",
      hours: "0",
      cost: "0.00",
      unpriced: "0",
      months: [],
      people: [],
    });
    // Asked without a project, by a fitter, by sales or by the organization's administrator; or written to.
    expect((await t.manager.client.get("/api/hours-cost")).json).toEqual({ error: "bad_project" });
    expect((await t.fitter.client.get("/api/hours-cost?project=017")).status).toBe(403);
    expect((await t.sales.client.get("/api/hours-cost?project=017")).status).toBe(403);
    expect((await t.admin.client.get("/api/hours-cost?project=017")).status).toBe(403);
    expect((await t.manager.client.post("/api/hours-cost?project=017", {})).status).toBe(404);
  });
});

describe("the organization's settings (2026-12-21)", () => {
  const settings = {
    title: "Indstillinger",
    project: null,
    body: { format: 1, hours: { period: { unit: "week", every: 2, from: "2026-12-07" }, dueDays: 3 }, paid: { from: "manual" } },
  };

  it("are the organization's one record, kept by its administrator and management and read by the office, never by a fitter", async () => {
    const { orgId, admin, finance } = await team();
    const manager = await world.join(admin, orgId, "mia@alpha.test", "management", "Mia Ledelse");
    const fitter = await world.join(admin, orgId, "ada@alpha.test", "fitter", "Ada Montør");
    expect((await finance.client.post("/api/records/settings", settings)).status).toBe(403);
    expect((await admin.client.post("/api/records/settings", { ...settings, project: "017" })).json.error).toBe("bad_project");
    const bank = { ...settings, body: { ...settings.body, paid: { from: "bank" } } };
    expect((await admin.client.post("/api/records/settings", bank)).json.error).toBe("bad_record");
    const made = await admin.client.post("/api/records/settings", settings);
    expect(made.status).toBe(201);
    expect((await manager.client.post("/api/records/settings", settings)).json).toEqual({ error: "bad_basis", problem: "settings-exist" });
    const path = `/api/records/settings/${made.json.record.id}`;
    const economic = { ...settings, body: { ...settings.body, paid: { from: "economic" } }, version: 1 };
    expect((await manager.client.request(path, { method: "PUT", json: economic })).status).toBe(200);
    expect((await finance.client.get(path)).json.body.paid).toEqual({ from: "economic" });
    expect((await fitter.client.get("/api/records/settings")).status).toBe(403);
    // Never approved: each save is a version with who saved it.
    expect((await manager.client.post(`${path}/approve`, { version: 2, note: "Godkendt" })).status).toBe(403);
  });
});

describe("subcontractors (module 8)", () => {
  const subcontract = (name = "Testmontage ApS") => ({
    format: 1,
    currency: "DKK",
    name,
    trade: "Montage",
    value: "400000",
    extras: [],
    retention: "10",
    part: null,
    note: "",
  });
  const invoice = (subcontractId: string, number = "F-1", more: Record<string, unknown> = {}) => ({
    format: 1,
    subcontract: subcontractId,
    number,
    date: "2026-12-01",
    due: "2026-12-31",
    amount: "100000",
    claimed: "30",
    assessed: "25",
    approved: null,
    hold: "",
    note: "",
    ...more,
  });
  /** A team with a project manager and an auditor, and a subcontract on project 017. */
  async function contracted() {
    const t = await team();
    const manager = await world.join(t.admin, t.orgId, "pm@alpha.test", "project-manager", "Pia Projekt");
    const auditor = await world.join(t.admin, t.orgId, "audit@alpha.test", "auditor", "Aud Itor");
    const made = await manager.client.post("/api/records/subcontract", { title: "Testmontage", project: "017", body: subcontract() });
    expect(made.status).toBe(201);
    return { ...t, manager, auditor, scId: made.json.record.id as string };
  }
  const post = (person: Person, body: unknown, project: string | null = "017") =>
    person.client.post("/api/records/subcontract-invoice", { title: "Faktura", project, body });
  const put = (person: Person, id: string, version: number, body: unknown) =>
    person.client.request(`/api/records/subcontract-invoice/${id}`, {
      method: "PUT",
      json: { title: "Faktura", project: "017", version, body },
    });

  it("a subcontract is kept by who runs the project and finance, read by the auditor, a project's, and never approved", async () => {
    const t = await contracted();
    expect((await t.sales.client.post("/api/records/subcontract", { title: "X", project: "017", body: subcontract() })).status).toBe(403);
    expect((await t.auditor.client.post("/api/records/subcontract", { title: "X", project: "017", body: subcontract() })).status).toBe(403);
    expect((await t.finance.client.post("/api/records/subcontract", { title: "X", project: null, body: subcontract() })).json.error).toBe(
      "bad_project",
    );
    expect(
      (
        await t.finance.client.post("/api/records/subcontract", {
          title: "X",
          project: "017",
          body: { ...subcontract(), email: "a@b.test" },
        })
      ).json.error,
    ).toBe("bad_record");
    // Several firms on one project.
    expect(
      (await t.finance.client.post("/api/records/subcontract", { title: "Y", project: "017", body: subcontract("Stillads A/S") })).status,
    ).toBe(201);
    expect((await t.auditor.client.get(`/api/records/subcontract/${t.scId}`)).json.body.name).toBe("Testmontage ApS");
    expect((await t.manager.client.post(`/api/records/subcontract/${t.scId}/approve`, { version: 1, note: "Ok" })).status).toBe(403);
  });

  it("an invoice is on one of its project's subcontracts, its number once on the subcontract", async () => {
    const t = await contracted();
    expect((await post(t.manager, invoice(t.scId))).status).toBe(201);
    expect((await post(t.manager, invoice(t.scId, "f-1"))).json).toEqual({ error: "bad_basis", problem: "invoice-number-exists" });
    // Another project's subcontract isn't this one's.
    expect((await post(t.manager, invoice(t.scId, "F-2"), "018")).json).toEqual({ error: "bad_basis", problem: "subcontract-missing" });
    expect((await post(t.manager, invoice("00000000-0000-4000-8000-000000000000", "F-2"))).json).toEqual({
      error: "bad_basis",
      problem: "subcontract-missing",
    });
    // The same number from another firm is theirs.
    const other = await t.manager.client.post("/api/records/subcontract", {
      title: "Y",
      project: "017",
      body: subcontract("Stillads A/S"),
    });
    expect((await post(t.manager, invoice(other.json.record.id, "F-1"))).status).toBe(201);
    expect((await post(t.sales, invoice(t.scId, "F-3"))).status).toBe(403);
    expect((await post(t.manager, invoice(t.scId, "F-3", { approved: "100000.01" }))).json.error).toBe("bad_record");
  });

  it("is approved with what is approved of it and no hold, by who runs the project or finance; approved, it is frozen", async () => {
    const t = await contracted();
    const made = await post(t.manager, invoice(t.scId));
    const id = made.json.record.id as string;
    const approve = (person: Person, version: number) =>
      person.client.post(`/api/records/subcontract-invoice/${id}/approve`, { version, note: "Godkendt efter stade" });
    expect((await approve(t.manager, 1)).json).toEqual({ error: "bad_basis", problem: "approved-missing" });
    expect((await put(t.manager, id, 1, invoice(t.scId, "F-1", { approved: "90000", hold: "Mangler dokumentation" }))).status).toBe(200);
    expect((await approve(t.manager, 2)).json).toEqual({ error: "bad_basis", problem: "invoice-held" });
    expect((await put(t.manager, id, 2, invoice(t.scId, "F-1", { approved: "90000" }))).status).toBe(200);
    expect((await approve(t.sales, 3)).status).toBe(403);
    expect((await approve(t.auditor, 3)).status).toBe(403);
    const done = await approve(t.finance, 3);
    expect(done.json.record).toMatchObject({ state: "approved", approvedRole: "finance" });
    expect((await put(t.manager, id, 3, invoice(t.scId, "F-1", { approved: "100000" }))).json.error).toBe("record_approved");
  });
});
