// Whose files the web worker keeps (W3b, ADR-0009 §3), as a pure rule Vitest can test: the scope a portal state is for,
// and a binder that holds the worker to the first one. No browser API here.

import type { PortalState } from "./economic.ts";
import { keyOf, LOCAL_SCOPE, personScope, type Scope } from "./layout.ts";

/** The scope a portal state is for: a signed-in person's, or the plain web build's, which is only ever `none`'s (positive
 * evidence, economic.ts portalState). A session that has ended, or a portal that can't tell, is no one's: refused, and
 * nothing is opened for it. */
export function scopeOf(state: PortalState): Scope {
  if (state.kind === "none") return LOCAL_SCOPE;
  if (state.kind === "signed-out") throw "signed-out";
  if (state.kind === "unavailable") throw "network";
  const scope = personScope(state.orgId, state.userId);
  if (!scope) throw "unexpected";
  return scope;
}

/** Holds a worker to the first scope it is bound to: after that, a state for anyone else (another person signed in, a
 * switch of organization in another tab) is refused with "organization-changed", and nothing is read or written. */
export class Binder {
  #bound: Scope | null = null;

  /** The bound scope; `first` is true when this call bound it. */
  bind(state: PortalState): { readonly scope: Scope; readonly first: boolean } {
    const scope = scopeOf(state);
    if (this.#bound === null) {
      this.#bound = scope;
      return { scope, first: true };
    }
    if (keyOf(this.#bound) !== keyOf(scope)) throw "organization-changed";
    return { scope: this.#bound, first: false };
  }

  get bound(): Scope | null {
    return this.#bound;
  }
}
