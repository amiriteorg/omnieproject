import { type ComponentType, createElement, lazy } from "react";

/** What each retryable view does to forget its failure. */
const forgetters: Array<() => void> = [];

/** Something else a view waits for, forgotten with the views that failed. */
export const onForget = (forget: () => void): void => void forgetters.push(forget);

/** Lets every view that failed to load be asked for again (the error boundary calls it once another place is chosen). */
export function forgetFailedLoads(): void {
  for (const forget of forgetters) forget();
}

/**
 * A lazy view that can be asked for again. React keeps a rejected `lazy` rejected for good, so one chunk that failed to
 * load (a stale file after a deploy, a dropped connection) could never open until the page was reloaded. Here the
 * rejected one stands, so a render React retries doesn't fetch again in a loop, until `forgetFailedLoads` swaps in a fresh
 * `lazy` that calls the loader again.
 */
export function retryable<C extends ComponentType<never>>(load: () => Promise<{ default: C }>): C {
  let failed = false;
  const make = () =>
    lazy(async () => {
      try {
        return (await load()) as unknown as { default: ComponentType<object> };
      } catch (error) {
        failed = true;
        throw error;
      }
    });
  let current = make();
  forgetters.push(() => {
    if (!failed) return;
    failed = false;
    current = make();
  });
  return ((props: object) => createElement(current, props)) as unknown as C;
}
