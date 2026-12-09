/** @jest-environment jsdom */
// Trello T139: no message the front end writes shows "HTTP", a status number
// or the HTTP library's own words. The server's own sentences still pass
// through as they are. Run from frontend/:
// `npx jest src/lib/plainMessages.test.ts` (expected exit code 0).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from "axios";
import apiClient, { accountError } from "./api";
import { REQUEST_MESSAGES, referenceSentence, requestMessage } from "./requestMessage";

describe("the sentence for a failed request", () => {
  it.each([
    [{ code: "ERR_NETWORK" }, REQUEST_MESSAGES.noConnection],
    [{ code: "ECONNABORTED" }, REQUEST_MESSAGES.tookTooLong],
    [{ code: "ETIMEDOUT" }, REQUEST_MESSAGES.tookTooLong],
    [{ status: 401 }, REQUEST_MESSAGES.signInAgain],
    [{ status: 403 }, REQUEST_MESSAGES.notAllowed],
    [{ status: 404 }, REQUEST_MESSAGES.notFound],
    [{ status: 413 }, REQUEST_MESSAGES.tooLarge],
    [{ status: 429 }, REQUEST_MESSAGES.tooManyTries],
    [{ status: 500 }, REQUEST_MESSAGES.serverProblem],
    [{ status: 503, code: "ERR_BAD_RESPONSE" }, REQUEST_MESSAGES.serverProblem],
    [{ code: "ERR_BAD_RESPONSE" }, REQUEST_MESSAGES.serverProblem],
    [{ status: 400, code: "ERR_BAD_REQUEST" }, REQUEST_MESSAGES.notCompleted],
    [{ code: "ERR_CANCELED" }, REQUEST_MESSAGES.notCompleted],
    [{}, REQUEST_MESSAGES.notCompleted],
  ])("%j", (failure, sentence) => {
    expect(requestMessage(failure)).toBe(sentence);
  });

  it("lets the status of an answer decide before the code", () => {
    expect(requestMessage({ status: 404, code: "ERR_NETWORK" })).toBe(REQUEST_MESSAGES.notFound);
  });

  // GOV.UK error-message guidance: no jargon, no "please", "sorry", "valid" or "invalid".
  it.each(Object.values(REQUEST_MESSAGES))("is plain: %s", (sentence) => {
    expect(sentence).not.toMatch(/HTTP|\d|request|please|sorry|valid|error/i);
    expect(sentence).toMatch(/^[A-Z].*\.$/);
  });
});

describe("the error a failed request is rejected with", () => {
  it("passes a sentence the server wrote through unchanged", () => {
    expect(accountError({ detail: "Your account is waiting for approval." }, 403).message)
      .toBe("Your account is waiting for approval.");
    expect(accountError("Mail is unavailable.", 503).message).toBe("Mail is unavailable.");
    expect(accountError({ state: ["This field is required."] }, 400).message).toBe("This field is required.");
  });

  it("does not take an error page or an empty body for a server sentence", () => {
    expect(accountError("<!doctype html><title>Server Error (500)</title>", 500).message)
      .toBe(REQUEST_MESSAGES.serverProblem);
    expect(accountError("<html><head><title>413 Request Entity Too Large</title></head></html>", 413).message)
      .toBe(REQUEST_MESSAGES.tooLarge);
    expect(accountError("  ", 404).message).toBe(REQUEST_MESSAGES.notFound);
    expect(accountError(undefined, 429).message).toBe(REQUEST_MESSAGES.tooManyTries);
    expect(accountError({}, 400).message).toBe(REQUEST_MESSAGES.notCompleted);
  });

  it("words the support reference as something to quote, and only for a real request id", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(accountError({ detail: "Draft not found." }, 404, id).message)
      .toBe(`Draft not found. If you report this, quote reference ${id}.`);
    expect(accountError(null, 500, id).message)
      .toBe(`${REQUEST_MESSAGES.serverProblem} If you report this, quote reference ${id}.`);
    expect(referenceSentence("not-an-id")).toBe("");
    expect(referenceSentence(undefined)).toBe("");
  });
});

describe("the shared client", () => {
  // What the browser adapter rejects with: axios's own words, which nobody should read.
  const fails = (message: string, code: string, status?: number, data?: unknown): AxiosAdapter => async (config) => {
    const cfg = config as InternalAxiosRequestConfig;
    const response = status ? { data, status, statusText: "", headers: {}, config: cfg } : undefined;
    throw new AxiosError(message, code, cfg, null, response);
  };
  const failedGet = async (adapter: AxiosAdapter) =>
    (await apiClient.get("/markings/", { adapter }).catch((e: unknown) => e)) as Error;

  it("never hands on the library's own message", async () => {
    expect((await failedGet(fails("Network Error", "ERR_NETWORK"))).message).toBe(REQUEST_MESSAGES.noConnection);
    expect((await failedGet(fails("timeout of 10000ms exceeded", "ECONNABORTED"))).message)
      .toBe(REQUEST_MESSAGES.tookTooLong);
    expect((await failedGet(fails("Request failed with status code 500", "ERR_BAD_RESPONSE", 500, ""))).message)
      .toBe(REQUEST_MESSAGES.serverProblem);
    expect((await failedGet(fails("Request failed with status code 404", "ERR_BAD_REQUEST", 404, null))).message)
      .toBe(REQUEST_MESSAGES.notFound);
  });

  it("still hands on what the server said", async () => {
    const err = await failedGet(fails("Request failed with status code 400", "ERR_BAD_REQUEST", 400, { detail: "Choose a state." }));
    expect(err.message).toBe("Choose a state.");
  });
});

