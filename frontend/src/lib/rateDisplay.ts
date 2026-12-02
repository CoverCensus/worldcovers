import { getActiveSiteInfo, resolveSiteBrand, type RateUnit } from "@/services/site";

function activeRateUnit(rateUnit?: RateUnit | null): RateUnit {
  return rateUnit ?? resolveSiteBrand(getActiveSiteInfo()).rateUnit;
}

/** A stored rate amount without trailing zeros ("3.00" -> "3", "12.50" -> "12.5").
 * Strips zeros only; never rounds, since fractional rates are real (0.5, 12-1/2, 18.75). */
export function formatRateNumber(value: string | number | null | undefined): string {
  if (value == null || String(value).trim() === "") return "";
  const amount = Number(String(value).trim());
  if (!Number.isFinite(amount)) return "";
  return String(amount);
}

/** Format a stored rate amount with the active site's configured RateUnit primitive. */
export function formatRateValue(
  value: string | number | null | undefined,
  rateUnit?: RateUnit | null,
): string {
  const amount = formatRateNumber(value);
  if (!amount) return "";
  const unit = activeRateUnit(rateUnit);
  const sep = unit.space ? " " : "";
  return unit.position === "prefix"
    ? `${unit.symbol}${sep}${amount}`
    : `${amount}${sep}${unit.symbol}`;
}

export function rateValueLabel(rateUnit?: RateUnit | null): string {
  const unit = activeRateUnit(rateUnit);
  return `Rate Value (${unit.name})`;
}

export function rateValueValidationError(rateUnit?: RateUnit | null): string {
  const unit = activeRateUnit(rateUnit);
  return `Rate Value must be ${unit.name}, like 3 or 3.5`;
}
