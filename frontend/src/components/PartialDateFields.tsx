/**
 * Month / day / year input for a partial date (issues.md 107). One copy for the
 * cover form, the marking form's ERD/LRD block and the Dates seen card; the
 * precision is whatever parts are filled in, and validatePartialDate() in
 * lib/partialDate decides whether the combination is one the catalogue keeps.
 *
 * A full date pasted into any of the three boxes fills all three (lib/pastedDate).
 * Pass `groupLabel` or `labelledBy` so the three boxes are announced as one
 * named group: a form with two dates otherwise has six boxes called only
 * Month, Day and Year (WCAG 1.3.1).
 */
import { useState, type ClipboardEvent } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FieldError } from "@/components/FieldError";
import { fieldErrorProps } from "@/lib/fieldErrorProps";
import { MONTH_OPTIONS, type PartialDateInput } from "@/lib/partialDate";
import { parsePastedDate } from "@/lib/pastedDate";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const NONE = "__none__";

export function PartialDateFields({
  idPrefix,
  value,
  onChange,
  disabled = false,
  error,
  showUnknown = false,
  groupLabel,
  labelledBy,
}: {
  idPrefix: string;
  value: PartialDateInput;
  onChange: (next: PartialDateInput) => void;
  disabled?: boolean;
  error?: string;
  /** Offer a "Date unknown" box (submission forms); the Dates seen card has no unknown row. */
  showUnknown?: boolean;
  /** Names the group when no visible label does, e.g. "Earliest recorded date". */
  groupLabel?: string;
  /** The id of the visible label that names the group. */
  labelledBy?: string;
}) {
  const fieldsDisabled = disabled || value.unknown;
  // Month, day and year share one error message, so each points at it.
  const errorProps = fieldErrorProps(idPrefix, error);
  // Set when a pasted all-number date could be read two ways.
  const [pasteNote, setPasteNote] = useState("");
  const emit = (next: PartialDateInput) => {
    setPasteNote("");
    onChange(next);
  };
  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (fieldsDisabled) return;
    const pasted = parsePastedDate(event.clipboardData.getData("text"));
    // Not a full date: the browser pastes into the box as it always did.
    if (!pasted) return;
    event.preventDefault();
    onChange({ ...value, unknown: false, year: pasted.year, month: pasted.month, day: pasted.day });
    setPasteNote(
      pasted.ambiguous
        ? `Read as ${MONTH_NAMES[Number(pasted.month) - 1]} ${pasted.day}, ${pasted.year}, month first. ` +
            "If the day was written first, swap Month and Day."
        : "",
    );
  };
  const grouped = Boolean(groupLabel || labelledBy);
  return (
    <div
      className="space-y-2"
      role={grouped ? "group" : undefined}
      aria-label={labelledBy ? undefined : groupLabel}
      aria-labelledby={labelledBy}
    >
      {showUnknown && (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={value.unknown}
            onCheckedChange={(v) =>
              emit(
                v === true
                  ? { unknown: true, year: "", month: "", day: "" }
                  : { unknown: false, year: "", month: "", day: "" },
              )
            }
            disabled={disabled}
            aria-label="Date unknown"
            aria-describedby={errorProps["aria-describedby"]}
          />
          Date unknown
        </label>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" onPaste={handlePaste}>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-month`} className="text-xs text-muted-foreground">
            Month
          </Label>
          <Select
            value={value.month || NONE}
            onValueChange={(v) => emit({ ...value, unknown: false, month: v === NONE ? "" : v })}
            disabled={fieldsDisabled}
          >
            <SelectTrigger id={`${idPrefix}-month`} className={cn(error && "border-destructive")} {...errorProps}>
              <SelectValue placeholder="Unknown" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Unknown</SelectItem>
              {MONTH_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-day`} className="text-xs text-muted-foreground">
            Day
          </Label>
          <Input
            id={`${idPrefix}-day`}
            type="text"
            inputMode="numeric"
            placeholder="DD"
            value={value.day}
            onChange={(e) =>
              emit({ ...value, unknown: false, day: e.target.value.replace(/\D/g, "").slice(0, 2) })
            }
            disabled={fieldsDisabled}
            className={cn(error && "border-destructive")}
            {...errorProps}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-year`} className="text-xs text-muted-foreground">
            Year
          </Label>
          <Input
            id={`${idPrefix}-year`}
            type="text"
            inputMode="numeric"
            placeholder="YYYY"
            value={value.year}
            onChange={(e) =>
              emit({ ...value, unknown: false, year: e.target.value.replace(/\D/g, "").slice(0, 4) })
            }
            disabled={fieldsDisabled}
            className={cn(error && "border-destructive")}
            {...errorProps}
          />
        </div>
      </div>
      {/* Always on the page, so a screen reader hears the note when it fills. */}
      <p
        aria-live="polite"
        aria-atomic="true"
        data-testid={`${idPrefix}-paste-note`}
        className={pasteNote ? "text-sm text-foreground" : "sr-only"}
      >
        {pasteNote}
      </p>
      <FieldError fieldId={idPrefix} message={error} />
    </div>
  );
}
