// What `cloudflare:workers` is to the tests on Node, which can't load the Workers runtime's own module: just enough for the
// Worker's entry (src/index.ts) to be imported. The store's class itself is run by workerd, in store-workerd.ptest.ts.
export class DurableObject<Env = unknown> {
  protected readonly ctx: DurableObjectState;
  protected readonly env: Env;
  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
