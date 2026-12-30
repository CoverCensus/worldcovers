/** @jest-environment jsdom */
// Verifies the top navigation bar omits Contribute in both wide and narrow menus
// for signed-in members and signed-out guests.
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Navigation } from "./Navigation";
import { useAuth } from "@/hooks/useAuth";
import type { AuthUser } from "@/lib/auth";

jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/ChangePasswordForm", () => ({ ChangePasswordForm: () => null }));

const mockedUseAuth = useAuth as jest.Mock;
const contributor: AuthUser = {
  id: 7,
  username: "volunteer",
  email: "",
  is_staff: false,
  is_superuser: false,
  role: "contributor",
};
const SIGNED_IN_LINKS = ["Home", "Catalog", "Help", "About"];
const SIGNED_OUT_LINKS = ["Home", "Catalog", "Help", "About", "Login"];
const PAGE_LINKS = new Set([...SIGNED_IN_LINKS, ...SIGNED_OUT_LINKS, "Contribute"]);

function renderNavigation(user: AuthUser | null, path = "/") {
  mockedUseAuth.mockReturnValue(user);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
    </MemoryRouter>,
  );
}

const openNarrowMenu = () => fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
const contributeLinks = () => screen.queryAllByRole("link", { name: "Contribute" });
const pageLinkNames = () =>
  screen
    .getAllByRole("link")
    .map((link) => link.textContent?.trim() ?? "")
    .filter((name) => PAGE_LINKS.has(name));

describe("Navigation Contribute link omission", () => {
  it("omits Contribute in both menus when signed in", () => {
    renderNavigation(contributor);
    openNarrowMenu();
    expect(contributeLinks()).toHaveLength(0);
    expect(pageLinkNames()).toEqual([...SIGNED_IN_LINKS, ...SIGNED_IN_LINKS]);
  });

  it("omits Contribute in both menus when signed out", () => {
    renderNavigation(null);
    openNarrowMenu();
    expect(contributeLinks()).toHaveLength(0);
    expect(pageLinkNames()).toEqual([...SIGNED_OUT_LINKS, ...SIGNED_OUT_LINKS]);
  });
});
