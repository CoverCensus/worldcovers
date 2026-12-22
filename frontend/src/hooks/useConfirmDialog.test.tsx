/** @jest-environment jsdom */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useConfirmDialog } from "./useConfirmDialog";

function Harness({ onAnswer }: { onAnswer: (confirmed: boolean) => void }) {
  const { confirm, dialog } = useConfirmDialog();
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void confirm({
            title: "Delete this draft?",
            description: "The draft is removed for good.",
            confirmLabel: "Delete draft",
            cancelLabel: "Keep draft",
          }).then(onAnswer)
        }
      >
        Delete Draft
      </button>
      {dialog}
    </>
  );
}

async function ask(onAnswer = jest.fn()) {
  const user = userEvent.setup();
  render(<Harness onAnswer={onAnswer} />);
  await user.click(screen.getByRole("button", { name: "Delete Draft" }));
  await screen.findByRole("alertdialog", { name: "Delete this draft?" });
  return { user, onAnswer };
}

it("asks with worded buttons and puts focus on the safe one", async () => {
  await ask();
  expect(screen.getByText("The draft is removed for good.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Delete draft" })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep draft" })));
});

it("answers yes once when the action is chosen", async () => {
  const { user, onAnswer } = await ask();
  await user.click(screen.getByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(true));
  expect(onAnswer).toHaveBeenCalledTimes(1);
});

it.each(["the safe button", "Escape"])("answers no on %s", async (way) => {
  const { user, onAnswer } = await ask();
  if (way === "Escape") await user.keyboard("{Escape}");
  else await user.click(screen.getByRole("button", { name: "Keep draft" }));
  await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
  expect(onAnswer).toHaveBeenCalledTimes(1);
});

it("answers no when the page goes away with the question open", async () => {
  const onAnswer = jest.fn();
  const user = userEvent.setup();
  const { unmount } = render(<Harness onAnswer={onAnswer} />);
  await user.click(screen.getByRole("button", { name: "Delete Draft" }));
  await screen.findByRole("alertdialog");
  await act(async () => { unmount(); });
  expect(onAnswer).toHaveBeenCalledWith(false);
});
