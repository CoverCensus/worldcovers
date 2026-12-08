import type { KeyboardEvent } from "react";

// Input types where Enter has a job of its own, or the input is a button.
const ENTER_HAS_A_JOB = new Set(["submit", "button", "reset", "image", "file"]);

/**
 * True when Enter in `target` would make the browser send `form` ("implicit
 * submission": Enter in an input clicks the form's default button). Textareas,
 * buttons and links are not inputs, so Enter keeps its meaning there. An input
 * that drives a list of options chooses with Enter and is left alone.
 */
export function entersWouldSubmit(target: EventTarget | null, form: HTMLFormElement): boolean {
  if (!(target instanceof HTMLInputElement)) return false;
  // Inputs in a dialog or popover drawn outside the form belong to no form.
  if (target.form !== form) return false;
  if (ENTER_HAS_A_JOB.has(target.type)) return false;
  if (target.getAttribute("role") === "combobox" || target.closest("[cmdk-root]")) return false;
  return true;
}

/**
 * Form-level key handler: Enter in a one-line box does not send the form.
 * Attach it as `onKeyDownCapture`, so it also sees boxes whose own handlers
 * stop the key from bubbling (picture captions do). Sending stays with the
 * send buttons, by click or by Enter or Space on the button itself.
 */
export function keepEnterFromSubmitting(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  if (entersWouldSubmit(event.target, event.currentTarget)) event.preventDefault();
}
