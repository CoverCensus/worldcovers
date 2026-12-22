/** @jest-environment jsdom */
// The sign-in gate must not throw away a page that is already on screen when
// the session merely cannot be checked (offline, timeout, server error). It
// still redirects the moment the server confirms a sign-out or a lost role,
// and it never shows a page to someone who has not passed the gate for it.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Link, Route, Routes } from "react-router-dom";
import apiClient from "@/lib/api";
jest.mock("@/lib/api", () => ({ __esModule: true, default: { get: jest.fn() } }));
import { RequireAuth } from "./RequireAuth";
import { useAuth } from "@/hooks/useAuth";
import { clearStoredUser, setStoredUser, type AuthUser } from "@/lib/auth";

const member: AuthUser = { id: 3, username: "member", email: "member@example.com", is_staff: false, role: "contributor" };
const editor: AuthUser = { id: 4, username: "editor", email: "editor@example.com", is_staff: false, role: "editor" };

const signedIn = (user: AuthUser) => ({ status: 200, data: { user } });
const signedOut = { status: 401 };
const unreachable = () => Promise.reject(new Error("Network Error"));

function Form() {
  return <label>Inscription <input defaultValue="" /></label>;
}

/** A public page that watches the session, as the site header does. */
function PublicPage() {
  useAuth();
  return <Link to="/editors">Editors link</Link>;
}

/** Signs `user` in (as the sign-in page does) and opens the app at `start`. */
function renderGate(user: AuthUser, start = "/contribute") {
  setStoredUser(user);
  return render(<MemoryRouter initialEntries={[start]}><Routes>
    <Route path="/" element={<PublicPage />} />
    <Route path="/contribute" element={<RequireAuth>
      <Form /><Link to="/admin">Admin link</Link><Link to="/drafts">Drafts link</Link>
    </RequireAuth>} />
    <Route path="/drafts" element={<RequireAuth><p>Drafts page</p></RequireAuth>} />
    <Route path="/editors" element={<RequireAuth role="editor"><p>Editor roster</p></RequireAuth>} />
    <Route path="/admin" element={<RequireAuth role="administrator"><p>Admin page</p></RequireAuth>} />
    <Route path="/auth" element={<p>Sign in page</p>} />
    <Route path="/dashboard" element={<p>Dashboard page</p>} />
  </Routes></MemoryRouter>);
}

const recheck = () => act(async () => { window.dispatchEvent(new Event("focus")); });
const inscription = () => screen.getByLabelText("Inscription") as HTMLInputElement;

beforeEach(() => {
  clearStoredUser();
});

it("keeps a half-filled page and offers Retry when a re-check cannot reach the server", async () => {
  apiClient.get = jest.fn().mockResolvedValueOnce(signedIn(member))
    .mockImplementationOnce(unreachable).mockImplementationOnce(unreachable)
    .mockResolvedValue(signedIn(member));
  renderGate(member);
  await act(async () => {});
  fireEvent.change(inscription(), { target: { value: "RICHMOND VA" } });

  await recheck();
  expect(inscription().value).toBe("RICHMOND VA");
  const banner = screen.getByRole("alert");
  expect(banner.textContent).toContain("could not be checked");

  // A Retry that fails too: the message is put in again (so it is announced
  // again) and Retry keeps keyboard focus.
  inscription().focus();
  const retry = screen.getByRole("button", { name: "Retry" });
  retry.focus();
  const firstMessage = screen.getByText(/What you have entered is still here/);
  await act(async () => { fireEvent.click(retry); });
  expect(screen.getByText(/What you have entered is still here/)).not.toBe(firstMessage);
  expect(document.activeElement).toBe(retry);

  // A Retry that works: the banner goes and focus returns to the field.
  await act(async () => { fireEvent.click(retry); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(inscription().value).toBe("RICHMOND VA");
  expect(document.activeElement).toBe(inscription());
});

it("redirects at once when the server confirms the session has ended", async () => {
  apiClient.get = jest.fn().mockResolvedValueOnce(signedIn(member)).mockResolvedValue(signedOut);
  renderGate(member);
  await act(async () => {});
  expect(inscription()).toBeTruthy();

  await recheck();
  expect(screen.getByText("Sign in page")).toBeTruthy();
  expect(screen.queryByLabelText("Inscription")).toBeNull();
});

it("redirects an editor-only page at once when the server confirms the role is gone", async () => {
  apiClient.get = jest.fn().mockResolvedValueOnce(signedIn(editor))
    .mockResolvedValue(signedIn({ ...editor, role: "contributor" }));
  renderGate(editor, "/editors");
  await act(async () => {});
  expect(screen.getByText("Editor roster")).toBeTruthy();

  await recheck();
  expect(screen.getByText("Dashboard page")).toBeTruthy();
  expect(screen.queryByText("Editor roster")).toBeNull();
});

it("shows nothing gated when a page is opened while the session cannot be checked", async () => {
  // The remembered user is an editor, but this page has not passed the gate yet.
  apiClient.get = jest.fn().mockImplementation(unreachable);
  renderGate(editor, "/");
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole("link", { name: "Editors link" })); });
  expect(screen.queryByText("Editor roster")).toBeNull();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
});

