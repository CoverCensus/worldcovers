/** @jest-environment jsdom */
// T133: the narrow-window menu closes on Escape and gives focus back to its button, and a
// dialog opened from one of its rows returns focus to that button too. Run from frontend/:
// `npx jest src/components/Navigation.mobileMenu.test.tsx` (expected exit code 0).
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Navigation } from "./Navigation";
import { useAuth } from "@/hooks/useAuth";
import type { AuthUser } from "@/lib/auth";

jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));

const mockedUseAuth = useAuth as jest.Mock;
const contributor: AuthUser = {
  id: 7,
  username: "volunteer",
  email: "",
  is_staff: false,
  is_superuser: false,
  role: "contributor",
};

function renderNavigation(user: AuthUser | null) {
  mockedUseAuth.mockReturnValue(user);
  render(
    <MemoryRouter>
      <Navigation />
    </MemoryRouter>,
  );
  return screen.getByRole("button", { name: "Open menu" });
}

test("Escape closes the menu and returns focus to the menu button", () => {
  const button = renderNavigation(null);
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Close menu" })).toBe(button);

  fireEvent.keyDown(document, { key: "Escape" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(button).toHaveFocus();
});

test("Escape that something on top already handled leaves the menu open", () => {
  const button = renderNavigation(null);
  fireEvent.click(button);

  const handled = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  handled.preventDefault();
  document.dispatchEvent(handled);
  expect(button).toHaveAttribute("aria-expanded", "true");
});

test("Change password opened from the menu returns focus to the menu button", async () => {
  const user = userEvent.setup();
  const button = renderNavigation(contributor);
  await user.click(button);
  // The row that opens the dialog leaves the page together with the menu.
  await user.click(screen.getByRole("button", { name: "Change password" }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  expect(button).toHaveAttribute("aria-expanded", "false");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await waitFor(() => expect(button).toHaveFocus());
});
