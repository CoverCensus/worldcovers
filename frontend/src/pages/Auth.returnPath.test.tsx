/** @jest-environment jsdom */
/**
 * Trello T142: after signing in, or creating an account and confirming the
 * email, a person lands on the page they asked for. These tests run the real
 * pages, the real sign-in gate, the real session store and the real sign-in
 * call; only the HTTP client is replaced.
 *
 * The destination comes from the router's state or from lib/returnPath, never
 * from the address. It is only ever a page on this site. The remembered page
 * is used only by a sign-in reached from a page an emailed link opens.
 * Run from frontend/: npx jest src/pages/Auth.returnPath.test.tsx --maxWorkers=2
 */
import "@testing-library/jest-dom";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type Location } from "react-router-dom";
import apiClient from "@/lib/api";
jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  ensureCsrfToken: jest.fn().mockResolvedValue("csrf-token"),
}));
import { Navigation } from "@/components/Navigation";
import { RequireAuth } from "@/components/RequireAuth";
import { clearStoredUser, setStoredUser, type AuthUser } from "@/lib/auth";
import { AFTER_EMAIL_STATE, RETURN_PATH_STORAGE_KEY, rememberReturnPath } from "@/lib/returnPath";
import Auth from "./Auth";
import Index from "./Index";
import ResetPassword from "./ResetPassword";
import VerifyEmail from "./VerifyEmail";

jest.mock("@/components/Footer", () => ({ Footer: () => null }));
// Each toast hands back its own handle, as the real hook does, so a test can see it dismissed.
const mockToast = jest.fn((_toast: { title?: string }) => ({ id: "toast", dismiss: jest.fn(), update: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: (toast: { title?: string }) => mockToast(toast) }),
}));
jest.mock("@/hooks/useSiteInfo", () => {
  // The production site: the only one that offers "Create account".
  const site = { isProduction: true, productionUrl: "https://catalog.example", productionHost: "catalog.example" };
  return { useSiteInfo: () => site };
});
jest.mock("@/hooks/useMarkingYearRange", () => ({
  useMarkingYearRange: () => ({ earliestYear: 1756, latestYear: 1869 }),
}));
jest.mock("@/services/markings", () => ({ getMarkingCount: jest.fn().mockResolvedValue(12) }));
jest.mock("@/services/postOffices", () => ({ getPostOfficeCount: jest.fn().mockResolvedValue(7) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ id: 1 }]) }));

const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };
const member: AuthUser = { id: 3, username: "collector", email: "collector@example.com", is_staff: false, role: "contributor" };
const SIGN_IN_NAME = "collector";
const SIGN_IN_PASSWORD = "Example-Pass-1";
const CATALOG_PAGE = "/search?state=AL&pageSize=100";
const RETURN_SENTENCE = /take you back to the page you were heading for/;

const EMAILED_CONFIRM_LINK = "/verify-email?key=signed%3Akey";
const EMAILED_RESET_LINK = "/reset-password?uid=MQ&token=reset-key";
/** The sign-in page as a typed address or a bookmark opens it, and as an emailed-link page does. */
const SIGN_IN_TYPED = "/auth";
const SIGN_IN_AFTER_EMAIL = { pathname: "/auth", state: AFTER_EMAIL_STATE };

/** What the server knows: whose session the cookie is, whether the email is confirmed, the password typed. */
let serverUser: AuthUser | null;
let emailConfirmed: boolean;
let passwordAccepted: boolean;

const wrongPassword = { status: 400, data: { status: 400, errors: [{ message: "The password is not correct." }] }, headers: {} };
const emailStepPending = { status: 401, data: { status: 401, data: { flows: [{ id: "verify_email", is_pending: true }] } }, headers: {} };
const ok = (data: object = {}) => ({ status: 200, data: { status: 200, ...data }, headers: {} });

/** Shows the address, and stands in for the browser's Back button. */
function Where() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <p><span data-testid="where">{pathname}{search}</span> <button onClick={() => navigate(-1)}>Browser back</button></p>;
}
const where = () => screen.getByTestId("where").textContent;
const remembered = () => localStorage.getItem(RETURN_PATH_STORAGE_KEY);

