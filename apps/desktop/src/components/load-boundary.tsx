import type { DesktopUi } from "@omnie/localization";
import { Component, type ReactNode } from "react";
import { anythingUnsaved } from "../lib/unsaved.ts";
import { forgetFailedLoads } from "../views/retryable.ts";
import { LINK } from "./page.tsx";

const RELOADED = "omnie.preload-reloaded";

/** Whether an error is a file that couldn't be fetched (a stale hashed file after a deploy, a 404, a dropped connection), as
 * the browsers word it for a dynamic import, and Vite for a preload. */
export function isLoadFailure(error: unknown): boolean {
  return /dynamically imported module|importing a module script|unable to preload|failed to fetch/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

/** One reload fetches the new index.html and its files, once per 30 s, so a file that is really gone can't loop. */
function reloadOnce(): void {
  try {
    const at = Number(sessionStorage.getItem(RELOADED));
    if (at > 0 && Date.now() - at < 30_000) return;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return;
  }
  location.reload();
}

/** Said where a view's code couldn't be loaded: a stale file after a deploy, a dropped connection. The shell around it stays. */
export function LoadFailed({ t, compact = false }: { t: DesktopUi; compact?: boolean }) {
  return (
    <p className={compact ? "banner warning m-0" : "banner critical m-0 mt-6"} role="alert">
      {t.app.loadFailed}{" "}
      <button type="button" className={LINK} onClick={() => location.reload()}>
        {t.app.reload}
      </button>
    </p>
  );
}

/**
 * Catches what a lazy view throws (views/retryable.ts: its chunk failed to load) so one place failing never blanks the
 * app: the sidebar and the shell stay, and the boundary starts over when `resetKey` changes (another place is chosen).
 */
export class LoadBoundary extends Component<
  { t: DesktopUi; resetKey: string; compact?: boolean; reloads?: boolean; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  /** The key the failure happened under: the place that failed is asked for again only once another one is chosen. */
  private failedAt: string | undefined;
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    this.failedAt = this.props.resetKey;
    // A place that was asked for and whose file is gone: the page reloads once, for the files a deploy replaced. Not for a
    // view fetched ahead (no one asked, nothing is shown), nor for the small panels, whose open form a reload would lose,
    // nor while anything unsaved is held (lib/unsaved.ts): the message is shown, and the page reloads when asked.
    if (this.props.reloads && isLoadFailure(error) && !anythingUnsaved()) reloadOnce();
  }
  override componentDidUpdate() {
    // componentDidUpdate runs before componentDidCatch in the commit that shows the failure, so a failure not yet recorded
    // is not a reset: only a key different from the one it failed under is.
    if (this.state.failed && this.failedAt !== undefined && this.props.resetKey !== this.failedAt) {
      // Another place is chosen: the one that failed is asked for again if it is chosen again, not served the failure.
      this.failedAt = undefined;
      forgetFailedLoads();
      this.setState({ failed: false });
    }
  }
  override render() {
    return this.state.failed ? <LoadFailed t={this.props.t} compact={this.props.compact ?? false} /> : this.props.children;
  }
}
