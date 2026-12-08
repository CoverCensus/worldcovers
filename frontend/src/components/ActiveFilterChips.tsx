import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ActiveFilterChip {
  /** Stable id of the filter, e.g. "state". */
  key: string;
  /** The filter's name as its control is labelled, e.g. "Town". */
  label: string;
  /** What it is set to, e.g. "Benton". Empty for an on/off filter. */
  value: string;
  onRemove: () => void;
}

interface ActiveFilterChipsProps {
  chips: ActiveFilterChip[];
  onClearAll: () => void;
  /** Called after the last chip is removed, so the caller can put focus somewhere that still exists. */
  onEmptied: () => void;
}

/**
 * The filters now applied to the catalog, each as a button that removes it (Trello T134).
 * A removed chip disappears, so focus moves to the chip that took its place, or is handed back
 * to the caller when none is left; otherwise a keyboard user would be dropped at the top of the page.
 *
 * The move is tied to the removal itself, not to the chips: taking one filter off can put
 * another chip in its place (Shape off turns Diameter into Height and Width), so the list can
 * change without getting shorter. A removal is handled in the commit it causes and then
 * forgotten, so nothing is left waiting to pull focus out of a box someone is typing in later.
 */
export function ActiveFilterChips({ chips, onClearAll, onEmptied }: ActiveFilterChipsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [removedAt, setRemovedAt] = useState<number | null>(null);

  useEffect(() => {
    if (removedAt == null) return;
    setRemovedAt(null);
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-filter-chip]");
    if (!buttons || buttons.length === 0) {
      onEmptied();
      return;
    }
    buttons[Math.min(removedAt, buttons.length - 1)].focus();
  }, [removedAt, onEmptied]);

  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ul ref={listRef} aria-label="Active filters" className="flex flex-wrap items-center gap-2">
        {chips.map((chip, index) => (
          <li key={chip.key}>
            <Button
              variant="outline"
              size="sm"
              data-filter-chip={chip.key}
              aria-label={`Remove filter: ${chip.label}${chip.value ? ` ${chip.value}` : ""}`}
              className="h-auto min-h-8 max-w-full rounded-full px-3 py-1 text-left font-normal whitespace-normal"
              onClick={() => {
                setRemovedAt(index);
                chip.onRemove();
              }}
            >
              <span className="min-w-0 break-words">
                {chip.value ? `${chip.label}: ${chip.value}` : chip.label}
              </span>
              <X className="ml-1 h-4 w-4 shrink-0" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      {/* Beside the list, not in it: the list is the filters, and this is not one of them. */}
      <Button
        variant="ghost"
        size="sm"
        className="h-auto min-h-8 px-2 py-1 font-normal text-muted-foreground hover:text-foreground"
        onClick={() => {
          setRemovedAt(0);
          onClearAll();
        }}
      >
        Clear all
      </Button>
    </div>
  );
}
