/** @jest-environment jsdom */
// Enter in a one-line box must not send a form; everywhere else it keeps the
// job it already has.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { keepEnterFromSubmitting } from "./formKeys";

function renderForm(onSubmit: jest.Mock) {
  return render(
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      onKeyDownCapture={keepEnterFromSubmitting}
    >
      <input aria-label="Width" />
      {/* Stops the key from bubbling, as the picture captions do. */}
      <input aria-label="Caption" onKeyDown={(e) => e.stopPropagation()} />
      <input aria-label="Seen" type="checkbox" />
      <input aria-label="Pick" role="combobox" aria-expanded="false" aria-controls="x" />
      <textarea aria-label="Notes" />
      <button type="submit">Send</button>
    </form>,
  );
}

it("does not submit on Enter in a one-line box, a caption or a checkbox", async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();
  renderForm(onSubmit);
  await user.type(screen.getByLabelText("Width"), "31{Enter}");
  await user.type(screen.getByLabelText("Caption"), "Front{Enter}");
  screen.getByLabelText("Seen").focus();
  await user.keyboard("{Enter}");
  expect(onSubmit).not.toHaveBeenCalled();
});

it("leaves Enter alone in a textarea, on the send button and in a box that drives a list", async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();
  renderForm(onSubmit);

  const notes = screen.getByLabelText("Notes") as HTMLTextAreaElement;
  await user.type(notes, "one{Enter}two");
  expect(notes.value).toBe("one\ntwo");
  expect(onSubmit).not.toHaveBeenCalled();

  // A list box decides for itself what Enter does: the key is not cancelled.
  const pick = screen.getByLabelText("Pick");
  const seen = jest.fn();
  pick.addEventListener("keydown", (e) => seen(e.defaultPrevented));
  await user.type(pick, "{Enter}");
  expect(seen).toHaveBeenCalledWith(false);

  onSubmit.mockClear();
  screen.getByRole("button", { name: "Send" }).focus();
  await user.keyboard("{Enter}");
  expect(onSubmit).toHaveBeenCalledTimes(1);
});
