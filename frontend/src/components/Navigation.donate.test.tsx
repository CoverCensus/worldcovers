/**
 * @jest-environment jsdom
 */
// Trello T99: Donate appears in the header and mobile menu for all users.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Navigation } from "./Navigation";
import { useAuth } from "@/hooks/useAuth";
import type { AuthUser } from "@/lib/auth";
import { DONATE_URL } from "@/constants/brand";

jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/ChangePasswordForm", () => ({ ChangePasswordForm: () => null }));

const mockedUseAuth = useAuth as jest.Mock;
const member: AuthUser = {
  id: 2,
  username: "member",
  email: "",
  is_staff: false,
  is_superuser: false,
  role: "contributor",
};
const DONATE = "Donate";

function renderNavigation(user: AuthUser | null) {
  mockedUseAuth.mockReturnValue(user);
  return render(
    <MemoryRouter>
      <Navigation />
    </MemoryRouter>,
  );
}

const USER_NAME = "(user name)";
const MENU_LINKS = ["Home", "Catalog", "Contribute", "Help", "About", "Donate", "Login"];

/**
 * The menu's entries in page order: the wide menu first, then the narrow menu when it is open.
 * The signed-in person's name stands in each menu where Login stands for a guest.
 */
function menuOrder(): string[] {
  const links = screen
    .getAllByRole("link")
    .map((element) => ({ element, name: element.textContent?.replace("Opens in a new tab", "").trim() ?? "" }))
    .filter(({ name }) => MENU_LINKS.includes(name));
  const names = screen.queryAllByText(/^member$/i).map((element) => ({ element, name: USER_NAME }));
  return [...links, ...names]
    .sort((a, b) => (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(({ name }) => name);
}

function expectDonateLink(link: HTMLElement) {
  expect(link.getAttribute("href")).toBe(DONATE_URL);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toContain("noopener");
}

describe("Navigation Donate and About (T99)", () => {
  it.each([
    ["a guest", null],
    ["a signed-in member", member],
  ])("shows one Donate link to PayPal while the mobile menu is closed, for %s", (_label, user) => {
    renderNavigation(user);
    const links = screen.getAllByRole("link", { name: DONATE });
    expect(links).toHaveLength(1);
    expectDonateLink(links[0]);
  });

  it("repeats Donate and About in the mobile menu", () => {
    renderNavigation(null);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    screen.getByRole("button", { name: "Close menu" });
    const donate = screen.getAllByRole("link", { name: DONATE });
    expect(donate).toHaveLength(2);
    donate.forEach(expectDonateLink);
    const about = screen.getAllByRole("link", { name: "About" });
    expect(about).toHaveLength(2);
    about.forEach((link) => expect(link.getAttribute("href")).toBe("/about"));
  });

  // The client's order (2026-12-20): Help before About, and Donate last before the user name
  // or Login. The same in the wide menu and in the narrow-window menu.
  it.each([
    ["a guest", null, ["Home", "Catalog", "Help", "About", "Donate", "Login"]],
    ["a signed-in member", member, ["Home", "Catalog", "Contribute", "Help", "About", "Donate", USER_NAME]],
  ])("orders both menus with Donate just before the user name or Login, for %s", (_label, user, order) => {
    renderNavigation(user);
    expect(menuOrder()).toEqual(order);

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(menuOrder()).toEqual([...order, ...order]);
  });
});
