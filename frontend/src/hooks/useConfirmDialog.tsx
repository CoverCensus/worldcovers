import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button-variants";

/** One question that asks before something is deleted or thrown away. */
export interface ConfirmRequest {
  /** Names the thing: "Delete this draft?" */
  title: string;
  /** What is lost, in a sentence. */
  description: ReactNode;
  /** The action, as a verb and its object: "Delete draft". */
  confirmLabel: string;
  /** The safe choice, worded the same way: "Keep draft". It takes focus. */
  cancelLabel: string;
}

/**
 * Asks before a permanent action, in place of the browser's OK / Cancel box.
 *
 * The browser box cannot name the action on its buttons, cannot be styled or
 * zoomed with the page, and reads "OK" for a delete. This is an AlertDialog:
 * the buttons carry a verb and an object, the safe one has focus, and Escape
 * answers no.
 *
 *   const { confirm, dialog } = useConfirmDialog();
 *   if (!(await confirm({ ... }))) return;
 *
 * Render `dialog` once anywhere in the component.
 */
export function useConfirmDialog() {
  // Kept after the dialog closes, so its words do not vanish mid-animation.
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    answer.current?.(confirmed);
    answer.current = null;
    setOpen(false);
  }, []);

  const confirm = useCallback(
    (next: ConfirmRequest) =>
      new Promise<boolean>((resolve) => {
        // A question still open when another is asked is answered no.
        answer.current?.(false);
        answer.current = resolve;
        setRequest(next);
        setOpen(true);
      }),
    [],
  );

  // Leaving the page answers no: nothing waits for ever.
  useEffect(
    () => () => {
      answer.current?.(false);
      answer.current = null;
    },
    [],
  );

  const dialog = (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) settle(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{request?.title}</AlertDialogTitle>
          <AlertDialogDescription>{request?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{request?.cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={() => settle(true)}
          >
            {request?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { confirm, dialog };
}
