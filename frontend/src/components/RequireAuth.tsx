import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuthState } from "@/hooks/useAuth";
import { syncCurrentUser, type AuthUser } from "@/lib/auth";
import { isEditorUser } from "@/lib/editorRole";
import { Button } from "@/components/ui/button";

type RequiredRole = "editor" | "administrator" | undefined;

/** The gate a page passed: who was signed in, for which role, on which page. */
interface PassedGate {
  userId: number;
  role: RequiredRole;
  pathname: string;
}

function hasRole(user: AuthUser, role: RequiredRole): boolean {
  if (role === "editor") return isEditorUser(user);
  if (role === "administrator") return user.is_superuser === true;
  return true;
}

const retrySessionCheck = () => syncCurrentUser().catch(() => {});

/**
 * Shown at the top of a page that stays on screen while the session cannot be
 * checked. It sits in the normal flow of the page, above the site header, so
 * it never covers the header's controls or an open dialog. It never takes
 * focus, so typing in a form is not interrupted. When it goes away while focus
 * is inside it (Retry worked), focus returns to where it was.
 */
function SessionCheckBanner({ unavailable }: { unavailable: boolean }) {
  const [retrying, setRetrying] = useState(false);
  /** Failed Retry presses; re-inserts the message so the same failure is announced again. */
  const [failedRetries, setFailedRetries] = useState(0);
  const bannerRef = useRef<HTMLDivElement>(null);
  const focusBeforeBannerRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const banner = bannerRef.current;
    return () => {
      const previous = focusBeforeBannerRef.current;
      if (banner?.contains(document.activeElement) && previous?.isConnected) previous.focus();
    };
  }, []);

  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    // The banner is gone by now when the check worked; these only matter when it failed.
    void retrySessionCheck().finally(() => {
      setRetrying(false);
      setFailedRetries((count) => count + 1);
    });
  };

  return (
    <div
      ref={bannerRef}
      role={unavailable ? "alert" : "status"}
      onFocus={(event) => {
        const from = event.relatedTarget;
        if (from instanceof HTMLElement && !event.currentTarget.contains(from)) {
          focusBeforeBannerRef.current = from;
        }
      }}
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-amber-500/60 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      {unavailable ? (
        <>
          <p key={failedRetries}>
            <strong>Your session could not be checked.</strong>{" "}
            What you have entered is still here. Check your connection, then choose Retry before you save.
          </p>
          {/* aria-disabled, not disabled: a disabled button can drop keyboard focus. */}
          <Button variant="outline" size="sm" aria-disabled={retrying} onClick={retry}>
            {retrying ? "Checking..." : "Retry"}
          </Button>
        </>
      ) : (
        <p>Checking your session...</p>
      )}
    </div>
  );
}

/**
 * Client-side gate for signed-in pages. The server enforces the real
 * permission on every request; this only decides what to render.
 *
 * A page that has already passed the gate stays mounted while the session is
 * being re-checked or cannot be reached (offline, timeout, server error), so a
 * half-filled form is not emptied by a network blip. A confirmed sign-out or a
 * confirmed lost role still redirects at once, and a page that has not passed
 * the gate in this visit is never rendered.
 *
 * When another tab signals an account change the remembered user is dropped
 * (user null) and a check starts. The page is kept only while that check is in
 * flight: if it cannot reach the server either, the pass is spent and the page
 * goes, because nobody can say any more whose session this is.
 */
export function RequireAuth({ children, role }: {
  children: ReactNode;
  role?: "editor" | "administrator";
}) {
  const { user, status, error } = useAuthState();
  const location = useLocation();
  const { pathname } = location;
  const [passed, setPassed] = useState<PassedGate | null>(null);

  const allowedUserId = status === "authenticated" && user && hasRole(user, role) ? user.id : null;

  // Only the same page, the same role requirement and the same person: a pass
  // is never carried to another page or to a stricter gate. With no remembered
  // user (an account change signalled elsewhere) it lasts for the in-flight
  // check only, never for a check that failed.
  const keptUserId =
    allowedUserId === null && (status === "checking" || status === "unavailable") &&
    passed && passed.role === role && passed.pathname === pathname &&
    (user === null ? status === "checking" : user.id === passed.userId)
      ? passed.userId
      : null;

  useEffect(() => {
    if (allowedUserId !== null) {
      setPassed((previous) =>
        previous && previous.userId === allowedUserId && previous.role === role && previous.pathname === pathname
          ? previous
          : { userId: allowedUserId, role, pathname });
    } else if (keptUserId === null) {
      // Refused, redirected or moved to another page: the pass is spent.
      setPassed(null);
    }
  }, [allowedUserId, keptUserId, role, pathname]);

  const shownUserId = allowedUserId ?? keptUserId;
  if (shownUserId !== null) {
    return (
      <>
        {/* Keyed by status so "could not be checked" arrives as a new alert and is announced. */}
        {keptUserId !== null && <SessionCheckBanner key={status} unavailable={status === "unavailable"} />}
        {/* Keyed by person: another account signing in starts the page afresh. */}
        <Fragment key={shownUserId}>{children}</Fragment>
      </>
    );
  }

  if (status === "checking") {
    return <p role="status">Checking your session...</p>;
  }
  if (status === "unavailable") {
    return <div role="alert">
      <p>{error || "Your session could not be checked."}</p>
      <Button onClick={() => void retrySessionCheck()}>Retry</Button>
    </div>;
  }
  if (!user) {
    return <Navigate to="/auth" replace state={{ from: location }} />;
  }
  return <Navigate to="/dashboard" replace />;
}
