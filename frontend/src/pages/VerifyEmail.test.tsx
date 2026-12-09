/** @jest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import VerifyEmail from "./VerifyEmail";
import { accountPost } from "@/services/account";
import { RETURN_PATH_STORAGE_KEY, rememberReturnPath } from "@/lib/returnPath";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/services/account", () => ({ accountPost: jest.fn() }));
const mockPost = accountPost as jest.Mock;

const RETURN_SENTENCE = "Signing in will take you back to the page you were heading for.";
const openFromEmail = () =>
  render(<MemoryRouter initialEntries={["/verify-email?key=signed%3Akey"]}><VerifyEmail /></MemoryRouter>);

beforeEach(() => {
  mockPost.mockReset();
  localStorage.clear();
});

it("requires explicit confirmation and then offers sign in", async () => {
  mockPost.mockResolvedValue({ status: 401 });
  render(<MemoryRouter initialEntries={["/verify-email?key=signed%3Akey"]}><VerifyEmail /></MemoryRouter>);
  expect(mockPost).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm email" }));
  expect(mockPost).toHaveBeenCalledWith("email/verify", { key: "signed:key" });
  expect((await screen.findByRole("status")).textContent).toContain("Your email is verified");
  expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/auth");
});

it("shows invalid-link errors without claiming verification", async () => {
  mockPost.mockRejectedValue(new Error("Invalid or expired key."));
  render(<MemoryRouter initialEntries={["/verify-email?key=bad"]}><VerifyEmail /></MemoryRouter>);
  await userEvent.click(screen.getByRole("button", { name: "Confirm email" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Invalid or expired key."));
  expect(screen.queryByRole("status")).toBeNull();
});

it("does not send a request for a missing key", () => {
  render(<MemoryRouter><VerifyEmail /></MemoryRouter>);
  expect(screen.queryByRole("button")).toBeNull();
  expect(mockPost).not.toHaveBeenCalled();
});

// T142: the tab opened from the email has no router state; the destination is in lib/returnPath.
it("says signing in will go back to the remembered page, without showing its address", () => {
  rememberReturnPath("/record/149786?tab=dates");
  openFromEmail();
  const sentence = screen.getByText(RETURN_SENTENCE);
  expect(document.body.textContent).not.toContain("149786");
  // The address carries nothing. The link says, in router state, that the person
  // came by way of their email; the sign-in page then reads the remembered page.
  const link = screen.getByRole("link", { name: "Sign in" });
  expect(link.getAttribute("href")).toBe("/auth");
  // Read before the link it is about.
  expect(sentence.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Looking does not use it up.
  expect(localStorage.getItem(RETURN_PATH_STORAGE_KEY)).not.toBeNull();
});

it("says nothing about going back when no page is remembered", () => {
  openFromEmail();
  expect(screen.queryByText(RETURN_SENTENCE)).toBeNull();
});

it("says nothing about going back, and removes the value, when storage holds another site", () => {
  localStorage.setItem(
    RETURN_PATH_STORAGE_KEY,
    JSON.stringify({ path: "https://evil.example/", storedAt: Date.now() }),
  );
  openFromEmail();
  expect(screen.queryByText(RETURN_SENTENCE)).toBeNull();
  expect(localStorage.getItem(RETURN_PATH_STORAGE_KEY)).toBeNull();
});
