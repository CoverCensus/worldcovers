/** @jest-environment jsdom */
// Trello T139: a page that breaks while it is drawn shows a plain sentence;
// the browser's or a library's own text goes to the console only.
import { fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "./ErrorBoundary";

const RAW = "Cannot read properties of undefined (reading 'map')";
let broken = true;
function Page() {
  if (broken) throw new TypeError(RAW);
  return <p>The page</p>;
}

it("says the page could not be shown and keeps the raw error out of sight", () => {
  const logged = jest.spyOn(console, "error").mockImplementation(() => {});
  broken = true;
  render(<ErrorBoundary><Page /></ErrorBoundary>);
  expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeTruthy();
  expect(screen.getByText("This page could not be shown. Try again, or reload the page.")).toBeTruthy();
  // Both things the sentence offers are there to press.
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
  expect(document.body.textContent).not.toContain(RAW);
  // Still there for whoever opens the console.
  expect(logged.mock.calls.some((call) => call.some((arg) => arg instanceof Error && arg.message === RAW))).toBe(true);

  // "Try again" draws the page again, which works once the cause has gone.
  broken = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("The page")).toBeTruthy();
  logged.mockRestore();
});
