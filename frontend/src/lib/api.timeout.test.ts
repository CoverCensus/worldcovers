/** @jest-environment jsdom */
// Writes wait longer than reads, and a write the server never answered (the
// timer ran out, or the proxy said 502 or 504) is marked rather than worded as
// "try again": the server may have saved it.
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import apiClient, { READ_TIMEOUT_MS, WRITE_TIMEOUT_MS } from "./api";
import { REQUEST_MESSAGES } from "./requestMessage";
import { isUncertainWrite, UNCERTAIN_WRITE_MESSAGE } from "./uncertainWrite";

// Answers at once and hands back the config the request went out with.
const echo: AxiosAdapter = async (config) => ({ data: {}, status: 200, statusText: "OK", headers: {}, config });
// What the browser adapter rejects with when the timeout passes.
const timesOut: AxiosAdapter = async (config) => {
  throw new AxiosError(`timeout of ${config.timeout}ms exceeded`, AxiosError.ECONNABORTED, config as InternalAxiosRequestConfig);
};

it("gives a read the short timeout and every kind of write the long one", async () => {
  expect(WRITE_TIMEOUT_MS).toBeGreaterThan(READ_TIMEOUT_MS);
  expect((await apiClient.get("/markings/", { adapter: echo })).config.timeout).toBe(READ_TIMEOUT_MS);
  expect((await apiClient.post("/submissions/", {}, { adapter: echo })).config.timeout).toBe(WRITE_TIMEOUT_MS);
  expect((await apiClient.patch("/images/1/", {}, { adapter: echo })).config.timeout).toBe(WRITE_TIMEOUT_MS);
  expect((await apiClient.delete("/submissions/1/", { adapter: echo })).config.timeout).toBe(WRITE_TIMEOUT_MS);
});

it("keeps a timeout the caller chose, as picture uploads do", async () => {
  const res = await apiClient.post("/submissions/", {}, { adapter: echo, timeout: 300000 });
  expect(res.config.timeout).toBe(300000);
});

it("marks a write that timed out and does not say to try again", async () => {
  const err = await apiClient.post("/submissions/", {}, { adapter: timesOut }).catch((e: unknown) => e);
  expect(isUncertainWrite(err)).toBe(true);
  expect((err as Error).message).toBe(UNCERTAIN_WRITE_MESSAGE);
  expect((err as Error).message).not.toMatch(/try again/i);
});

it("treats a 502 or 504 answer to a write the same way, and a 500 or 400 as a plain failure", async () => {
  // What the browser adapter rejects with for an error status.
  const answers = (status: number): AxiosAdapter => async (config) => {
    const cfg = config as InternalAxiosRequestConfig;
    const response = { data: "<html>Bad Gateway</html>", status, statusText: "", headers: {}, config: cfg };
    throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_RESPONSE, cfg, null, response);
  };
  const post = (status: number) => apiClient.post("/submissions/", {}, { adapter: answers(status) }).catch((e: unknown) => e);
  expect(isUncertainWrite(await post(502))).toBe(true);
  expect(isUncertainWrite(await post(504))).toBe(true);
  expect(isUncertainWrite(await post(500))).toBe(false);
  expect(isUncertainWrite(await post(400))).toBe(false);
  // A read is safe to repeat, so its 502 stays a plain failure.
  expect(isUncertainWrite(await apiClient.get("/markings/", { adapter: answers(502) }).catch((e: unknown) => e))).toBe(false);
});

it("leaves a read that timed out, and a write that failed another way, as they were", async () => {
  const read = await apiClient.get("/markings/", { adapter: timesOut }).catch((e: unknown) => e);
  expect(isUncertainWrite(read)).toBe(false);
  // Worded plainly, not in the library's words (Trello T139); a read is safe to ask for again.
  expect((read as Error).message).toBe(REQUEST_MESSAGES.tookTooLong);

  const aborted: AxiosAdapter = async (config) => {
    throw new AxiosError("Request aborted", AxiosError.ECONNABORTED, config as InternalAxiosRequestConfig);
  };
  const write = await apiClient.post("/submissions/", {}, { adapter: aborted }).catch((e: unknown) => e);
  expect(isUncertainWrite(write)).toBe(false);
});
