/** @jest-environment jsdom */
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FormErrorSummary } from "./FormErrorSummary";
import { useFormProblems, type FormProblem } from "@/hooks/useFormProblems";

// Trello T136: a failed send lists its problems at the top, each linked to its
// field, and the list takes focus.

function Form({ onGoTo }: { onGoTo: (id: string) => void }) {
  const summary = useFormProblems();
  const [errors, setErrors] = useState<{ town?: string; state?: string }>({});
  const problems: FormProblem[] = [
    // Found in this order, shown in page order.
    ...(errors.town ? [{ targetId: "town", message: errors.town }] : []),
    ...(errors.state ? [{ targetId: "state", message: errors.state }] : []),
    ...summary.extra,
  ];
  return (
    <form>
      <FormErrorSummary
        shown={summary.shown}
        focusKey={summary.focusKey}
        notice={summary.notice}
        problems={problems}
        onGoTo={onGoTo}
        onDismiss={summary.clear}
      />
      <input id="state" aria-label="State" onChange={() => setErrors((e) => ({ ...e, state: undefined }))} />
      <input id="town" aria-label="Town" onChange={() => setErrors((e) => ({ ...e, town: undefined }))} />
      {/* A live check while typing: an error with no send behind it. */}
      <button type="button" onClick={() => setErrors({ town: "Town has a character that is not allowed" })}>
        Live error
      </button>
      <button
        type="button"
        onClick={() => {
          setErrors({ town: "Town is required", state: "State is required" });
          summary.show();
        }}
      >
        Send
      </button>
      <button type="button" onClick={() => summary.show({ notice: { title: "Not sent", description: "Check your connection." } })}>
        Fail
      </button>
    </form>
  );
}

it("shows nothing until a send fails", () => {
  render(<Form onGoTo={jest.fn()} />);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("lists each problem as a link to its field, in page order, and takes focus", async () => {
  const onGoTo = jest.fn();
  render(<Form onGoTo={onGoTo} />);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));

  const summary = screen.getByRole("alert");
  expect(document.activeElement).toBe(summary);
  expect(screen.getByRole("heading", { name: "There are 2 problems" })).toBeTruthy();
  const links = screen.getAllByRole("link");
  expect(links.map((a) => a.getAttribute("href"))).toEqual(["#state", "#town"]);

  await userEvent.click(screen.getByRole("link", { name: "Town is required" }));
  expect(onGoTo).toHaveBeenCalledWith("town");
});

it("takes focus again on the next failed send, and drops a problem once its field is fixed", async () => {
  render(<Form onGoTo={jest.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await userEvent.type(screen.getByLabelText("State"), "V");
  expect(screen.queryByRole("link", { name: "State is required" })).toBeNull();
  expect(screen.getByRole("heading", { name: "There is a problem" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(document.activeElement).toBe(screen.getByRole("alert"));
});

it("says a failure that is about no field in one sentence, and can be dismissed", async () => {
  render(<Form onGoTo={jest.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Fail" }));
  expect(screen.getByRole("alert").textContent).toContain("Not sent. Check your connection.");
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  // The Dismiss button went with the box; focus is on a button of the form, not the top of the page.
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement?.tagName).toBe("BUTTON");
});

it("is over once its last line is fixed: a later error while typing does not bring it back", async () => {
  render(<Form onGoTo={jest.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await userEvent.type(screen.getByLabelText("State"), "V");
  await userEvent.type(screen.getByLabelText("Town"), "B");
  expect(screen.queryByRole("alert")).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Live error" }));
  expect(screen.queryByRole("alert")).toBeNull();

  // The next send that fails shows it again.
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(screen.getByRole("alert")).toBeTruthy();
});
