/** @jest-environment jsdom */
// T133: a dialog opened from state (no DialogTrigger) returns focus to the control that opened
// it. Run from frontend/: `npx jest src/components/ui/dialog.test.tsx` (expected exit code 0).
import "@testing-library/jest-dom";
import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { resolveOpener } from "@/components/ui/use-return-focus";

function StateDialog({ onCloseAutoFocus }: { onCloseAutoFocus?: (event: Event) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Enlarge
      </button>
      <button type="button">Elsewhere</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogTitle>Picture</DialogTitle>
          <DialogDescription>An enlarged picture.</DialogDescription>
          {/* autoFocus moves focus during the commit, before Radix reads it. */}
          <input aria-label="Note" autoFocus />
        </DialogContent>
      </Dialog>
    </>
  );
}

function StateAlertDialog() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Remove
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Remove the picture?</AlertDialogTitle>
          <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

test("a dialog opened from state returns focus to its opener on Escape", async () => {
  const user = userEvent.setup();
  render(<StateDialog />);
  const opener = screen.getByRole("button", { name: "Enlarge" });

  await user.click(opener);
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  expect(opener).not.toHaveFocus();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(opener).toHaveFocus());
});

test("the Close button is named and returns focus as well", async () => {
  const user = userEvent.setup();
  render(<StateDialog />);
  const opener = screen.getByRole("button", { name: "Enlarge" });

  await user.click(opener);
  await user.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(opener).toHaveFocus());
});

test("a caller that handles focus itself (preventDefault) is left alone", async () => {
  const user = userEvent.setup();
  const elsewhere = (event: Event) => {
    event.preventDefault();
    screen.getByRole("button", { name: "Elsewhere" }).focus();
  };
  render(<StateDialog onCloseAutoFocus={elsewhere} />);

  await user.click(screen.getByRole("button", { name: "Enlarge" }));
  await screen.findByRole("dialog");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus());
  // Give a late focus call the chance to show itself: it must not steal focus back.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
});

test("an alert dialog opened from state returns focus after Cancel", async () => {
  const user = userEvent.setup();
  render(<StateAlertDialog />);
  const opener = screen.getByRole("button", { name: "Remove" });

  await user.click(opener);
  const cancel = await screen.findByRole("button", { name: "Cancel" });
  await waitFor(() => expect(cancel).toHaveFocus());
  await user.click(cancel);
  await waitFor(() => expect(opener).toHaveFocus());
});

test("a dialog opened from a menu row returns to the menu's button", () => {
  document.body.innerHTML = `
    <button id="account-button">Account</button>
    <div role="menu" aria-labelledby="account-button">
      <div role="menuitem" tabindex="-1" id="row">Delete account</div>
    </div>`;
  expect(resolveOpener(document.getElementById("row"))).toBe(document.getElementById("account-button"));
  expect(resolveOpener(document.body)).toBeNull();
  expect(resolveOpener(null)).toBeNull();
});
