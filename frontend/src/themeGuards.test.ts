// T129, T133, T144: guards on src/index.css, the shared primitives and the screens' colour classes
// that jsdom cannot observe by rendering (it applies neither cascade layers nor colours). Run from frontend/:
// `npx jest src/themeGuards.test.ts` (expected exit code 0).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buttonVariants } from "@/components/ui/button-variants";

const read = (relative: string): string => readFileSync(join(__dirname, relative), "utf8");
const css = read("index.css");

/** The body of the first rule whose selector line is exactly `selector {`. */
function ruleBody(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  return css.slice(start, css.indexOf("\n  }", start));
}

function hslToken(block: string, name: string): [number, number, number] {
  const match = block.match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  if (!match) throw new Error(`no --${name} token`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** WCAG 2 relative luminance of an HSL colour. */
function luminance([h, s, l]: [number, number, number]): number {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("flat cards keep their focus ring", () => {
  it("never sets box-shadow: none on the card-shadow classes (rings are box-shadows)", () => {
    expect(css).not.toMatch(/\.shadow-archival-(?:md|lg)[^{}]*\{[^}]*box-shadow\s*:\s*none/);
  });

  it("clears only the resting shadow, inside the utilities layer", () => {
    expect(css).toMatch(
      /@layer utilities\s*\{\s*\.shadow-archival-md,\s*\.shadow-archival-lg\s*\{\s*--tw-shadow:\s*0 0 #0000;\s*\}\s*\}/,
    );
  });
});

describe("the highlighted menu option can be seen", () => {
  it.each([
    ["APMC", "  :root"],
    ["BPMC", '  :root[data-site="bpmc"]'],
  ])("%s: 3:1 against the menu and 4.5:1 for its text", (_site, selector) => {
    const block = ruleBody(selector);
    const highlight = hslToken(block, "primary");
    expect(contrast(highlight, hslToken(block, "popover"))).toBeGreaterThanOrEqual(3);
    expect(contrast(hslToken(block, "primary-foreground"), highlight)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["select.tsx", "dropdown-menu.tsx", "command.tsx"])(
    "%s highlights with the primary colour and its foreground, not the parchment accent",
    (file) => {
      // Quotes dropped so data-[selected='true'] and data-[selected=true] read as one variant.
      const source = read(`components/ui/${file}`).replace(/'/g, "");
      expect(source).not.toContain("bg-accent");
      const highlightVariants = Array.from(source.matchAll(/([^\s"]+):bg-primary\b/g), (m) => m[1]);
      expect(highlightVariants.length).toBeGreaterThan(0);
      // Every variant that paints the row burgundy must also switch the text, or it is unreadable.
      for (const variant of highlightVariants) {
        expect(source).toContain(`${variant}:text-primary-foreground`);
      }
    },
  );
});

// T133: the interaction basics that live in index.css. jsdom renders none of this, so these
// guards read the stylesheet: each one fails if the rule is removed or moved into a layer where
// a utility class would beat it.

/** How many `{` are open at `index`: 0 means the rule there is outside every @layer and @media. */
function depthAt(index: number): number {
  const before = css.slice(0, index).replace(/\/\*[\s\S]*?\*\//g, "");
  return (before.match(/\{/g) ?? []).length - (before.match(/\}/g) ?? []).length;
}

/** The text of the block that starts at the first `header {`, braces balanced. */
function blockAfter(header: string): string {
  const start = css.indexOf(header);
  if (start < 0) throw new Error(`no block for ${header}`);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    if (depth === 0) return css.slice(open, i + 1);
  }
  throw new Error(`unbalanced block for ${header}`);
}

describe("one focus ring for every Tab stop", () => {
  const ringRule = css.indexOf(":focus-visible:not(");

  it("is a 2px outline, 2px away, in the ring colour", () => {
    expect(ringRule).toBeGreaterThan(0);
    const body = css.slice(css.indexOf("{", ringRule), css.indexOf("}", ringRule));
    expect(body).toMatch(/outline:\s*var\(--focus-width\) solid hsl\(var\(--ring\)\)/);
    expect(body).toMatch(/outline-offset:\s*var\(--focus-offset\)/);
    const root = ruleBody("  :root");
    expect(root).toMatch(/--focus-width:\s*2px;/);
    expect(root).toMatch(/--focus-offset:\s*2px;/);
  });

  it("is unlayered, so it beats the outline-none and ring-* classes on the controls", () => {
    expect(depthAt(ringRule)).toBe(0);
  });

  it.each([
    ["APMC", "  :root"],
    ["BPMC", '  :root[data-site="bpmc"]'],
  ])("%s: the ring colour is 3:1 against the page and against a card", (_site, selector) => {
    const block = ruleBody(selector);
    const ring = hslToken(block, "ring");
    expect(contrast(ring, hslToken(block, "background"))).toBeGreaterThanOrEqual(3);
    expect(contrast(ring, hslToken(block, "card"))).toBeGreaterThanOrEqual(3);
  });

  it("is drawn as a real outline in Windows High Contrast (forced colours)", () => {
    const forced = blockAfter("@media (forced-colors: active)");
    expect(forced).toMatch(/:focus-visible[\s\S]*outline:\s*var\(--focus-width\) solid Highlight/);
    // The highlighted menu row is a background colour, which forced colours do not draw.
    expect(forced).toMatch(/\[data-highlighted\][\s\S]*outline:/);
  });

  it("never removes the outline from every focused element at once", () => {
    expect(css).not.toMatch(/(^|[\s,])(\*|:focus|:focus-visible)\s*\{[^}]*outline:\s*(none|0)/);
  });
});

describe("buttons answer a press and show the hand", () => {
  it("restores the pointer cursor that Tailwind 4 dropped", () => {
    expect(css).toMatch(/button:not\(:disabled, \[aria-disabled="true"\]\),[\s\S]*?\{\s*cursor:\s*pointer;/);
  });

  it("gives every button a pressed state in the stylesheet", () => {
    expect(css).toMatch(/:where\(button, \[role="button"\]\)[^{]*:active\s*\{[^}]*scale:\s*var\(--press-scale\)/);
  });

  it.each(["default", "destructive", "outline", "secondary", "ghost", "link"] as const)(
    "the %s Button variant has a pressed style and no private focus ring",
    (variant) => {
      const classes = buttonVariants({ variant });
      expect(classes).toMatch(/(^|\s)active:/);
      expect(classes).not.toMatch(/focus(-visible)?:(ring|outline)/);
    },
  );
});

describe('"reduce motion" is honoured', () => {
  const reduced = blockAfter("@media (prefers-reduced-motion: reduce)");

  it("ends every animation and transition at once and stops smooth scrolling", () => {
    expect(depthAt(css.indexOf("@media (prefers-reduced-motion: reduce)"))).toBe(0);
    expect(reduced).toMatch(/animation-duration:\s*1ms !important/);
    expect(reduced).toMatch(/transition-duration:\s*1ms !important/);
    expect(reduced).toMatch(/scroll-behavior:\s*auto !important/);
  });

  it("switches the press shrink off and keeps the spinner turning", () => {
    expect(reduced).toMatch(/--press-scale:\s*1;/);
    expect(reduced).toMatch(/\.animate-spin\s*\{[^}]*animation-iteration-count:\s*infinite !important/);
  });

  it("dialogs no longer slide in from across the window", () => {
    for (const file of ["dialog.tsx", "alert-dialog.tsx"]) {
      const source = read(`components/ui/${file}`);
      expect(source).not.toContain("slide-in-from");
      expect(source).toContain("dialog-fits-window");
    }
    expect(css).toMatch(/\.dialog-fits-window\s*\{[^}]*max-height:\s*calc\(100dvh - 1rem\);[^}]*overflow-y:\s*auto;/);
  });
});

// T144: one main-action colour. A main action is the default (burgundy) Button; green is kept for
// an approval, where it carries meaning beside a red Reject. jsdom draws no colour, so this reads
// the source of every screen and component.
const screenSources = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter(
  (file) => /\.tsx?$/.test(file) && !/\.test\./.test(file),
);

describe("burgundy is the one main-action colour", () => {
  it("a solid green fill is an approval or the Approved badge, once per file, and nothing else", () => {
    const greenFills: Record<string, number> = {};
    for (const file of screenSources) {
      // Solid and unprefixed only: `hover:bg-green-800` is the hover of a fill already counted,
      // and a tint (`bg-green-50`, `bg-green-500/10`) is a message background, not a button.
      const fills = read(file).match(/(?<![:\w-])bg-(?:green|emerald)-(?:[5-9]00|950)(?![\d/])/g);
      if (fills) greenFills[file] = fills.length;
    }
    expect(greenFills).toEqual({
      "lib/statusBadge.tsx": 1, // the Approved badge
      "pages/SubmissionDetail.tsx": 1, // Approve
      "pages/CoverSubmissionDetail.tsx": 1, // Approve
      "pages/CoverDetail.tsx": 1, // Approve
      "components/BulkReviewBar.tsx": 1, // one class list for the bar's Approve and the confirm box's "Approve N"
      // The reverse workflow (PR #242), listed as it stands and not restyled from here. It has
      // its own Approved badges, and "New" is green there too, so "nothing else" stops at these
      // three files.
      "components/entry-detail/BatchLinksCard.tsx": 2, // the Published and Approved badges of a batch link
      "components/submission-workflow/BatchItemRail.tsx": 1, // the "New" badge
      "components/submission-workflow/ReviewStep.tsx": 3, // "New", Approved, Submit & Approve
    });
  });

  it("a green button stays green while it is pressed", () => {
    // A `bg-green-*` class replaces the default variant's fill but not its `active:bg-primary/80`.
    const greenButtons = screenSources
      .filter((file) => file.startsWith("pages/") || file === "components/BulkReviewBar.tsx")
      .flatMap((file) => read(file).split("\n"))
      .filter((line) => /(?<![:\w-])bg-green-\d+/.test(line));
    // The three single Approve buttons, and the class list the bulk bar's two Approve buttons
    // share. The two entry forms that held another two are gone.
    expect(greenButtons).toHaveLength(4);
    for (const line of greenButtons) expect(line).toMatch(/hover:bg-green-\d+ active:bg-green-\d+"/);
  });

  it("a filled button on the entry page's Review step keeps its own colour while pressed", () => {
    // Same trap, outside pages/: the default variant's `active:bg-primary/80` shows through any
    // button that sets its own fill and hover but no pressed colour, so it flashes burgundy.
    const filled = read("components/submission-workflow/ReviewStep.tsx")
      .split("\n")
      .filter((line) => /className="[^"]*(?<![:\w-])bg-(yellow|green)-\d+[^"]*hover:bg-/.test(line));
    // "Submit for review" (yellow) and "Submit & Approve" (green).
    expect(filled).toHaveLength(2);
    for (const line of filled) expect(line).toMatch(/hover:bg-(yellow|green)-\d+ active:bg-(yellow|green)-\d+"/);
  });

  it("every Approve button is the same green, single or bulk", () => {
    const approveFills = ["pages/SubmissionDetail.tsx", "pages/CoverSubmissionDetail.tsx", "pages/CoverDetail.tsx", "components/BulkReviewBar.tsx"]
      .map((file) => read(file).match(/"((?<![:\w-])bg-green-\d+ hover:bg-green-\d+ active:bg-green-\d+)"/)?.[1]);
    expect(approveFills).toEqual(Array(4).fill("bg-green-700 hover:bg-green-800 active:bg-green-900"));
    // Both bulk buttons take the one list: the bar's Approve and the confirm box's "Approve N".
    expect(read("components/BulkReviewBar.tsx").match(/APPROVE_BUTTON_CLASS/g)).toHaveLength(3);
  });
});

// T144: the display serif is for page and section titles; a catalog result title is an item title.
describe("catalog result titles use the body typeface", () => {
  it("h3 takes the body face in index.css and neither result title overrides it", () => {
    expect(css).toMatch(/h3, h4, h5, h6 \{\s*font-family:\s*var\(--site-font-body\);/);
    const titles = read("pages/Search.tsx").match(/<h3 className="[^"]*">\s*<ResultTitleLink/g) ?? [];
    expect(titles).toHaveLength(2); // the list view and the gallery view
    for (const title of titles) expect(title).not.toContain("font-heading");
  });
});

// T144: carousel controls are 44 by 44 CSS px targets (WCAG 2.5.5, the bar set for this audience).
// h-11 is 2.75rem: 44 px at a 16 px root and 48.4 px at the 110% root size index.css sets.
describe("carousel dots and arrows are 44 px targets", () => {
  it("both arrows are h-11 w-11", () => {
    const arrows = read("components/ui/carousel.tsx").match(/"absolute h-\d+ w-\d+ rounded-full"/g);
    expect(arrows).toEqual(['"absolute h-11 w-11 rounded-full"', '"absolute h-11 w-11 rounded-full"']);
  });

  it("every dot is a small mark inside an h-11 min-w-11 button that says which is current, in a row that wraps", () => {
    const dotLabel = "aria-label={`Go to image ${index + 1}`}";
    const dotButton = new RegExp(
      [
        /onClick=\{\(\) => \w+\?\.scrollTo\(index, prefersReducedMotion\(\)\)\}/,
        /className="flex h-11 min-w-11 items-center justify-center rounded-full"/,
        /aria-label=\{`Go to image \$\{index \+ 1\}`\}/,
        /aria-current=\{index === \w+ \? "true" : undefined\}/,
      ]
        .map((line) => line.source)
        .join("\\n"),
    );
    const dotRow = /<div className="flex flex-wrap justify-center gap-1[^"]*">\s*\{\w+\.map\(\(_, index\) => \(/;
    const withDots = screenSources.filter((file) => read(file).includes(dotLabel)).sort();
    expect(withDots).toEqual([
      "components/entry-detail/EntryImageGalleryCard.tsx",
      "pages/RecordDetail.tsx",
      "pages/SubmissionDetail.tsx",
    ]);
    for (const file of withDots) {
      const source = read(file).replace(/^ +/gm, ""); // indentation aside, one shape
      expect(source).toMatch(dotButton);
      expect(source).toMatch(dotRow);
      // The resting dot is the full muted-foreground: at /60 it was under 3:1 against the card.
      expect(source).toMatch(/\? "w-6 bg-primary" : "w-2 bg-muted-foreground"\}/);
    }
  });

  it.each([
    ["APMC", "  :root"],
    ["BPMC", '  :root[data-site="bpmc"]'],
  ])("%s: the resting dot and the current dot are 3:1 against the card (WCAG 1.4.11)", (_site, selector) => {
    const block = ruleBody(selector);
    const card = hslToken(block, "card");
    expect(contrast(hslToken(block, "muted-foreground"), card)).toBeGreaterThanOrEqual(3);
    expect(contrast(hslToken(block, "primary"), card)).toBeGreaterThanOrEqual(3);
  });
});
