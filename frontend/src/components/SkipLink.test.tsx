/** @jest-environment jsdom */
/**
 * "Skip to main content" (WCAG 2.4.1): the first Tab stop, and following it moves focus into the
 * page's <main>. Run from frontend/: npx jest src/components/SkipLink.test.tsx
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MAIN_CONTENT_ID, SkipLink } from "./SkipLink";

it("is the first Tab stop and moves focus to the main content", async () => {
  const user = userEvent.setup();
  render(
    <>
      <SkipLink />
      <nav><a href="/elsewhere">Society website</a></nav>
      <main id={MAIN_CONTENT_ID} tabIndex={-1}>Page content</main>
    </>,
  );

  await user.tab();
  const skipLink = screen.getByRole("link", { name: "Skip to main content" });
  expect(document.activeElement).toBe(skipLink);

  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

it("falls back to the page title on a page without a <main>", async () => {
  const user = userEvent.setup();
  render(
    <>
      <SkipLink />
      <h1>Submit New Marking</h1>
    </>,
  );

  await user.click(screen.getByRole("link", { name: "Skip to main content" }));
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
});
