import type { ComponentType } from "react";

// A question before something is done that can't be taken back in a press: Omnie's own dialog, whose button names what it does,
// where the browser's own box said "app.omnie.dk says" over an OK. Asked from anywhere; app.tsx draws it.

export interface Question {
  /** The question, and after it what follows from a yes. */
  readonly text: string;
  /** What the button says: the thing itself ("Suspendér"), never OK. */
  readonly action: string;
  readonly cancel: string;
}

export interface Asking {
  readonly question: Question;
  readonly answer: (yes: boolean) => void;
  readonly Dialog: ComponentType<{ readonly question: Question; readonly answer: (yes: boolean) => void }>;
}

let draw: ((asking: Asking) => void) | null = null;

/** Where the questions are drawn, until what it returns is called. */
export function drawAsks(on: (asking: Asking) => void): () => void {
  draw = on;
  return () => {
    if (draw === on) draw = null;
  };
}

/** The question and what follows from it, apart. */
export function parted(text: string): readonly [string, string | undefined] {
  const end = text.indexOf("? ");
  return end < 0 ? [text, undefined] : [text.slice(0, end + 1), text.slice(end + 2)];
}

/** Asks with a dialog of its own. No, where nothing draws it. */
export function asks({ question, Dialog }: Pick<Asking, "question" | "Dialog">): Promise<boolean> {
  const on = draw;
  return on ? new Promise((answer) => on({ question, answer, Dialog })) : Promise.resolve(false);
}

/** Whether it is to be done. The browser asks where the dialog's own code can't be loaded: never done unasked. */
export async function askFirst(question: Question): Promise<boolean> {
  try {
    const { AskedFirst } = await import("../components/asked-first.tsx");
    const on = draw;
    if (on) return await new Promise<boolean>((answer) => on({ question, answer, Dialog: AskedFirst }));
  } catch {}
  return window.confirm(question.text);
}
