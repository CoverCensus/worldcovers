// Plain sentences for a request that failed (Trello T139).
//
// When the server sends no sentence of its own, the person used to read the
// HTTP library's words ("Network Error", "timeout of 10000ms exceeded") or a
// status number. These sentences replace that text. Each says what happened
// and what to do, in the style of the GOV.UK error-message guidance: no
// jargon, no "please" or "sorry", sentence case, short.
// https://design-system.service.gov.uk/components/error-message/
//
// The sentence is chosen by axios's `error.code` and the response status,
// never by reading `error.message`: axios calls that text only "a quick
// summary" and it changes between versions.
// https://axios.rest/pages/advanced/error-handling

/** What is known about a failed request. Both are absent for a failure of an unknown kind. */
export interface RequestFailure {
  /** axios's `error.code`, such as ERR_NETWORK. */
  code?: string;
  /** The status of the answer; absent when no answer came back. */
  status?: number;
}

export const REQUEST_MESSAGES = {
  noConnection: "Could not reach the server. Check your internet connection, then try again.",
  tookTooLong: "The server took too long to answer. Try again.",
  signInAgain: "You are not signed in, or your sign-in has ended. Sign in again.",
  notAllowed: "This account is not allowed to do that. If this keeps happening, sign out and sign in again.",
  notFound: "That could not be found. It may have been moved or removed. Go back and look for it again.",
  tooLarge: "That is too large to send. Use a smaller picture or file, then try again.",
  tooManyTries: "Too many tries in a short time. Wait a moment, then try again.",
  serverProblem: "There is a problem on the server. Try again in a few minutes.",
  notCompleted: "That could not be completed. Try again.",
} as const;

const SERVER_ERROR_MIN = 500;

const BY_STATUS = new Map<number, string>([
  [401, REQUEST_MESSAGES.signInAgain],
  [403, REQUEST_MESSAGES.notAllowed],
  [404, REQUEST_MESSAGES.notFound],
  [413, REQUEST_MESSAGES.tooLarge],
  [429, REQUEST_MESSAGES.tooManyTries],
]);

// Used only when no answer came back. axios gives ECONNABORTED to its own
// timeout and to a request the browser stopped (the page was left); the second
// is not read by anyone, so both get the timeout sentence.
const BY_CODE = new Map<string, string>([
  ["ERR_NETWORK", REQUEST_MESSAGES.noConnection],
  ["ECONNABORTED", REQUEST_MESSAGES.tookTooLong],
  ["ETIMEDOUT", REQUEST_MESSAGES.tookTooLong],
  ["ERR_BAD_RESPONSE", REQUEST_MESSAGES.serverProblem],
]);

/** The sentence to show for a failed request the server wrote no sentence for. */
export function requestMessage({ code, status }: RequestFailure = {}): string {
  if (status) {
    if (status >= SERVER_ERROR_MIN) return REQUEST_MESSAGES.serverProblem;
    return BY_STATUS.get(status) ?? REQUEST_MESSAGES.notCompleted;
  }
  return (code && BY_CODE.get(code)) || REQUEST_MESSAGES.notCompleted;
}

/** The server's request ids are 32 lowercase hex characters; anything else is not quoted. */
const REQUEST_ID = /^[a-f0-9]{32}$/;

/**
 * The support reference that follows some errors, as a sentence with a leading
 * space, or "" when the answer carried no usable id. It is the `x-request-id`
 * of the failed request, which the site's owner can look up in the server log.
 */
export function referenceSentence(requestId: unknown): string {
  return typeof requestId === "string" && REQUEST_ID.test(requestId)
    ? ` If you report this, quote reference ${requestId}.`
    : "";
}
