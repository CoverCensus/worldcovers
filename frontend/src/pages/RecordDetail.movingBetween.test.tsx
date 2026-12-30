/** @jest-environment jsdom */
/**
 * Trello T135: moving between Markings. The page frame stays up while a Marking loads, a
 * spinner appears only after 300 ms, a neighbour fetched ahead opens at once, and however many
 * Previous/Next steps are taken, one Back returns to the list.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fetchMarkingById, getMarkingsPage } from "@/services/markings";
import { rememberCatalogQuery, takeCatalogRow } from "@/lib/catalogCursor";
import EntryDetail from "./EntryDetail";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
// Unmocked, this makes a real GET /site/ and leaves the run with an open handle.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
// Embla measures the page, which jsdom cannot do; the slides are what matters here.
jest.mock("@/components/ui/carousel", () => ({
  Carousel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselPrevious: () => null,
  CarouselNext: () => null,
}));
jest.mock("@/services/postmasters", () => ({ getTenuresForPostOffice: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  fetchMarkingById: jest.fn(),
  getMarkingsPage: jest.fn(),
  getMarkingChangelog: jest.fn().mockResolvedValue(null),
  getCoverSubmissionDraftsForMarking: jest.fn().mockResolvedValue([]),
  loadAssociatedCoversForMarking: jest.fn().mockResolvedValue({ covers: [], error: null }),
}));

const { mapApiMarkingToRecord } = jest.requireActual("@/services/markings");
const picture = (n: number, extra: Record<string, unknown> = {}) => ({
  image_id: n, subject_type: "MARKING", subject_id: 20, image_url: `/media/al/Marking-10383-${n}.jpg`,
  original_filename: `Marking-10383-${n}.jpg`, display_order: n - 1, image_width: 800, image_height: 600, ...extra,
});
const record = (id: number) =>
  mapApiMarkingToRecord({
    id, type: "TOWNMARK", town: `TOWN${id}`, state: "Alabama", inscription_txt: `MARK ${id}`,
    // Marking 20 is the one with pictures.
    images: id === 20 ? [picture(1), picture(2, { is_tracing: true, image_description: "Traced from the cover" })] : [],
  });
const loadMarking = fetchMarkingById as jest.Mock;
const never = () => new Promise<never>(() => {});

/** Stands in for the browser's own Back button. */
function BrowserBack() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>browser back</button>;
}

function open(entries: Array<string | { pathname: string; state: unknown }>, index?: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <MemoryRouter initialEntries={entries} initialIndex={index}>
        <BrowserBack />
        <Routes>
          <Route path="/search" element={<Link to="/record/11" state={{ fromSearch: true }}>list row 11</Link>} />
          <Route path="/record/:id" element={<EntryDetail />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider></QueryClientProvider>,
  );
}

const heading = (id: number) => screen.findByRole("heading", { level: 1, name: `TOWN${id}, Alabama` });
const topNav = () => screen.getByRole("navigation", { name: "Catalog neighbours" });
const step = (name: "Previous marking" | "Next marking") =>
  fireEvent.click(within(topNav()).getByRole("button", { name }));

beforeEach(() => {
  sessionStorage.clear();
  jest.clearAllMocks();
  loadMarking.mockImplementation((id: number) => Promise.resolve(record(id)));
  // One list page of four Markings, 10 to 13.
  (getMarkingsPage as jest.Mock).mockResolvedValue({
    results: [10, 11, 12, 13].map((id) => ({ id })), count: 4, next: null, previous: null,
  });
  rememberCatalogQuery({ search: "state=AL", page: 1, pageSize: 25, options: { state: "AL" } });
});

