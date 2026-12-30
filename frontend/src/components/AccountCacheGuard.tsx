import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";

/**
 * Empties the query cache whenever the signed-in person changes: sign-in, sign-out, or another
 * account taking over in another tab (Trello T135).
 *
 * The cache holds what the API returned to whoever was signed in, and some answers differ by
 * person: a Marking carries editor feedback and the comment for the editor only for editors
 * and its contributor. Sign-out is a navigation inside the app, not a page load, so without
 * this the next person at a shared computer could be shown the last one's copy from the cache.
 *
 * `resetQueries` rather than `clear`: every query goes back to empty, and the ones a page on
 * screen is still using are asked for again, now as the new person. Rendered once, inside the
 * QueryClientProvider. Renders nothing.
 */
export function AccountCacheGuard() {
  const client = useQueryClient();
  const userId = useAuth()?.id ?? null;
  const seen = useRef(userId);
  useEffect(() => {
    if (seen.current === userId) return;
    seen.current = userId;
    void client.resetQueries();
  }, [client, userId]);
  return null;
}
