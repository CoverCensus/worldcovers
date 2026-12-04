/** @jest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { EntryCitationsCard, type EntryCitationItem } from "./EntryCitationsCard";

const BASE_WORK = {
  code: "PMOS2",
  title: "Postal Markings of Scotland to 1840",
  authorship: "Auckland, Bruce",
  publisher: "Scottish Postal History Society",
  publicationYear: 1995,
  edition: "2",
  volume: "",
  isbn: "",
  url: "",
};

it("strips redundant p. prefix when displaying Page alongside Catalog Number", () => {
  const citations: EntryCitationItem[] = [
    { id: 1, catalogNumber: "AB35", citationDetail: "p. 3", referenceWork: BASE_WORK },
  ];
  render(<EntryCitationsCard citations={citations} emptyMessage="None" />);

  expect(screen.getByText("Catalog Number").nextElementSibling?.textContent).toBe("AB35");
  expect(screen.getByText("Page").nextElementSibling?.textContent).toBe("3");
  expect(screen.queryByText("p. 3")).toBeNull();
});

it("splits combined page and URL detail into separate Page and Link rows", () => {
  const citations: EntryCitationItem[] = [
    {
      id: 2,
      catalogNumber: "",
      citationDetail: "p. 42 - https://example.com/p42",
      referenceWork: { ...BASE_WORK, url: "https://example.com/work" },
    },
  ];
  render(<EntryCitationsCard citations={citations} emptyMessage="None" />);

  expect(screen.getByText("Page").nextElementSibling?.textContent).toBe("42");
  const link = screen.getByRole("link", { name: "https://example.com/p42" });
  expect(link.getAttribute("href")).toBe("https://example.com/p42");
});

it("renders URL-only detail as Link with no Page row", () => {
  const citations: EntryCitationItem[] = [
    {
      id: 3,
      catalogNumber: "",
      citationDetail: "https://example.com/entry",
      referenceWork: BASE_WORK,
    },
  ];
  render(<EntryCitationsCard citations={citations} emptyMessage="None" />);

  expect(screen.queryByText("Page")).toBeNull();
  expect(screen.getByRole("link", { name: "https://example.com/entry" })).toBeTruthy();
});
