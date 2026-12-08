/** @jest-environment jsdom */
// Card C6 "Sent" page after an edit of a published Marking.
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SubmissionSent } from "./SubmissionSent";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));

it("after an edit, says the changes were sent and offers the way back to the Marking", () => {
  render(<MemoryRouter><SubmissionSent summary={{
    subject: "marking", change: "edit", what: "Townmark, Richmond, Virginia", regionName: "Virginia",
    pictureCount: 0, withCover: false, submissionId: 3,
    nextHref: "/record/7", nextLabel: "Back to this Marking",
  }} /></MemoryRouter>);
  expect(screen.getByText(/Your changes to the Marking, Townmark, Richmond, Virginia, were sent/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Back to this Marking" }).getAttribute("href")).toBe("/record/7");
  expect(screen.queryByRole("link", { name: /Submit another/ })).toBeNull();
});
