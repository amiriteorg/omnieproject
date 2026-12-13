import { handle } from "./app.ts";
import type { Env } from "./env.ts";
import { checkGrants } from "./refresh-check.ts";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
  // The 24-hour check of the Microsoft refresh tokens (W4c), run by the Cron Trigger in wrangler.jsonc.
  scheduled: (_controller: ScheduledController, env: Env, ctx: ExecutionContext): void => {
    ctx.waitUntil(checkGrants(env, { now: Date.now }).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
