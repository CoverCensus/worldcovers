/** @jest-environment jsdom */
/**
 * Trello T136 on the Collections page: the editors panel never says "No
 * editors assigned yet." while it is loading, never shows one Collection's
 * editors under another's name, and its failure offers to try again.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { listCollectionEditors, listCollections } from "@/services/collections";
import Collections from "./Collections";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/lib/api", () => ({ __esModule: true, default: { get: jest.fn().mockResolvedValue({ data: [] }) } }));
jest.mock("@/services/collections", () => ({
  ...jest.requireActual("@/services/collections"),
  listCollections: jest.fn(),
  listCollectionEditors: jest.fn(),
}));

const collection = (id: number, name: string) => ({
  id, name: `${name} Collection`, description: "", region: { id, name, abbrev: name.slice(0, 2).toUpperCase() },
  is_active: true, editor_count: 1, created_date: "", modified_date: "",
});
const loadEditors = listCollectionEditors as jest.Mock;

async function openPage() {
  (listCollections as jest.Mock).mockResolvedValue([collection(1, "Alabama"), collection(2, "Vermont")]);
  render(<TooltipProvider><MemoryRouter><Collections /></MemoryRouter></TooltipProvider>);
  await screen.findByText("Alabama Collection");
}

beforeEach(() => jest.clearAllMocks());

it("says the editors are loading, and does not show another Collection's editors meanwhile", async () => {
  let answerVermont: (rows: unknown[]) => void = () => {};
  loadEditors.mockImplementation((id: number) =>
    id === 1
      ? Promise.resolve([{ id: 10, user_id: 7, username: "al-editor", email: "" }])
      : new Promise((resolve) => { answerVermont = resolve; }));
  await openPage();

  fireEvent.click(screen.getByText("Alabama Collection"));
  expect(await screen.findByText("al-editor")).toBeTruthy();

  fireEvent.click(screen.getByText("Vermont Collection"));
  expect(await screen.findByText("Loading editors...")).toBeTruthy();
  expect(screen.queryByText("No editors assigned yet.")).toBeNull();
  expect(screen.queryByText("al-editor")).toBeNull();

  await act(async () => { answerVermont([]); });
  expect(await screen.findByText("No editors assigned yet.")).toBeTruthy();
});

it("offers Try again when the editors cannot be loaded, and sends one request per press", async () => {
  loadEditors.mockRejectedValueOnce(new Error("Network Error"));
  await openPage();
  fireEvent.click(screen.getByText("Alabama Collection"));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the editors of this Collection.");
  expect(screen.queryByText("No editors assigned yet.")).toBeNull();

  let answer: (rows: unknown[]) => void = () => {};
  loadEditors.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  const retry = screen.getByRole("button", { name: "Try again" });
  retry.focus();
  fireEvent.click(retry);
  const busy = await screen.findByRole("button", { name: "Trying again..." });
  fireEvent.click(busy);
  expect(loadEditors).toHaveBeenCalledTimes(2);

  await act(async () => { answer([{ id: 10, user_id: 7, username: "al-editor", email: "" }]); });
  expect(await screen.findByText("al-editor")).toBeTruthy();
  // Focus was on the button, which has gone: it moves to the panel's heading, not the page top.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Editors" })));
});
