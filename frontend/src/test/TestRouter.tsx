import { createContext, useContext, useState, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider, type Location } from "react-router-dom";

// jsdom has no Fetch API. The data router builds a Request for every
// navigation; with no loaders or actions it is never sent, so a plain holder of
// the values the router reads back is enough.
if (typeof globalThis.Request === "undefined") {
  class NavigationRequest {
    readonly url: string;
    readonly method: string;
    readonly headers: Headers;
    readonly signal: AbortSignal;

    constructor(url: string, init: RequestInit = {}) {
      this.url = url;
      this.method = init.method ?? "GET";
      this.headers = new Headers(init.headers);
      this.signal = init.signal ?? new AbortController().signal;
    }
  }
  Object.assign(globalThis, { Request: NavigationRequest });
}

const ChildrenContext = createContext<ReactNode>(null);
const Children = () => <>{useContext(ChildrenContext)}</>;

/**
 * Drop-in for <MemoryRouter> in tests of pages that use data-router hooks
 * (useBlocker). It mounts the children under one splat route, the same shape
 * App.tsx uses, so a <Routes> tree inside keeps working.
 */
export function TestRouter({
  initialEntries,
  children,
}: {
  /** Paths, or `{ pathname, state }` to arrive with navigation state. */
  initialEntries?: Array<string | Partial<Location>>;
  children: ReactNode;
}) {
  const [router] = useState(() =>
    createMemoryRouter([{ path: "*", element: <Children /> }], { initialEntries }),
  );
  return (
    <ChildrenContext.Provider value={children}>
      <RouterProvider router={router} />
    </ChildrenContext.Provider>
  );
}
