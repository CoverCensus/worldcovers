/** @jest-environment jsdom */
import { useRef, useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoadFailed } from "./LoadFailed";

// Trello T136: a list that could not be loaded says so and offers to try again.

function Harness({ onRetry }: { onRetry: () => void }) {
  const [failed, setFailed] = useState(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <section>
      <h2 ref={headingRef} tabIndex={-1}>Results</h2>
      {failed ? (
        <LoadFailed
          what="the catalog"
          restoreFocusTo={headingRef}
          onRetry={() => {
            onRetry();
            setFailed(false);
          }}
        />
      ) : (
        <p>Rows</p>
      )}
    </section>
  );
}

it("says what could not be loaded, as an alert, and retries once per press", async () => {
  const onRetry = jest.fn();
  render(<LoadFailed what="your submissions" onRetry={onRetry} />);
  expect(screen.getByRole("alert").textContent).toContain("Could not load your submissions.");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it("does not retry again while a retry is running", async () => {
  const onRetry = jest.fn();
  render(<LoadFailed what="the catalog" onRetry={onRetry} retrying />);
  await userEvent.click(screen.getByRole("button", { name: "Trying again..." }));
  expect(onRetry).not.toHaveBeenCalled();
});

it("hands keyboard focus to the list's heading when the retry works", async () => {
  render(<Harness onRetry={jest.fn()} />);
  const button = screen.getByRole("button", { name: "Try again" });
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.getByText("Rows")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Results" }));
});

it("moves focus to where the list now is when no target is named", async () => {
  function Card() {
    const [failed, setFailed] = useState(true);
    return (
      <div data-testid="card">
        {failed ? <LoadFailed message="The records could not be loaded." onRetry={() => setFailed(false)} /> : <p>Rows</p>}
      </div>
    );
  }
  render(<Card />);
  expect(screen.getByRole("alert").textContent).toContain("The records could not be loaded.");
  screen.getByRole("button", { name: "Try again" }).focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.getByText("Rows")).toBeTruthy();
  // Not the top of the document.
  expect(document.activeElement).toBe(screen.getByTestId("card"));
});
