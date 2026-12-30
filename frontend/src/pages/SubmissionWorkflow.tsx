/**
 * Unified 3-step submission and edit Page (Covers -> Markings -> Review)
 * for the WorldCovers reverse workflow (T154).
 *
 * Replaces the separate Marking-first and Cover-second forms. All existing
 * New and Edit routes mount this Page and jump directly to Step 1 (Covers)
 * or Step 2 (Markings) with matching preloaded state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Loader2, Plus } from "lucide-react";

import { Footer } from "@/components/Footer";
import { Navigation } from "@/components/Navigation";
import { BatchItemRail } from "@/components/submission-workflow/BatchItemRail";
import { CoverMarkingAssociationBar } from "@/components/submission-workflow/CoverMarkingAssociationBar";
import { CoverStepEditor } from "@/components/submission-workflow/CoverStepEditor";
import { ExistingCoverPickerDialog } from "@/components/submission-workflow/ExistingCoverPickerDialog";
import { ExistingMarkingPickerDialog } from "@/components/submission-workflow/ExistingMarkingPickerDialog";
import {
  MarkingStepEditor,
  type LinkedCoverImageOption,
} from "@/components/submission-workflow/MarkingStepEditor";
import {
  ReviewStep,
  type BatchApproveOutcome,
} from "@/components/submission-workflow/ReviewStep";
import { WorkflowStepper } from "@/components/submission-workflow/WorkflowStepper";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getDateFormats, type DateFormatOption } from "@/constants/markingEnums";
import { useAuth } from "@/hooks/useAuth";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { useToast } from "@/hooks/use-toast";
import { getApiErrorMessage } from "@/lib/apiHelpers";
import {
  insertCarriedTile,
  markingImageFromSourceMarkingImage,
  sourceMarkingImageFromState,
} from "@/lib/coverFromImageHandoff";
import {
  candidateRegionsForCover,
  coverDisplayTitle,
  coverItemCopyFromDetail,
  coverItemFromDetail,
  coverItemFromSubmission,
  createBlankCover,
  createBlankMarking,
  createInitialWorkflowState,
  executeWorkflowAction,
  hydrateWorkflowFromBatch,
  linkKeyFor,
  markingDisplayTitle,
  markingItemCopyFromRaw,
  markingItemFromRaw,
  markingItemFromSubmission,
  nextWorkflowKey,
  pruneUntouchedOptionalCovers,
  validateWorkflowBatch,
  type RawMarkingRecordLike,
  type WorkflowCoverItem,
  type WorkflowGalleryItem,
  type WorkflowLink,
  type WorkflowMarkingItem,
  type WorkflowProgress,
  type WorkflowState,
  type WorkflowStep,
} from "@/lib/submissionWorkflow";
import { isCoverSubmissionData, parentMarkingIdFromSubmission } from "@/lib/submissionDisplay";
import { listCitationsForSubject } from "@/services/citations";
import { getColors, type ColorOption } from "@/services/colors";
import { getCoverById, type CoverDetail } from "@/services/covers";
import { getLetterings, type LetteringOption } from "@/services/letterings";
import {
  getCoverMarkingsByCover,
  getImagesForSubject,
  getMarkingById,
  getMarkingByIdRaw,
  getMarkingCovers,
  normalizeImageUrl,
  type AssociatedCover,
  type MarkingImage,
  type MarkingRecord,
} from "@/services/markings";
import { getReferenceWorks, type ReferenceWorkRecord } from "@/services/referenceWorks";
import { getRegions, type StateOption } from "@/services/regions";
import { getShapes, type ShapeOption } from "@/services/shapes";
import { hasSubregionCounty, resolveSiteBrand } from "@/services/site";
import { getSubmissionBatch } from "@/services/submissionBatches";
import { getSubmission } from "@/services/submissions";

function parsePositiveParam(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const cleaned = String(raw).replace(/^api-/, "").trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function countObjectErrors(obj: Record<string, unknown> | undefined): number {
  if (!obj) return 0;
  let total = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (k === "referenceDetailErrors") continue;
    if (typeof v === "string" && v.trim()) total += 1;
  }
  return total;
}

export default function SubmissionWorkflow() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const user = useAuth();
  const siteInfo = useSiteInfo();
  const { toast } = useToast();

  const isEditor =
    user?.role === "editor" || user?.role === "administrator" || user?.is_superuser === true;
  const subregionCountyEnabled = hasSubregionCounty(resolveSiteBrand(siteInfo));

  // Route mode detection across all legacy and new entry-point routes.
  const pathname = location.pathname;
  const routeMarkingId = parsePositiveParam(params.id);
  const routeCoverId = parsePositiveParam(params.coverId);
  const isMarkingEditRoute = /^\/edit\/\d+/i.test(pathname) && routeMarkingId != null;
  const isCoverEditRoute =
    (/^\/covers\/\d+\/edit/i.test(pathname) || /\/covers?\/\d+\/edit/i.test(pathname)) &&
    routeCoverId != null;
  const isCoverNewUnderMarkingRoute =
    /\/(record|markings)\/\d+\/covers?\/new/i.test(pathname) && routeMarkingId != null;

  const batchParam = parsePositiveParam(searchParams.get("batch"));
  const editSubmissionParam = parsePositiveParam(searchParams.get("edit"));
  const copyParam = parsePositiveParam(searchParams.get("copy"));
  const copyCoverParam = parsePositiveParam(searchParams.get("copyCover"));
  const stepParam = (searchParams.get("step") ?? "").trim().toLowerCase();
  const isNewMarkingMode = searchParams.get("mode") === "new-marking";

  const returnFromState = useMemo(() => {
    const raw = (location.state as { from?: unknown } | null)?.from;
    return typeof raw === "string" && raw.startsWith("/") ? raw : null;
  }, [location.state]);

  // Shared reference lookups loaded once per page mount.
  const [regionOptions, setRegionOptions] = useState<StateOption[]>([]);
  const [shapeOptions, setShapeOptions] = useState<ShapeOption[]>([]);
  const [colorOptions, setColorOptions] = useState<ColorOption[]>([]);
  const [letteringOptions, setLetteringOptions] = useState<LetteringOption[]>([]);
  const [dateFormatOptions, setDateFormatOptions] = useState<DateFormatOption[]>([]);
  const [referenceWorks, setReferenceWorks] = useState<ReferenceWorkRecord[]>([]);
  const [referenceWorksLoading, setReferenceWorksLoading] = useState(true);
  const [referenceWorksError, setReferenceWorksError] = useState<string | null>(null);

  // Workflow state.
  const [workflow, setWorkflow] = useState<WorkflowState>(() => createInitialWorkflowState());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [citationsLoadError, setCitationsLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<WorkflowProgress | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showValidation, setShowValidation] = useState(false);
  const [batchApproveOutcome, setBatchApproveOutcome] = useState<BatchApproveOutcome | null>(null);

  // Picker dialog state.
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [markingPickerOpen, setMarkingPickerOpen] = useState(false);
  const [markingPickerTargetCoverKey, setMarkingPickerTargetCoverKey] = useState<string | null>(null);

  // Collapsible Marking box state on Step 2 (null = all collapsed).
  const [expandedMarkingKey, setExpandedMarkingKey] = useState<string | null>(null);
  const [autoCropMarkingKey, setAutoCropMarkingKey] = useState<string | null>(null);
  const [cropOnlyMarkingKey, setCropOnlyMarkingKey] = useState<string | null>(null);
  const unhydratedExistingMarkingKeys = useRef<Set<string>>(new Set());
  const [hydratingMarkingKey, setHydratingMarkingKey] = useState<string | null>(null);

  // Sibling covers cache for SimilarEntriesPanel on Step 1.
  const [siblingCoversByMarkingId, setSiblingCoversByMarkingId] = useState<
    Record<number, AssociatedCover[]>
  >({});
  const fetchedSiblingMarkingIds = useRef<Set<number>>(new Set());

  // 1. Load shared reference lookups.
  useEffect(() => {
    let cancelled = false;
    setReferenceWorksLoading(true);
    setReferenceWorksError(null);

    void Promise.all([
      getRegions().catch(() => [] as StateOption[]),
      getShapes().catch(() => [] as ShapeOption[]),
      getColors().catch(() => [] as ColorOption[]),
      getLetterings().catch(() => [] as LetteringOption[]),
      getDateFormats().catch(() => [] as DateFormatOption[]),
      getReferenceWorks()
        .then((rows) => ({ ok: true as const, rows }))
        .catch(() => ({ ok: false as const, rows: [] as ReferenceWorkRecord[] })),
    ]).then(([regions, shapes, colors, letterings, dateFormats, refResult]) => {
      if (cancelled) return;
      setRegionOptions(regions);
      setShapeOptions(shapes);
      setColorOptions(colors);
      setLetteringOptions(letterings);
      setDateFormatOptions(dateFormats);
      setReferenceWorks(refResult.rows);
      if (!refResult.ok) {
        setReferenceWorksError("Could not load Reference Works.");
      }
      setReferenceWorksLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Hydrate initial workflow state from the current route + query params.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setCitationsLoadError(null);
    setBatchApproveOutcome(null);
    setSubmitError(null);
    setShowValidation(false);
    setDirty(false);

    const hydrate = async (): Promise<WorkflowState> => {
      // Case A: Resume a saved draft SubmissionBatch (?batch=:id)
      if (batchParam != null) {
        const batch = await getSubmissionBatch(batchParam);
        const catalogImagesByMarkingId = new Map<number, MarkingImage[]>();
        const editMarkingIds = new Set<number>();
        for (const child of batch.submissions) {
          const mid = Number(child.submission?.submittedData.edit_marking_id ?? 0);
          if (Number.isInteger(mid) && mid > 0) editMarkingIds.add(mid);
        }
        await Promise.all(
          [...editMarkingIds].map(async (mid) => {
            const imgs = await getImagesForSubject({ subjectType: "MARKING", subjectId: mid });
            catalogImagesByMarkingId.set(mid, imgs);
          }),
        );
        return hydrateWorkflowFromBatch(batch, { catalogImagesByMarkingId });
      }

      // Case B: Resume or edit a single Submission (?edit=:submissionId)
      if (editSubmissionParam != null) {
        const sub = await getSubmission(editSubmissionParam);
        // If this is a draft inside a draft batch, open the whole draft batch!
        if (sub.status === "draft" && sub.batchId != null) {
          try {
            const batch = await getSubmissionBatch(sub.batchId);
            if (batch.status === "draft") {
              const batchState = hydrateWorkflowFromBatch(batch);
              const matchedCover = batchState.covers.find((c) => c.submissionId === sub.id);
              const matchedMarking = batchState.markings.find((m) => m.submissionId === sub.id);
              return {
                ...batchState,
                activeStep: matchedMarking ? "markings" : "covers",
                selectedCoverKey: matchedCover?.key ?? batchState.selectedCoverKey,
                selectedMarkingKey: matchedMarking?.key ?? batchState.selectedMarkingKey,
              };
            }
          } catch {
            // Fall back to single submission hydration below.
          }
        }

        const isCover = isCoverSubmissionData(sub.submittedData);
        if (isCover) {
          const parentMid = parentMarkingIdFromSubmission(sub.submittedData) ?? routeMarkingId;
          const editCid = Number(sub.submittedData.edit_cover_id ?? 0);
          const isEditCoverDraft = Number.isInteger(editCid) && editCid > 0;
          let canChangeSubmitterName = !isEditCoverDraft;
          if (isEditCoverDraft) {
            const editedCover = await getCoverById(editCid).catch(() => null);
            canChangeSubmitterName = editedCover?.canChangeSubmitterName === true;
          }
          const coverItem = coverItemFromSubmission(sub, {
            key: "cover-1",
            carriedImage: sub.sourceMarkingImage,
            parentMarkingId: parentMid,
            canChangeSubmitterName,
          });
          const markings: WorkflowMarkingItem[] = [];
          const links: WorkflowLink[] = [];
          if (parentMid != null) {
            const rawMarking = await getMarkingByIdRaw(parentMid).catch(() => null);
            const rec = await getMarkingById(parentMid).catch(() => null);
            const markingItem = rawMarking
              ? markingItemFromRaw(rawMarking as RawMarkingRecordLike, "existing", {
                  key: "marking-1",
                  existingRecord: rec,
                  hasSubregionCounty: subregionCountyEnabled,
                })
              : createBlankMarking("marking-1", {
                  mode: "existing",
                  markingId: parentMid,
                  state: rec?.stateAbbrev || rec?.state || "",
                  town: rec?.town || "",
                  type: rec?.type || "TOWNMARK",
                  inscriptionTxt: rec?.inscriptionTxt || "",
                  catalogCode: rec?.code || "",
                  existingRecord: rec,
                });
            markings.push(markingItem);
            links.push({
              key: linkKeyFor(coverItem.key, markingItem.key),
              coverKey: coverItem.key,
              markingKey: markingItem.key,
              isBackstamp: sub.submittedData.is_backstamp === true,
              placement: String(sub.submittedData.placement ?? ""),
              existingCoverMarkingId: null,
            });
          }
          return {
            batchId: sub.batchId,
            batchNotes: "",
            activeStep: "covers",
            covers: [coverItem],
            markings,
            links,
            selectedCoverKey: coverItem.key,
            selectedMarkingKey: markings[0]?.key ?? null,
            removedSubmissionIds: [],
            singleSubmissionContext:
              sub.status !== "draft"
                ? {
                    submissionId: sub.id,
                    status: sub.status,
                    kind: "cover",
                    batchId: sub.batchId,
                    readOnlyBatchLinks: sub.batchLinks,
                  }
                : null,
          };
        }

        // Single Marking submission resume/edit.
        const editMid = Number(sub.submittedData.edit_marking_id ?? 0);
        const isEditMarkingDraft = Number.isInteger(editMid) && editMid > 0;
        let currentCatalogImages: MarkingImage[] = [];
        let canEditDates = !isEditMarkingDraft;
        let canChangeSubmitterName = !isEditMarkingDraft;
        let catalogDatesSeen = undefined;
        if (isEditMarkingDraft) {
          const raw = (await getMarkingByIdRaw(editMid).catch(() => null)) as RawMarkingRecordLike | null;
          if (raw) {
            const parsed = markingItemFromRaw(raw, "edit", {
              hasSubregionCounty: subregionCountyEnabled,
            });
            currentCatalogImages = parsed.currentCatalogImages;
            canEditDates = parsed.canEditDates;
            canChangeSubmitterName = parsed.canChangeSubmitterName;
            catalogDatesSeen = parsed.markingDatesSeen;
          }
        }
        const markingItem = markingItemFromSubmission(sub, {
          key: "marking-1",
          currentCatalogImages,
          canEditDates,
          canChangeSubmitterName,
          catalogDatesSeen,
        });
        return {
          batchId: sub.batchId,
          batchNotes: "",
          activeStep: "markings",
          covers: [],
          markings: [markingItem],
          links: [],
          selectedCoverKey: null,
          selectedMarkingKey: markingItem.key,
          removedSubmissionIds: [],
          singleSubmissionContext:
            sub.status !== "draft"
              ? {
                  submissionId: sub.id,
                  status: sub.status,
                  kind: "marking",
                  batchId: sub.batchId,
                  readOnlyBatchLinks: sub.batchLinks,
                }
              : null,
        };
      }

      // Case C: Edit an existing published Marking (/edit/:id)
      if (isMarkingEditRoute && routeMarkingId != null) {
        const raw = (await getMarkingByIdRaw(routeMarkingId)) as unknown as RawMarkingRecordLike | null;
        if (!raw) throw new Error(`Marking #${routeMarkingId} not found.`);
        const markingItem = markingItemFromRaw(raw, "edit", {
          key: "marking-1",
          hasSubregionCounty: subregionCountyEnabled,
        });
        return {
          batchId: null,
          batchNotes: "",
          activeStep: "markings",
          covers: [],
          markings: [markingItem],
          links: [],
          selectedCoverKey: null,
          selectedMarkingKey: markingItem.key,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Case D: Edit an existing published Cover (/record/:id/cover/:coverId/edit or /covers/:coverId/edit)
      if (isCoverEditRoute && routeCoverId != null) {
        let citationsFailed = false;
        const [detail, imgs, citations, cmLinks] = await Promise.all([
          getCoverById(routeCoverId),
          getImagesForSubject({ subjectType: "COVER", subjectId: routeCoverId }),
          listCitationsForSubject({ subjectType: "COVER", subjectId: routeCoverId }).catch(() => {
            citationsFailed = true;
            return [];
          }),
          getCoverMarkingsByCover(routeCoverId).catch(() => ({ links: [], error: null })),
        ]);
        if (!detail) throw new Error(`Cover #${routeCoverId} not found.`);
        if (citationsFailed && !cancelled) {
          setCitationsLoadError("Could not load Citations. Reload before saving.");
        }

        const matchingCm =
          routeMarkingId != null
            ? cmLinks.links.find((l) => l.markingId === routeMarkingId) ?? null
            : cmLinks.links[0] ?? null;
        const coverItem = coverItemFromDetail(detail, "edit", imgs, citations, {
          key: "cover-1",
          editCoverMarkingId: matchingCm?.id ?? null,
        });

        const markings: WorkflowMarkingItem[] = [];
        const links: WorkflowLink[] = [];
        const uniqueMarkingIds: number[] = [...new Set(cmLinks.links.map((l) => l.markingId))];
        const markingRecords = await Promise.all(
          uniqueMarkingIds.map(async (mid) => {
            const [raw, rec] = await Promise.all([
              getMarkingByIdRaw(mid).catch(() => null),
              getMarkingById(mid).catch(() => null),
            ]);
            return { mid, raw: raw as unknown as RawMarkingRecordLike | null, rec };
          }),
        );
        const byMid = new Map(markingRecords.map((x) => [x.mid, x]));
        for (const cm of cmLinks.links) {
          const found = byMid.get(cm.markingId);
          const mKey = nextWorkflowKey("marking");
          const mItem = found?.raw
            ? markingItemFromRaw(found.raw, "existing", {
                key: mKey,
                existingRecord: found.rec,
                hasSubregionCounty: subregionCountyEnabled,
              })
            : createBlankMarking(mKey, {
                mode: "existing",
                markingId: cm.markingId,
                state: found?.rec?.stateAbbrev || found?.rec?.state || "",
                town: found?.rec?.town || "",
                type: found?.rec?.type || "TOWNMARK",
                inscriptionTxt: found?.rec?.inscriptionTxt || "",
                catalogCode: found?.rec?.code || "",
                existingRecord: found?.rec ?? null,
              });
          markings.push(mItem);
          links.push({
            key: linkKeyFor(coverItem.key, mItem.key),
            coverKey: coverItem.key,
            markingKey: mItem.key,
            isBackstamp: cm.isBackstamp === true,
            placement: cm.placement ?? "",
            existingCoverMarkingId: cm.id,
          });
        }

        return {
          batchId: null,
          batchNotes: "",
          activeStep: "covers",
          covers: [coverItem],
          markings,
          links,
          selectedCoverKey: coverItem.key,
          selectedMarkingKey: markings[0]?.key ?? null,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Case E: Add a New Cover linked to a published Marking (/record/:id/cover/new)
      if (isCoverNewUnderMarkingRoute && routeMarkingId != null) {
        const [rawMarking, rec] = await Promise.all([
          getMarkingByIdRaw(routeMarkingId).catch(() => null),
          getMarkingById(routeMarkingId).catch(() => null),
        ]);
        const markingItem = rawMarking
          ? markingItemFromRaw(rawMarking as RawMarkingRecordLike, "existing", {
              key: "marking-1",
              existingRecord: rec,
              hasSubregionCounty: subregionCountyEnabled,
            })
          : createBlankMarking("marking-1", {
              mode: "existing",
              markingId: routeMarkingId,
              state: rec?.stateAbbrev || rec?.state || "",
              town: rec?.town || "",
              type: rec?.type || "TOWNMARK",
              inscriptionTxt: rec?.inscriptionTxt || "",
              catalogCode: rec?.code || "",
              existingRecord: rec,
            });

        let coverItem = createBlankCover("cover-1");
        let copiedBackstamp = false;

        if (copyParam != null) {
          const [detail, citations, markingCovers] = await Promise.all([
            getCoverById(copyParam).catch(() => null),
            listCitationsForSubject({ subjectType: "COVER", subjectId: copyParam }).catch(() => []),
            getMarkingCovers(routeMarkingId).catch(() => ({ covers: [] as AssociatedCover[] })),
          ]);
          const matchedAssoc = markingCovers.covers.find(
            (c) => (c.coverDetails?.id ?? c.id) === copyParam,
          );
          if (detail) {
            coverItem = coverItemCopyFromDetail(detail, citations, { key: "cover-1" });
          } else if (matchedAssoc?.coverDetails) {
            coverItem = coverItemCopyFromDetail(
              {
                ...matchedAssoc.coverDetails,
                thumbnailUrl: matchedAssoc.defaultImageUrl ?? null,
                associatedMarkingsSummary: [],
                isRemoved: false,
                canRemove: false,
                createdDate: "",
                modifiedDate: "",
                displaySubmitterName: matchedAssoc.coverDetails.displaySubmitterName ?? false,
                canChangeSubmitterName: true,
                submitterName: null,
              } as CoverDetail,
              citations,
              { key: "cover-1" },
            );
          }
          copiedBackstamp = matchedAssoc?.isBackstamp === true;
        }

        const carried = sourceMarkingImageFromState(location.state);
        if (carried) {
          const carriedImg = markingImageFromSourceMarkingImage(carried, routeMarkingId);
          const carriedTile: WorkflowGalleryItem = {
            kind: "existing",
            key: normalizeImageUrl(carriedImg.imageUrl) || `carried-${carried.imageId}`,
            img: carriedImg,
          };
          coverItem = {
            ...coverItem,
            gallery: insertCarriedTile(coverItem.gallery, carriedTile, carried.position),
          };
        }

        const link: WorkflowLink = {
          key: linkKeyFor(coverItem.key, markingItem.key),
          coverKey: coverItem.key,
          markingKey: markingItem.key,
          isBackstamp: copiedBackstamp,
          placement: "",
          existingCoverMarkingId: null,
        };

        return {
          batchId: null,
          batchNotes: "",
          activeStep: "covers",
          covers: [coverItem],
          markings: [markingItem],
          links: [link],
          selectedCoverKey: coverItem.key,
          selectedMarkingKey: markingItem.key,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Case F: Create Similar Marking (/contribute?copy=:markingId)
      if (copyParam != null) {
        const raw = (await getMarkingByIdRaw(copyParam)) as unknown as RawMarkingRecordLike | null;
        if (!raw) throw new Error(`Marking #${copyParam} not found.`);
        const copied = markingItemCopyFromRaw(raw, {
          key: "marking-1",
          hasSubregionCounty: subregionCountyEnabled,
        });
        return {
          batchId: null,
          batchNotes: "",
          activeStep: "markings",
          covers: [],
          markings: [copied],
          links: [],
          selectedCoverKey: null,
          selectedMarkingKey: copied.key,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Case G: Create Similar Cover from an unlinked Cover (/contribute?copyCover=:coverId)
      if (copyCoverParam != null) {
        const [detail, citations] = await Promise.all([
          getCoverById(copyCoverParam),
          listCitationsForSubject({ subjectType: "COVER", subjectId: copyCoverParam }).catch(() => []),
        ]);
        if (!detail) throw new Error(`Cover #${copyCoverParam} not found.`);
        const copied = coverItemCopyFromDetail(detail, citations, { key: "cover-1" });
        return {
          batchId: null,
          batchNotes: "",
          activeStep: "covers",
          covers: [copied],
          markings: [],
          links: [],
          selectedCoverKey: copied.key,
          selectedMarkingKey: null,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Case H: Standalone Marking start (/contribute?step=markings)
      if (stepParam === "markings") {
        const blankMarking = createBlankMarking("marking-1");
        if (isNewMarkingMode) {
          const blankCover = createBlankCover("cover-1");
          return {
            batchId: null,
            batchNotes: "",
            activeStep: "markings",
            covers: [blankCover],
            markings: [blankMarking],
            links: [
              {
                key: linkKeyFor(blankCover.key, blankMarking.key),
                coverKey: blankCover.key,
                markingKey: blankMarking.key,
                isBackstamp: false,
                placement: "",
                existingCoverMarkingId: null,
              },
            ],
            selectedCoverKey: blankCover.key,
            selectedMarkingKey: blankMarking.key,
            removedSubmissionIds: [],
            singleSubmissionContext: null,
          };
        }
        return {
          batchId: null,
          batchNotes: "",
          activeStep: "markings",
          covers: [],
          markings: [blankMarking],
          links: [],
          selectedCoverKey: null,
          selectedMarkingKey: blankMarking.key,
          removedSubmissionIds: [],
          singleSubmissionContext: null,
        };
      }

      // Default: /contribute starts on Step 1 (Covers) with 1 blank New Cover.
      return createInitialWorkflowState();
    };

    void hydrate()
      .then((nextState) => {
        if (!cancelled) {
          unhydratedExistingMarkingKeys.current.clear();
          setWorkflow(nextState);
          const initialMarking = nextState.markings.find(
            (m) => m.key === nextState.selectedMarkingKey,
          );
          setExpandedMarkingKey(
            initialMarking && initialMarking.mode !== "existing" ? initialMarking.key : null,
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(getApiErrorMessage(err, "Could not load submission workflow."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    batchParam,
    editSubmissionParam,
    copyParam,
    copyCoverParam,
    stepParam,
    isNewMarkingMode,
    isMarkingEditRoute,
    isCoverEditRoute,
    isCoverNewUnderMarkingRoute,
    routeMarkingId,
    routeCoverId,
    location.state,
    subregionCountyEnabled,
  ]);

  // 3. Load sibling Covers for SimilarEntriesPanel when the active Cover links to a published Marking.
  const selectedCover = useMemo(
    () => workflow.covers.find((c) => c.key === workflow.selectedCoverKey) ?? workflow.covers[0] ?? null,
    [workflow.covers, workflow.selectedCoverKey],
  );
  const selectedCoverIndex = useMemo(
    () => (selectedCover ? workflow.covers.findIndex((c) => c.key === selectedCover.key) : -1),
    [workflow.covers, selectedCover],
  );
  const selectedCoverPrimaryMarkingId = useMemo(() => {
    if (!selectedCover) return null;
    for (const link of workflow.links) {
      if (link.coverKey !== selectedCover.key) continue;
      const m = workflow.markings.find((item) => item.key === link.markingKey);
      if (m?.markingId != null) return m.markingId;
    }
    return null;
  }, [selectedCover, workflow.links, workflow.markings]);

  useEffect(() => {
    const mid = selectedCoverPrimaryMarkingId;
    if (mid == null || fetchedSiblingMarkingIds.current.has(mid)) return;
    fetchedSiblingMarkingIds.current.add(mid);
    let cancelled = false;
    void getMarkingCovers(mid)
      .then((res) => {
        if (!cancelled) {
          setSiblingCoversByMarkingId((prev) => ({ ...prev, [mid]: res.covers }));
        }
      })
      .catch(() => {
        // Advisory panel only.
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCoverPrimaryMarkingId]);

  // Derived active Marking and Cover context on Step 2.
  const selectedMarking = useMemo(
    () =>
      workflow.markings.find((m) => m.key === workflow.selectedMarkingKey) ??
      workflow.markings[0] ??
      null,
    [workflow.markings, workflow.selectedMarkingKey],
  );

  // Active Cover on Step 2: use the explicitly selected Cover, or the first Cover
  // linked to the selected Marking. Returns null when editing a standalone Marking.
  const step2ActiveCover = useMemo(() => {
    if (workflow.selectedCoverKey) {
      const explicit = workflow.covers.find((c) => c.key === workflow.selectedCoverKey);
      if (explicit) return explicit;
    }
    if (selectedMarking) {
      const link = workflow.links.find((l) => l.markingKey === selectedMarking.key);
      if (link) {
        return workflow.covers.find((c) => c.key === link.coverKey) ?? null;
      }
      return null;
    }
    return workflow.covers[0] ?? null;
  }, [workflow.selectedCoverKey, workflow.covers, selectedMarking, workflow.links]);

  const step2ActiveCoverIndex = useMemo(
    () =>
      step2ActiveCover
        ? workflow.covers.findIndex((c) => c.key === step2ActiveCover.key)
        : -1,
    [workflow.covers, step2ActiveCover],
  );

  // Active Marking on Step 2: when a Cover container is open, only show a Marking
  // that belongs to that Cover so unrelated Markings never appear inside it.
  const step2ActiveMarking = useMemo(() => {
    if (!step2ActiveCover) return selectedMarking;
    const linkedKeys = new Set(
      workflow.links
        .filter((l) => l.coverKey === step2ActiveCover.key)
        .map((l) => l.markingKey),
    );
    if (selectedMarking && linkedKeys.has(selectedMarking.key)) {
      return selectedMarking;
    }
    return workflow.markings.find((m) => linkedKeys.has(m.key)) ?? null;
  }, [step2ActiveCover, selectedMarking, workflow.links, workflow.markings]);

  const step2ActiveMarkingIndex = useMemo(
    () =>
      step2ActiveMarking
        ? workflow.markings.findIndex((m) => m.key === step2ActiveMarking.key)
        : -1,
    [workflow.markings, step2ActiveMarking],
  );

  const linkedCoverImagesForMarking = useCallback(
    (markingKey: string): LinkedCoverImageOption[] => {
      const linkedCoverKeys = new Set(
        workflow.links.filter((l) => l.markingKey === markingKey).map((l) => l.coverKey),
      );
      const out: LinkedCoverImageOption[] = [];
      workflow.covers.forEach((cover, idx) => {
        if (!linkedCoverKeys.has(cover.key)) return;
        const label = coverDisplayTitle(cover, idx);
        cover.gallery.forEach((item, imgIdx) => {
          const url =
            item.kind === "pending"
              ? item.upload.previewUrl
              : normalizeImageUrl(item.img.imageUrl);
          if (!url) return;
          const filename =
            item.kind === "pending"
              ? item.upload.file.name
              : item.img.originalFilename || `cover-${idx + 1}-image-${imgIdx + 1}.png`;
          out.push({ coverKey: cover.key, coverLabel: label, imageUrl: url, filename });
        });
      });
      return out;
    },
    [workflow.links, workflow.covers],
  );

  // In new-marking mode, drop the optional blank Cover if untouched so
  // standalone Marking submissions validate, review, and submit cleanly.
  const effectiveWorkflow = useMemo(
    () => (isNewMarkingMode ? pruneUntouchedOptionalCovers(workflow) : workflow),
    [isNewMarkingMode, workflow],
  );

  // Validation across the whole workflow.
  const validation = useMemo(
    () => validateWorkflowBatch(effectiveWorkflow, { isEditor }),
    [effectiveWorkflow, isEditor],
  );
  const displayedCoverErrors = useMemo(
    () => (showValidation ? validation.coverErrors : {}),
    [showValidation, validation.coverErrors],
  );
  const displayedMarkingErrors = useMemo(
    () => (showValidation ? validation.markingErrors : {}),
    [showValidation, validation.markingErrors],
  );

  const coverErrorTotal = useMemo(
    () =>
      Object.values(displayedCoverErrors).reduce(
        (sum, err) => sum + countObjectErrors(err as Record<string, unknown>),
        0,
      ),
    [displayedCoverErrors],
  );
  const markingErrorTotal = useMemo(
    () =>
      Object.values(displayedMarkingErrors).reduce(
        (sum, err) => sum + countObjectErrors(err as Record<string, unknown>),
        0,
      ),
    [displayedMarkingErrors],
  );

  // State mutation helpers.
  const mutateWorkflow = useCallback((updater: (prev: WorkflowState) => WorkflowState) => {
    setWorkflow(updater);
    setDirty(true);
    setSubmitError(null);
  }, []);

  const hydrateExistingMarkingIfNeeded = useCallback(
    (markingKey: string) => {
      if (!unhydratedExistingMarkingKeys.current.has(markingKey)) return;
      const target = workflow.markings.find((m) => m.key === markingKey);
      if (!target || target.markingId == null) {
        unhydratedExistingMarkingKeys.current.delete(markingKey);
        return;
      }
      unhydratedExistingMarkingKeys.current.delete(markingKey);
      setHydratingMarkingKey(markingKey);
      void getMarkingByIdRaw(target.markingId)
        .then((raw) => {
          if (!raw) return;
          const hydrated = markingItemFromRaw(raw as unknown as RawMarkingRecordLike, "existing", {
            key: markingKey,
            existingRecord: target.existingRecord,
            hasSubregionCounty: subregionCountyEnabled,
          });
          setWorkflow((prev) => ({
            ...prev,
            markings: prev.markings.map((m) =>
              m.key === markingKey
                ? { ...hydrated, mode: m.mode, submissionId: m.submissionId }
                : m,
            ),
          }));
        })
        .catch(() => {
          // Keep basic fields loaded from search result if detail fetch fails.
        })
        .finally(() => {
          setHydratingMarkingKey((cur) => (cur === markingKey ? null : cur));
        });
    },
    [workflow.markings, subregionCountyEnabled],
  );

  const handleSelectStep = useCallback(
    (step: WorkflowStep) => {
      if (step === "markings" && workflow.markings.length === 0) {
        const nextMarking = createBlankMarking(nextWorkflowKey("marking"));
        setWorkflow((prev) => {
          if (prev.markings.length > 0) {
            return { ...prev, activeStep: "markings" };
          }
          const targetCoverKey = prev.selectedCoverKey ?? prev.covers[0]?.key ?? null;
          const nextLinks = targetCoverKey
            ? [
                ...prev.links,
                {
                  key: linkKeyFor(targetCoverKey, nextMarking.key),
                  coverKey: targetCoverKey,
                  markingKey: nextMarking.key,
                  isBackstamp: false,
                  placement: "",
                  existingCoverMarkingId: null,
                },
              ]
            : prev.links;
          return {
            ...prev,
            activeStep: "markings",
            markings: [nextMarking],
            links: nextLinks,
            selectedCoverKey: targetCoverKey,
            selectedMarkingKey: nextMarking.key,
          };
        });
        setExpandedMarkingKey(nextMarking.key);
        return;
      }
      setWorkflow((prev) => {
        let nextSelectedMarkingKey = prev.selectedMarkingKey;
        if (step === "markings" && !nextSelectedMarkingKey && prev.markings.length > 0) {
          nextSelectedMarkingKey = prev.markings[0].key;
        }
        return {
          ...prev,
          activeStep: step,
          selectedMarkingKey: nextSelectedMarkingKey,
        };
      });
      if (step === "review") {
        setShowValidation(true);
      }
    },
    [workflow.markings.length],
  );

  const handleAddNewCover = useCallback(() => {
    mutateWorkflow((prev) => {
      const next = createBlankCover();
      return {
        ...prev,
        covers: [...prev.covers, next],
        selectedCoverKey: next.key,
        activeStep: "covers",
      };
    });
  }, [mutateWorkflow]);

  const handlePickExistingCover = useCallback(
    (cover: CoverDetail, mode: "existing" | "edit") => {
      void (async () => {
        let citationsFailed = false;
        const [imgs, citations] =
          mode === "edit"
            ? await Promise.all([
                getImagesForSubject({ subjectType: "COVER", subjectId: cover.id }),
                listCitationsForSubject({ subjectType: "COVER", subjectId: cover.id }).catch(
                  () => {
                    citationsFailed = true;
                    return [];
                  },
                ),
              ])
            : [[], []];
        if (citationsFailed) {
          setCitationsLoadError("Could not load Citations. Reload before saving.");
        }
        const item = coverItemFromDetail(cover, mode, imgs, citations);
        mutateWorkflow((prev) => ({
          ...prev,
          covers: [...prev.covers, item],
          selectedCoverKey: item.key,
          activeStep: "covers",
        }));
      })();
    },
    [mutateWorkflow],
  );

  const handleSwitchCoverToEdit = useCallback(
    (coverKey: string) => {
      const target = workflow.covers.find((c) => c.key === coverKey);
      if (!target || target.coverId == null) return;
      void (async () => {
        let citationsFailed = false;
        const [detail, imgs, citations] = await Promise.all([
          getCoverById(target.coverId!),
          getImagesForSubject({ subjectType: "COVER", subjectId: target.coverId! }),
          listCitationsForSubject({ subjectType: "COVER", subjectId: target.coverId! }).catch(
            () => {
              citationsFailed = true;
              return [];
            },
          ),
        ]);
        if (!detail) return;
        if (citationsFailed) {
          setCitationsLoadError("Could not load Citations. Reload before saving.");
        }
        const hydrated = coverItemFromDetail(detail, "edit", imgs, citations, { key: coverKey });
        mutateWorkflow((prev) => ({
          ...prev,
          covers: prev.covers.map((c) =>
            c.key === coverKey
              ? { ...hydrated, submissionId: c.submissionId, routingState: c.routingState }
              : c,
          ),
        }));
      })();
    },
    [workflow.covers, mutateWorkflow],
  );

  const handleDuplicateCover = useCallback(
    (coverKey: string) => {
      mutateWorkflow((prev) => {
        const source = prev.covers.find((c) => c.key === coverKey);
        if (!source) return prev;
        const copy = createBlankCover(nextWorkflowKey("cover"), {
          mode: "new",
          type: source.type,
          isInstitutional: source.isInstitutional,
          description: source.description,
          referenceWorkIds: [...source.referenceWorkIds],
          referenceDetailsById: { ...source.referenceDetailsById },
          copySourceLabel: `Duplicated from ${coverDisplayTitle(source, prev.covers.indexOf(source))}`,
        });
        return {
          ...prev,
          covers: [...prev.covers, copy],
          selectedCoverKey: copy.key,
          activeStep: "covers",
        };
      });
    },
    [mutateWorkflow],
  );

  const handleRemoveCover = useCallback(
    (coverKey: string) => {
      mutateWorkflow((prev) => {
        const target = prev.covers.find((c) => c.key === coverKey);
        const nextCovers = prev.covers.filter((c) => c.key !== coverKey);
        const nextLinks = prev.links.filter((l) => l.coverKey !== coverKey);
        const nextRemoved =
          target?.submissionId != null && !prev.removedSubmissionIds.includes(target.submissionId)
            ? [...prev.removedSubmissionIds, target.submissionId]
            : prev.removedSubmissionIds;
        return {
          ...prev,
          covers: nextCovers,
          links: nextLinks,
          selectedCoverKey:
            prev.selectedCoverKey === coverKey ? nextCovers[0]?.key ?? null : prev.selectedCoverKey,
          removedSubmissionIds: nextRemoved,
        };
      });
    },
    [mutateWorkflow],
  );

  // Smart location default: when adding a 2nd+ Marking to a Cover, prefill
  // primary Region, County, and Town from the first Marking already linked to that Cover.
  const handleAddNewMarking = useCallback(
    (coverKey: string | null): string => {
      const nextKey = nextWorkflowKey("marking");
      mutateWorkflow((prev) => {
        let defaultLocation: Partial<WorkflowMarkingItem> = {};
        if (coverKey) {
          const firstLink = prev.links.find((l) => l.coverKey === coverKey);
          const firstMarking = firstLink
            ? prev.markings.find((m) => m.key === firstLink.markingKey)
            : undefined;
          if (firstMarking) {
            defaultLocation = {
              state: firstMarking.state,
              countyId: firstMarking.countyId,
              countyName: firstMarking.countyName,
              town: firstMarking.town,
              postOfficeId: firstMarking.postOfficeId,
            };
          }
        }
        const nextMarking = createBlankMarking(nextKey, defaultLocation);
        const nextLinks = coverKey
          ? [
              ...prev.links,
              {
                key: linkKeyFor(coverKey, nextMarking.key),
                coverKey,
                markingKey: nextMarking.key,
                isBackstamp: false,
                placement: "",
                existingCoverMarkingId: null,
              },
            ]
          : prev.links;
        return {
          ...prev,
          markings: [...prev.markings, nextMarking],
          links: nextLinks,
          selectedCoverKey: coverKey,
          selectedMarkingKey: nextMarking.key,
          activeStep: "markings",
        };
      });
      setExpandedMarkingKey(nextKey);
      return nextKey;
    },
    [mutateWorkflow],
  );

  const handleOpenExistingMarkingPicker = useCallback((coverKey: string | null) => {
    setMarkingPickerTargetCoverKey(coverKey);
    setMarkingPickerOpen(true);
  }, []);

  const handlePickExistingMarkings = useCallback(
    (pickedMarkings: MarkingRecord[]) => {
      if (pickedMarkings.length === 0) return;
      const targetCoverKey = markingPickerTargetCoverKey;
      const prepared = pickedMarkings.map((marking) => ({
        marking,
        item: createBlankMarking(nextWorkflowKey("marking"), {
          mode: "existing",
          markingId: marking.id,
          state: marking.stateAbbrev || marking.state || "",
          town: marking.town || "",
          type: marking.type || "TOWNMARK",
          inscriptionTxt: marking.inscriptionTxt || "",
          shape: marking.shapeName || "",
          color: marking.colorName || "",
          catalogCode: marking.code || "",
          existingRecord: marking,
        }),
      }));

      mutateWorkflow((prev) => {
        const nextMarkings = [...prev.markings];
        const nextLinks = [...prev.links];
        let lastChosenKey: string | null = prev.selectedMarkingKey;

        for (const { marking, item } of prepared) {
          const existingAlready = nextMarkings.find((m) => m.markingId === marking.id);
          const chosenKey = existingAlready ? existingAlready.key : item.key;
          if (!existingAlready) {
            unhydratedExistingMarkingKeys.current.add(chosenKey);
            nextMarkings.push(item);
          }
          if (targetCoverKey) {
            const lk = linkKeyFor(targetCoverKey, chosenKey);
            if (!nextLinks.some((l) => l.key === lk)) {
              nextLinks.push({
                key: lk,
                coverKey: targetCoverKey,
                markingKey: chosenKey,
                isBackstamp: false,
                placement: "",
                existingCoverMarkingId: null,
              });
            }
          }
          lastChosenKey = chosenKey;
        }

        return {
          ...prev,
          markings: nextMarkings,
          links: nextLinks,
          selectedCoverKey: targetCoverKey,
          selectedMarkingKey: lastChosenKey,
          activeStep: prev.activeStep === "review" ? "review" : "markings",
        };
      });
      // Existing Markings are added collapsed by default.
      setExpandedMarkingKey(null);
    },
    [markingPickerTargetCoverKey, mutateWorkflow],
  );

  const handleDuplicateMarking = useCallback(
    (markingKey: string) => {
      const copyKey = nextWorkflowKey("marking");
      mutateWorkflow((prev) => {
        const source = prev.markings.find((m) => m.key === markingKey);
        if (!source) return prev;
        const copy = createBlankMarking(copyKey, {
          mode: "new",
          state: source.state,
          countyId: source.countyId,
          countyName: source.countyName,
          town: source.town,
          postOfficeId: source.postOfficeId,
          type: source.type,
          inscriptionTxt: source.inscriptionTxt,
          isManuscript: source.isManuscript,
          shape: source.shape,
          shapeId: source.shapeId,
          widthMm: source.widthMm,
          heightMm: source.heightMm,
          color: source.color,
          colorId: source.colorId,
          letteringId: source.letteringId,
          impression: source.impression,
          isIrreg: source.isIrreg,
          rateVal: source.rateVal,
          dateFmt: source.dateFmt,
          description: source.description,
          referenceWorkIds: [...source.referenceWorkIds],
          referenceDetailsById: { ...source.referenceDetailsById },
        });
        // Attach duplicate to the same active Cover if on a Cover group.
        const sourceLink = prev.links.find((l) => l.markingKey === markingKey);
        const nextLinks = sourceLink
          ? [
              ...prev.links,
              {
                key: linkKeyFor(sourceLink.coverKey, copy.key),
                coverKey: sourceLink.coverKey,
                markingKey: copy.key,
                isBackstamp: false,
                placement: "",
                existingCoverMarkingId: null,
              },
            ]
          : prev.links;
        return {
          ...prev,
          markings: [...prev.markings, copy],
          links: nextLinks,
          selectedMarkingKey: copy.key,
          activeStep: "markings",
        };
      });
      setExpandedMarkingKey(copyKey);
    },
    [mutateWorkflow],
  );

  const handleRemoveMarking = useCallback(
    (markingKey: string) => {
      unhydratedExistingMarkingKeys.current.delete(markingKey);
      mutateWorkflow((prev) => {
        const target = prev.markings.find((m) => m.key === markingKey);
        const nextMarkings = prev.markings.filter((m) => m.key !== markingKey);
        const nextLinks = prev.links.filter((l) => l.markingKey !== markingKey);
        const nextRemoved =
          target?.submissionId != null && !prev.removedSubmissionIds.includes(target.submissionId)
            ? [...prev.removedSubmissionIds, target.submissionId]
            : prev.removedSubmissionIds;
        return {
          ...prev,
          markings: nextMarkings,
          links: nextLinks,
          selectedMarkingKey:
            prev.selectedMarkingKey === markingKey
              ? nextMarkings[0]?.key ?? null
              : prev.selectedMarkingKey,
          removedSubmissionIds: nextRemoved,
        };
      });
      setExpandedMarkingKey((cur) => (cur === markingKey ? null : cur));
    },
    [mutateWorkflow],
  );

  // Move a cover-like scan uploaded in Step 2 directly into Step 1 (Covers).
  const handleMoveImageToCover = useCallback(
    (file: File, description: string) => {
      const previewUrl = URL.createObjectURL(file);
      const uploadTile: WorkflowGalleryItem = {
        kind: "pending",
        key: `moved-${Date.now()}-${file.name}`,
        upload: {
          key: `moved-${Date.now()}-${file.name}`,
          file,
          tracing: false,
          previewUrl,
          description,
        },
      };
      mutateWorkflow((prev) => {
        const targetCover =
          prev.covers.find((c) => c.key === prev.selectedCoverKey && c.mode !== "existing") ??
          prev.covers.find((c) => c.mode !== "existing");
        if (targetCover) {
          return {
            ...prev,
            covers: prev.covers.map((c) =>
              c.key === targetCover.key
                ? { ...c, noCoverImage: false, gallery: [...c.gallery, uploadTile] }
                : c,
            ),
            selectedCoverKey: targetCover.key,
            activeStep: "covers",
          };
        }
        const newCover = createBlankCover(nextWorkflowKey("cover"), {
          gallery: [uploadTile],
        });
        const nextLinks =
          prev.selectedMarkingKey != null
            ? [
                ...prev.links,
                {
                  key: linkKeyFor(newCover.key, prev.selectedMarkingKey),
                  coverKey: newCover.key,
                  markingKey: prev.selectedMarkingKey,
                  isBackstamp: false,
                  placement: "",
                  existingCoverMarkingId: null,
                },
              ]
            : prev.links;
        return {
          ...prev,
          covers: [...prev.covers, newCover],
          links: nextLinks,
          selectedCoverKey: newCover.key,
          activeStep: "covers",
        };
      });
      toast({
        title: "Moved image to Step 1 (Covers)",
        description: "Review the Cover details in Step 1, then return to Step 2 for its Markings.",
      });
    },
    [mutateWorkflow, toast],
  );

  // Save Draft / Submit / Submit & Approve execution.
  const runWorkflowAction = useCallback(
    async (mode: "draft" | "submit" | "submit-and-approve") => {
      if (referenceWorksLoading || referenceWorksError || citationsLoadError) {
        toast({
          title: citationsLoadError ? "Citations are not ready" : "Reference Works are not ready",
          description:
            citationsLoadError ??
            referenceWorksError ??
            "Wait for Reference Works to finish loading.",
          variant: "destructive",
        });
        return;
      }
      if (!user) {
        toast({
          title: "Sign in required",
          description: "Please sign in before saving or submitting.",
          variant: "destructive",
        });
        return;
      }
      if (mode !== "draft") {
        setShowValidation(true);
        if (!validation.valid) {
          setSubmitError("Fix the highlighted items before submitting.");
          return;
        }
      }

      setSubmitting(true);
      setSubmitError(null);
      try {
        const outcome = await executeWorkflowAction(effectiveWorkflow, {
          mode,
          isEditor,
          onProgress: setProgress,
        });

        if (outcome.kind === "draft") {
          setWorkflow((prev) => ({
            ...prev,
            batchId: outcome.batchId ?? prev.batchId,
            removedSubmissionIds: [],
            covers: prev.covers.map((c) =>
              outcome.submissionIdsByKey[c.key] != null
                ? { ...c, submissionId: outcome.submissionIdsByKey[c.key] }
                : c,
            ),
            markings: prev.markings.map((m) =>
              outcome.submissionIdsByKey[m.key] != null
                ? { ...m, submissionId: outcome.submissionIdsByKey[m.key] }
                : m,
            ),
          }));
          setDirty(false);
          toast({
            title: "Draft saved",
            description:
              outcome.batchId != null
                ? `Draft Batch #${outcome.batchId} is saved in your Dashboard.`
                : "Your draft is saved in your Dashboard.",
          });
          return;
        }

        if (outcome.kind === "submitted") {
          setDirty(false);
          const count = outcome.submissionIds.length;
          toast({
            title: "Submission received",
            description:
              count > 1
                ? `${count} Entries were submitted for Editor review.`
                : "Your submission has been sent for Editor review.",
          });
          navigate(returnFromState ?? "/dashboard");
          return;
        }

        if (outcome.kind === "approved-single") {
          setDirty(false);
          toast({
            title: "Submitted and approved",
            description: "The Entry is approved and published to the catalog.",
          });
          if (outcome.entryKind === "cover" && outcome.result.coverId != null) {
            const firstLinkedMid = selectedCoverPrimaryMarkingId ?? routeMarkingId;
            navigate(
              firstLinkedMid != null
                ? `/record/${firstLinkedMid}/cover/${outcome.result.coverId}`
                : `/covers/${outcome.result.coverId}`,
            );
          } else if (outcome.result.markingId != null) {
            navigate(`/record/${outcome.result.markingId}`);
          } else {
            navigate(returnFromState ?? "/dashboard");
          }
          return;
        }

        if (outcome.kind === "approved-single-refused") {
          setDirty(false);
          toast({
            title: "Submitted, but not approved",
            description: `It is waiting in the review queue. ${outcome.error}`,
            variant: "destructive",
          });
          navigate("/dashboard");
          return;
        }

        // Multi-Entry Editor Submit & Approve summary stays on Review step.
        setDirty(false);
        setBatchApproveOutcome(outcome);
        toast({
          title:
            outcome.failedCount === 0
              ? `Submitted and approved ${outcome.approvedCount} Entries`
              : `Approved ${outcome.approvedCount} Entries; ${outcome.failedCount} pending review`,
        });
      } catch (err) {
        const message = getApiErrorMessage(err, "Could not complete request.");
        setSubmitError(message);
        toast({
          title: mode === "draft" ? "Could not save draft" : "Submission failed",
          description: message,
          variant: "destructive",
        });
      } finally {
        setSubmitting(false);
        setProgress(null);
      }
    },
    [
      referenceWorksLoading,
      referenceWorksError,
      citationsLoadError,
      user,
      validation.valid,
      effectiveWorkflow,
      isEditor,
      toast,
      navigate,
      returnFromState,
      selectedCoverPrimaryMarkingId,
      routeMarkingId,
    ],
  );

  const handleCancel = useCallback(() => {
    if (returnFromState) {
      navigate(returnFromState);
      return;
    }
    if (routeMarkingId != null && (isCoverNewUnderMarkingRoute || isMarkingEditRoute)) {
      navigate(`/record/${routeMarkingId}`);
      return;
    }
    if (routeCoverId != null && isCoverEditRoute) {
      navigate(
        routeMarkingId != null
          ? `/record/${routeMarkingId}/cover/${routeCoverId}`
          : `/covers/${routeCoverId}`,
      );
      return;
    }
    navigate("/dashboard");
  }, [
    navigate,
    returnFromState,
    routeMarkingId,
    routeCoverId,
    isCoverNewUnderMarkingRoute,
    isMarkingEditRoute,
    isCoverEditRoute,
  ]);

  const handleStartAnother = useCallback(() => {
    unhydratedExistingMarkingKeys.current.clear();
    setWorkflow(createInitialWorkflowState());
    setExpandedMarkingKey(null);
    setBatchApproveOutcome(null);
    setShowValidation(false);
    setSubmitError(null);
    setDirty(false);
    navigate("/contribute", { replace: true });
  }, [navigate]);

  const excludeCoverIds = useMemo(
    () => workflow.covers.map((c) => c.coverId).filter((id): id is number => id != null),
    [workflow.covers],
  );
  const excludeMarkingIds = useMemo(() => {
    if (!markingPickerTargetCoverKey) return [];
    const linkedMarkingKeys = new Set(
      workflow.links
        .filter((l) => l.coverKey === markingPickerTargetCoverKey)
        .map((l) => l.markingKey),
    );
    return workflow.markings
      .filter((m) => linkedMarkingKeys.has(m.key) && m.markingId != null)
      .map((m) => m.markingId as number);
  }, [markingPickerTargetCoverKey, workflow.links, workflow.markings]);

  const selectedCoverLocation = useMemo(() => {
    if (!selectedCover) return null;
    const isFromMarkingImage =
      sourceMarkingImageFromState(location.state) != null ||
      selectedCover.gallery.some(
        (item) => item.kind === "existing" && item.img.subjectType === "MARKING",
      );
    if (!isFromMarkingImage) return null;
    const firstLink = workflow.links.find((l) => l.coverKey === selectedCover.key);
    const linkedMarking = firstLink
      ? workflow.markings.find((m) => m.key === firstLink.markingKey)
      : undefined;
    if (!linkedMarking) return null;
    const town = (linkedMarking.existingRecord?.town || linkedMarking.town || "").trim();
    const state = (
      linkedMarking.existingRecord?.state ||
      linkedMarking.state ||
      linkedMarking.existingRecord?.stateAbbrev ||
      ""
    ).trim();
    const parts = [town, state].filter(Boolean);
    return parts.length > 0 ? parts.join(", ") : null;
  }, [selectedCover, location.state, workflow.links, workflow.markings]);

  // Ensure every Cover's routingState stays sensible when candidate Regions change.
  const handleChangeCoverRoutingState = useCallback(
    (coverKey: string, routingState: string) => {
      mutateWorkflow((prev) => ({
        ...prev,
        covers: prev.covers.map((c) =>
          c.key === coverKey ? { ...c, routingState } : c,
        ),
      }));
    },
    [mutateWorkflow],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
        <Footer />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <div className="flex-1 bg-background">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <Card className="border-destructive/50">
              <CardContent className="pt-6 space-y-4">
                <p className="text-destructive">{loadError}</p>
                <Button variant="outline" onClick={handleCancel}>
                  Back
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  const siblingCovers =
    selectedCoverPrimaryMarkingId != null
      ? siblingCoversByMarkingId[selectedCoverPrimaryMarkingId] ?? []
      : [];
  const selectedCoverLinkedMarkingCount = selectedCover
    ? workflow.links.filter((l) => l.coverKey === selectedCover.key).length
    : 0;

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main className="flex-1 bg-background">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground">
            {workflow.activeStep === "markings"
              ? isNewMarkingMode
                ? "Add New Marking"
                : "Markings"
              : "Add Cover"}
          </h1>

          <WorkflowStepper
            activeStep={workflow.activeStep}
            coverCount={workflow.covers.length}
            markingCount={workflow.markings.length}
            coverErrorCount={coverErrorTotal}
            markingErrorCount={markingErrorTotal}
            saving={submitting}
            dirty={dirty}
            batchId={workflow.batchId}
            onSelectStep={handleSelectStep}
            onSaveDraft={() => void runWorkflowAction("draft")}
            onCancel={handleCancel}
          />

          {workflow.activeStep === "covers" && (
            <div className="flex flex-col lg:flex-row gap-6 items-start">
              <BatchItemRail
                step="covers"
                covers={workflow.covers}
                markings={workflow.markings}
                links={workflow.links}
                selectedCoverKey={selectedCover?.key ?? null}
                selectedMarkingKey={selectedMarking?.key ?? null}
                coverErrors={displayedCoverErrors}
                markingErrors={displayedMarkingErrors}
                disabled={submitting}
                showAddCoverButtons={!isCoverNewUnderMarkingRoute && !isNewMarkingMode}
                onSelectCover={(key) =>
                  setWorkflow((prev) => ({ ...prev, selectedCoverKey: key }))
                }
                onSelectMarking={(key) =>
                  setWorkflow((prev) => ({
                    ...prev,
                    selectedMarkingKey: key,
                    activeStep: "markings",
                  }))
                }
                onAddNewCover={handleAddNewCover}
                onAddExistingCover={() => setCoverPickerOpen(true)}
                onDuplicateCover={handleDuplicateCover}
                onRemoveCover={handleRemoveCover}
                onAddNewMarking={handleAddNewMarking}
                onAddExistingMarking={handleOpenExistingMarkingPicker}
                onDuplicateMarking={handleDuplicateMarking}
                onRemoveMarking={handleRemoveMarking}
              />

              <div className="flex-1 min-w-0 w-full space-y-4">
                {selectedCover ? (
                  <CoverStepEditor
                    cover={selectedCover}
                    coverIndex={selectedCoverIndex}
                    errors={displayedCoverErrors[selectedCover.key] ?? {}}
                    referenceWorks={referenceWorks}
                    referenceWorksLoading={referenceWorksLoading}
                    referenceWorksError={referenceWorksError ?? citationsLoadError}
                    siblingCovers={siblingCovers}
                    siblingMarkingId={selectedCoverPrimaryMarkingId}
                    linkedMarkingCount={selectedCoverLinkedMarkingCount}
                    readOnlyLocation={selectedCoverLocation}
                    regionLabel={resolveSiteBrand(siteInfo).regionLabel}
                    disabled={submitting}
                    onChange={(updater) =>
                      mutateWorkflow((prev) => ({
                        ...prev,
                        covers: prev.covers.map((c) =>
                          c.key === selectedCover.key ? updater(c) : c,
                        ),
                      }))
                    }
                    onSwitchToEdit={() => handleSwitchCoverToEdit(selectedCover.key)}
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-border p-8 text-center space-y-3">
                    <p className="text-sm text-muted-foreground">
                      No Covers in this batch yet. Add a Cover here, or skip directly to Step 2
                      for standalone Markings.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button type="button" onClick={handleAddNewCover} disabled={submitting}>
                        <Plus className="mr-2 h-4 w-4" />
                        Add New Cover
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setCoverPickerOpen(true)}
                        disabled={submitting}
                      >
                        Add Existing Cover
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  <div className="text-xs text-muted-foreground">
                    {selectedCover && candidateRegionsForCover(selectedCover, workflow).length > 1
                      ? "This Cover spans multiple Regions; choose its routing Collection on Review."
                      : null}
                  </div>
                  <Button
                    type="button"
                    onClick={() => handleSelectStep("markings")}
                    disabled={submitting}
                  >
                    Next: Markings
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}

          {workflow.activeStep === "markings" && (
            <div className="flex flex-col lg:flex-row gap-6 items-start">
              <BatchItemRail
                step="markings"
                covers={workflow.covers}
                markings={workflow.markings}
                links={workflow.links}
                selectedCoverKey={step2ActiveCover?.key ?? null}
                selectedMarkingKey={step2ActiveMarking?.key ?? null}
                coverErrors={displayedCoverErrors}
                markingErrors={displayedMarkingErrors}
                disabled={submitting}
                showStandaloneMarkings={!isCoverNewUnderMarkingRoute && !isNewMarkingMode}
                showStandaloneMarkingsControls={!isMarkingEditRoute}
                showCoverMarkingButtons={!isCoverNewUnderMarkingRoute && !isNewMarkingMode}
                onSelectCover={(key) => {
                  const firstLinked = workflow.links.find((l) => l.coverKey === key);
                  const firstMarking = firstLinked
                    ? workflow.markings.find((m) => m.key === firstLinked.markingKey)
                    : null;
                  setWorkflow((prev) => {
                    const link = prev.links.find((l) => l.coverKey === key);
                    return {
                      ...prev,
                      selectedCoverKey: key,
                      selectedMarkingKey: link?.markingKey ?? null,
                    };
                  });
                  setExpandedMarkingKey(
                    firstMarking && firstMarking.mode !== "existing" ? firstMarking.key : null,
                  );
                }}
                onSelectMarking={(key) => {
                  setWorkflow((prev) => {
                    const linkedToCurrentCover =
                      prev.selectedCoverKey != null &&
                      prev.links.some(
                        (l) => l.coverKey === prev.selectedCoverKey && l.markingKey === key,
                      );
                    if (linkedToCurrentCover) {
                      return { ...prev, selectedMarkingKey: key };
                    }
                    const firstLink = prev.links.find((l) => l.markingKey === key);
                    return {
                      ...prev,
                      selectedMarkingKey: key,
                      selectedCoverKey: firstLink?.coverKey ?? null,
                    };
                  });
                  setExpandedMarkingKey(key);
                  hydrateExistingMarkingIfNeeded(key);
                }}
                onAddNewCover={handleAddNewCover}
                onAddExistingCover={() => setCoverPickerOpen(true)}
                onDuplicateCover={handleDuplicateCover}
                onRemoveCover={handleRemoveCover}
                onAddNewMarking={handleAddNewMarking}
                onAddExistingMarking={handleOpenExistingMarkingPicker}
                onDuplicateMarking={handleDuplicateMarking}
                onRemoveMarking={handleRemoveMarking}
              />

              <div className="flex-1 min-w-0 w-full space-y-4">
                {(() => {
                  const renderMarkingEditorBody = (
                    marking: WorkflowMarkingItem,
                    markingIdx: number,
                  ) => {
                    if (hydratingMarkingKey === marking.key) {
                      return (
                        <div className="flex items-center justify-center py-8 text-muted-foreground gap-2">
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                          <span className="text-sm">Loading Marking details...</span>
                        </div>
                      );
                    }
                    return (
                      <MarkingStepEditor
                        marking={marking}
                        markingIndex={markingIdx}
                        errors={displayedMarkingErrors[marking.key] ?? {}}
                        isEditor={isEditor}
                        regionOptions={regionOptions}
                        shapeOptions={shapeOptions}
                        colorOptions={colorOptions}
                        letteringOptions={letteringOptions}
                        dateFormatOptions={dateFormatOptions}
                        referenceWorks={referenceWorks}
                        referenceWorksLoading={referenceWorksLoading}
                        referenceWorksError={referenceWorksError ?? citationsLoadError}
                        linkedCoverImages={linkedCoverImagesForMarking(marking.key)}
                        disabled={submitting}
                        onChange={(updater) =>
                          mutateWorkflow((prev) => ({
                            ...prev,
                            markings: prev.markings.map((m) => {
                              if (m.key !== marking.key) return m;
                              const next = updater(m);
                              if (next === m) return m;
                              return m.mode === "existing" ? { ...next, mode: "edit" } : next;
                            }),
                          }))
                        }
                        onMoveImageToCover={handleMoveImageToCover}
                        autoOpenCoverCrop={autoCropMarkingKey === marking.key}
                        onAutoOpenCoverCropHandled={() => setAutoCropMarkingKey(null)}
                        cropOnly={cropOnlyMarkingKey === marking.key}
                        markingImagesHint={
                          isNewMarkingMode || isMarkingEditRoute
                            ? "(If using a cover to crop marking, go to 1. Covers above.)"
                            : undefined
                        }
                      />
                    );
                  };

                  const handleCropMarkingFromActiveCover = () => {
                    if (!step2ActiveCover) return;
                    const routeMarking =
                      routeMarkingId != null
                        ? workflow.markings.find((m) => m.markingId === routeMarkingId)
                        : undefined;
                    if (routeMarking) {
                      const alreadyLinked = workflow.links.some(
                        (l) =>
                          l.coverKey === step2ActiveCover.key &&
                          l.markingKey === routeMarking.key,
                      );
                      if (!alreadyLinked) {
                        mutateWorkflow((prev) => ({
                          ...prev,
                          links: [
                            ...prev.links,
                            {
                              key: linkKeyFor(step2ActiveCover.key, routeMarking.key),
                              coverKey: step2ActiveCover.key,
                              markingKey: routeMarking.key,
                              isBackstamp: false,
                              placement: "",
                              existingCoverMarkingId: null,
                            },
                          ],
                          selectedMarkingKey: routeMarking.key,
                        }));
                      } else {
                        setWorkflow((prev) => ({
                          ...prev,
                          selectedMarkingKey: routeMarking.key,
                        }));
                      }
                      setCropOnlyMarkingKey(routeMarking.key);
                      setExpandedMarkingKey(routeMarking.key);
                      hydrateExistingMarkingIfNeeded(routeMarking.key);
                      if (step2ActiveCover.gallery.length > 0) {
                        setAutoCropMarkingKey(routeMarking.key);
                      }
                      return;
                    }
                    setCropOnlyMarkingKey(null);
                    const createdKey = handleAddNewMarking(step2ActiveCover.key);
                    if (step2ActiveCover.gallery.length > 0) {
                      setAutoCropMarkingKey(createdKey);
                    }
                  };

                  const emptyPrompt = (
                    <div className="rounded-lg border border-dashed border-border bg-background p-8 text-center space-y-3">
                      <p className="text-sm text-muted-foreground">
                        {step2ActiveCover
                          ? isCoverNewUnderMarkingRoute
                            ? "Crop a marking image from this cover to add a Marking."
                            : "Add a new Marking or link an existing catalog Marking to this Cover."
                          : "Add a standalone Marking to continue."}
                      </p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button
                          type="button"
                          onClick={() =>
                            isCoverNewUnderMarkingRoute && step2ActiveCover
                              ? handleCropMarkingFromActiveCover()
                              : handleAddNewMarking(step2ActiveCover?.key ?? null)
                          }
                          disabled={submitting}
                        >
                          <Plus className="mr-2 h-4 w-4" />
                          {isCoverNewUnderMarkingRoute && step2ActiveCover
                            ? "Crop marking image from this cover"
                            : "Add New Marking"}
                        </Button>
                        {!(isCoverNewUnderMarkingRoute && step2ActiveCover) && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handleOpenExistingMarkingPicker(step2ActiveCover?.key ?? null)
                            }
                            disabled={submitting}
                          >
                            Link Existing Marking
                          </Button>
                        )}
                      </div>
                    </div>
                  );

                  if (step2ActiveCover) {
                    return (
                      <CoverMarkingAssociationBar
                        cover={step2ActiveCover}
                        coverIndex={step2ActiveCoverIndex}
                        markings={workflow.markings}
                        links={workflow.links}
                        expandedMarkingKey={expandedMarkingKey}
                        disabled={submitting}
                        onToggleExpandMarking={(key) => {
                          setWorkflow((prev) => ({ ...prev, selectedMarkingKey: key }));
                          setCropOnlyMarkingKey(null);
                          if (expandedMarkingKey === key) {
                            setExpandedMarkingKey(null);
                          } else {
                            setExpandedMarkingKey(key);
                            hydrateExistingMarkingIfNeeded(key);
                          }
                        }}
                        onCollapseMarking={() => {
                          setCropOnlyMarkingKey(null);
                          setExpandedMarkingKey(null);
                        }}
                        addMarkingLabel={
                          isCoverNewUnderMarkingRoute
                            ? "Crop marking image from this cover"
                            : undefined
                        }
                        showAddMarkingAction={!isNewMarkingMode}
                        showSecondaryMarkingActions={
                          !isCoverNewUnderMarkingRoute && !isNewMarkingMode
                        }
                        onAddNewMarking={() =>
                          isCoverNewUnderMarkingRoute
                            ? handleCropMarkingFromActiveCover()
                            : handleAddNewMarking(step2ActiveCover.key)
                        }
                        onOpenExistingMarkingPicker={() =>
                          handleOpenExistingMarkingPicker(step2ActiveCover.key)
                        }
                        onAttachBatchMarking={(markingKey) => {
                          const target = workflow.markings.find((m) => m.key === markingKey);
                          mutateWorkflow((prev) => {
                            const lk = linkKeyFor(step2ActiveCover.key, markingKey);
                            if (prev.links.some((l) => l.key === lk)) return prev;
                            return {
                              ...prev,
                              links: [
                                ...prev.links,
                                {
                                  key: lk,
                                  coverKey: step2ActiveCover.key,
                                  markingKey,
                                  isBackstamp: false,
                                  placement: "",
                                  existingCoverMarkingId: null,
                                },
                              ],
                              selectedMarkingKey: markingKey,
                            };
                          });
                          setExpandedMarkingKey(
                            target && target.mode !== "existing" ? markingKey : null,
                          );
                        }}
                        onToggleBackstamp={(linkKey, isBackstamp) =>
                          mutateWorkflow((prev) => ({
                            ...prev,
                            links: prev.links.map((l) =>
                              l.key === linkKey ? { ...l, isBackstamp } : l,
                            ),
                          }))
                        }
                        onChangePlacement={(linkKey, placement) =>
                          mutateWorkflow((prev) => ({
                            ...prev,
                            links: prev.links.map((l) =>
                              l.key === linkKey ? { ...l, placement } : l,
                            ),
                          }))
                        }
                        onUnlinkMarking={(linkKey) => {
                          const removed = workflow.links.find((l) => l.key === linkKey);
                          mutateWorkflow((prev) => ({
                            ...prev,
                            links: prev.links.filter((l) => l.key !== linkKey),
                          }));
                          if (removed && expandedMarkingKey === removed.markingKey) {
                            setExpandedMarkingKey(null);
                          }
                        }}
                        renderMarkingBody={renderMarkingEditorBody}
                        emptyContent={emptyPrompt}
                      />
                    );
                  }

                  if (step2ActiveMarking) {
                    return (
                      <div
                        className="rounded-lg border border-border bg-background p-4 sm:p-5 shadow-sm space-y-4"
                        data-testid="marking-editor-card"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <h3 className="text-base font-semibold text-foreground truncate">
                              {markingDisplayTitle(step2ActiveMarking, step2ActiveMarkingIndex)}
                            </h3>
                            {step2ActiveMarking.mode !== "new" && (
                              <Badge
                                variant={step2ActiveMarking.mode === "edit" ? "secondary" : "outline"}
                                className="text-xs"
                              >
                                {step2ActiveMarking.mode === "edit" ? "Edit" : "Existing"}
                              </Badge>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground">Standalone Marking</span>
                        </div>
                        {renderMarkingEditorBody(step2ActiveMarking, step2ActiveMarkingIndex)}
                      </div>
                    );
                  }

                  return emptyPrompt;
                })()}

                <div className="flex items-center justify-between pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleSelectStep("covers")}
                    disabled={submitting}
                  >
                    <ArrowLeft className="mr-2 h-4 w-4" />
                    Back: Covers
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleSelectStep("review")}
                    disabled={submitting}
                  >
                    Next: Review
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}

          {workflow.activeStep === "review" && (
            <div className="space-y-4">
              <ReviewStep
                state={effectiveWorkflow}
                validation={validation}
                isEditor={isEditor}
                submitting={submitting}
                progress={progress}
                batchNotes={workflow.batchNotes}
                submitError={submitError}
                batchApproveOutcome={batchApproveOutcome}
                onChangeCoverRoutingState={handleChangeCoverRoutingState}
                onChangeBatchNotes={(notes) =>
                  mutateWorkflow((prev) => ({ ...prev, batchNotes: notes }))
                }
                onJumpToCover={(coverKey) =>
                  setWorkflow((prev) => ({
                    ...prev,
                    selectedCoverKey: coverKey,
                    activeStep: "covers",
                  }))
                }
                onJumpToMarking={(markingKey) => {
                  setWorkflow((prev) => {
                    const firstLink = prev.links.find((l) => l.markingKey === markingKey);
                    return {
                      ...prev,
                      selectedMarkingKey: markingKey,
                      selectedCoverKey: firstLink?.coverKey ?? prev.selectedCoverKey,
                      activeStep: "markings",
                    };
                  });
                  setExpandedMarkingKey(markingKey);
                  hydrateExistingMarkingIfNeeded(markingKey);
                }}
                onAddCoverToDifferentMarking={handleOpenExistingMarkingPicker}
                onSaveDraft={() => void runWorkflowAction("draft")}
                onSubmit={() => void runWorkflowAction("submit")}
                onSubmitAndApprove={
                  isEditor ? () => void runWorkflowAction("submit-and-approve") : undefined
                }
                onStartAnother={handleStartAnother}
              />

              {!batchApproveOutcome && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleSelectStep("markings")}
                    disabled={submitting}
                  >
                    <ArrowLeft className="mr-2 h-4 w-4" />
                    Back: Markings
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
      <Footer />

      <ExistingCoverPickerDialog
        open={coverPickerOpen}
        onOpenChange={setCoverPickerOpen}
        excludeCoverIds={excludeCoverIds}
        onPickCover={handlePickExistingCover}
      />
      <ExistingMarkingPickerDialog
        open={markingPickerOpen}
        onOpenChange={setMarkingPickerOpen}
        excludeMarkingIds={excludeMarkingIds}
        onPickMarkings={handlePickExistingMarkings}
      />
    </div>
  );
}
