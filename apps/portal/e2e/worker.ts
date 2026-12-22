// The portal's Worker as the browser checks run it on this machine: the same code, but for one thing. The local runtime has no
// jurisdictions ("Jurisdiction restrictions are not implemented in workerd"), so the organizations' stores are reached without
// theirs. That the Worker asks for the EU's is tested where it is made (test/store.ptest.ts). Never deployed: wrangler.jsonc
// names src/index.ts.
import type { Env } from "../src/env.ts";
import portal from "../src/index.ts";

export { OrgStore } from "../src/index.ts";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => {
    const stores = env.ORG_STORE;
    if (!stores) return portal.fetch(request, env);
    const here = new Proxy(stores, {
      get: (of, name) => {
        if (name === "jurisdiction") return () => of;
        const it: unknown = Reflect.get(of, name, of);
        return typeof it === "function" ? it.bind(of) : it;
      },
    });
    return portal.fetch(request, { ...env, ORG_STORE: here });
  },
};
