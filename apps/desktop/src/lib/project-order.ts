// The order projects are chosen in. A firm a few years in has more jobs closed in e-conomic than open, by number first of all, and a new
// order, plan or hour is for an open one.

interface Listed {
  readonly number: string;
  readonly economic?: { readonly closed?: boolean } | null;
}

/** The open ones, then those e-conomic has closed, each in the order they came. */
export function openAndClosed<P extends Listed>(projects: readonly P[]): { readonly open: readonly P[]; readonly closed: readonly P[] } {
  const closed = projects.filter((p) => p.economic?.closed === true);
  return closed.length === 0 ? { open: projects, closed } : { open: projects.filter((p) => p.economic?.closed !== true), closed };
}
