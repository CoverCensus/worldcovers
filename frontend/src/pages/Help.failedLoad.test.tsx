/** @jest-environment jsdom */
// Trello T136: a failed load of the help documents is not "No help documents found.".
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Help from "./Help";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
// The markdown library ships as ES modules, which this Jest setup does not transform;
// what it renders is not what this test is about.
jest.mock("marked", () => ({
  marked: { lexer: () => [], walkTokens: () => undefined, parser: () => "<p>Hello.</p>" },
}));

const doc = { slug: "getting-started", title: "Getting started", source_file: "a.md", markdown: "# Getting started\n\nHello." };
const answer = (ok: boolean, body: unknown) => Promise.resolve({ ok, status: ok ? 200 : 500, json: () => Promise.resolve(body) });

function openHelp() {
  render(<MemoryRouter initialEntries={["/help"]}><Routes><Route path="/help" element={<Help />} /></Routes></MemoryRouter>);
}

it("says the help documents could not be loaded, and loads them on Try again", async () => {
  const fetchMock = jest.fn().mockReturnValueOnce(answer(false, {})).mockReturnValue(answer(true, { results: [doc] }));
  global.fetch = fetchMock as unknown as typeof fetch;
  openHelp();

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the help documents.");
  expect(screen.queryByText("No help documents found.")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect((await screen.findAllByText("Getting started")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("still says none were found when the list really is empty", async () => {
  global.fetch = jest.fn().mockReturnValue(answer(true, { results: [] })) as unknown as typeof fetch;
  openHelp();
  expect(await screen.findByText("No help documents found.")).toBeTruthy();
});
