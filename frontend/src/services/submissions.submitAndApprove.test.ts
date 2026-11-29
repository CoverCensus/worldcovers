/**
 * approveSubmittedEntry -- the second half of the editor-only "Submit &
 * Approve" button on the Marking and Cover forms.
 *
 * Run from frontend/: npx jest src/services/submissions.submitAndApprove.test.ts
 * Expected exit code 0.
 */
import { approveSubmittedEntry } from "./submissions";
import apiClient from "@/lib/api";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: { post: jest.fn() },
  ensureCsrfToken: jest.fn(),
}));

const mockedPost = apiClient.post as jest.Mock;

beforeEach(() => mockedPost.mockReset());

it("approves without a catalog code so the server keeps or mints one", async () => {
  mockedPost.mockResolvedValueOnce({ data: { marking_id: 12 } });

  const outcome = await approveSubmittedEntry(5);

  expect(mockedPost).toHaveBeenCalledTimes(1);
  expect(mockedPost).toHaveBeenCalledWith("/submissions/5/approve/", {});
  expect(outcome).toMatchObject({ status: "approved", result: { markingId: 12 } });
});

// DECISIONS.md "Submit A Marking And Its Cover Together, Approve Each".
it("leaves the Cover submission a Marking approval creates for its own review", async () => {
  mockedPost.mockResolvedValueOnce({ data: { marking_id: 12, pending_cover_submission_id: 6 } });

  const outcome = await approveSubmittedEntry(5);

  expect(mockedPost).toHaveBeenCalledTimes(1);
  expect(outcome).toMatchObject({
    status: "approved",
    result: { markingId: 12, pendingCoverSubmissionId: 6 },
  });
});

it("reports a refused approval instead of throwing", async () => {
  mockedPost.mockRejectedValueOnce(new Error("You do not have permission to review this submission."));

  const outcome = await approveSubmittedEntry(5);

  expect(outcome).toEqual({
    status: "not_approved",
    error: "You do not have permission to review this submission.",
  });
});
