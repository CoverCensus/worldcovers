import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";

import imageNotAvailable from "@/assets/image-not-available.jpg";
import { CatalogRecordFields } from "@/components/CatalogRecordFields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebounce } from "@/hooks/useDebounce";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { buildCatalogSearchRow } from "@/lib/catalogRecordDisplay";
import { getMarkingsPage, type MarkingRecord } from "@/services/markings";
import { resolveSiteBrand } from "@/services/site";

export interface ExistingMarkingPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  excludeMarkingIds?: number[];
  onPickMarkings: (markings: MarkingRecord[]) => void;
}

export function ExistingMarkingPickerDialog({
  open,
  onOpenChange,
  excludeMarkingIds,
  onPickMarkings,
}: ExistingMarkingPickerDialogProps) {
  const siteInfo = useSiteInfo();
  const brand = resolveSiteBrand(siteInfo);
  const searchInputId = useId();

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarkingRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedMarkings, setSelectedMarkings] = useState<MarkingRecord[]>([]);

  const debouncedQuery = useDebounce(query, 350);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setError(null);
      setSelectedMarkings([]);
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

  const rows = useMemo(
    () =>
      visibleMarkings.map((marking) => ({
        marking,
        row: buildCatalogSearchRow(marking, brand.rateUnit),
      })),
    [visibleMarkings, brand.rateUnit],
  );

  const selectedIdSet = useMemo(
    () => new Set(selectedMarkings.map((m) => m.id)),
    [selectedMarkings],
  );

  const toggleMarking = (marking: MarkingRecord) => {
    setSelectedMarkings((prev) =>
      prev.some((m) => m.id === marking.id)
        ? prev.filter((m) => m.id !== marking.id)
        : [...prev, marking],
    );
  };

  const removeSelected = (id: number) => {
    setSelectedMarkings((prev) => prev.filter((m) => m.id !== id));
  };

  const isWaitingForDebounce = query !== debouncedQuery;
  const selectionDisabled = loading || isWaitingForDebounce;

  const emptyMessage = !query.trim()
    ? `Enter a town, ${brand.regionLabel}, inscription, shape, or color to search.`
    : loading || isWaitingForDebounce
      ? "Searching Markings..."
      : error
        ? error
        : "No Markings match that search.";

  const handleConfirm = () => {
    if (selectedMarkings.length === 0) return;
    onPickMarkings(selectedMarkings);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Select Existing Marking</DialogTitle>
          <DialogDescription>
            Search the catalog by town, {brand.regionLabel}, inscription, shape,
            color, or catalog code. Check one or more Markings to link.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 flex flex-col gap-3 py-2">
          <div className="space-y-1">
            <Label htmlFor={searchInputId}>Search Markings</Label>
            <Input
              id={searchInputId}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Town, ${brand.regionLabel}, inscription, shape, or color`}
              autoComplete="off"
            />
          </div>

          {selectedMarkings.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-2">
              <span className="text-xs font-medium text-muted-foreground mr-1">
                Selected ({selectedMarkings.length}):
              </span>
              {selectedMarkings.map((marking) => {
                const label = buildCatalogSearchRow(marking, brand.rateUnit).title;
                return (
                  <Badge
                    key={marking.id}
                    variant="secondary"
                    className="inline-flex items-center gap-1 pr-1 text-xs font-normal"
                  >
                    <span className="max-w-[16rem] truncate">{label}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${label} from selection`}
                      onClick={() => removeSelected(marking.id)}
                      className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </Badge>
                );
              })}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto h-6 px-2 text-xs"
                onClick={() => setSelectedMarkings([])}
              >
                Clear
              </Button>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="min-h-[20rem] flex items-center justify-center rounded border border-border px-4 text-center">
              <p className="text-sm text-muted-foreground">{emptyMessage}</p>
            </div>
          ) : (
            <div
              role="group"
              aria-label="Search Markings results"
              className="min-h-[20rem] max-h-[28rem] space-y-2 overflow-y-auto rounded border border-border p-2"
            >
              {rows.map(({ marking, row }) => {
                const isSelected = selectedIdSet.has(marking.id);
                return (
                  <label
                    key={marking.id}
                    className={`flex w-full cursor-pointer items-start gap-3 rounded-md border p-3 text-left transition-colors ${
                      selectionDisabled ? "opacity-50 pointer-events-none" : ""
                    } ${
                      isSelected
                        ? "border-primary bg-primary/5 ring-2 ring-primary"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <Checkbox
                      checked={isSelected}
                      disabled={selectionDisabled}
                      aria-label={row.title}
                      onCheckedChange={() => toggleMarking(marking)}
                      className="mt-1 shrink-0"
                    />
                    <div className="h-20 w-20 shrink-0 rounded border border-border bg-muted p-1 overflow-hidden flex items-center justify-center">
                      <img
                        src={row.image || imageNotAvailable}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <span className="block font-heading text-base font-semibold text-foreground break-words">
                        {row.title}
                      </span>
                      {row.crossListedNote && (
                        <span className="block text-xs text-muted-foreground italic">
                          {row.crossListedNote}
                        </span>
                      )}
                      <CatalogRecordFields row={row} record={marking} variant="list" />
                    </div>
                  </label>
                );
              })}
            </div>
          )}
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
            disabled={selectedMarkings.length === 0}
            onClick={handleConfirm}
          >
            {selectedMarkings.length <= 1
              ? "Link Marking"
              : `Link ${selectedMarkings.length} Markings`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ExistingMarkingPickerDialog;
