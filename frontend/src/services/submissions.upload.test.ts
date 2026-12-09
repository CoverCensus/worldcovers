import apiClient from "@/lib/api";
import { createSubmission } from "./submissions";

jest.mock("@/lib/api", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  ensureCsrfToken: jest.fn(),
}));

const post = (apiClient as unknown as { post: jest.Mock }).post;

beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue({ data: { id: 5 } });
});

// Trello T137: a send that carries pictures reports how far it has got.
describe("createSubmission upload progress", () => {
  it("reports a whole percentage for a send that carries pictures", async () => {
    const seen: number[] = [];
    await createSubmission(new FormData(), { onUploadProgress: (percent) => seen.push(percent) });
    const config = post.mock.calls[0][2] as { timeout: number; onUploadProgress: (e: object) => void };
    expect(config.timeout).toBe(300000);

    config.onUploadProgress({ loaded: 50, total: 200 });
    config.onUploadProgress({ loaded: 200, total: 200 });
    // No total: the browser cannot say how far along it is, so nothing is claimed.
    config.onUploadProgress({ loaded: 10 });
    expect(seen).toEqual([25, 100]);
  });

  it("keeps the upload timeout and adds no callback when nobody is listening", async () => {
    await createSubmission(new FormData());
    expect(post.mock.calls[0][2]).toEqual({ timeout: 300000 });
  });

  it("reports nothing for a send without pictures", async () => {
    const onUploadProgress = jest.fn();
    await createSubmission({ save_as_draft: true }, { onUploadProgress });
    expect(post.mock.calls[0][2]).toBeUndefined();
  });
});
