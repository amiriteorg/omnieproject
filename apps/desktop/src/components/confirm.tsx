import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import type { ReactElement } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.tsx";

// A removal asked once more before it is done: the button opens a dialog that says what goes, and only its own
// button removes it. Cancel, Escape or the button again leave everything as it was, and the focus goes back to the
// button that opened it.
export function Confirm({
  trigger,
  title,
  body,
  action,
  cancel,
  onConfirm,
}: {
  /** The button that asks; its own words and name are kept. */
  trigger: ReactElement;
  title: string;
  body: string;
  /** What the removing button says: the same words as the button that asked. */
  action: string;
  cancel: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      {/* Radix's own trigger, with no data-slot of its own: the button keeps the look of the page it is on. */}
      <AlertDialogPrimitive.Trigger asChild>{trigger}</AlertDialogPrimitive.Trigger>
      <AlertDialogContent className="confirm-dialog sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[17px] text-ink">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-[13.5px] text-ink-2">{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="border-input bg-surface-2 text-ink hover:bg-hover dark:bg-surface-2">{cancel}</AlertDialogCancel>
          {/* Ink, as every action is: colour is kept for status. */}
          <AlertDialogAction onClick={onConfirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
