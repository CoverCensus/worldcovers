import apiClient, { ensureCsrfToken } from "@/lib/api";
import {
  BULK_REVIEW_BATCH_SIZE,
  bulkReviewSubmissions,
  listAllMatchingSubmissionIds,
  listSubmissionIds,
  MATCH_SET_MAX_PAGES,
  MATCH_SET_PAGE_SIZE,
} from "./submissions";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  ensureCsrfToken: jest.fn(),
}));

const mockClient = apiClient as unknown as {
  get: jest.Mock;
  post: jest.Mock;
};

const mockCsrf = ensureCsrfToken as jest.Mock;

// Issue #101. The batch runner is what turns a 2,443-row queue into ~98
// requests. What matters is not that it loops, but that it never loses a row:
// every id an editor selected has to come back either succeeded or failed with
// a reason, including when the network drops a whole slice. "1,150 of 2,443"
// with no account of the rest is the outcome to prevent.

beforeEach(() => {
  mockClient.get.mockReset();
  mockClient.post.mockReset();
  mockCsrf.mockReset();
});

function okResponse(ids: number[], failed: { id: number; reason: string }[] = []) {
  return { data: { approved: ids, failed } };
}

describe("bulkReviewSubmissions", () => {
  it("splits into batches of the documented size", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => i + 1);
    mockClient.post.mockImplementation((_url, body) =>
      Promise.resolve(okResponse((body as { ids: number[] }).ids)),
    );

    const result = await bulkReviewSubmissions("approve", ids);

    expect(mockClient.post).toHaveBeenCalledTimes(3); // 25 + 25 + 10
    const sizes = mockClient.post.mock.calls.map(
      (c) => (c[1] as { ids: number[] }).ids.length,
    );
    expect(sizes).toEqual([BULK_REVIEW_BATCH_SIZE, BULK_REVIEW_BATCH_SIZE, 10]);
    expect(result.succeeded).toHaveLength(60);
    expect(result.failed).toHaveLength(0);
  });

  it("keeps going after a batch reports per-row failures", async () => {
    // The server commits each row independently, so a failure inside a batch
    // must not stop the ones after it.
    mockClient.post
      .mockResolvedValueOnce(okResponse([1, 2], [{ id: 3, reason: "not pending" }]))
      .mockResolvedValueOnce(okResponse([4]));

    const result = await bulkReviewSubmissions(
      "approve",
      Array.from({ length: 26 }, (_, i) => i + 1),
    );

    expect(mockClient.post).toHaveBeenCalledTimes(2);
    expect(result.succeeded).toEqual([1, 2, 4]);
    expect(result.failed).toEqual([{ id: 3, reason: "not pending" }]);
  });

  it("reports every id in a slice the network lost", async () => {
    // The case that silently drops rows if unhandled: the request itself
    // fails, so the server never reports on those ids at all.
    mockClient.post
      .mockRejectedValueOnce({ response: { data: { detail: "Gateway timeout" } } })
      .mockResolvedValueOnce(okResponse([26]));

    const result = await bulkReviewSubmissions(
      "approve",
      Array.from({ length: 26 }, (_, i) => i + 1),
    );

    expect(result.failed).toHaveLength(25);
    expect(result.failed.every((f) => f.reason === "Gateway timeout")).toBe(true);
    expect(result.succeeded).toEqual([26]);
    // Nothing vanishes: 25 failed + 1 succeeded accounts for all 26.
    expect(result.failed.length + result.succeeded.length).toBe(26);
  });

  it("reads the response key matching the action", async () => {
    mockClient.post.mockResolvedValue({ data: { rejected: [7], failed: [] } });

    const result = await bulkReviewSubmissions("reject", [7], { reviewNotes: "dup" });

    // Card T132: a bulk reject carries the editor's comment in the body.
    expect(mockClient.post).toHaveBeenCalledWith(
      "/submissions/bulk-reject/",
      expect.objectContaining({ ids: [7], review_notes: "dup" }),
      expect.anything(),
    );
    expect(result.succeeded).toEqual([7]);
  });

  it("asks for the CSRF cookie once before the first slice", async () => {
    mockClient.post.mockImplementation((_url, body) =>
      Promise.resolve(okResponse((body as { ids: number[] }).ids)),
    );

    await bulkReviewSubmissions("approve", Array.from({ length: 60 }, (_, i) => i + 1));

    expect(mockCsrf).toHaveBeenCalledTimes(1);
    expect(mockCsrf.mock.invocationCallOrder[0]).toBeLessThan(
      mockClient.post.mock.invocationCallOrder[0],
    );
  });

  it("reports progress against the full total, not the batch", async () => {
    mockClient.post.mockImplementation((_url, body) =>
      Promise.resolve(okResponse((body as { ids: number[] }).ids)),
    );
    const seen: Array<[number, number]> = [];

    await bulkReviewSubmissions(
      "approve",
      Array.from({ length: 30 }, (_, i) => i + 1),
      { onProgress: (done, total) => seen.push([done, total]) },
    );

    expect(seen).toEqual([
      [25, 30],
      [30, 30],
    ]);
  });

  it("stops early when aborted", async () => {
    const controller = new AbortController();
    mockClient.post.mockImplementation((_url, body) => {
      controller.abort();
      return Promise.resolve(okResponse((body as { ids: number[] }).ids));
    });

    const result = await bulkReviewSubmissions(
      "approve",
      Array.from({ length: 60 }, (_, i) => i + 1),
      { signal: controller.signal },
    );

    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(result.succeeded).toHaveLength(25);
    // The 35 rows never sent are named, not silently dropped.
    expect(result.notSent).toEqual(Array.from({ length: 35 }, (_, i) => i + 26));
    expect(result.interrupted).toEqual([]);
  });

  it("reports a slice cut off by Stop as interrupted, never as failed", async () => {
    // Card T132. Before this, the cut-off slice came back as 25 failures with
    // the reason "canceled", and Retry would have resent rows the server may
    // already have approved.
    const controller = new AbortController();
    mockClient.post
      .mockResolvedValueOnce(okResponse([1, 2]))
      .mockImplementationOnce(() => {
        controller.abort();
        return Promise.reject(new Error("canceled"));
      });
    const ids = Array.from({ length: 60 }, (_, i) => i + 1);

    const result = await bulkReviewSubmissions("approve", ids, { signal: controller.signal });

    expect(mockClient.post).toHaveBeenCalledTimes(2);
    expect(result.failed).toEqual([]);
    expect(result.interrupted).toEqual(ids.slice(25, 50));
    expect(result.notSent).toEqual(ids.slice(50));
  });
});

