// Which of a page's sections the section bar marks as the one being read (components/section-bar.tsx).

/** A section's heading, and how far down the window it is, in px. */
export interface HeadingAt {
  readonly id: string;
  readonly top: number;
}

/** The last heading at or above the reading line, else the first. The line is just under the section bar, and moves down to
 * the window's foot over the last third of a windowful (`left` is what can still be scrolled, `whole` all of it): the last
 * sections can't be scrolled to the top, and would otherwise never be the one marked. */
export function currentSection(
  headings: readonly HeadingAt[],
  { bar, foot, left, whole }: { readonly bar: number; readonly foot: number; readonly left: number; readonly whole: number },
): string | null {
  const last = Math.min((foot - bar) / 3, whole);
  const near = last > 0 ? Math.min(1, Math.max(0, 1 - left / last)) : 0;
  const line = bar + near * (foot - bar);
  let at = headings[0]?.id ?? null;
  for (const h of headings) if (h.top <= line) at = h.id;
  return at;
}
