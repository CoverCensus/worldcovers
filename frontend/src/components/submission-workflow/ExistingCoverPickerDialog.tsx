import { useEffect, useMemo, useRef, useState } from "react";

import { EntryTargetPicker } from "@/components/entry-detail/EntryTargetPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useDebounce } from "@/hooks/useDebounce";
import { describeCoverSearchTarget } from "@/lib/moveTargetDisplay";
import { searchCovers, type CoverDetail } from "@/services/covers";

export interface ExistingCoverPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  excludeCoverIds?: number[];
  onPickCover: (cover: CoverDetail, mode: "existing" | "edit") => void;
}

export function ExistingCoverPickerDialog({
  open,
  onOpenChange,
  excludeCoverIds,
  onPickCover,
}: ExistingCoverPickerDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CoverDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mode, setMode] = useState<"existing" | "edit">("existing");

  const debouncedQuery = useDebounce(query, 350);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setError(null);
      setSelectedId(null);
      setMode("existing");
      return;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError(null);

    void searchCovers({ q: debouncedQuery.trim() || undefined, pageSize: 20 })
      .then((res) => {
        if (requestSeqRef.current !== seq) return;
        setResults(res.results);
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) return;
        setResults([]);
        setError("Could not search Covers.");
      })
      .finally(() => {
        if (requestSeqRef.current !== seq) return;
        setLoading(false);
      });
  }, [open, debouncedQuery]);

  const excludeSet = useMemo(
    () => new Set(excludeCoverIds ?? []),
    [excludeCoverIds],
  );

  const visibleCovers = useMemo(
    () => results.filter((c) => !excludeSet.has(c.id)),
    [results, excludeSet],
  );

  const targets = useMemo(
    () => visibleCovers.map((cover) => describeCoverSearchTarget(cover)),
    [visibleCovers],
  );

  const selectedCover = useMemo(
    () => visibleCovers.find((c) => c.id === selectedId) ?? null,
    [visibleCovers, selectedId],
  );

  const isWaitingForDebounce = query !== debouncedQuery;

  const emptyMessage = loading || isWaitingForDebounce
    ? "Searching Covers..."
    : error
      ? error
      : query.trim()
        ? "No Covers match that search."
        : "No Covers available to select.";

  const handleConfirm = () => {
    if (!selectedCover) return;
    onPickCover(selectedCover, mode);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Select Existing Cover</DialogTitle>
          <DialogDescription>
            Search the catalog by code, town, Region, date, or description.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">How do you want to use this Cover?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm ${
                  mode === "existing"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-muted/40"
                }`}
              >
                <input
                  type="radio"
                  name="existing-cover-mode"
                  value="existing"
                  checked={mode === "existing"}
                  onChange={() => setMode("existing")}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">Attach Markings only</span>
                  <span className="block text-xs text-muted-foreground">
                    Keep the Cover unchanged and link Markings in Step 2.
                  </span>
                </span>
              </label>
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-sm ${
                  mode === "edit"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-muted/40"
                }`}
              >
                <input
                  type="radio"
                  name="existing-cover-mode"
                  value="edit"
                  checked={mode === "edit"}
                  onChange={() => setMode("edit")}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">Edit this Cover</span>
                  <span className="block text-xs text-muted-foreground">
                    Submit changes to this Cover&apos;s fields or images.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          <div className="space-y-1">
            <Label className="sr-only">Cover search</Label>
            <EntryTargetPicker
              targets={targets}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId(id)}
              filterLabel="Search Covers"
              filterPlaceholder="Code, town, Region, year, or description"
              emptyMessage={emptyMessage}
              selectionDisabled={loading || isWaitingForDebounce}
              serverSearch={{
                query,
                onQueryChange: (next) => {
                  setQuery(next);
                  setSelectedId(null);
                },
              }}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!selectedCover}
            onClick={handleConfirm}
          >
            {mode === "edit" ? "Edit Cover" : "Add Cover"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ExistingCoverPickerDialog;
