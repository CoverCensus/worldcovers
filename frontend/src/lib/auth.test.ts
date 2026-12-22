/**
 * @jest-environment jsdom
 */
jest.mock("./api", () => ({
  ...jest.requireActual("./api"),
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
  ensureCsrfToken: jest.fn().mockResolvedValue("csrf-token"),
}));

describe("auth storage cache", () => {
  beforeEach(() => {
    jest.resetModules();
    localStorage.clear();
    jest.restoreAllMocks();
  });

  it("keeps a usable in-memory identity when browser storage is denied", async () => {
    const auth = await import("./auth");
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage denied"); });
    jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("Storage denied"); });
    const user = { id: 1, username: "member", email: "member@example.com", is_staff: false };
    expect(() => auth.setStoredUser(user)).not.toThrow();
    expect(auth.getStoredUser()).toEqual(user);
    expect(() => auth.clearStoredUser()).not.toThrow();
    expect(auth.getStoredUser()).toBeNull();
  });

  it("does not treat a forbidden session check as proof of logout", async () => {
    const auth = await import("./auth");
    const user = { id: 1, username: "member", email: "member@example.com", is_staff: false };
    auth.setStoredUser(user);
    (await import("./api")).default.get = jest.fn().mockResolvedValue({ status: 403 });
    await expect(auth.syncCurrentUser()).rejects.toThrow();
    expect(auth.getStoredUser()).toEqual(user);
  });

  it("does not restore a session when a check started before logout", async () => {
    const auth = await import("./auth");
    let resolveFetch: (value: unknown) => void = () => {};
    (await import("./api")).default.get = jest.fn(() => new Promise((resolve) => { resolveFetch = resolve; })) as jest.Mock;
    const request = auth.syncCurrentUser();
    auth.clearStoredUser();
    resolveFetch({ status: 200, data: { user: {
      id: 1, username: "old", email: "old@example.com", is_staff: false,
    } } });
    await request;
    expect(auth.getStoredUser()).toBeNull();
  });

  it("keeps the displayed user when logout fails, then clears it on success", async () => {
    const auth = await import("./auth");
    const user = { id: 1, username: "member", email: "member@example.com", is_staff: false };
    auth.setStoredUser(user);
    const { default: apiClient, ensureCsrfToken } = await import("./api");
    (apiClient.get as jest.Mock).mockResolvedValue({ status: 200, data: { user } });
    (apiClient.post as jest.Mock).mockRejectedValue(new Error("Sign out failed"));
    await expect(auth.signOut()).rejects.toThrow("Sign out failed");
    expect(auth.getStoredUser()).toEqual(user);
    (apiClient.post as jest.Mock).mockResolvedValue({ status: 200 });
    await auth.signOut();
    expect(auth.getStoredUser()).toBeNull();
    expect(ensureCsrfToken).toHaveBeenCalledTimes(2);
    expect(apiClient.post).toHaveBeenLastCalledWith("/logout/");
  });

  it("does not let an older current-user request replace a newer login cache", async () => {
    const oldUser = {
      id: 1,
      username: "olduser",
      email: "old@example.com",
      is_staff: false,
    };
    const newUser = {
      id: 2,
      username: "newuser",
      email: "new@example.com",
      is_staff: false,
    };

    let resolveFetch: (value: unknown) => void = () => {};
    const fetchMock = jest.fn(() => new Promise((resolve) => {
      resolveFetch = resolve;
    }));
    (await import("./api")).default.get = fetchMock as jest.Mock;

    const auth = await import("./auth");
    const staleRequest = auth.fetchCurrentUser();

    auth.setStoredUser(newUser);
    resolveFetch({
      status: 200,
      data: { user: oldUser },
    });

    await expect(staleRequest).resolves.toEqual(oldUser);
    await expect(auth.fetchCurrentUser()).resolves.toEqual(newUser);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("logout response recovery", () => {
  beforeEach(() => { jest.resetModules(); localStorage.clear(); });

  it("accepts a lost logout response only when the server confirms Guest", async () => {
    const auth = await import("./auth");
    const { default: api } = await import("./api");
    auth.setStoredUser({ id: 1, username: "member", email: "member@example.com", is_staff: false });
    (api.post as jest.Mock).mockRejectedValue(new Error("Response lost"));
    (api.get as jest.Mock).mockResolvedValue({ status: 401 });
    await expect(auth.signOut()).resolves.toBeUndefined();
    expect(auth.getAuthState().status).toBe("guest");
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});


describe("login session identity", () => {
  beforeEach(() => { jest.resetModules(); localStorage.clear(); });
  it("requires the server to resolve an email and username collision", async () => {
    const auth = await import("./auth");
    const { default: api } = await import("./api");
    (api.get as jest.Mock).mockResolvedValue({ status: 200, data: {
      user: { id: 2, username: "other", email: "member", is_staff: false },
      matches_login_identifier: false,
    } });
    await expect(auth.fetchCurrentUser(true, "member")).rejects.toThrow("another account");
  });
});

// T142: the page remembered for after sign-in (lib/returnPath) must not pass
// from one person to the next at a shared computer.
describe("remembered return page", () => {
  const alice = { id: 1, username: "alice", email: "alice@example.com", is_staff: false };
  const bob = { id: 2, username: "bob", email: "bob@example.com", is_staff: false };
  const session = (user: typeof alice) => ({ status: 200, data: { user } });

  async function load() {
    const auth = await import("./auth");
    const { default: api } = await import("./api");
    const returnPath = await import("./returnPath");
    return { auth, get: api.get as jest.Mock, post: api.post as jest.Mock, returnPath };
  }

  beforeEach(() => { jest.resetModules(); localStorage.clear(); });

  it("is kept by the sign-in it was remembered for", async () => {
    const { auth, returnPath } = await load();
    returnPath.rememberReturnPath("/contribute");
    auth.setStoredUser(alice);
    expect(returnPath.takeReturnPath()).toBe("/contribute");
  });

  it("is forgotten on sign-out", async () => {
    const { auth, post, returnPath } = await load();
    auth.setStoredUser(alice);
    returnPath.rememberReturnPath("/contribute");
    post.mockResolvedValue({ status: 200 });
    await auth.signOut();
    expect(returnPath.hasReturnPath()).toBe(false);
  });

  it("is forgotten on sign-out even when nobody was shown as signed in", async () => {
    const { auth, returnPath } = await load();
    returnPath.rememberReturnPath("/contribute");
    auth.clearStoredUser();
    expect(returnPath.hasReturnPath()).toBe(false);
  });

  it("is kept when a sign-out fails and the person is still signed in", async () => {
    const { auth, get, post, returnPath } = await load();
    auth.setStoredUser(alice);
    returnPath.rememberReturnPath("/contribute");
    post.mockRejectedValue(new Error("Sign out failed"));
    get.mockResolvedValue(session(alice));
    await expect(auth.signOut()).rejects.toThrow("Sign out failed");
    expect(returnPath.hasReturnPath()).toBe(true);
  });

  it("is forgotten when another person signs in over the first", async () => {
    const { auth, returnPath } = await load();
    auth.setStoredUser(alice);
    returnPath.rememberReturnPath("/contribute");
    auth.setStoredUser(bob);
    expect(returnPath.hasReturnPath()).toBe(false);
  });

  it("is kept when the same person signs in again", async () => {
    const { auth, returnPath } = await load();
    auth.setStoredUser(alice);
    returnPath.rememberReturnPath("/contribute");
    auth.setStoredUser(alice);
    expect(returnPath.hasReturnPath()).toBe(true);
  });

  it("is forgotten when a session check finds another person, or nobody", async () => {
    const { auth, get, returnPath } = await load();
    auth.setStoredUser(alice);
    returnPath.rememberReturnPath("/contribute");
    get.mockResolvedValue(session(bob));
    await auth.syncCurrentUser();
    expect(returnPath.hasReturnPath()).toBe(false);

    returnPath.rememberReturnPath("/contribute");
    get.mockResolvedValue({ status: 401 });
    await auth.syncCurrentUser();
    expect(returnPath.hasReturnPath()).toBe(false);
  });

  it("is kept when a session check finds the same person, a first sign-in, or no answer", async () => {
    const { auth, get, returnPath } = await load();
    returnPath.rememberReturnPath("/contribute");
    get.mockResolvedValue(session(alice));
    await auth.syncCurrentUser();
    await auth.syncCurrentUser();
    get.mockRejectedValue(new Error("Network Error"));
    await expect(auth.syncCurrentUser()).rejects.toThrow("Network Error");
    expect(returnPath.hasReturnPath()).toBe(true);
  });
});
