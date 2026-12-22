/** @jest-environment jsdom */
// Trello T136: what the server said survives the shared client.
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import apiClient from "./api";

const answers = (status: number, data: unknown): AxiosAdapter => async (config) => {
  const cfg = config as InternalAxiosRequestConfig;
  const response = { data, status, statusText: "", headers: {}, config: cfg };
  throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_REQUEST, cfg, null, response);
};
const failedGet = (status: number, data: unknown) =>
  apiClient.get("/markings/", { adapter: answers(status, data) }).catch((e: unknown) => e);

it("rejects with a plain Error that carries the status and the server's sentence", async () => {
  const err = (await failedGet(404, { detail: "Not found." })) as {
    message: string; status?: number; response?: unknown;
  };
  expect(err.status).toBe(404);
  expect(err.message).toBe("Not found.");
  // No raw answer under `response`: getApiErrorMessage (lib/apiHelpers.ts) would read that body
  // before the message, error pages included.
  expect(err.response).toBeUndefined();
});
