// A save takes as long as the connection does, and the person types on. What they typed since isn't in what was sent, so
// it stays, still to be saved; and an editor left while it was saving leaves no draft of what is now saved.

/** What an editor goes on with once `sent` is kept as `saved`: what was saved, but for what has been changed since. */
export function afterSave<W extends object>(now: W | null, sent: W, saved: W): W {
  if (now === null || now === sent) return saved;
  const next = { ...now };
  for (const key of Object.keys(saved) as (keyof W)[]) if (now[key] === sent[key]) next[key] = saved[key];
  return next;
}

/** The draft left under `key` when its editor was closed while `sent` was being saved: gone, or, changed since, kept
 * where `moved` says it now belongs. */
export function settleDraft<W extends object, D extends { readonly working: W }>(
  drafts: Map<string, D>,
  key: string,
  sent: W,
  saved: W,
  moved: (working: W) => readonly [key: string, draft: D],
): void {
  const left = drafts.get(key);
  if (!left) return;
  drafts.delete(key);
  if (left.working !== sent) drafts.set(...moved(afterSave(left.working, sent, saved)));
}
