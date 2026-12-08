// T129: guards on src/index.css and the menu primitives that jsdom cannot observe by rendering
// (it applies neither cascade layers nor colours). Run from frontend/:
// `npx jest src/themeGuards.test.ts` (expected exit code 0).
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
