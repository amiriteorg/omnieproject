import { useCallback, useRef, useState } from "react";
import type { DoneSays } from "@/components/done-bar.tsx";
import { useUndoKey } from "@/lib/undo-key.ts";

/** What was changed last in a grid, said at the page's foot with its way back (components/done-bar.tsx), by ⌘Z too. */
export function useDone(): {
  readonly hand: DoneSays;
  /** `back` takes it back, and says what that came to. */
  readonly say: (text: string, back?: () => Promise<string>) => void;
} {
  const [done, setDone] = useState<{ readonly text: string; readonly before?: () => Promise<string> } | null>(null);
  const now = useRef(done);
  now.current = done;
  const undo = () => {
    const back = now.current?.before;
    if (!back) return;
    setDone(null);
    void back().then((text) => setDone({ text }));
  };
  useUndoKey(undo, done?.before !== undefined);
  const say = useCallback((text: string, back?: () => Promise<string>) => setDone({ text, ...(back ? { before: back } : {}) }), []);
  return {
    hand: { done, undo, dismiss: () => setDone(null) },
    say,
  };
}