it("keeps Back and Previous/Next on screen while a Marking loads, and does not open on a spinner", async () => {
  let deliver: (value: unknown) => void = () => {};
  loadMarking.mockImplementation((id: number) =>
    id === 11 ? new Promise((resolve) => { deliver = resolve; }) : Promise.resolve(record(id)));
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);

  // Nothing says "loading" at first (the 300 ms itself is pinned in useDelayedFlag.test.tsx,
  // on a fake clock); the frame is there at once.
  const back = screen.getByRole("button", { name: "Back to catalog" });
  expect(screen.queryByText("Loading marking...")).toBeNull();
  expect(await screen.findByText("Loading marking...")).toBeTruthy();
  await waitFor(() => expect(within(topNav()).getByRole("button", { name: "Next marking" })).toBeTruthy());
  const next = within(topNav()).getByRole("button", { name: "Next marking" });

  deliver(record(11));
  await heading(11);
  expect(screen.queryByText("Loading marking...")).toBeNull();
  // The same elements, not new ones: the frame was never taken down.
  expect(screen.getByRole("button", { name: "Back to catalog" })).toBe(back);
  expect(within(topNav()).getByRole("button", { name: "Next marking" })).toBe(next);
});

it("opens a neighbour that was fetched ahead without waiting for the server", async () => {
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  await waitFor(() => expect(loadMarking).toHaveBeenCalledWith(12));
  await waitFor(() => expect(loadMarking).toHaveBeenCalledWith(10));
  // From here the server never answers again: only the cache can fill the next page.
  loadMarking.mockImplementation(never);

  step("Next marking");
  expect(await heading(12)).toBeTruthy();
  expect(screen.queryByText("Loading marking...")).toBeNull();
});

it("returns to the list with one Back after any number of Previous and Next steps", async () => {
  open(["/search"]);
  fireEvent.click(screen.getByText("list row 11"));
  await heading(11);
  await waitFor(() => topNav());
  step("Next marking");
  await heading(12);
  step("Next marking");
  await heading(13);
  step("Previous marking");
  await heading(12);

  fireEvent.click(screen.getByText("browser back"));
  expect(await screen.findByText("list row 11")).toBeTruthy();
  // The list is told which row the viewer ended on.
  expect(takeCatalogRow("state=AL")).toBe(12);
});

it("goes back, not forward, from Back to catalog, so the browser's Back does not re-enter the Marking", async () => {
  open(["/", "/search"], 1);
  fireEvent.click(screen.getByText("list row 11"));
  await heading(11);
  fireEvent.click(screen.getByRole("button", { name: "Back to catalog" }));
  expect(await screen.findByText("list row 11")).toBeTruthy();

  fireEvent.click(screen.getByText("browser back"));
  await waitFor(() => expect(screen.queryByText("list row 11")).toBeNull());
  expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
});

it("links forward to the catalog when the Marking was opened directly", async () => {
  open(["/record/11"]);
  await heading(11);
  fireEvent.click(screen.getByRole("button", { name: "Back to catalog" }));
  expect(await screen.findByText("list row 11")).toBeTruthy();
});

it("puts Previous/Next at the foot of the page as well, each under its own name", async () => {
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  const foot = await screen.findByRole("navigation", { name: "Catalog neighbours, foot of page" });
  fireEvent.click(within(foot).getByRole("button", { name: "Next marking" }));
  await heading(12);
  // Focus is handed to the control at the top of the new page, which is where the page now is.
  await waitFor(() => expect(document.activeElement).toBe(within(topNav()).getByRole("button", { name: "Next marking" })));
});

it("describes pictures by what the record knows, and opens the zoom view from the picture itself", async () => {
  open(["/record/20"]);
  await heading(20);
  // Never the uploaded file name.
  expect(screen.queryByAltText(/Marking-10383/)).toBeNull();
  expect(screen.getByAltText("Townmark of TOWN20, Alabama, picture 1 of 2")).toBeTruthy();
  expect(screen.getByAltText("Townmark of TOWN20, Alabama, tracing, picture 2 of 2")).toBeTruthy();
  // The picture is a control, not a link out of the site.
  expect(screen.queryByRole("link", { name: /in new tab/ })).toBeNull();

  // One keyboard stop per picture: the Enlarge button. The picture itself is not a second one.
  expect(screen.queryByRole("button", { name: /Townmark of TOWN20/ })).toBeNull();
  // A mouse click on the picture opens the zoom view too.
  fireEvent.click(screen.getByAltText("Townmark of TOWN20, Alabama, picture 1 of 2"));
  fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Enlarge, picture 1 of 2" }));
  const zoom = await screen.findByRole("dialog");
  expect(within(zoom).getByText("1 of 2")).toBeTruthy();
  fireEvent.click(within(zoom).getByRole("button", { name: "Next picture" }));
  // In the zoom view the caption is part of the words: there is no caption beside it there.
  expect(within(zoom).getByRole("img", {
    name: "Townmark of TOWN20, Alabama, tracing, picture 2 of 2. Traced from the cover",
  })).toBeTruthy();
  expect(within(zoom).getByRole("link", { name: /Full-size file/ }).getAttribute("href")).toBe("/media/al/Marking-10383-2.jpg");
});

