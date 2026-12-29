import { type FormEvent, type ReactNode, useId, useState } from "react";
import { cn } from "../lib/utils.ts";
import { FIELD, FIELD_LABEL } from "./page.tsx";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog.tsx";
import { Button } from "./ui/button.tsx";

/** A dialog the page opens itself: what it is about, what it asks, and one thing to do. */
export function Asked({
  title,
  body,
  cancel,
  action,
  doing,
  close,
  run,
  why,
  wide = false,
  children,
}: {
  title: string;
  body?: string;
  cancel: string;
  action: string;
  /** What the button says while it is done. */
  doing: string;
  close: () => void;
  /** Does it; answers what went wrong, or null and the dialog is closed. */
  run: (why: string) => Promise<string | null>;
  /** Asks for a reason, which it isn't done without. */
  why?: { readonly label: string; readonly needed: string; readonly first?: string };
  wide?: boolean;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(why?.first ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (why && note.trim() === "") return setProblem(why.needed);
    setBusy(true);
    const wrong = await run(note.trim());
    setBusy(false);
    if (wrong === null) close();
    else setProblem(wrong);
  };
  return (
    <AlertDialog open onOpenChange={(open) => (open || busy ? undefined : close())}>
      <AlertDialogContent className={cn("workbook-dialog", wide ? "sm:max-w-xl" : "sm:max-w-md")}>
        <form className="grid min-w-0 gap-4" onSubmit={(e) => void submit(e)}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lead text-ink [overflow-wrap:anywhere]">{title}</AlertDialogTitle>
            <AlertDialogDescription className={cn("text-body text-ink-2", !body && "sr-only")}>{body ?? title}</AlertDialogDescription>
          </AlertDialogHeader>
          {children}
          {why ? (
            <label className="grid gap-1.5" htmlFor={id}>
              <span className={FIELD_LABEL}>{why.label}</span>
              <textarea
                id={id}
                className={cn(FIELD, "h-auto min-h-[84px] py-2")}
                maxLength={500}
                value={note}
                aria-invalid={problem ? true : undefined}
                onChange={(e) => {
                  setNote(e.target.value);
                  setProblem(null);
                }}
              />
            </label>
          ) : null}
          {problem ? (
            <p className="m-0 text-bad text-body" role="alert">
              {problem}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel
              type="button"
              disabled={busy}
              className="border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2"
            >
              {cancel}
            </AlertDialogCancel>
            <Button type="submit" disabled={busy}>
              {busy ? doing : action}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
