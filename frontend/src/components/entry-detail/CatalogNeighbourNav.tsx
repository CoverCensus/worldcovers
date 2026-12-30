import { useId } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CatalogNeighbour, CatalogNeighbours } from "@/hooks/useCatalogNeighbours";

/**
 * Previous / Next through the catalog list a marking was opened from
 * (Trello T95). Renders nothing when there is no list context.
 *
 * Trello T135: the page shows it twice, at the top and at the foot, so each takes its own
 * `label`. A side with no neighbour is aria-disabled rather than disabled: the page remounts
 * per record and hands focus back to the control that was pressed, and a disabled button
 * cannot take it. Both buttons are 44 px tall, and each is described by the "Record n of N"
 * text, so a screen reader landing on "Next marking" after a step also hears where it now is.
 */
export function CatalogNeighbourNav({
  neighbours,
  onStep,
  focus = null,
  label = "Catalog neighbours",
}: {
  neighbours: CatalogNeighbours | null;
  onStep: (neighbour: CatalogNeighbour, direction: "previous" | "next") => void;
  /** The control the viewer just used: it takes focus again on the new page
   *  (the record page remounts per id, so focus would otherwise drop to body). */
  focus?: "previous" | "next" | null;
  /** Accessible name of this navigation landmark. */
  label?: string;
}) {
  const positionId = useId();
  if (!neighbours) return null;
  const { previous, next, position } = neighbours;
  const describedBy = position ? positionId : undefined;
  return (
    <nav aria-label={label} className="flex items-center gap-1 text-sm text-muted-foreground">
      <Button
        type="button"
        variant="ghost"
        className="h-11"
        aria-label="Previous marking"
        aria-describedby={describedBy}
        aria-disabled={previous == null}
        autoFocus={focus === "previous"}
        onClick={() => previous && onStep(previous, "previous")}
      >
        <ArrowLeft aria-hidden="true" />
        Previous
      </Button>
      {position && (
        <span id={positionId} className="whitespace-nowrap px-1">
          Record {position.n.toLocaleString()} of {position.total.toLocaleString()}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        className="h-11"
        aria-label="Next marking"
        aria-describedby={describedBy}
        aria-disabled={next == null}
        autoFocus={focus === "next"}
        onClick={() => next && onStep(next, "next")}
      >
        Next
        <ArrowRight aria-hidden="true" />
      </Button>
    </nav>
  );
}
