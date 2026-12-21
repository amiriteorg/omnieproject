import { useLayoutEffect, useRef, useState } from "react";

// A figure that changes rolls to its new value, digit by digit, so the eye sees which way it went and by how much (the
// owner's references of 2026-12-21). At rest it is plain text. The new text is there at once: a press, a screen reader and
// a check all read the new figure in the same frame, and only the picture catches up; the old digit is drawn by CSS from
// an attribute, never read as text. Under reduced motion, and without the Web Animations API, the new text is simply there.

const MOVE: KeyframeAnimationOptions = { duration: 380, easing: "cubic-bezier(0.16, 1, 0.3, 1)" };
/** Later digits start a little later, from the left: the figure settles rather than jumps. */
const STEP = 22;

const still = () => typeof Element.prototype.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
/** The number a text says, for which way it rolls. */
const size = (text: string) => Number(text.replace(/\D/g, "") || "0");

export function Roll({ text }: { text: string }) {
  const [rolling, setRolling] = useState<{ readonly from: string; readonly to: string } | null>(null);
  const [shown, setShown] = useState(text);
  const box = useRef<HTMLSpanElement | null>(null);
  // Set while rendering, so the first frame with the new text is the first of the roll.
  if (shown !== text) {
    setShown(text);
    setRolling(still() ? null : { from: shown, to: text });
  }
  useLayoutEffect(() => {
    const el = box.current;
    if (!rolling || !el) return;
    const up = size(rolling.to) >= size(rolling.from);
    const moved = [...el.querySelectorAll<HTMLElement>("[data-was]")].map((digit, i) =>
      digit.animate({ transform: [`translateY(${up ? 100 : -100}%)`, "none"] }, { ...MOVE, delay: i * STEP, fill: "backwards" }),
    );
    let live = true;
    void Promise.allSettled(moved.map((a) => a.finished)).then(() => {
      if (live) setRolling(null);
    });
    return () => {
      live = false;
      for (const a of moved) a.cancel();
    };
  }, [rolling]);
  if (!rolling || rolling.to !== text) return <span ref={box}>{text}</span>;
  const { from, to } = rolling;
  const up = size(to) >= size(from);
  return (
    <span ref={box}>
      {[...to].map((c, i) => {
        // Digit against digit from the right, where the units are.
        const old = from[from.length - to.length + i];
        const turns = isDigit(c) && old !== c;
        // biome-ignore lint/suspicious/noArrayIndexKey: a character's place is what it is.
        if (!turns) return <span key={i}>{c}</span>;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above.
          <span key={i} className="roll inline-block overflow-clip align-bottom">
            <span
              data-was={isDigit(old) ? old : ""}
              className={
                up
                  ? "relative inline-block before:absolute before:inset-x-0 before:bottom-full before:content-[attr(data-was)]"
                  : "relative inline-block before:absolute before:inset-x-0 before:top-full before:content-[attr(data-was)]"
              }
            >
              {c}
            </span>
          </span>
        );
      })}
    </span>
  );
}
