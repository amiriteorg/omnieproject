import { ApiErrorJson, FinancialSummaryJson, ProjectListJson, UnknownReason } from "@omnie/contracts";
import { known, type Money, money, UNKNOWN_REASONS, unknown } from "@omnie/finance";
import { CATALOGUES, LANGS } from "@omnie/localization";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { InMemoryProjects, type ProjectRepository, REFERENCE_PROJECT, REFERENCE_PROJECT_OFFLINE } from "./repository.ts";

const NOW = new Date("2026-11-26T10:00:00.000Z");
const app = createApp({ projects: new InMemoryProjects([REFERENCE_PROJECT, REFERENCE_PROJECT_OFFLINE]), now: () => NOW });

async function summary(id: string) {
  const res = await app.request(`/v1/projects/${id}/financial-summary`);
  expect(res.status).toBe(200);
  return FinancialSummaryJson.parse(await res.json());
}

describe("api", () => {
  it("answers health checks with security headers and a request ID", async () => {
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps a well-formed incoming request ID and replaces a malformed one", async () => {
    const kept = await app.request("/healthz", { headers: { "X-Request-Id": "abc12345-req" } });
    expect(kept.headers.get("X-Request-Id")).toBe("abc12345-req");
    for (const bad of ["short", "has spaces in it", "<script>alert(1)</script>", "x".repeat(65)]) {
      const replaced = await app.request("/healthz", { headers: { "X-Request-Id": bad } });
      expect(replaced.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("lists projects", async () => {
    const body = ProjectListJson.parse(await (await app.request("/v1/projects")).json());
    expect(body.projects.map((p) => p.id)).toEqual(["reference", "reference-offline"]);
  });

  it("serves the reference project's financial summary as exact decimal strings", async () => {
    const s = await summary("reference");
    expect(s.calculationVersion).toBe("1");
    expect(s.computedAt).toBe(NOW.toISOString());
    expect(s.sold.db).toEqual({ amount: "1250000", currency: "DKK", vat: "excl" });
    expect(s.approved.revenue.amount).toBe("5500000");
    expect(s.approved.pendingChangeRevenue.amount).toBe("200000");
    if (!s.forecast.known || !s.forecast.value.dg.known || !s.variance.known || !s.variance.value.dgPoints.known) {
      throw new Error("expected known forecast and variance");
    }
    expect(s.forecast.value.eac.amount).toBe("4300000");
    expect(s.forecast.value.db.amount).toBe("1200000");
    expect(s.forecast.value.dg.value).toMatch(/^21\.8181818181818181/);
    expect(s.variance.value.db.amount).toBe("-50000");
    expect(s.variance.value.dgPoints.value).toMatch(/^-3\.1818181818181818/);
    expect(s.sources.accounting).toEqual({ status: "available", retrievedAt: "2026-11-26T09:00:00.000Z" });
  });

  it("says which baseline the variance uses, and refuses parameters it doesn't support", async () => {
    expect((await summary("reference")).baseline).toBe("sold");
    const sold = await app.request("/v1/projects/reference/financial-summary?baseline=sold");
    expect(sold.status).toBe(200);
    for (const query of ["baseline=approved-budget", "asOf=2020-01-01", "foo=1", "baseline=sold&baseline=sold"]) {
      const res = await app.request(`/v1/projects/reference/financial-summary?${query}`);
      expect(res.status, query).toBe(400);
      expect(ApiErrorJson.parse(await res.json()).error.code).toBe("unsupportedParameter");
    }
    expect((await app.request("/v1/projects?page=2")).status).toBe(400);
  });

  it("answers 422 with a specific code when a project's figures mix VAT bases", async () => {
    const mixed = {
      ...REFERENCE_PROJECT,
      ref: { ...REFERENCE_PROJECT.ref, id: "mixed" },
      inputs: { ...REFERENCE_PROJECT.inputs, netInvoiced: known(money("2500000", { currency: "DKK", vat: "incl" })) },
    };
    const res = await createApp({ projects: new InMemoryProjects([mixed]) }).request("/v1/projects/mixed/financial-summary", {
      headers: { "Accept-Language": "en" },
    });
    expect(res.status).toBe(422);
    expect(ApiErrorJson.parse(await res.json()).error.code).toBe("incompatibleUnits");
  });

  it("refuses to serve source figures that have no retrieval time", async () => {
    const undated = { ...REFERENCE_PROJECT, ref: { ...REFERENCE_PROJECT.ref, id: "undated" }, accountingRetrievedAt: null };
    const res = await createApp({ projects: new InMemoryProjects([undated]) }).request("/v1/projects/undated/financial-summary");
    expect(res.status).toBe(500);
    expect(ApiErrorJson.parse(await res.json()).error.code).toBe("internal");
  });

  it("reports a partly readable source as partial", async () => {
    const partial = {
      ...REFERENCE_PROJECT,
      ref: { ...REFERENCE_PROJECT.ref, id: "partial" },
      inputs: { ...REFERENCE_PROJECT.inputs, netInvoiced: unknown<Money>("source-unavailable") },
    };
    const res = await createApp({ projects: new InMemoryProjects([partial]) }).request("/v1/projects/partial/financial-summary");
    const s = FinancialSummaryJson.parse(await res.json());
    expect(s.sources.accounting.status).toBe("partial");
    expect(s.uninvoiced).toEqual({ known: false, reason: "source-unavailable" });
    expect(s.forecast.known).toBe(true);
  });

  it("marks source figures unavailable instead of zero when the accounting system can't be read", async () => {
    const s = await summary("reference-offline");
    expect(s.forecast).toEqual({ known: false, reason: "source-unavailable" });
    expect(s.costProgress).toEqual({ known: false, reason: "source-unavailable" });
    expect(s.sources.accounting).toEqual({ status: "unavailable", retrievedAt: null });
    expect(s.approved.revenue.amount).toBe("5500000");
  });

  it("answers errors in Danish by default and in English when asked", async () => {
    const da = await app.request("/v1/projects/missing/financial-summary");
    expect(da.status).toBe(404);
    expect(da.headers.get("Content-Language")).toBe("da");
    const daBody = ApiErrorJson.parse(await da.json());
    expect(daBody.error.code).toBe("projectNotFound");
    expect(daBody.error.message).toBe("Projektet findes ikke, eller du har ikke adgang til det.");
    expect(daBody.error.requestId).toBe(da.headers.get("X-Request-Id"));

    const en = await app.request("/v1/projects/missing/financial-summary", { headers: { "Accept-Language": "en-GB,en;q=0.9" } });
    expect(ApiErrorJson.parse(await en.json()).error.message).toBe("This project doesn't exist, or you don't have access to it.");
    const query = await app.request("/nope?lang=en", { headers: { "Accept-Language": "da" } });
    expect(query.status).toBe(404);
    expect(ApiErrorJson.parse(await query.json()).error).toMatchObject({ code: "notFound", message: "Not found." });
  });

  it("hides internal errors behind a generic message with the request ID", async () => {
    const failing: ProjectRepository = {
      list: async () => {
        throw new Error("connection string postgres://secret@db");
      },
      get: async () => null,
    };
    const res = await createApp({ projects: failing }).request("/v1/projects", { headers: { "X-Request-Id": "req-12345678" } });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret");
    const body = ApiErrorJson.parse(JSON.parse(text));
    expect(body.error).toEqual({
      code: "internal",
      message: "Noget gik galt. Prøv igen, og kontakt support, hvis det bliver ved.",
      requestId: "req-12345678",
    });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("contract, engine and catalogues agree", () => {
  it("on the reasons a figure can be unknown", () => {
    expect([...UnknownReason.options]).toEqual([...UNKNOWN_REASONS]);
    for (const lang of LANGS) expect(Object.keys(CATALOGUES[lang].unknown)).toEqual([...UNKNOWN_REASONS]);
  });
});
