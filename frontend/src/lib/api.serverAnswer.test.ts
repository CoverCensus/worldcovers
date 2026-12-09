/** @jest-environment jsdom */
// Trello T136: what the server said survives the shared client. Its field
// messages are kept for the form that sent the request, and callers that read
// `err.response` (as on a raw axios error) find the answer there.
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import apiClient from "./api";
import { serverFieldErrorsOf, sortServerFieldErrors } from "./serverFieldErrors";

const answers = (status: number, data: unknown): AxiosAdapter => async (config) => {
  const cfg = config as InternalAxiosRequestConfig;
  const response = { data, status, statusText: "", headers: {}, config: cfg };
  throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_REQUEST, cfg, null, response);
};
const failedGet = (status: number, data: unknown) =>
  apiClient.get("/markings/", { adapter: answers(status, data) }).catch((e: unknown) => e);

it("keeps the server's message for each field, first message only", async () => {
  const err = await failedGet(400, { state: ["This field is required."], town: "Too long.", detail: "Invalid." });
  expect(serverFieldErrorsOf(err)).toEqual({ state: "This field is required.", town: "Too long." });
});

it("sorts field messages into the form's own fields and the rest", async () => {
  const err = await failedGet(400, { type: ["Choose a type."], reference_work_ids: ["Use a list."] });
  const { mapped, unknown } = sortServerFieldErrors(err, { type: "markingType" });
  expect(mapped).toEqual({ markingType: "Choose a type." });
  // The message without the server's own field name, which means nothing on the form.
  expect(unknown).toEqual(["Use a list."]);
});

it("names no field for an answer that is about the whole request", async () => {
  expect(serverFieldErrorsOf(await failedGet(400, { detail: "Draft not found." }))).toEqual({});
  expect(serverFieldErrorsOf(await failedGet(500, "<html>Server Error</html>"))).toEqual({});
  expect(serverFieldErrorsOf(new Error("Network Error"))).toEqual({});
});

it("carries the answer under response, where callers written for axios errors look", async () => {
  const err = (await failedGet(404, { detail: "Not found." })) as {
    message: string; status?: number; response?: { status?: number; data?: { detail?: string } };
  };
  expect(err.status).toBe(404);
  expect(err.response?.status).toBe(404);
  expect(err.response?.data?.detail).toBe("Not found.");
  expect(err.message).toBe("Not found.");
});
