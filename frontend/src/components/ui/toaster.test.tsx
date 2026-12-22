/** @jest-environment jsdom */
import { act, render, screen } from "@testing-library/react";
import { toast, dismissAllToasts } from "@/hooks/use-toast";
import { Toaster } from "./toaster";

// Trello T136: an error message stays until it is dismissed, more than one can
// show, and the close button can be found by name.

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  // The toast list is module state: empty it so one test's errors do not sit in the next.
  act(() => {
    dismissAllToasts();
    jest.advanceTimersByTime(5000);
  });
  jest.useRealTimers();
});

it("keeps an error on screen and lets an ordinary message go", () => {
  render(<Toaster />);
  act(() => {
    toast({ title: "Could not save the Cover", variant: "destructive" });
    toast({ title: "Draft saved" });
  });
  expect(screen.getByText("Could not save the Cover")).toBeTruthy();
  expect(screen.getByText("Draft saved")).toBeTruthy();

  // Well past the library's five seconds.
  act(() => {
    jest.advanceTimersByTime(20000);
  });
  expect(screen.getByText("Could not save the Cover")).toBeTruthy();
  expect(screen.queryByText("Draft saved")).toBeNull();
});

it("shows two errors at once, each with a named close button that removes it", () => {
  render(<Toaster />);
  act(() => {
    toast({ title: "First problem", variant: "destructive" });
    toast({ title: "Second problem", variant: "destructive" });
  });
  expect(screen.getByText("First problem")).toBeTruthy();
  expect(screen.getByText("Second problem")).toBeTruthy();

  const closeButtons = screen.getAllByRole("button", { name: "Dismiss message" });
  expect(closeButtons).toHaveLength(2);
  act(() => {
    closeButtons[0].click();
    jest.advanceTimersByTime(2000);
  });
  expect(screen.getAllByText(/problem$/)).toHaveLength(1);
});

it("does not push an unread error out to make room for an ordinary message", () => {
  render(<Toaster />);
  act(() => {
    toast({ title: "Error one", variant: "destructive" });
    toast({ title: "Error two", variant: "destructive" });
    toast({ title: "Saved one" });
    // A fourth toast: the ordinary message goes first, not the oldest error.
    toast({ title: "Error three", variant: "destructive" });
  });
  expect(screen.queryByText("Saved one")).toBeNull();
  expect(screen.getByText("Error one")).toBeTruthy();
  expect(screen.getByText("Error two")).toBeTruthy();
  expect(screen.getByText("Error three")).toBeTruthy();

  // With three errors showing, an ordinary message is still shown beside them.
  act(() => {
    toast({ title: "Saved two" });
  });
  expect(screen.getByText("Saved two")).toBeTruthy();
  expect(screen.getByText("Error one")).toBeTruthy();

  // Only a newer error moves the oldest error out.
  act(() => {
    toast({ title: "Error four", variant: "destructive" });
  });
  expect(screen.queryByText("Error one")).toBeNull();
  expect(screen.getByText("Error two")).toBeTruthy();
  expect(screen.getByText("Error four")).toBeTruthy();
});
