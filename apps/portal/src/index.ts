import { handle } from "./app.ts";
import type { Env } from "./env.ts";
import { log } from "./log.ts";
import { checkGrants } from "./refresh-check.ts";

// The organizations' stores (ADR-0010): the Durable Object class the ORG_STORE binding names.
export { OrgStore } from "./store/object.ts";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
  // The 24-hour check of the Microsoft refresh tokens (W4c), run by the Cron Trigger in wrangler.jsonc. Awaited, so a run that
  // fails shows as a failed Cron event, after a log line saying so.
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const deps = { now: Date.now };
    const result = await checkGrants(env, deps);
    if (result.errors > 0) {
      log(deps, "ms_check", { result: "failed", count: result.errors });
      throw new Error("the 24-hour check stopped on an error");
    }
  },
} satisfies ExportedHandler<Env>;
