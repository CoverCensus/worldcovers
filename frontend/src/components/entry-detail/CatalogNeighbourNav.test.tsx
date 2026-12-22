/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { CatalogNeighbourNav } from "./CatalogNeighbourNav";

it("renders nothing without list context", () => {
  const { container } = render(<CatalogNeighbourNav neighbours={null} onStep={jest.fn()} />);
  expect(container.firstChild).toBeNull();
});

it("steps to the neighbour on click, and a missing side stays focusable but does nothing", () => {
  const onStep = jest.fn();
  render(
    <CatalogNeighbourNav
      neighbours={{ previous: null, next: { id: 12, page: 1 }, position: { n: 1, total: 1200 }, step: jest.fn() }}
      onStep={onStep}
    />,
  );
  expect(screen.getByRole("navigation", { name: "Catalog neighbours" })).toBeTruthy();
  expect(screen.getByText("Record 1 of 1,200")).toBeTruthy();
  // Each button is described by that position, so a screen reader hears where it now is.
  const described = screen.getByRole("button", { name: "Next marking" }).getAttribute("aria-describedby");
  expect(document.getElementById(described ?? "")?.textContent).toBe("Record 1 of 1,200");
  const previous = screen.getByRole("button", { name: "Previous marking" }) as HTMLButtonElement;
  // aria-disabled, not disabled (Trello T135): it can still take focus back after a step.
  expect(previous.getAttribute("aria-disabled")).toBe("true");
  expect(previous.disabled).toBe(false);
  fireEvent.click(previous);
  expect(onStep).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Next marking" }));
  expect(onStep).toHaveBeenCalledWith({ id: 12, page: 1 }, "next");
});

it("gives focus back to the control the viewer just used", () => {
  render(
    <CatalogNeighbourNav
      neighbours={{ previous: { id: 3, page: 1 }, next: { id: 5, page: 1 }, position: null, step: jest.fn() }}
      onStep={jest.fn()}
      focus="next"
    />,
  );
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next marking" }));
});

it("takes its own name, so the copy at the foot of the page can be told from the one at the top", () => {
  render(
    <CatalogNeighbourNav
      neighbours={{ previous: null, next: null, position: null, step: jest.fn() }}
      onStep={jest.fn()}
      label="Catalog neighbours, foot of page"
    />,
  );
  expect(screen.getByRole("navigation", { name: "Catalog neighbours, foot of page" })).toBeTruthy();
});
