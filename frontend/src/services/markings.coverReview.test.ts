/** Trello T139: what postCoverMarkingReview says when an editor's decision on a Cover fails. */
import { postCoverMarkingReview } from "./markings";
import apiClient from "@/lib/api";
import { REQUEST_MESSAGES } from "@/lib/requestMessage";
import { UNCERTAIN_WRITE_CODE, UNCERTAIN_WRITE_MESSAGE } from "@/lib/uncertainWrite";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: { post: jest.fn() },
  ensureCsrfToken: jest.fn(),
}));

const mockedPost = apiClient.post as jest.Mock;

beforeEach(() => mockedPost.mockReset());

it("marks a decision the server never answered, and does not say to try again", async () => {
  // What the shared client rejects with for a write that timed out or got 502/504.
  mockedPost.mockRejectedValueOnce(Object.assign(new Error(UNCERTAIN_WRITE_MESSAGE), { code: UNCERTAIN_WRITE_CODE }));
  const res = await postCoverMarkingReview(3, "approve");
  expect(res).toEqual({ ok: false, message: UNCERTAIN_WRITE_MESSAGE, uncertain: true });
  expect(JSON.stringify(res)).not.toMatch(/try again/i);
});

it("relays the server's reason, or else the reason the shared client gave", async () => {
  mockedPost.mockRejectedValueOnce(Object.assign(new Error("ignored"), { response: { data: { detail: "Already reviewed." } } }));
  expect(await postCoverMarkingReview(3, "reject", "Wrong town")).toEqual({ ok: false, message: "Already reviewed.", uncertain: false });
  expect(mockedPost).toHaveBeenCalledWith("/cover-markings/3/reject/", { review_notes: "Wrong town" });

  mockedPost.mockRejectedValueOnce(new Error(REQUEST_MESSAGES.noConnection));
  expect(await postCoverMarkingReview(3, "approve")).toEqual({ ok: false, message: REQUEST_MESSAGES.noConnection, uncertain: false });
});
