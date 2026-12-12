import { handle } from "./app.ts";
import type { Env } from "./env.ts";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
} satisfies ExportedHandler<Env>;
