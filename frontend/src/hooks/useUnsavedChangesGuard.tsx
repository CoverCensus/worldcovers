import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, useLocation } from "react-router-dom";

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
import { registerLeaveGuard } from "@/lib/leaveGuard";

interface UnsavedChangesGuardOptions {
  /** A string that changes whenever what the person has entered changes. */
  snapshot: string;
  /** False while the form is still loading or prefilling saved values. */
  ready: boolean;
  /** Body text of the "leave this page?" dialog. */
  description: string;
}

/**
 * Warns before a half-filled form is lost.
 *
 * "Unsaved" means the form differs from how it looked when the person first
 * touched it. The baseline is taken at the first sign of the person (focus
 * arriving, a click, a key press, a paste, a drop), after loading has finished,
 * so values the page fills in by itself (a resumed draft, a copied Marking)
 * never count as the person's own input.
 *
 * In-app navigation (links, the Back button, navigate()) opens a dialog through
 * React Router's useBlocker. Closing or reloading the tab is outside the
 * router, so the browser's own prompt covers it through `beforeunload`. Actions
 * that discard the page without navigating first (Log out) reach the same
 * dialog through lib/leaveGuard.
 */
export function useUnsavedChangesGuard({ snapshot, ready, description }: UnsavedChangesGuardOptions) {
  const location = useLocation();
  const [baseline, setBaseline] = useState<string | null>(null);
  // A non-navigation action (Log out) waiting for the person's answer.
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const hasUnsavedChanges = baseline !== null && snapshot !== baseline;

  // Read from event handlers and the blocker, which must see current values
  // without being re-created on every keystroke.
  const snapshotRef = useRef(snapshot);
  const readyRef = useRef(ready);
  const unsavedRef = useRef(hasUnsavedChanges);
  // The form's snapshot at the moment a save allowed leaving, or null when
  // leaving is not allowed. Leaving stays allowed only while the input is
  // unchanged, so text typed after a save that did not navigate is protected
  // again. Clicks and key presses alone do not re-arm the guard: a click while
  // a submit is finishing must not raise "Leave this page?" for an entry that
  // is already saved.
  const allowedSnapshotRef = useRef<string | null>(null);
  // True from "Leave without saving" until the next blocked navigation.
  const confirmedLeaveRef = useRef(false);
  // What had focus when the dialog opened, to hand focus back on "Stay".
  const focusBeforeDialogRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    snapshotRef.current = snapshot;
    readyRef.current = ready;
    unsavedRef.current = hasUnsavedChanges;
  }, [snapshot, ready, hasUnsavedChanges]);

  // The same page component can be reused for another form (a draft swapped
  // for the current Marking): start again for each location.
  useEffect(() => {
    setBaseline(null);
    allowedSnapshotRef.current = null;
  }, [location.key]);

  const isLeavingAllowed = useCallback(
    () => allowedSnapshotRef.current !== null && allowedSnapshotRef.current === snapshotRef.current,
    [],
  );

  const noteInteraction = useCallback(() => {
    if (!readyRef.current) return;
    setBaseline((current) => current ?? snapshotRef.current);
  }, []);

  /**
   * Call after a successful save, submit or delete, immediately before
   * navigating away.
   */
  const allowLeaving = useCallback(() => {
    allowedSnapshotRef.current = snapshotRef.current;
  }, []);

  /** Call when a save failed after allowLeaving(), so the input is protected again. */
  const blockLeaving = useCallback(() => {
    allowedSnapshotRef.current = null;
  }, []);

  const blocker = useBlocker(
    useCallback(() => unsavedRef.current && !isLeavingAllowed(), [isLeavingAllowed]),
  );

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    confirmedLeaveRef.current = false;
    focusBeforeDialogRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [blocker.state]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    return registerLeaveGuard((action) => {
      if (isLeavingAllowed()) {
        action();
        return;
      }
      confirmedLeaveRef.current = false;
      focusBeforeDialogRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingAction(() => action);
    });
  }, [hasUnsavedChanges, isLeavingAllowed]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      if (isLeavingAllowed()) return;
      event.preventDefault();
      // Chrome and Edge still need the legacy property to show the prompt.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedChanges, isLeavingAllowed]);

  const dialog = (
    <AlertDialog
      open={blocker.state === "blocked" || pendingAction !== null}
      onOpenChange={(open) => {
        if (!open) setPendingAction(null);
        // Closing by Stay or Escape cancels the navigation. Closing because the
        // person chose to leave must not: a Back or Forward step is carried out
        // a moment after proceed(), and a reset here would block it again.
        if (!open && !confirmedLeaveRef.current && blocker.state === "blocked") blocker.reset();
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          // The dialog has no trigger to return focus to; without this it
          // lands on <body> and a keyboard user loses their place.
          const previous = focusBeforeDialogRef.current;
          if (confirmedLeaveRef.current) {
            // The person chose to leave: the page is about to change, so nothing here should
            // take focus. preventDefault also tells the shared dialog not to return it.
            event.preventDefault();
            return;
          }
          if (previous?.isConnected) {
            event.preventDefault();
            previous.focus();
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Leave this page?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay on this page</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              confirmedLeaveRef.current = true;
              if (pendingAction) {
                allowLeaving();
                pendingAction();
              } else {
                blocker.proceed?.();
              }
            }}
          >
            Leave without saving
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    hasUnsavedChanges,
    allowLeaving,
    blockLeaving,
    dialog,
    /** Spread on the element that wraps the whole form. */
    interactionProps: {
      // Focus comes first for clicks, Tab and assistive input alike; the rest
      // cover input that arrives without moving focus.
      onFocusCapture: noteInteraction,
      onPointerDownCapture: noteInteraction,
      onKeyDownCapture: noteInteraction,
      onPasteCapture: noteInteraction,
      onBeforeInputCapture: noteInteraction,
      onDropCapture: noteInteraction,
    },
  };
}
