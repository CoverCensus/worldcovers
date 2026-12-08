import apiClient from "@/lib/api";
import { getPostOfficeLabel } from "./postOffices";

// Trello T138. The shared client's response interceptor rejects with a plain
// Error that carries `status` (lib/api.ts accountError), not with an AxiosError.

jest.mock("@/lib/api", () => ({ __esModule: true, default: { get: jest.fn() } }));

const get = apiClient.get as jest.Mock;
const failure = (status: number) => Object.assign(new Error("The request could not be completed."), { status });

beforeEach(() => jest.clearAllMocks());

it("labels an office with its name and state, falling back to the abbreviation", async () => {
  get.mockResolvedValueOnce({ data: { id: 7, name: " Richmond ", region_name: "Virginia", region_abbrev: "VA" } });
  await expect(getPostOfficeLabel(7)).resolves.toEqual({ name: "Richmond", region: "Virginia" });
  expect(get).toHaveBeenCalledWith("/post-offices/7/");

  get.mockResolvedValueOnce({ data: { id: 8, name: "Athens", region_name: "", region_abbrev: "AL" } });
  await expect(getPostOfficeLabel(8)).resolves.toEqual({ name: "Athens", region: "AL" });
});

it("answers null, not an error, when the office does not exist", async () => {
  get.mockRejectedValueOnce(failure(404));
  await expect(getPostOfficeLabel(999999)).resolves.toBeNull();
});

it("passes any other failure on, so it is not mistaken for a missing office", async () => {
  get.mockRejectedValueOnce(failure(500));
  await expect(getPostOfficeLabel(7)).rejects.toThrow("The request could not be completed.");
});
