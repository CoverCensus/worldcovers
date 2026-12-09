/**
 * How far a send that carries pictures has got (Trello T137).
 *
 * A large scan can take minutes on a slow line, and the form used to show only
 * "Submitting..." for all of it. The bar shows every step; a screen reader is
 * told at the start, half way and at the end, not on every tick (WCAG 4.1.3).
 *
 * `percent` is null when no such send is going. The pictures go up in the same
 * request as the form, so this is the progress of the whole send.
 */
export function UploadProgress({ percent }: { percent: number | null }) {
  const sending = percent != null;
  const sent = sending && percent >= 100;
  const spoken = !sending
    ? ""
    : sent
      ? "Pictures sent. Waiting for the server to answer."
      : percent >= 50
        ? "Sending pictures: half way."
        : "Sending pictures.";
  return (
    <>
      {/* Always on the page, so the words are announced when they change. */}
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="upload-progress-spoken">
        {spoken}
      </p>
      {sending && (
        <div className="space-y-1" data-testid="upload-progress">
          <progress className="h-2 w-full accent-primary" max={100} value={percent} aria-label="Sending pictures" />
          <p className="text-sm text-muted-foreground">
            {sent ? "Pictures sent. Waiting for the server to answer..." : `Sending pictures: ${percent}%`}
          </p>
        </div>
      )}
    </>
  );
}
