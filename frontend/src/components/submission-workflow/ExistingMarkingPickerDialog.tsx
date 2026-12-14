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
import { useDebounce } from "@/hooks/useDebounce";
import { describeMarkingTarget } from "@/lib/moveTargetDisplay";
import { getMarkingsPage, type MarkingRecord } from "@/services/markings";

export interface ExistingMarkingPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  excludeMarkingIds?: number[];
  onPickMarking: (marking: MarkingRecord, mode: "existing" | "edit") => void;
}

export function ExistingMarkingPickerDialog({
  open,
  onOpenChange,
  excludeMarkingIds,
  onPickMarking,
}: ExistingMarkingPickerDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarkingRecord[]>([]);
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

    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      requestSeqRef.current += 1;
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError(null);

    void getMarkingsPage(1, 20, {
      search: trimmed,
      ordering: "primary_region_name,post_office__name,code,id",
    })
      .then((res) => {
        if (requestSeqRef.current !== seq) return;
        setResults(res.results);
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) return;
        setResults([]);
        setError("Could not search Markings.");
      })
      .finally(() => {
        if (requestSeqRef.current !== seq) return;
        setLoading(false);
      });
  }, [open, debouncedQuery]);

  const excludeSet = useMemo(
    () => new Set(excludeMarkingIds ?? []),
    [excludeMarkingIds],
  );

  const visibleMarkings = useMemo(
    () => results.filter((m) => !excludeSet.has(m.id)),
    [results, excludeSet],
  );

  const targets = useMemo(
    () => visibleMarkings.map((marking) => describeMarkingTarget(marking)),
    [visibleMarkings],
  );

  const selectedMarking = useMemo(
    () => visibleMarkings.find((m) => m.id === selectedId) ?? null,
    [visibleMarkings, selectedId],
  );

  const isWaitingForDebounce = query !== debouncedQuery;

  const emptyMessage = !query.trim()
    ? "Enter a town, Region, inscription, or catalog code to search."
    : loading || isWaitingForDebounce
      ? "Searching Markings..."
      : error
        ? error
        : "No Markings match that search.";

  const handleConfirm = () => {
    if (!selectedMarking) return;
    onPickMarking(selectedMarking, mode);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Select Existing Marking</DialogTitle>
          <DialogDescription>
            Search the catalog by town, Region, inscription, shape, color, or
            catalog code.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              How do you want to use this Marking?
            </legend>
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
                  name="existing-marking-mode"
                  value="existing"
                  checked={mode === "existing"}
                  onChange={() => setMode("existing")}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">Link without editing</span>
                  <span className="block text-xs text-muted-foreground">
                    Keep the catalog Marking unchanged and attach it to a Cover.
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
                  name="existing-marking-mode"
                  value="edit"
                  checked={mode === "edit"}
                  onChange={() => setMode("edit")}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">Edit this Marking</span>
                  <span className="block text-xs text-muted-foreground">
                    Submit changes or additional images to this Marking.
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          <EntryTargetPicker
            targets={targets}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId(id)}
            filterLabel="Search Markings"
            filterPlaceholder="Town, Region, inscription, or code"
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
            disabled={!selectedMarking}
            onClick={handleConfirm}
          >
            {mode === "edit" ? "Edit Marking" : "Link Marking"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ExistingMarkingPickerDialog;
