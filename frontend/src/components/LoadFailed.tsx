import { useLayoutEffect, useRef, type RefObject } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface LoadFailedProps {
  /** What could not be loaded, in the page's own words: "the catalog", "your submissions". */
  what?: string;
  /** The whole sentence, when the page has a better one than "Could not load ...". */
  message?: string;
  /** Asks for the same thing again. */
  onRetry: () => void;
  /** True while the retry is running: the button says so and cannot be pressed twice. */
  retrying?: boolean;
  /**
   * Where keyboard focus goes when a retry works and this message leaves the
   * page. Left out, focus goes to the element this message sat in, which is
   * where the list now is. Either way it never falls back to the top of the
   * document.
   */
  restoreFocusTo?: RefObject<HTMLElement | null>;
  /** One line with the button beside it, for a card or a list row. */
  compact?: boolean;
  className?: string;
}

/**
 * A list that could not be loaded says so, in the page, where the list would
 * be, and offers to try again (Trello T136). It is never shown as "none":
 * "You haven't submitted anything yet" after a dropped connection tells a
 * volunteer their work is gone.
 */
export function LoadFailed({
  what,
  message,
  onRetry,
  retrying = false,
  restoreFocusTo,
  compact = false,
  className,
}: LoadFailedProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A layout cleanup runs while the button is still in the page, so it can
  // still tell whether it held focus. The named target is read at cleanup on
  // purpose: it is the element in the page at the moment this message leaves.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const container = boxRef.current?.parentElement ?? null;
    const target = restoreFocusTo;
    return () => {
      if (!button || document.activeElement !== button) return;
      const named = target?.current;
      if (named) {
        named.focus();
        return;
      }
      if (!container) return;
      // Not a Tab stop: focusable only so that focus has somewhere to stand.
      if (!container.hasAttribute("tabindex")) container.setAttribute("tabindex", "-1");
      container.focus({ preventScroll: true });
    };
  }, [restoreFocusTo]);

  return (
    <div
      ref={boxRef}
      role="alert"
      className={cn(
        compact
          ? "flex flex-wrap items-center gap-3 text-sm"
          : "flex flex-col items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-4 py-6 text-center",
        className,
      )}
    >
      <p className="flex items-center gap-2 text-sm text-foreground">
        <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        <span>{message ?? `Could not load ${what ?? "this"}. Check your connection, then try again.`}</span>
      </p>
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={retrying}
        aria-busy={retrying || undefined}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {retrying ? "Trying again..." : "Try again"}
      </Button>
    </div>
  );
}
