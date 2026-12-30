/** @jest-environment jsdom */
// T140: a signed-in person finds Contribute in the top menu on every page, in the wide menu
// and in the narrow-window menu; a signed-out visitor sees the menu as it was. Run from
// frontend/: `npx jest src/components/Navigation.contribute.test.tsx --maxWorkers=2`.
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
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
const CONTRIBUTE = "Contribute";
const CONTRIBUTE_PATH = "/contribute";
const SIGNED_IN_LINKS = ["Home", "Catalog", CONTRIBUTE, "Help", "About"];
const SIGNED_OUT_LINKS = ["Home", "Catalog", "Help", "About", "Login"];
const PAGE_LINKS = new Set([...SIGNED_IN_LINKS, ...SIGNED_OUT_LINKS]);

/** Shows where the router is, and the state the entry was opened with. */
function WhereAmI() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search} ${JSON.stringify(location.state)}`}</output>;
}

function renderNavigation(user: AuthUser | null, path: string | { pathname: string; search?: string; state?: unknown } = "/") {
  mockedUseAuth.mockReturnValue(user);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Navigation />
      <WhereAmI />
    </MemoryRouter>,
  );
}

const openNarrowMenu = () => fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
const contributeLinks = () => screen.queryAllByRole("link", { name: CONTRIBUTE });
/** The page links in document order: the wide menu first, then the narrow menu when it is open. */
const pageLinkNames = () =>
  screen
    .getAllByRole("link")
    .map((link) => link.textContent?.trim() ?? "")
    .filter((name) => PAGE_LINKS.has(name));

describe("Navigation Contribute link (T140)", () => {
  it("shows Contribute after Catalog in both menus when signed in", () => {
    renderNavigation(contributor);
    expect(pageLinkNames()).toEqual(SIGNED_IN_LINKS);

    openNarrowMenu();
    expect(pageLinkNames()).toEqual([...SIGNED_IN_LINKS, ...SIGNED_IN_LINKS]);
    contributeLinks().forEach((link) => expect(link).toHaveAttribute("href", CONTRIBUTE_PATH));
  });

  it("marks Contribute as the current page on the form, and only there", () => {
    renderNavigation(contributor, CONTRIBUTE_PATH);
    openNarrowMenu();
    const onForm = contributeLinks();
    expect(onForm).toHaveLength(2);
    onForm.forEach((link) => expect(link).toHaveAttribute("aria-current", "page"));
    // One current page per menu: no other link claims it.
    expect(
      screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page"),
    ).toHaveLength(2);
  });

  it("does not mark Contribute as current on another page", () => {
    renderNavigation(contributor, "/search");
    openNarrowMenu();
    const elsewhere = contributeLinks();
    expect(elsewhere).toHaveLength(2);
    elsewhere.forEach((link) => expect(link).not.toHaveAttribute("aria-current"));
  });

  it("closes the narrow menu when Contribute is chosen", () => {
    renderNavigation(contributor);
    openNarrowMenu();
    fireEvent.click(contributeLinks()[1]);
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    // The wide-menu link stays and now marks the form as the current page.
    expect(contributeLinks()).toHaveLength(1);
    expect(contributeLinks()[0]).toHaveAttribute("aria-current", "page");
  });

  // The entry page starts again from blank when it is navigated to with a different
  // `location.state`. Opened from the Dashboard it carries `{ from }`; a plain link to the
  // same address carries none, so one click on Contribute would wipe a half-filled page.
  it("does nothing when Contribute is clicked on the entry page itself", () => {
    const opened = { pathname: CONTRIBUTE_PATH, search: "?batch=5", state: { from: "/dashboard" } };
    renderNavigation(contributor, opened);
    const before = screen.getByTestId("where").textContent;
    expect(before).toBe('/contribute?batch=5 {"from":"/dashboard"}');

    fireEvent.click(contributeLinks()[0]);
    expect(screen.getByTestId("where").textContent).toBe(before);

    openNarrowMenu();
    fireEvent.click(contributeLinks()[1]);
    expect(screen.getByTestId("where").textContent).toBe(before);
    // The narrow menu still closes, as it does for every other choice.
    expect(contributeLinks()).toHaveLength(1);
  });

  it("still goes to the entry page when Contribute is clicked anywhere else", () => {
    renderNavigation(contributor, "/search");
    fireEvent.click(contributeLinks()[0]);
    expect(screen.getByTestId("where").textContent).toBe("/contribute null");
  });

  it("leaves the signed-out menu unchanged: no Contribute in either menu", () => {
    renderNavigation(null);
    openNarrowMenu();
    expect(contributeLinks()).toHaveLength(0);
    expect(pageLinkNames()).toEqual([...SIGNED_OUT_LINKS, ...SIGNED_OUT_LINKS]);
  });
});
