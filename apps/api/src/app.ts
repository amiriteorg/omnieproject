import { Baseline, type ProjectListJson } from "@omnie/contracts";
import { NoSoldBaselineError } from "@omnie/domain";
import { IncompatibleMoneyError, InvalidUnitError, projectSummary } from "@omnie/finance";
import { pickLang } from "@omnie/localization";
import { Hono } from "hono";
import { type Env, problem, unexpectedQuery } from "./http.ts";
import type { ProjectRepository } from "./repository.ts";
import { summaryJson } from "./serialize.ts";
import { type WorkspaceDeps, workspaceRoutes } from "./workspace/routes.ts";

export interface AppDeps {
  readonly projects: ProjectRepository;
  // The workspace API (WEB-001). Until sign-in picks a tenant (ID-001) it serves only the demo organization.
  readonly workspace?: WorkspaceDeps;
  readonly now?: () => Date;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function createApp(deps: AppDeps): Hono<Env> {
  const now = deps.now ?? (() => new Date());
  const app = new Hono<Env>();

  app.use(async (c, next) => {
    const incoming = c.req.header("X-Request-Id");
    const requestId = incoming && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
    c.set("requestId", requestId);
    c.set("lang", pickLang(c.req.query("lang"), null, c.req.header("Accept-Language")));
    await next();
    const h = c.res.headers;
    h.set("X-Request-Id", requestId);
    h.set("Cache-Control", "no-store");
    h.set("Vary", "Accept-Language");
    h.set("X-Content-Type-Options", "nosniff");
    h.set("X-Frame-Options", "DENY");
    h.set("Referrer-Policy", "no-referrer");
  });

  app.get("/healthz", (c) => c.json({ ok: true }));

  app.get("/v1/projects", async (c) => {
    if (unexpectedQuery(c, ["lang"])) return problem(c, 400, "unsupportedParameter");
    const body: ProjectListJson = { projects: [...(await deps.projects.list())] };
    return c.json(body);
  });

  // ?baseline= picks what the variance compares against. Only "sold" exists until budget versions do;
  // ?asOf= arrives with monthly closes. Both are refused until then rather than silently ignored.
  app.get("/v1/projects/:id/financial-summary", async (c) => {
    if (unexpectedQuery(c, ["lang", "baseline"])) return problem(c, 400, "unsupportedParameter");
    const baseline = Baseline.safeParse(c.req.query("baseline") ?? "sold");
    if (!baseline.success) return problem(c, 400, "unsupportedParameter");

    let record: Awaited<ReturnType<ProjectRepository["get"]>>;
    try {
      record = await deps.projects.get(c.req.param("id"));
    } catch (err) {
      if (err instanceof NoSoldBaselineError) return problem(c, 409, "noSoldBaseline");
      throw err;
    }
    if (!record) return problem(c, 404, "projectNotFound");
    try {
      return c.json(summaryJson(record, projectSummary(record.inputs), now(), baseline.data));
    } catch (err) {
      // A project whose inputs mix currencies or VAT bases can't be summarized; say so, with a code
      // the client can act on, instead of a generic error.
      if (err instanceof IncompatibleMoneyError || err instanceof InvalidUnitError) return problem(c, 422, "incompatibleUnits");
      throw err;
    }
  });

  if (deps.workspace) app.route("/v1", workspaceRoutes(deps.workspace, now));

  app.notFound((c) => problem(c, 404, "notFound"));

  app.onError((err, c) => {
    // Log the kind of error with the request ID; the response carries neither the message nor the stack.
    console.error(JSON.stringify({ level: "error", requestId: c.get("requestId"), error: err.name }));
    return problem(c, 500, "internal");
  });

  return app;
}
