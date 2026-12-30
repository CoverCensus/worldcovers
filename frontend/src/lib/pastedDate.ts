/**
 * Reads a full date out of pasted text, for the Month / Day / Year boxes.
 *
 * A pasted "3/14/1852" used to land in one box with its separators stripped
 * ("3141" in Year). Only a complete day-month-year date is recognised; anything
 * else returns null and the paste goes ahead as the browser would do it.
 */
export interface PastedDate {
  year: string;
  /** "1" to "12", the values the Month list uses. */
  month: string;
  day: string;
  /**
   * True for an all-number date whose two leading numbers could each be the
   * month ("3/4/1852"). It is read month first, as it is written in the US.
   */
  ambiguous: boolean;
}

const MONTH_PREFIXES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const ISO_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const NUMERIC_RE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;
const DAY_NAME_YEAR_RE = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/;
const NAME_DAY_YEAR_RE = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/;

function monthFromName(name: string): number | null {
  // "mar", "march", and the common "sept"; nothing shorter than three letters.
  const index = MONTH_PREFIXES.findIndex(
    (prefix, i) => name === prefix || name === MONTH_NAMES[i] || (prefix === "sep" && name === "sept"),
  );
  return index === -1 ? null : index + 1;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function build(year: number, month: number | null, day: number, ambiguous = false): PastedDate | null {
  if (month == null || month < 1 || month > 12) return null;
  if (year < 1000 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year: String(year), month: String(month), day: String(day), ambiguous };
}

export function parsePastedDate(text: string): PastedDate | null {
  const s = String(text ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!s) return null;

  const iso = s.match(ISO_RE);
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const numeric = s.match(NUMERIC_RE);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = Number(numeric[3]);
    // A first number over 12 can only be the day.
    if (first > 12) return build(year, second, first);
    return build(year, first, second, second <= 12 && first !== second);
  }

  const dayFirst = s.match(DAY_NAME_YEAR_RE);
  if (dayFirst) return build(Number(dayFirst[3]), monthFromName(dayFirst[2]), Number(dayFirst[1]));

  const nameFirst = s.match(NAME_DAY_YEAR_RE);
  if (nameFirst) return build(Number(nameFirst[3]), monthFromName(nameFirst[1]), Number(nameFirst[2]));

  return null;
}
