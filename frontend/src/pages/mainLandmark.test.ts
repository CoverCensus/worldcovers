// T133: every page has a <main> landmark, so "Skip to main content" lands on the content and a
// screen reader can jump to it (audit finding S9: six pages had none). Run from frontend/:
// `npx jest src/pages/mainLandmark.test.ts` (expected exit code 0).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// EntryDetail only chooses between RecordDetail and CoverDetail, which carry the landmark.
const WRAPPERS = new Set(["EntryDetail.tsx"]);

const pages = readdirSync(__dirname).filter(
  (file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx") && !WRAPPERS.has(file),
);

test("the pages folder was found", () => {
  expect(pages.length).toBeGreaterThan(15);
});

// A page file returns one full-page layout (`min-h-screen`) per state: loaded, loading, failed
// to load. Each of them is what the person sees, so each needs its own landmark; a file that
// has <main> in one state only would still pass a plain "contains <main>" check.
test.each(pages)("%s has a main landmark in every full-page layout", (file) => {
  const source = readFileSync(join(__dirname, file), "utf8");
  const layouts = source.match(/min-h-screen/g)?.length ?? 0;
  const landmarks = source.match(/<main[\s>]/g)?.length ?? 0;
  expect(layouts).toBeGreaterThan(0);
  expect([file, landmarks]).toEqual([file, layouts]);
});