// The connection coming back is not a focus change, so without this the message stayed up
// until Retry was pressed. One attempt per report, and none while one is still out.
it("checks again by itself when the browser reports the connection is back", async () => {
  const get = jest.fn().mockImplementation(unreachable);
  apiClient.get = get;
  renderGate(editor, "/");
  await act(async () => {});
  await act(async () => { fireEvent.click(screen.getByRole("link", { name: "Editors link" })); });
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  const checksSoFar = get.mock.calls.length;

  // Back online too early (the server still cannot be reached): one attempt, and Retry stays.
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(get).toHaveBeenCalledTimes(checksSoFar + 1);
  expect(screen.queryByText("Editor roster")).toBeNull();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

  // Reported again, twice, with a focus change on top: still one request while it is out.
  let answer: (value: unknown) => void = () => {};
  get.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("focus"));
  });
  expect(get).toHaveBeenCalledTimes(checksSoFar + 2);

  await act(async () => { answer(signedIn(editor)); });
  expect(screen.getByText("Editor roster")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(get).toHaveBeenCalledTimes(checksSoFar + 2);
});

// A pass belongs to one page: not to a stricter gate, and not to another page
// behind the very same gate either.
it.each([
  ["a stricter gate", "Admin link", "Admin page"],
  ["the same gate", "Drafts link", "Drafts page"],
])("does not carry a pass from one page to another page with %s", async (_gate, link, page) => {
  apiClient.get = jest.fn().mockResolvedValueOnce(signedIn(member)).mockImplementation(unreachable);
  renderGate(member);
  await act(async () => {});
  await recheck();
  expect(inscription()).toBeTruthy();

  await act(async () => { fireEvent.click(screen.getByRole("link", { name: link })); });
  expect(screen.queryByText(page)).toBeNull();
  expect(screen.queryByLabelText("Inscription")).toBeNull();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
});

it("keeps the page only while the check is in flight after another tab changes the account", async () => {
  let failCheck: (reason: Error) => void = () => {};
  apiClient.get = jest.fn().mockResolvedValueOnce(signedIn(member))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { failCheck = reject; }));
  renderGate(member);
  await act(async () => {});
  fireEvent.change(inscription(), { target: { value: "RICHMOND VA" } });

  // Another tab signed in or out: the remembered user is dropped and a check starts.
  await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: null })); });
  expect(inscription().value).toBe("RICHMOND VA");
  expect(screen.getByRole("status").textContent).toContain("Checking your session");

  // That check cannot reach the server: nobody knows whose session this is, so the page goes.
  await act(async () => { failCheck(new Error("Network Error")); });
  expect(screen.queryByLabelText("Inscription")).toBeNull();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
});

it("starts the page afresh when a different account signs in", async () => {
  apiClient.get = jest.fn().mockResolvedValue(signedIn(member));
  renderGate(member);
  await act(async () => {});
  fireEvent.change(inscription(), { target: { value: "RICHMOND VA" } });

  apiClient.get = jest.fn().mockResolvedValue(signedIn(editor));
  act(() => { setStoredUser(editor); });
  expect(inscription().value).toBe("");
});
