import { tellRecordsNews } from "../records-news.ts";
import { signInAgain, signingInAgain } from "../sign-in-again.ts";
import { anythingUnsaved } from "../unsaved.ts";
import { FRESH, type KeptRecords } from "./kept-records.ts";

// Asks whether anyone else has written while the page is looked at: one small question every quarter of a minute, so the
// next page opens from memory with nothing to wait for, and a colleague's change comes by itself. Not while the window is
// hidden, nor once nobody has touched it for a while; as it is come back to, at once.
//
// Told that the person is no longer signed in (the session has run out, or an administrator has shut them out), the page is
// loaded again, which is the sign-in page: it stood with the firm's figures on it, each press failing. Not with work unsaved:
// that stays, and they are asked to sign in over it (lib/sign-in-again.ts), once; saving it asks again.

/** Nobody has touched it for this long: it is left be until they do. */
const IDLE = 180_000;

export function watchRecords(
  records: KeptRecords,
  leave: () => void = () => window.location.reload(),
  unsaved: () => boolean = anythingUnsaved,
  again: () => Promise<boolean> = signInAgain,
): () => void {
  /** Asked to sign in since the session ran out. */
  let told = false;
  let touched = Date.now();
  let asked = Date.now();
  const look = () => {
    asked = Date.now();
    void records.look().then((found) => {
      if (found === null) told = false;
      if (found !== "signed-out" || signingInAgain()) return;
      if (!unsaved()) return leave();
      if (!told) void again();
      told = true;
    });
  };
  const awake = () => document.visibilityState === "visible" && Date.now() - touched < IDLE;
  const timer = setInterval(() => {
    if (awake()) look();
  }, FRESH - 1000);
  const touch = () => {
    const slept = Date.now() - asked > FRESH;
    touched = Date.now();
    if (slept && document.visibilityState === "visible") look();
  };
  const events = ["pointerdown", "keydown", "focus"] as const;
  for (const e of events) window.addEventListener(e, touch, { passive: true });
  document.addEventListener("visibilitychange", touch);
  const unhear = records.listen(tellRecordsNews);
  return () => {
    clearInterval(timer);
    for (const e of events) window.removeEventListener(e, touch);
    document.removeEventListener("visibilitychange", touch);
    unhear();
  };
}
