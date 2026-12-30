/** @jest-environment jsdom */
// T133: one browser tab title per page (WCAG 2.4.2). Run from frontend/:
// `npx jest src/lib/pageTitle.test.tsx` (expected exit code 0).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { PageTitle, RouteTitle } from "@/components/PageTitle";
import {
  NOT_FOUND_TITLE,
  resetDocumentTitleState,
  ROUTE_TITLES,
  setSiteTitle,
  titleForPath,
} from "./pageTitle";

const APMC = { appName: "APMC", appLongName: "American Postal Markings Catalog" };

beforeEach(() => {
  resetDocumentTitleState();
  document.title = "";
});

function GoTo({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      go
    </button>
  );
}

function renderAt(path: string, page: React.ReactNode = null) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouteTitle />
      {page}
    </MemoryRouter>,
  );
}

test("every route in the table resolves, and an unknown address reads as not found", () => {
  expect(titleForPath("/")).toBe("");
  expect(titleForPath("/search")).toBe("Catalog Search");
  // The more specific pattern wins over /record/:id and /record/:id/cover/:coverId.
  expect(titleForPath("/record/12/cover/new")).toBe("Add a cover");
  expect(titleForPath("/record/12/cover/7/edit")).toBe("Edit cover");
  expect(titleForPath("/record/12/cover/7")).toBe("Cover");
  expect(titleForPath("/record/12")).toBe("Marking");
  expect(titleForPath("/submission/27")).toBe("Submission #27");
  expect(titleForPath("/no/such/page")).toBe(NOT_FOUND_TITLE);
  const titles = ROUTE_TITLES.map(([pattern]) => pattern);
  expect(new Set(titles).size).toBe(titles.length);
});

test("every route in App.tsx has a title of its own", () => {
  const app = readFileSync(join(__dirname, "../App.tsx"), "utf8");
  const paths = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]).filter((path) => path !== "*");
  expect(paths.length).toBeGreaterThan(15);
  for (const path of paths) {
    const address = path.replace(/:\w+/g, "1");
    expect([path, titleForPath(address)]).not.toEqual([path, NOT_FOUND_TITLE]);
  }
});

test("a static route puts the page first and the site name last", () => {
  setSiteTitle(APMC);
  renderAt("/search");
  expect(document.title).toBe("Catalog Search - APMC");
});

test("the home page keeps the full site title", () => {
  setSiteTitle(APMC);
  renderAt("/");
  expect(document.title).toBe("APMC - American Postal Markings Catalog");
});

test("the title follows a page change", () => {
  setSiteTitle(APMC);
  renderAt("/search", <GoTo to="/help" />);
  fireEvent.click(screen.getByRole("button", { name: "go" }));
  expect(document.title).toBe("Help - APMC");
});

test("a page names itself once its data has loaded, and hands the title back when it leaves", () => {
  setSiteTitle(APMC);
  const page = (town: string | null, shown = true) => (
    <MemoryRouter initialEntries={["/record/12"]}>
      <RouteTitle />
      {shown && <PageTitle title={town ? `${town} - Marking` : null} />}
    </MemoryRouter>
  );
  const view = render(page(null));
  expect(document.title).toBe("Marking - APMC");

  view.rerender(page("Huntsville, Alabama"));
  expect(document.title).toBe("Huntsville, Alabama - Marking - APMC");

  view.rerender(page("Huntsville, Alabama", false));
  expect(document.title).toBe("Marking - APMC");
});

test("the site name arriving late keeps the page part (GET /site/ in dev)", () => {
  renderAt("/search");
  setSiteTitle({ appName: "WorldCovers", appLongName: "British Postal Markings Catalog" });
  expect(document.title).toBe("Catalog Search - WorldCovers");
});
