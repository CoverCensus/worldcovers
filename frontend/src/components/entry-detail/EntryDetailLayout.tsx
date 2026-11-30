import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Navigation } from "@/components/Navigation";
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
  headerAction,
  beforeColumns,
  leftColumn,
  rightColumn,
}: {
  onBack: () => void;
  /** Where Back goes, when the caller knows (issues.md 175): "Back to catalog". */
  backLabel?: string;
  title?: string;
  headerAction?: ReactNode;
  beforeColumns?: ReactNode;
  leftColumn: ReactNode;
  rightColumn: ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <div className="flex-1 bg-background">
        <div className="max-w-7xl mx-auto px-4 pb-8 pt-3 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div className="flex flex-col items-start gap-1">
              <Button variant="ghost" size="lg" onClick={onBack} className="-ml-4 px-4 text-base [&_svg]:size-5">
                <ArrowLeft aria-hidden="true" />
                {backLabel}
              </Button>
              {title && (
                <h1 className="font-heading text-[2.35rem] font-semibold text-foreground">
                  {title}
                </h1>
              )}
            </div>
            {headerAction}
          </div>
          {beforeColumns && <div className="mb-6">{beforeColumns}</div>}
          <div className="grid items-start lg:grid-cols-2 gap-8">
            <div className="space-y-6">{leftColumn}</div>
            <div className="space-y-6">{rightColumn}</div>
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}
