/** @jest-environment jsdom */
// T144: the status badge keeps its words at 4.5:1 against their background (WCAG 1.4.3), and the
// two review screens use it instead of colouring their own. jsdom draws no colour, so the ratios
// are worked out from the palette classes the badge names and the values Tailwind ships for them.
// Run from frontend/: `npx jest src/lib/statusBadge.test.tsx` (expected exit code 0).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { getStatusBadge, statusColorClass, type SubmissionStatusKey } from "./statusBadge";

const AA_TEXT = 4.5;
const STATUSES: SubmissionStatusKey[] = ["draft", "approved", "rejected", "needs_revision", "pending"];
// Tailwind 4 defines its palette here, as oklch(); index.css does not override these colours.
const palette = readFileSync(join(__dirname, "../../node_modules/tailwindcss/theme.css"), "utf8");

/** WCAG 2 relative luminance of a Tailwind palette colour such as "amber-900". */
function luminance(name: string): number {
  if (name === "white") return 1;
  const match = palette.match(new RegExp(`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`));
  if (!match) throw new Error(`no Tailwind colour ${name}`);
  const lightness = Number(match[1]) / 100;
  const hue = (Number(match[3]) * Math.PI) / 180;
  const a = Number(match[2]) * Math.cos(hue);
  const b = Number(match[2]) * Math.sin(hue);
  // OKLab to linear sRGB, with the matrices from https://bottosson.github.io/posts/oklab/ (the
  // in-gamut colours here come out the same as lightningcss, the converter Tailwind uses).
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  // green-700 and red-600 sit just outside sRGB; an sRGB screen clips them, so the test does too.
  const clip = (channel: number) => Math.min(1, Math.max(0, channel));
  return (
    0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}

function contrast(text: string, background: string): number {
  const [hi, lo] = [luminance(text), luminance(background)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The colour a class list sets through `prefix`, e.g. "dark:hover:bg-" gives "amber-900". */
function colour(classes: string[], prefix: string): string | undefined {
  return classes.find((name) => name.startsWith(prefix))?.slice(prefix.length);
}

/** The text, resting fill and fill under the pointer of a status, in the light or the dark theme. */
function badgeColours(status: SubmissionStatusKey, mode: string, clickable: boolean) {
  const classes = statusColorClass(status, { clickable }).split(/\s+/);
  // A status with no dark: classes keeps its light colours in the dark theme.
  const text = colour(classes, `${mode}text-`) ?? colour(classes, "text-");
  const rest = colour(classes, `${mode}bg-`) ?? colour(classes, "bg-");
  const hover = colour(classes, `${mode}hover:bg-`) ?? colour(classes, "hover:bg-");
  if (!text || !rest || !hover) throw new Error(`${status}: the badge must name its text, fill and hover fill`);
  return { text, rest, hover };
}

describe.each(["", "dark:"])('status badge text contrast (variant "%s")', (mode) => {
  it.each(STATUSES)("%s: at rest and under the pointer", (status) => {
    const { text, rest, hover } = badgeColours(status, mode, true);
    expect(contrast(text, rest)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(text, hover)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(STATUSES)("%s: a badge that cannot be clicked keeps its fill under the pointer", (status) => {
    // It must still name a hover fill, or the Badge primitive's own (burgundy) hover shows.
    const { rest, hover } = badgeColours(status, mode, false);
    expect(hover).toBe(rest);
  });
});

it("measures contrast the way WCAG does (white on orange-500, the old Needs Revision badge, fails)", () => {
  expect(contrast("white", "orange-500")).toBeLessThan(AA_TEXT);
});

it("names the status in words, and reads an unknown status as pending", () => {
  render(<>{getStatusBadge("needs_revision")}{getStatusBadge("something-new")}</>);
  expect(screen.getByText("Needs Revision").className).toContain("text-amber-900");
  expect(screen.getByText("Pending").className).toContain("text-blue-900");
});

it("changes fill under the pointer only when it is given something to do", () => {
  render(<>{getStatusBadge("pending")}{getStatusBadge("draft", { onClick: () => undefined })}</>);
  expect(screen.getByText("Pending").className).toContain("hover:bg-blue-100");
  expect(screen.getByText("Draft").className).toContain("hover:bg-slate-200");
});

it.each(["SubmissionDetail.tsx", "CoverSubmissionDetail.tsx"])("%s shows the status with the shared badge", (file) => {
  const source = readFileSync(join(__dirname, "../pages", file), "utf8");
  expect(source).toContain("getStatusBadge(submission.status)");
  expect(source).not.toMatch(/statusBadgeClassName|bg-orange-500/);
});
