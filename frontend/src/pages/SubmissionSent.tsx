import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";

import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { dashboardHrefForTab } from "@/lib/dashboardParams";
import type { SubmissionSentSummary } from "@/lib/submissionSent";

const NOUN = { marking: "Marking", cover: "Cover" } as const;

function sentSentence(summary: SubmissionSentSummary): string {
  const noun = NOUN[summary.subject];
  const lead =
    summary.change === "new"
      ? `Your new ${noun}`
      : summary.change === "edit"
        ? `Your changes to the ${noun}`
        : `Your revised ${noun}`;
  const pictures =
    summary.pictureCount === 0
      ? summary.change === "new" ? "no picture" : "no new picture"
      : summary.pictureCount === 1
        ? "1 picture"
        : `${summary.pictureCount} pictures`;
  const cover = summary.withCover ? " and the cover it is on" : "";
  const what = summary.what ? `, ${summary.what},` : "";
  // "Your changes ... were sent"; "Your new Marking ... was sent".
  const verb = summary.change === "edit" ? "were" : "was";
  return `${lead}${what} ${verb} sent with ${pictures}${cover}.`;
}

/**
 * The confirmation a contributor sees after Submit (card C6): what was sent,
 * what happens next, and where to follow it. It replaces a toast that vanished
 * while the person was taken back to the page they started from.
 */
export function SubmissionSent({ summary }: { summary: SubmissionSentSummary }) {
  const user = useAuth();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Same name the menu under the person's name uses (components/Navigation.tsx).
  const hasEditorAccess =
    user?.role === "editor" || user?.role === "administrator" || user?.is_superuser === true;
  const followLabel = hasEditorAccess ? "Dashboard" : "My Submissions";
  const noun = NOUN[summary.subject];
  const reviewers = summary.regionName ? `An editor for ${summary.regionName}` : "An editor";

  // The page changed without a load: move focus to the heading so a screen
  // reader announces the result and Tab starts from here.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 bg-background focus:outline-none">
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8 space-y-8">
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-green-800 dark:text-green-300">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              Sent
            </p>
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="font-heading text-3xl md:text-4xl font-bold text-foreground focus:outline-none"
            >
              Sent for review
            </h1>
            <p className="text-base text-foreground">{sentSentence(summary)}</p>
          </div>

          <section aria-labelledby="sent-next" className="space-y-3">
            <h2 id="sent-next" className="font-heading text-xl font-semibold">
              What happens next
            </h2>
            <ol className="list-decimal space-y-2 pl-6 text-base text-foreground">
              <li>
                {reviewers} checks it. Until it is approved, only you and the editors can see it.
              </li>
              <li>
                {summary.change === "edit"
                  ? `When it is approved, the published ${noun} is updated.`
                  : summary.subject === "marking"
                    ? "When it is approved, it appears in the Catalog."
                    : "When it is approved, it appears on its Marking's page."}
                {summary.withCover &&
                  " The cover then becomes a submission of its own and is checked after the Marking."}
              </li>
              <li>
                If something needs changing, the editor sends it back to you with a note. It then
                shows as &ldquo;Needs revision&rdquo;, and you can change it and send it again.
              </li>
            </ol>
          </section>

          <section aria-labelledby="sent-follow" className="space-y-3">
            <h2 id="sent-follow" className="font-heading text-xl font-semibold">
              Where to follow it
            </h2>
            <p className="text-base text-foreground">
              Everything you have sent, and where each one stands, is under{" "}
              <strong>{followLabel}</strong> in the menu under your name.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {summary.submissionId != null && (
                <Button asChild className="min-h-11">
                  <Link to={`/submission/${summary.submissionId}`} state={{ fromDashboard: true }}>
                    View this submission
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline" className="min-h-11">
                <Link to={dashboardHrefForTab("submissions")} state={{ tab: "submissions" }}>
                  Go to {followLabel}
                </Link>
              </Button>
              <Button asChild variant="outline" className="min-h-11">
                <Link to={summary.nextHref}>{summary.nextLabel}</Link>
              </Button>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

export default SubmissionSent;
