import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";

/**
 * Two-column shell shared by marking and cover entry detail pages. The Back
 * control is the large button size with a larger arrow (Trello T95: editors
 * asked for a Back that is easier to see).
 */
export function EntryDetailLayout({
  onBack,
  backLabel = "Back",
  title,
  eyebrow,
  summary,
  headerAction,
  beforeColumns,
  hero,
  leftColumn,
  rightColumn,
}: {
  onBack: () => void;
  /** Where Back goes, when the caller knows (issues.md 175): "Back to catalog". */
  backLabel?: string;
  title?: string;
  /** PoC: a small line above the title that says what kind of thing this is ("Cover - #1710"). */
  eyebrow?: string;
  /** PoC: one line under the title that sums the entry up. */
  summary?: string;
  headerAction?: ReactNode;
  beforeColumns?: ReactNode;
  /** PoC: full-width block above the two columns, for a picture that is wider than it is tall. */
  hero?: ReactNode;
  leftColumn: ReactNode;
  rightColumn: ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 bg-background focus:outline-none">
        <div className="max-w-7xl mx-auto px-4 pb-8 pt-3 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div className="flex flex-col items-start gap-1">
              <Button variant="ghost" size="lg" onClick={onBack} className="-ml-4 px-4 text-base [&_svg]:size-5">
                <ArrowLeft aria-hidden="true" />
                {backLabel}
              </Button>
              {eyebrow && (
                <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {eyebrow}
                </p>
              )}
              {title && (
                <h1 className="font-heading text-3xl font-semibold leading-tight text-foreground sm:text-[2.35rem]">
                  {title}
                </h1>
              )}
              {summary && <p className="text-base text-muted-foreground">{summary}</p>}
              {title && (
                <span aria-hidden="true" className="mt-2 block h-[3px] w-12 bg-[hsl(var(--brand-gold))]" />
              )}
            </div>
            {headerAction}
          </div>
          {beforeColumns && <div className="mb-6">{beforeColumns}</div>}
          {hero && <div className="mb-8 space-y-6">{hero}</div>}
          {/* PoC: two columns from tablet width (was desktop only). */}
          <div className="grid items-start gap-8 md:grid-cols-2">
            <div className="min-w-0 space-y-6">{leftColumn}</div>
            <div className="min-w-0 space-y-6">{rightColumn}</div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
