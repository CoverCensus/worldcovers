/** @jest-environment jsdom */
// Trello T136: a failed load of the help documents is not "No help documents found.".
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Help from "./Help";
import apiClient from "@/lib/api";

// The page reads the documents through the shared client.
jest.mock("@/lib/api", () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = apiClient.get as jest.Mock;
beforeEach(() => get.mockReset());

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
// The markdown library ships as ES modules, which this Jest setup does not transform;
// what it renders is not what this test is about.
jest.mock("marked", () => ({
  marked: { lexer: () => [], walkTokens: () => undefined, parser: () => "<p>Hello.</p>" },
}));

const doc = { slug: "getting-started", title: "Getting started", source_file: "a.md", markdown: "# Getting started\n\nHello." };

function openHelp() {
  render(<MemoryRouter initialEntries={["/help"]}><Routes><Route path="/help" element={<Help />} /></Routes></MemoryRouter>);
}

it("says the help documents could not be loaded, and loads them on Try again", async () => {
  get.mockRejectedValueOnce(new Error("Request failed")).mockResolvedValue({ data: { results: [doc] } });
  openHelp();

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the help documents.");
  expect(screen.queryByText("No help documents found.")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect((await screen.findAllByText("Getting started")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledWith("/help-docs/");
});

it("still says none were found when the list really is empty", async () => {
  get.mockResolvedValue({ data: { results: [] } });
  openHelp();
  expect(await screen.findByText("No help documents found.")).toBeTruthy();
});
