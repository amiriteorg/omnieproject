import { describe, expect, it } from "vitest";
import type { RecordHead } from "../records.ts";
import { webRecords } from "./records.ts";

// The web build's page against the portal's records (ADR-0010), with a fake portal: what it asks and how, and each answer
// in the page's words. Invented IDs and data only.

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

const HEAD: RecordHead = {
  kind: "calculation",
  id: ID,
  project: "017",
  title: "Testvej 1, tilbud",
  version: 2,
  state: "draft",
  createdAt: "2026-12-01T09:00:00.000Z",
  createdBy: "u1",
  updatedAt: "2026-12-02T09:00:00.000Z",
  updatedBy: "u2",
  approvedAt: null,
  approvedBy: null,
  approvedRole: null,
  approvedNote: null,
};

const json = (body: unknown, status = 200, org: string | null = ORG) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...(org ? { "omnie-organization": org } : {}) },
  });

function portal(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const asked: { url: string; init: RequestInit }[] = [];
  const records = webRecords(ORG, async (url, init) => {
    asked.push({ url, init });
    return answer(url, init);
  });
  return { records, asked };
}

const DRAFT = { title: "Testvej 1, tilbud", project: "017", body: { format: 1 }, note: "Første bud" };

describe("the portal's records, from the page", () => {
  it("asks the portal's paths, same origin, never cached, naming the organization the page shows", async () => {
    const { records, asked } = portal(() => json({ records: [HEAD], names: { u1: "Ida", u2: "Bo" } }));
    const listed = await records.list("calculation", "017");
    expect(listed).toEqual({ ok: true, value: { records: [HEAD], names: { u1: "Ida", u2: "Bo" } } });
    await records.get("calculation", ID, 1);
    await records.history("calculation", ID);
    expect(asked.map((a) => a.url)).toEqual([
      "/api/records/calculation?project=017",
      `/api/records/calculation/${ID}?version=1`,
      `/api/records/calculation/${ID}/history`,
    ]);
    for (const { init } of asked) {
      expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
      expect((init.headers as Record<string, string>)["omnie-organization"]).toBe(ORG);
    }
  });

  it("writes a create, a save from a version, and an approval with its reason, as the portal reads them", async () => {
    const { records, asked } = portal(() => json({ record: HEAD, names: {} }, 201));
    expect(await records.create("calculation", DRAFT)).toEqual({ ok: true, value: { record: HEAD, names: {} } });
    await records.save("calculation", ID, 2, DRAFT);
    await records.approve("calculation", ID, 2, "Solgt efter møde");
    expect(asked.map((a) => [a.init.method, a.url, JSON.parse(String(a.init.body))])).toEqual([
      ["POST", "/api/records/calculation", DRAFT],
      ["PUT", `/api/records/calculation/${ID}`, { ...DRAFT, version: 2 }],
      ["POST", `/api/records/calculation/${ID}/approve`, { version: 2, note: "Solgt efter møde" }],
    ]);
    for (const { init } of asked) {
      expect(init.headers).toEqual({ "content-type": "application/json", "omnie-organization": ORG });
    }
  });

  it("asks for the quotes in one read, and leaves out a row it can't read (ADR-0010 amendment 3)", async () => {
    const row = {
      head: HEAD,
      price: "1200.5",
      currency: "DKK",
      quote: { id: OTHER, version: 1, body: { format: 1 } },
      customer: "Prøve A/S",
      number: "2026-014",
    };
    const none = { head: HEAD, price: null, currency: null, quote: null, customer: null, number: null };
    const { records, asked } = portal(() =>
      json({
        quotes: [
          row,
          none,
          { ...row, head: null },
          { ...row, quote: { id: 1, version: "x" } },
          { ...row, price: "mange" },
          { ...row, number: "14" },
          "x",
        ],
        cut: true,
        names: { u1: "Ida" },
      }),
    );
    expect(await records.quotes()).toEqual({
      ok: true,
      value: { quotes: [row, none, { ...row, price: null }, { ...row, number: null }], cut: true, names: { u1: "Ida" } },
    });
    expect(asked.map((a) => a.url)).toEqual(["/api/quotes"]);
    for (const problem of ["quote-exists", "quote-no-calculation", "quote-no-version", "quote-ahead"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("quote", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("asks for an offer's number and has one given, and takes nothing else for one (ADR-0010 amendment 5)", async () => {
    const { records, asked } = portal(() => json({ number: "2026-014" }));
    expect(await records.offerNumber(ID)).toEqual({ ok: true, value: "2026-014" });
    expect(await records.giveOfferNumber(ID)).toEqual({ ok: true, value: "2026-014" });
    expect(asked.map((a) => [a.init.method ?? "GET", a.url])).toEqual([
      ["GET", `/api/offer-number/${ID}`],
      ["POST", `/api/offer-number/${ID}`],
    ]);
    const none = portal(() => json({ number: null }));
    expect(await none.records.offerNumber(ID)).toEqual({ ok: true, value: null });
    expect(await none.records.giveOfferNumber(ID)).toEqual({ ok: false, failure: { code: "unexpected" } });
    const refused = portal(() => json({ error: "forbidden" }, 403));
    expect(await refused.records.giveOfferNumber(ID)).toEqual({ ok: false, failure: { code: "forbidden" } });
    expect(await refused.records.giveOfferNumber("../x")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(refused.asked).toHaveLength(1);
  });

  it("a save that lost a race says who saved in between; one after approval says it is approved", async () => {
    const later = { ...HEAD, version: 3, updatedBy: "u3" };
    const race = portal(() => json({ error: "version_conflict", record: later, names: { u3: "Ole" } }, 409));
    expect(await race.records.save("calculation", ID, 2, DRAFT)).toEqual({
      ok: false,
      failure: { code: "conflict", head: later, names: { u3: "Ole" } },
    });
    const frozen = { ...HEAD, state: "approved" as const };
    const approved = portal(() => json({ error: "record_approved", record: frozen, names: {} }, 409));
    expect(await approved.records.approve("calculation", ID, 2, "Igen")).toEqual({
      ok: false,
      failure: { code: "approved", head: frozen, names: {} },
    });
  });

  it("a body the portal can't read comes back field by field", async () => {
    const problems = [{ path: "groups.0.lines.0.quantity", problem: "not-a-number" }];
    const { records } = portal(() => json({ error: "bad_record", problems }, 400));
    expect(await records.create("calculation", DRAFT)).toEqual({ ok: false, failure: { code: "bad-record", problems } });
  });

  it("a budget on the wrong basis says which rule it broke; a rule the page doesn't know is unexpected", async () => {
    const wrong = portal(() => json({ error: "bad_basis", problem: "budget-exists" }, 409));
    expect(await wrong.records.create("budget", DRAFT)).toEqual({
      ok: false,
      failure: { code: "bad-basis", problem: "budget-exists" },
    });
    const unknown = portal(() => json({ error: "bad_basis", problem: "moon-phase" }, 409));
    expect(await unknown.records.create("budget", DRAFT)).toEqual({ ok: false, failure: { code: "unexpected" } });
  });

  it("a budget naming a change order it may not take in says which rule it broke (module 4)", async () => {
    for (const problem of ["change-order-missing", "change-order-unsigned", "change-order-currency"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("budget", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("a payment plan's own rules are said the same way: one per project, its contract's currency (module 5)", async () => {
    for (const problem of ["plan-exists", "contract-currency"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("payment-plan", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("a subcontractor's invoice's rules are said the same way: on its project's subcontract, its number once, approved with an amount and no hold (module 8)", async () => {
    for (const problem of ["subcontract-missing", "invoice-number-exists", "approved-missing", "invoice-held"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("subcontract-invoice", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("a stade's own rule is said the same way: one per project (module 6)", async () => {
    const refused = portal(() => json({ error: "bad_basis", problem: "stade-exists" }, 409));
    expect(await refused.records.create("stade", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem: "stade-exists" } });
  });

  it("the hours' rules are said the same way: one crew and one list of rates, a person's month once, on their projects, up to today (module 7)", async () => {
    for (const problem of ["crew-exists", "timesheet-exists", "rates-exist", "not-on-crew", "future-day"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("timesheet", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("the settings' rule is said the same way: the organization's one (2026-12-21)", async () => {
    const refused = portal(() => json({ error: "bad_basis", problem: "settings-exist" }, 409));
    expect(await refused.records.create("settings", DRAFT)).toEqual({
      ok: false,
      failure: { code: "bad-basis", problem: "settings-exist" },
    });
  });

  it("a change order's rules are said the same way: a number the project has, one decided against signed (module 4)", async () => {
    for (const problem of ["number-taken", "closed"]) {
      const refused = portal(() => json({ error: "bad_basis", problem }, 409));
      expect(await refused.records.create("change-order", DRAFT)).toEqual({ ok: false, failure: { code: "bad-basis", problem } });
    }
  });

  it("each other answer in a word", async () => {
    const cases: [Response, string][] = [
      [json({ error: "unauthorized" }, 401), "signed-out"],
      [json({ error: "forbidden" }, 403), "forbidden"],
      [json({ error: "not_found" }, 404), "not-found"],
      [json({ error: "bad_title" }, 400), "bad-input"],
      [json({ error: "store_unavailable" }, 503), "unavailable"],
      [json({ error: "organization_changed" }, 409), "organization-changed"],
      [new Response("<html>", { status: 502 }), "unexpected"],
    ];
    for (const [response, code] of cases) {
      const { records } = portal(() => response);
      expect(await records.list("calculation")).toEqual({ ok: false, failure: { code } });
    }
    const offline = portal(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await offline.records.list("calculation")).toEqual({ ok: false, failure: { code: "network" } });
  });

  it("an answer for another organization than the page's is not taken, even a 200", async () => {
    const { records } = portal(() => json({ records: [HEAD], names: {} }, 200, OTHER));
    expect(await records.list("calculation")).toEqual({ ok: false, failure: { code: "organization-changed" } });
  });

  it("a kind or ID the portal wouldn't take is refused before any request", async () => {
    const { records, asked } = portal(() => json({}));
    expect(await records.list("../session")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(await records.get("calculation", "../../api/session")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(await records.approve("calculation", "x", 1, "Ja")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(await records.list("timesheet", undefined, "../u1")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(asked).toEqual([]);
  });

  it("a person's records are asked by subject, with the project where there is one (module 7)", async () => {
    const { records, asked } = portal(() => json({ records: [], names: {} }));
    await records.list("timesheet", undefined, "u1");
    await records.list("timesheet", "017", "u_2-b");
    expect(asked.map((a) => a.url)).toEqual(["/api/records/timesheet?subject=u1", "/api/records/timesheet?project=017&subject=u_2-b"]);
  });

  it("the projects the person is on, as the portal says them; an entry it can't read is left out (module 7)", async () => {
    const work = [
      { project: "036", projectName: "Testvej 1", from: "2026-11-02", to: null },
      { project: "041", projectName: "Prøvegade 3", from: "2026-10-01", to: "2026-11-30" },
      { project: "050", projectName: "Uden dato", from: "i går", to: null },
      { project: 51, projectName: "Tal", from: "2026-10-01", to: null },
      null,
    ];
    const away = [
      { kind: "holiday", from: "2026-12-21", to: "2026-12-30" },
      { kind: "ill", from: "2026-12-01", to: "2026-12-02" },
    ];
    const { records, asked } = portal(() => json({ work, away }));
    expect(await records.myWork()).toEqual({ ok: true, value: { work: work.slice(0, 2), away: away.slice(0, 1) } });
    expect(await portal(() => json({ work: [] })).records.myWork()).toEqual({ ok: true, value: { work: [], away: [] } });
    expect(asked[0]?.url).toBe("/api/my-work");
    expect(asked[0]?.init.headers).toMatchObject({ "omnie-organization": ORG });
    const refused = portal(() => json({ error: "forbidden" }, 403));
    expect(await refused.records.myWork()).toEqual({ ok: false, failure: { code: "forbidden" } });
  });

  it("the organization's crew plan: read strictly, kept from its revision, and a colleague's in between as an answer", async () => {
    const plan = {
      format: 1 as const,
      people: [{ id: "p1", name: "Ida Testesen", role: "", user: null }],
      assignments: [],
      away: [{ id: "w1", person: "p1", kind: "holiday" as const, from: "2026-12-21", to: "2026-12-23" }],
    };
    const crew = { plan, revision: 3, at: "2026-12-22T08:00:00Z", byName: "Bo Prøve" };
    const { records, asked } = portal(() => json(crew));
    expect(await records.crewPlan()).toEqual({ ok: true, value: crew });
    expect(await records.keepCrewPlan(2, plan)).toEqual({ ok: true, value: { kept: true, crew } });
    expect(asked.map((a) => [a.url, a.init.method ?? "GET"])).toEqual([
      ["/api/crew-plan", "GET"],
      ["/api/crew-plan", "PUT"],
    ]);
    expect(JSON.parse(String(asked[1]?.init.body))).toEqual({ revision: 2, plan });

    const late = portal(() => json({ error: "crew_plan_conflict", ...crew }, 409)).records;
    expect(await late.keepCrewPlan(1, plan)).toEqual({ ok: true, value: { kept: false, crew } });
    const newer = portal(() => json({ error: "crew_plan_unreadable" }, 409)).records;
    expect(await newer.crewPlan()).toEqual({ ok: false, failure: { code: "unreadable" } });
    expect(await newer.keepCrewPlan(1, plan)).toEqual({ ok: false, failure: { code: "unreadable" } });
    // An answer that isn't a plan is never shown as an empty one.
    expect(await portal(() => json({ plan: { people: [] }, revision: 1 })).records.crewPlan()).toEqual({
      ok: false,
      failure: { code: "unexpected" },
    });
    expect(await portal(() => json({ error: "forbidden" }, 403)).records.crewPlan()).toEqual({ ok: false, failure: { code: "forbidden" } });
  });

  it("the organization's fitters, by ID and name; an entry it can't read is left out (module 7)", async () => {
    const fitters = [{ user: "u1", name: "Ida Testesen" }, { user: "bad id!", name: "X" }, { user: "u2" }, null];
    const { records, asked } = portal(() => json({ fitters }));
    expect(await records.fitters()).toEqual({ ok: true, value: [{ user: "u1", name: "Ida Testesen" }] });
    expect(asked[0]?.url).toBe("/api/fitters");
  });

  it("reads the office's people, one suspended as no longer there, and leaves out what isn't a person", async () => {
    const { records, asked } = portal(() =>
      json({
        people: [
          { user: "u1", name: "Ida Testesen", active: true },
          { user: "u2", name: "Bo Prøve", active: false },
          { user: "x y", name: "Z" },
        ],
      }),
    );
    expect(await records.office()).toEqual({
      ok: true,
      value: [
        { user: "u1", name: "Ida Testesen", active: true },
        { user: "u2", name: "Bo Prøve", active: false },
      ],
    });
    expect(asked.map((a) => a.url)).toEqual(["/api/office"]);
  });

  it("a project's hours and their cost, asked by its number; an answer that isn't one is unexpected (module 7)", async () => {
    const answer = {
      project: "036",
      currency: "DKK",
      hours: "22.5",
      cost: "6150.00",
      unpriced: "7.5",
      months: [
        { month: "2026-12", hours: "22.5", cost: "6150.00", unpriced: "7.5" },
        { month: "december", hours: "1", cost: "1", unpriced: "0" },
      ],
      people: [
        { user: "u1", name: "Ida Testesen", hours: "15" },
        { user: "u2", name: "Bo", hours: "mange" },
      ],
    };
    const { records, asked } = portal(() => json(answer));
    expect(await records.hoursCost("036 B")).toEqual({
      ok: true,
      value: { ...answer, months: answer.months.slice(0, 1), people: answer.people.slice(0, 1) },
    });
    expect(asked[0]?.url).toBe("/api/hours-cost?project=036+B");
    expect(await records.hoursCost("  ")).toEqual({ ok: false, failure: { code: "bad-input" } });
    expect(asked).toHaveLength(1);
    const odd = portal(() => json({ ...answer, cost: "a lot" }));
    expect(await odd.records.hoursCost("036")).toEqual({ ok: false, failure: { code: "unexpected" } });
    const refused = portal(() => json({ error: "forbidden" }, 403));
    expect(await refused.records.hoursCost("036")).toEqual({ ok: false, failure: { code: "forbidden" } });
  });
});