describe("listSubmissionIds", () => {
  it("sends the queue filters and omits pagination", async () => {
    // The id list is the whole match set. A page param here would make
    // "select all matching" mean "select all on this page" again -- the exact
    // defect #109 fixed.
    mockClient.get.mockResolvedValue({ data: { ids: [1, 2], count: 2 } });

    await listSubmissionIds({
      mode: "editor",
      q: "farm",
      source: "vphc",
      page: 3,
      pageSize: 100,
      ordering: "-created_at",
    });

    const params = mockClient.get.mock.calls[0][1].params;
    expect(params).toEqual({ mode: "editor", q: "farm", source: "vphc" });
    expect(params).not.toHaveProperty("page");
    expect(params).not.toHaveProperty("page_size");
  });

  it("tolerates a malformed payload rather than throwing", async () => {
    mockClient.get.mockResolvedValue({ data: { ids: [1, "x", 3] } });

    const result = await listSubmissionIds();

    expect(result.ids).toEqual([1, 3]);
    expect(result.count).toBe(2);
  });
});

// Card T132 follow-up: the certain way to learn the match set, used when
// /submissions/ids/ disagrees with the list the editor is looking at.
describe("listAllMatchingSubmissionIds", () => {
  const page = (first: number, size: number, count: number, last = false) => ({
    data: {
      count,
      next: last ? null : "http://api/submissions/?page=next",
      results: Array.from({ length: size }, (_, i) => ({ id: first + i })),
    },
  });

  it("pages the list endpoint with the queue filters until every id is in", async () => {
    mockClient.get
      .mockResolvedValueOnce(page(1, 100, 250))
      .mockResolvedValueOnce(page(101, 100, 250))
      .mockResolvedValueOnce(page(201, 50, 250, true));

    const { ids } = await listAllMatchingSubmissionIds({ mode: "editor", state: "VA" });

    expect(ids).toEqual(Array.from({ length: 250 }, (_, i) => i + 1));
    expect(mockClient.get).toHaveBeenCalledTimes(3);
    expect(mockClient.get.mock.calls.map((c) => c[0])).toEqual(Array(3).fill("/submissions/"));
    expect(mockClient.get.mock.calls.map((c) => c[1].params)).toEqual(
      [1, 2, 3].map((n) => ({
        mode: "editor",
        state: "VA",
        page: n,
        page_size: MATCH_SET_PAGE_SIZE,
        ordering: "-created_at,id",
      })),
    );
  });

  it("keeps a row once when the queue shifts and a page repeats it", async () => {
    mockClient.get
      .mockResolvedValueOnce({
        data: { count: 3, next: "http://api/submissions/?page=2", results: [{ id: 1 }, { id: 2 }] },
      })
      .mockResolvedValueOnce({ data: { count: 3, next: null, results: [{ id: 2 }, { id: 3 }] } });

    const { ids } = await listAllMatchingSubmissionIds({ mode: "editor" });

    expect(ids).toEqual([1, 2, 3]);
  });

  it("refuses a match set over the cap after the first page", async () => {
    mockClient.get.mockResolvedValue(page(1, 100, MATCH_SET_MAX_PAGES * MATCH_SET_PAGE_SIZE + 1));

    await expect(listAllMatchingSubmissionIds({ mode: "editor" })).rejects.toThrow(/narrow the filters/i);
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it("gives up instead of paging for ever", async () => {
    // A server whose count is within the cap but which never reaches it.
    mockClient.get.mockImplementation(() =>
      Promise.resolve(page(1, 1, MATCH_SET_MAX_PAGES * MATCH_SET_PAGE_SIZE)),
    );

    await expect(listAllMatchingSubmissionIds({ mode: "editor" })).rejects.toThrow(/narrow the filters/i);
    expect(mockClient.get).toHaveBeenCalledTimes(MATCH_SET_MAX_PAGES);
  });
});
