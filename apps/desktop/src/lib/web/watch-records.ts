import { tellRecordsNews } from "../records-news.ts";
import { FRESH, type KeptRecords } from "./kept-records.ts";

// Asks whether anyone else has written while the page is looked at: one small question every quarter of a minute, so the
// next page opens from memory with nothing to wait for, and a colleague's change comes by itself. Not while the window is
// hidden, nor once nobody has touched it for a while; as it is come back to, at once.

/** Nobody has touched it for this long: it is left be until they do. */
const IDLE = 180_000;

export function watchRecords(records: KeptRecords): () => void {
  let touched = Date.now();
  let asked = Date.now();
  const look = () => {
    asked = Date.now();
    void records.look();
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