it("puts focus on the picture now showing when the zoom view closes after stepping inside it", async () => {
  open(["/record/20"]);
  await heading(20);
  const first = screen.getByRole("button", { name: "Enlarge, picture 1 of 2" });
  first.focus();
  fireEvent.click(first);
  const zoom = await screen.findByRole("dialog");
  fireEvent.click(within(zoom).getByRole("button", { name: "Next picture" }));
  fireEvent.keyDown(zoom, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Not the button that opened the view: the carousel has moved on from that slide.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Enlarge, picture 2 of 2" })));
});

it("says once that the record changed after a step, and nothing on a first open", async () => {
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  const said = () => within(topNav().parentElement as HTMLElement).getByRole("status").textContent;
  expect(said()).toBe("");
  step("Next marking");
  await heading(12);
  await waitFor(() => expect(said()).toBe("Now showing TOWN12, Alabama"));
  // The pressed control is described by where the viewer now is.
  const next = within(topNav()).getByRole("button", { name: "Next marking" });
  expect(document.getElementById(next.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Record 3 of 4");
});

it("shows Record not found promptly when the server says there is no such record", async () => {
  loadMarking.mockResolvedValue(null);
  open(["/record/999"]);
  expect(await screen.findByText("Record not found")).toBeTruthy();
  expect(screen.queryByText("Loading marking...")).toBeNull();
});

it("asks again for a neighbour whose fetch ahead failed: the loading frame, then the record", async () => {
  let deliver: (value: unknown) => void = () => {};
  let askedFor12 = 0;
  loadMarking.mockImplementation((id: number) => {
    if (id !== 12) return Promise.resolve(record(id));
    askedFor12 += 1;
    return askedFor12 === 1 ? Promise.reject(new Error("Network Error")) : new Promise((resolve) => { deliver = resolve; });
  });
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  await waitFor(() => expect(askedFor12).toBe(1));

  step("Next marking");
  expect(await screen.findByText("Loading marking...")).toBeTruthy();
  expect(screen.queryByText("Record not found")).toBeNull();
  expect(screen.getByRole("button", { name: "Back to catalog" })).toBeTruthy();
  deliver(record(12));
  expect(await heading(12)).toBeTruthy();
});

it("does not show a cached copy of a Marking the server now says is gone", async () => {
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  await waitFor(() => expect(loadMarking).toHaveBeenCalledWith(12));
  // Marking 12 is in the cache; another editor now removes it.
  loadMarking.mockImplementation((id: number) => Promise.resolve(id === 12 ? null : record(id)));

  step("Next marking");
  expect(await screen.findByText("Record not found")).toBeTruthy();
  expect(screen.queryByRole("heading", { level: 1, name: "TOWN12, Alabama" })).toBeNull();
});

it("keeps the copy loaded earlier when a refresh fails, says so, and offers Retry", async () => {
  open([{ pathname: "/record/11", state: { fromSearch: true } }]);
  await heading(11);
  await waitFor(() => expect(loadMarking).toHaveBeenCalledWith(12));
  loadMarking.mockImplementation((id: number) =>
    id === 12 ? Promise.reject(new Error("Network Error")) : Promise.resolve(record(id)));

  step("Next marking");
  await heading(12);
  expect(await screen.findByText(/Could not refresh this record; showing the copy loaded earlier\./)).toBeTruthy();

  loadMarking.mockImplementation((id: number) => Promise.resolve(record(id)));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByText(/Could not refresh this record/)).toBeNull());
  expect(await heading(12)).toBeTruthy();
});
