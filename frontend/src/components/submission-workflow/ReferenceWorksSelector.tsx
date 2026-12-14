import { useMemo } from "react";
import { ChevronDown } from "lucide-react";

import { FieldHelp } from "@/components/FieldHelp";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { REFERENCE_WORKS_HELP } from "@/labels/guidelines";
import { compactReferenceWorkLine } from "@/lib/referenceWorkDisplay";
import type { ReferenceDetailInput } from "@/lib/submissionCitations";
import type { ReferenceDetailFieldErrors } from "@/lib/submissionWorkflow";
import {
  formatReferenceWorkLabel,
  type ReferenceWorkRecord,
} from "@/services/referenceWorks";

export interface ReferenceWorksSelectorProps {
  idPrefix: string;
  referenceWorks: ReferenceWorkRecord[];
  loading?: boolean;
  error?: string | null;
  selectedIds: number[];
  detailsById: Record<number, ReferenceDetailInput>;
  detailErrorsById?: Record<number, ReferenceDetailFieldErrors>;
  fieldError?: string;
  disabled?: boolean;
  onChangeSelectedIds: (ids: number[]) => void;
  onChangeDetail: (workId: number, detail: ReferenceDetailInput) => void;
}

export function ReferenceWorksSelector({
  idPrefix,
  referenceWorks,
  loading = false,
  error = null,
  selectedIds,
  detailsById,
  detailErrorsById,
  fieldError,
  disabled = false,
  onChangeSelectedIds,
  onChangeDetail,
}: ReferenceWorksSelectorProps) {
  const workById = useMemo(
    () => new Map(referenceWorks.map((work) => [work.id, work])),
    [referenceWorks],
  );

  const selectedWorks = useMemo(
    () =>
      selectedIds
        .map((id) => workById.get(id))
        .filter((work): work is ReferenceWorkRecord => work != null),
    [selectedIds, workById],
  );

  const toggleWork = (workId: number, checked: boolean) => {
    if (checked) {
      if (!selectedIds.includes(workId)) {
        onChangeSelectedIds([...selectedIds, workId]);
      }
      if (!detailsById[workId]) {
        onChangeDetail(workId, { catalogNumber: "", pageNumber: "", citationUrl: "" });
      }
      return;
    }
    onChangeSelectedIds(selectedIds.filter((id) => id !== workId));
  };

  const updateDetailField = (
    workId: number,
    patch: Partial<ReferenceDetailInput>,
  ) => {
    const current = detailsById[workId];
    onChangeDetail(workId, {
      catalogNumber: current?.catalogNumber ?? "",
      pageNumber: current?.pageNumber ?? "",
      citationUrl: current?.citationUrl ?? "",
      ...patch,
    });
  };

  return (
    <div className="space-y-3" id={`${idPrefix}-reference-works`}>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label>Reference Works</Label>
          <FieldHelp label="Reference Works">{REFERENCE_WORKS_HELP}</FieldHelp>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="w-full justify-between"
              disabled={disabled || loading}
            >
              <span>
                {loading
                  ? "Loading reference works..."
                  : selectedWorks.length > 0
                    ? `${selectedWorks.length} selected`
                    : "Select reference works"}
              </span>
              <ChevronDown className="h-4 w-4 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[var(--radix-dropdown-menu-trigger-width)] max-h-72 overflow-y-auto"
            align="start"
          >
            {error ? (
              <div className="px-2 py-1.5 text-sm text-destructive">{error}</div>
            ) : referenceWorks.length === 0 ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">
                No reference works found.
              </div>
            ) : (
              referenceWorks.map((work) => {
                const checked = selectedIds.includes(work.id);
                return (
                  <DropdownMenuCheckboxItem
                    key={work.id}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(next) => toggleWork(work.id, next === true)}
                  >
                    {formatReferenceWorkLabel(work, `Reference #${work.id}`)}
                  </DropdownMenuCheckboxItem>
                );
              })
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {selectedWorks.length > 0 && (
        <div className="space-y-2">
          {selectedWorks.map((work) => {
            const detail = detailsById[work.id];
            const rowErrors = detailErrorsById?.[work.id];
            const summaryLine = compactReferenceWorkLine(work);
            return (
              <div
                key={work.id}
                className="rounded-md border border-border px-3 py-2 space-y-3"
              >
                <div>
                  <p className="text-sm font-medium truncate">
                    {formatReferenceWorkLabel(work, "Untitled")}
                  </p>
                  {summaryLine && (
                    <p className="text-xs text-muted-foreground truncate">
                      {summaryLine}
                    </p>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${idPrefix}-reference-catalog-number-${work.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      Catalog number
                    </Label>
                    <Input
                      id={`${idPrefix}-reference-catalog-number-${work.id}`}
                      placeholder="e.g. AB35, RU 1"
                      value={detail?.catalogNumber ?? ""}
                      disabled={disabled}
                      className={rowErrors?.catalogNumber ? "border-destructive" : ""}
                      onChange={(e) =>
                        updateDetailField(work.id, { catalogNumber: e.target.value })
                      }
                    />
                    {rowErrors?.catalogNumber && (
                      <p className="text-xs text-destructive">
                        {rowErrors.catalogNumber}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${idPrefix}-reference-page-${work.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      Page number
                    </Label>
                    <Input
                      id={`${idPrefix}-reference-page-${work.id}`}
                      value={detail?.pageNumber ?? ""}
                      disabled={disabled}
                      className={rowErrors?.pageNumber ? "border-destructive" : ""}
                      onChange={(e) =>
                        updateDetailField(work.id, { pageNumber: e.target.value })
                      }
                    />
                    {rowErrors?.pageNumber && (
                      <p className="text-xs text-destructive">
                        {rowErrors.pageNumber}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${idPrefix}-reference-url-${work.id}`}
                      className="text-xs text-muted-foreground"
                    >
                      Citation URL
                    </Label>
                    <Input
                      id={`${idPrefix}-reference-url-${work.id}`}
                      value={detail?.citationUrl ?? ""}
                      disabled={disabled}
                      className={rowErrors?.citationUrl ? "border-destructive" : ""}
                      onChange={(e) =>
                        updateDetailField(work.id, { citationUrl: e.target.value })
                      }
                    />
                    {rowErrors?.citationUrl && (
                      <p className="text-xs text-destructive">
                        {rowErrors.citationUrl}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {fieldError && <p className="text-sm text-destructive">{fieldError}</p>}
    </div>
  );
}

export default ReferenceWorksSelector;