// A source scan, so the old wording cannot come back in a new file. It looks
// at code outside tests, with comments taken off, for a message that would
// show a status: "HTTP" followed by a number or by an interpolation (template
// or JSX), a status interpolated in brackets, a status joined to a string
// with +, or the library's phrase "status code". Names such as HTTP_NOT_FOUND
// and comments about HTTP methods do not match.
describe("no source file writes a status into a message", () => {
  const STATUS_IN_MESSAGE = new RegExp([
    "HTTP\\s*(?:\\$?\\{|\\d{3})",
    "\\(\\$\\{[^}]*status[^}]*\\}\\)",
    // JSX text such as ({res.status}); not a call or a parameter list, fn({ status }).
    "(?<![\\w)\\]>(])\\(\\{[\\w.?]*status\\}\\)(?!\\s*=>)",
    "[\"'`]\\s*\\+\\s*[\\w.?]*\\bstatus\\b",
    "\\bstatus\\s*\\+\\s*[\"'`]",
    "status code",
  ].join("|"), "i");
  // Block comments are blanked line for line, so line numbers still match;
  // then a // comment is cut from where it starts. Both must follow the start
  // of a line or a space (or an opening bracket), so "https://" and "image/*"
  // inside a string are left alone.
  const withoutComments = (source: string): string =>
    source
      .replace(/(^|[\s{(])\/\*[\s\S]*?\*\//gm, (block, before: string) => before + block.slice(before.length).replace(/[^\n]/g, ""))
      .replace(/(?:^|[ \t]+)\/\/.*$/gm, "");
  const SRC = join(__dirname, "..");

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "test" || entry.name.startsWith("__") ? [] : sourceFiles(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }

  it("the scan would catch the wording this card removed", () => {
    expect("`The request could not be completed (HTTP ${status}).`").toMatch(STATUS_IN_MESSAGE);
    expect('"The server refused this request (HTTP 403)."').toMatch(STATUS_IN_MESSAGE);
    expect("`Could not read draft image (${res.status}).`").toMatch(STATUS_IN_MESSAGE);
    expect('"Request failed with status code 500"').toMatch(STATUS_IN_MESSAGE);
    expect("<p>Could not load (HTTP {status}).</p>").toMatch(STATUS_IN_MESSAGE);
    expect("<p>Could not load ({res.status}).</p>").toMatch(STATUS_IN_MESSAGE);
    expect('setError("Could not load: " + res.status);').toMatch(STATUS_IN_MESSAGE);
    expect("const HTTP_NOT_FOUND = 404;").not.toMatch(STATUS_IN_MESSAGE);
    expect("if (status === HTTP_GONE) return null;").not.toMatch(STATUS_IN_MESSAGE);
    expect("let message = requestMessage({ status });").not.toMatch(STATUS_IN_MESSAGE);
    expect("}).then(({ data, status, headers }) => {").not.toMatch(STATUS_IN_MESSAGE);
    // A comment is not a message, wherever it sits; an address is not a comment.
    expect(withoutComments("retry(); // the proxy answers with status code 502")).toBe("retry();");
    expect(withoutComments("  // an HTTP 400 and an error")).toBe("");
    expect(withoutComments("a();\n/**\n * A name there is an HTTP 400.\n */\nb();")).toBe("a();\n\n\n\nb();");
    expect(withoutComments("<div>\n{/* shown for a status code\n    of 500 */}\n</div>")).toBe("<div>\n{\n}\n</div>");
    const untouched = 'const site = "https://example.org"; const kinds = "image/*";';
    expect(withoutComments(untouched)).toBe(untouched);
  });

  it("finds none in src", () => {
    const files = sourceFiles(SRC);
    expect(files.length).toBeGreaterThan(100);
    const found = files.flatMap((file) =>
      withoutComments(readFileSync(file, "utf8")).split("\n")
        .map((line, index) => ({ line, where: `${relative(SRC, file)}:${index + 1}` }))
        .filter(({ line }) => STATUS_IN_MESSAGE.test(line))
        .map(({ where, line }) => `${where} ${line.trim()}`));
    expect(found).toEqual([]);
  });
});