/** Opens the site in a new tab: a fresh router, so no router state unless `start` carries it. */
function openSite(start: string | Partial<Location>) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[start]}>
        <Where />
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/search" element={<><Navigation /><p>Catalog page</p></>} />
          <Route path="/contribute" element={<RequireAuth><Navigation /><p>Marking form</p></RequireAuth>} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="*" element={<><Navigation /><p>Not found page</p></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Presses Sign In with whatever the form holds; it keeps what was typed after a refused attempt. */
async function pressSignIn(user: ReturnType<typeof userEvent.setup>) {
  const button = screen.getByRole("button", { name: "Sign In" });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Email or username"), SIGN_IN_NAME);
  await user.type(screen.getByLabelText("Password"), SIGN_IN_PASSWORD);
  await pressSignIn(user);
}

async function createAccount(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Create account" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("First name"), "New");
  await user.type(dialog.getByLabelText("Last name"), "Collector");
  await user.type(dialog.getByLabelText("Email"), "collector@example.com");
  await user.type(dialog.getByLabelText("Password"), SIGN_IN_PASSWORD);
  await user.type(dialog.getByLabelText("Confirm password"), SIGN_IN_PASSWORD);
  await user.click(dialog.getByRole("button", { name: "Create account" }));
  await dialog.findByText("Check your email");
}

beforeEach(() => {
  serverUser = null;
  emailConfirmed = true;
  passwordAccepted = true;
  clearStoredUser();
  localStorage.clear();
  // The home page's FAQ block reads with fetch; with none to show it stays hidden.
  global.fetch = jest.fn().mockResolvedValue({ ok: false });
  api.get.mockImplementation(async (url: string) => {
    if (url !== "/me/") return ok();
    return serverUser
      ? { status: 200, data: { user: serverUser, matches_login_identifier: true }, headers: {} }
      : { status: 401, headers: {} };
  });
  api.post.mockImplementation(async (url: string) => {
    if (url === "/auth/signup/") {
      emailConfirmed = false;
      return emailStepPending;
    }
    if (url === "/auth/email/verify/") emailConfirmed = true;
    if (url === "/auth/login/") {
      if (!passwordAccepted) return wrongPassword;
      if (!emailConfirmed) return emailStepPending;
      serverUser = member;
      return ok({ meta: { is_authenticated: true } });
    }
    return ok();
  });
});

describe("signing in from each entry point", () => {
  it.each(["Contribute", "Start Contributing"])(
    "the home page's %s button, pressed signed out, ends on the contribute form",
    async (buttonName) => {
      const user = userEvent.setup();
      openSite("/");
      await user.click(await screen.findByRole("button", { name: buttonName }));
      expect(where()).toBe("/auth");

      await signIn(user);

      expect(await screen.findByText("Marking form")).toBeInTheDocument();
      expect(where()).toBe("/contribute");
      expect(remembered()).toBeNull();
    },
  );

  it.each([
    ["wide", 0],
    ["narrow", 1],
  ])("the %s menu's Login link returns to the catalog page it was pressed on", async (_menu, index) => {
    const user = userEvent.setup();
    openSite(CATALOG_PAGE);
    await user.click(screen.getByRole("button", { name: "Open menu" }));
    await user.click(screen.getAllByRole("link", { name: "Login" })[index]);
    expect(where()).toBe("/auth");

    await signIn(user);

    expect(await screen.findByText("Catalog page")).toBeInTheDocument();
    expect(where()).toBe(CATALOG_PAGE);
  });

  it("a signed-in page opened signed out (as the catalog's Submit New Marking does) ends on that page", async () => {
    const user = userEvent.setup();
    openSite("/contribute");
    await waitFor(() => expect(where()).toBe("/auth"));

    await signIn(user);

    expect(await screen.findByText("Marking form")).toBeInTheDocument();
    expect(where()).toBe("/contribute");
  });

  it("Login pressed on the sign-in page itself keeps the page that was asked for", async () => {
    const user = userEvent.setup();
    openSite("/contribute");
    await waitFor(() => expect(where()).toBe("/auth"));
    await user.click(screen.getAllByRole("link", { name: "Login" })[0]);
    expect(where()).toBe("/auth");

    await signIn(user);

    expect(await screen.findByText("Marking form")).toBeInTheDocument();
  });

  it("the sign-in page is replaced, not stacked: Back after signing in skips it", async () => {
    const user = userEvent.setup();
    openSite("/");
    await user.click(await screen.findByRole("button", { name: "Contribute" }));
    await signIn(user);
    await screen.findByText("Marking form");

    await user.click(screen.getByRole("button", { name: "Browser back" }));

    // Home, where Contribute was pressed. Had the sign-in page stayed in the
    // history, Back would open it and it would send the person forward again.
    await waitFor(() => expect(where()).toBe("/"));
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });
});

describe("going by way of an emailed link in another tab", () => {
  it("a new account: lands on the page first asked for, once, and then forgets it", async () => {
    const user = userEvent.setup();
    const firstTab = openSite("/");
    await user.click(await screen.findByRole("button", { name: "Contribute" }));
    await createAccount(user);
    expect(JSON.parse(remembered() as string).path).toBe("/contribute");
    firstTab.unmount();

    // The emailed link: a new tab, so a new router with no state.
    openSite(EMAILED_CONFIRM_LINK);
    expect(screen.getByText(RETURN_SENTENCE)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm email" }));
    await screen.findByText(/Your email is verified/);
    await user.click(screen.getByRole("link", { name: "Sign in" }));
    expect(where()).toBe("/auth");

    await signIn(user);

    expect(await screen.findByText("Marking form")).toBeInTheDocument();
    expect(where()).toBe("/contribute");
    expect(remembered()).toBeNull();
  });

  it("a password reset: lands on the page first asked for", async () => {
    const user = userEvent.setup();
    const firstTab = openSite("/");
    await user.click(await screen.findByRole("button", { name: "Contribute" }));
    await user.click(await screen.findByRole("button", { name: "Forgot password?" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText("Email"), "collector@example.com");
    await user.click(dialog.getByRole("button", { name: "Send reset link" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/forgot-password/", { email: "collector@example.com" }));
    await waitFor(() => expect(JSON.parse(remembered() as string).path).toBe("/contribute"));
    firstTab.unmount();

    // The emailed link: a new tab. The reset page sends the person on to sign in.
    openSite(EMAILED_RESET_LINK);
    await user.type(await screen.findByLabelText("New password"), SIGN_IN_PASSWORD);
    await user.type(screen.getByLabelText("Confirm password"), SIGN_IN_PASSWORD);
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    await waitFor(() => expect(where()).toBe("/auth"));

    await signIn(user);

    expect(await screen.findByText("Marking form")).toBeInTheDocument();
    expect(remembered()).toBeNull();
  });

  it("the menu's Login on the emailed-link page counts as that page's own Sign in link", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    openSite(EMAILED_CONFIRM_LINK);
    await user.click(screen.getAllByRole("link", { name: "Login" })[0]);
    expect(where()).toBe("/auth");

    await signIn(user);

    expect(await screen.findByText("Catalog page")).toBeInTheDocument();
    expect(where()).toBe(CATALOG_PAGE);
  });

  // An error toast stays until it is dismissed. Left alone, "Sign in failed" stacked on every
  // wrong attempt and then followed the person into the site, on top of the page they asked for.
  it("takes the failed sign-in message down when the next attempt starts", async () => {
    const user = userEvent.setup();
    openSite(SIGN_IN_TYPED);

    passwordAccepted = false;
    await signIn(user);
    expect((await screen.findByRole("alert")).textContent).toContain("The password is not correct.");
    expect(mockToast.mock.calls.at(-1)?.[0]).toMatchObject({ title: "Sign in failed" });
    const failed = mockToast.mock.results.at(-1)?.value as { dismiss: jest.Mock };
    expect(failed.dismiss).not.toHaveBeenCalled();

    passwordAccepted = true;
    await pressSignIn(user);
    await waitFor(() => expect(failed.dismiss).toHaveBeenCalledTimes(1));
  });

  it("keeps the remembered page through a wrong password and an unconfirmed email, then uses it", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    // No destination from the router here: only the remembered page can bring the person back.
    openSite(EMAILED_CONFIRM_LINK);
    await user.click(screen.getByRole("link", { name: "Sign in" }));

    passwordAccepted = false;
    await signIn(user);
    expect((await screen.findByRole("alert")).textContent).toContain("The password is not correct.");

    passwordAccepted = true;
    emailConfirmed = false;
    await pressSignIn(user);
    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(JSON.parse(remembered() as string).path).toBe(CATALOG_PAGE);

    emailConfirmed = true;
    await pressSignIn(user);

    expect(await screen.findByText("Catalog page")).toBeInTheDocument();
    expect(where()).toBe(CATALOG_PAGE);
    expect(remembered()).toBeNull();
  });

  it("remembers the page when a sign-in is held back until the email is confirmed", async () => {
    emailConfirmed = false;
    const user = userEvent.setup();
    openSite({ pathname: "/auth", state: { from: "/contribute" } });

    await signIn(user);

    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(where()).toBe("/auth");
    expect(JSON.parse(remembered() as string).path).toBe("/contribute");
  });

  it("stores nothing just because the sign-in page was opened with a destination", async () => {
    openSite({ pathname: "/auth", state: { from: "/contribute" } });
    await screen.findByRole("button", { name: "Create account" });
    await act(async () => {});
    expect(remembered()).toBeNull();
  });
});

describe("the order: the router's page, then the remembered page, then home", () => {
  it("uses the router's page and still removes the remembered one", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    openSite({ pathname: "/auth", state: { from: "/contribute" } });

    await signIn(user);

    expect(await screen.findByText("Marking form")).toBeInTheDocument();
    expect(remembered()).toBeNull();
  });

  it("uses the remembered page when the sign-in page was reached from an emailed-link page", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    openSite(SIGN_IN_AFTER_EMAIL);

    await signIn(user);

    expect(await screen.findByText("Catalog page")).toBeInTheDocument();
    expect(where()).toBe(CATALOG_PAGE);
    expect(remembered()).toBeNull();
  });

  // The shared computer: the page one person left behind is not where the
  // next person, signing in from a typed address or a bookmark, is sent.
  it("does not use a remembered page for a sign-in from a typed address, and removes it", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    openSite(SIGN_IN_TYPED);

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
    expect(remembered()).toBeNull();
  });

  it("goes home with neither", async () => {
    const user = userEvent.setup();
    openSite(SIGN_IN_AFTER_EMAIL);

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
  });

  it("sends someone who is already signed in straight on, by the same order", async () => {
    serverUser = member;
    setStoredUser(member);
    rememberReturnPath(CATALOG_PAGE);
    openSite(SIGN_IN_AFTER_EMAIL);

    expect(await screen.findByText("Catalog page")).toBeInTheDocument();
    expect(where()).toBe(CATALOG_PAGE);
    expect(remembered()).toBeNull();
  });
});

describe("a destination that is not a page to return to", () => {
  it("ignores and removes another site planted in storage, and goes home", async () => {
    localStorage.setItem(RETURN_PATH_STORAGE_KEY, JSON.stringify({ path: "https://evil.example/", storedAt: Date.now() }));
    const user = userEvent.setup();
    openSite(SIGN_IN_AFTER_EMAIL);

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
    expect(remembered()).toBeNull();
  });

  it("goes home when the router names the sign-in page as the destination", async () => {
    const user = userEvent.setup();
    openSite({ pathname: "/auth", state: { from: "/auth" } });

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("goes home when the router names another site", async () => {
    const user = userEvent.setup();
    openSite({ pathname: "/auth", state: { from: "https://evil.example/" } });

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
  });

  // The menu's Login link hands over the address the person is on, and a link
  // someone sends can make that address anything. A router asked to go to
  // "//host" falls back to a full page load of it, so this must end at home.
  it.each([
    ["two slashes", "//evil.example/"],
    ["a slash and a backslash", "/\\evil.example/"],
  ])("goes home when Login is pressed on an address that starts with %s", async (_name, address) => {
    const user = userEvent.setup();
    openSite(address);
    await screen.findByText("Not found page");
    await user.click(screen.getAllByRole("link", { name: "Login" })[0]);
    expect(where()).toBe("/auth");

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
    expect(remembered()).toBeNull();
  });

  it("takes no destination, and no emailed-link marker, from the address", async () => {
    rememberReturnPath(CATALOG_PAGE);
    const user = userEvent.setup();
    openSite("/auth?next=/contribute&from=/contribute&returnTo=/contribute&afterEmail=true");

    await signIn(user);

    await waitFor(() => expect(where()).toBe("/"));
    expect(remembered()).toBeNull();
  });
});
