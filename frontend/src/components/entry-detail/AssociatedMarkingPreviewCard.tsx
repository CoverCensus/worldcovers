import { Card, CardContent } from "@/components/ui/card";
import { ImageOrPlaceholder } from "@/components/ImageOrPlaceholder";
import { CatalogRecordFields } from "@/components/CatalogRecordFields";
import { buildCatalogSearchRow } from "@/lib/catalogRecordDisplay";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { resolveSiteBrand } from "@/services/site";
import type { MarkingRecord } from "@/services/markings";

export function AssociatedMarkingPreviewCard({
  marking,
  defaultImageUrl,
  onOpenMarking,
}: {
  marking: MarkingRecord;
  defaultImageUrl: string | null;
  onOpenMarking: () => void;
}) {
  const brand = resolveSiteBrand(useSiteInfo());
  const row = buildCatalogSearchRow(marking, brand.rateUnit);
  return (
    <Card className="shadow-archival-md hover:shadow-archival-lg transition-shadow">
      <CardContent className="p-4">
        <div className="flex gap-6 md:flex-row flex-col">
          {/*
            Thumbnail is fitted (object-contain), never cropped: object-cover
            center-cropped wide or tall markings to a square and cut off the
            mark. The box is 192px (md:w-48) rather than the 128px used in the
            Search list so inscriptions stay readable; letterbox space shows
            as bg-muted. Used on CoverDetail and CoverSubmissionDetail (which
            SubmissionDetail renders for cover submissions, i.e. the review page).
          */}
          <button
            type="button"
            className="shrink-0 md:w-48 md:h-48 w-full h-64 rounded border border-border bg-muted p-2 overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onOpenMarking}
            aria-label={`Open marking ${row.title}`}
          >
            <ImageOrPlaceholder
              src={defaultImageUrl}
              alt={row.title}
              className="h-full w-full object-contain block"
            />
          </button>
          <div className="flex-1 min-w-0">
            <h3 className="font-heading text-xl font-semibold text-foreground mb-2 break-words">{row.title}</h3>
            <CatalogRecordFields row={row} record={marking} variant="detail" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
