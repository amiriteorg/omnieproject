import type { DesktopUi } from "@omnie/localization";
import { useState } from "react";
import { Button } from "../components/ui/button.tsx";
import { errorText } from "../components.tsx";
import { askFirst } from "../lib/ask-first.ts";
import { api, capabilities, errorCode, type LiveProblem } from "../lib/ipc.ts";

// Why e-conomic isn't read, as a banner (Indstillinger, Kilder). In the web build, a pairings file that can't be read
// can't be "moved aside" as on the desktop: the person starts the pairings over here instead (W5b), and the file is kept
// beside the new one as it was, never emptied.
export function LiveProblemBanner({ t, problem, reload }: { t: DesktopUi; problem: LiveProblem; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (problem !== "pairings-unreadable" || !capabilities.browserStorage) {
    return (
      <p className="banner warning m-0" role="status">
        {t.liveProblem[problem] ?? t.sources.economicNotRead}
      </p>
    );
  }
  return (
    <div className="banner warning m-0 grid gap-2" role="status">
      <p className="m-0">{t.portal.pairingsUnreadable}</p>
      <Button
        type="button"
        variant="outline"
        className="justify-self-start"
        disabled={busy}
        onClick={async () => {
          if (!(await askFirst({ text: t.portal.pairingsResetConfirm, action: t.portal.pairingsReset, cancel: t.portal.cancel }))) return;
          setBusy(true);
          setError(null);
          api
            .webPairingsReset()
            .then(() => reload())
            .catch((e: unknown) => setError(errorText(t, errorCode(e))))
            .finally(() => setBusy(false));
        }}
      >
        {t.portal.pairingsReset}
      </Button>
      {error ? <p className="m-0">{error}</p> : null}
    </div>
  );
}
