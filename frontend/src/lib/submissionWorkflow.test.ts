import {
  buildCoverFormData,
  buildMarkingFormData,
  candidateRegionsForCover,
  coverDisplayTitle,
  coverItemCopyFromDetail,
  createBlankCover,
  createBlankMarking,
  createInitialWorkflowState,
  executeWorkflowAction,
  hydrateWorkflowFromBatch,
  isUntouchedBlankCover,
  linkKeyFor,
  markingDisplayTitle,
  markingItemCopyFromRaw,
  pruneUntouchedOptionalCovers,
  validateCoverItem,
  validateMarkingItem,
  validateWorkflowBatch,
  type RawMarkingRecordLike,
  type WorkflowCoverItem,
  type WorkflowLink,
  type WorkflowMarkingItem,
  type WorkflowState,
} from "@/lib/submissionWorkflow";
import { getCoverById, type CoverDetail } from "@/services/covers";
import { getImagesForSubject, type MarkingImage, type MarkingRecord } from "@/services/markings";
import {
  approveSubmittedEntry,
  bulkReviewSubmissions,
  createSubmission,
  type Submission,
} from "@/services/submissions";
import {
  createSubmissionBatch,
  getSubmissionBatch,
  submitSubmissionBatch,
  updateSubmissionBatch,
  type SubmissionBatchDetail,
} from "@/services/submissionBatches";

jest.mock("@/services/submissionBatches", () => ({
  createSubmissionBatch: jest.fn(),
  getSubmissionBatch: jest.fn(),
  submitSubmissionBatch: jest.fn(),
  updateSubmissionBatch: jest.fn(),
}));

jest.mock("@/services/submissions", () => ({
  approveSubmittedEntry: jest.fn(),
  bulkReviewSubmissions: jest.fn(),
  createSubmission: jest.fn(),
}));

jest.mock("@/services/covers", () => ({
  getCoverById: jest.fn(),
}));

jest.mock("@/services/markings", () => ({
  getImagesForSubject: jest.fn(),
  normalizeImageUrl: (value: string | null | undefined) => (value ? value : ""),
}));

function makeSubmission(overrides: Partial<Submission> = {}): Submission {
  return {
    id: 100,
    batchId: null,
    batchItemCount: null,
    batchLinks: [],
    collectionId: 1,
    contributorId: 7,
    status: "draft",
    contributorUsername: "alice",
    reviewNotes: null,
    createdAt: "2026-10-01T12:00:00Z",
    submittedData: {},
    markingId: null,
    coverId: null,
    sourceMarkingImage: null,
    editBaseline: null,
    countyIntent: null,
    ...overrides,
  };
}

function makeMarkingImage(overrides: Partial<MarkingImage> = {}): MarkingImage {
  return {
    imageId: 50,
    subjectType: "COVER",
    subjectId: 12,
    imageUrl: "https://cdn.example.com/cover-50.jpg",
    imageView: "FULL",
    originalFilename: "cover-50.jpg",
    storageFilename: "va/cover-50.jpg",
    imageDescription: "Front scan",
    isTracing: false,
    displayOrder: 0,
    imageWidth: 800,
    imageHeight: 600,
    ...overrides,
  };
}

function makeCoverDetail(overrides: Partial<CoverDetail> = {}): CoverDetail {
  return {
    id: 42,
    code: "VA-C-42",
    type: "FL",
    isInstitutional: true,
    description: "Clean folded letter",
    datesSeen: [
      {
        id: 1,
        date: "1848-05-14",
        granularity: "DAY",
        dateYear: 1848,
        dateMonth: 5,
        dateDay: 14,
      },
    ],
    thumbnailUrl: "https://cdn.example.com/va-c-42.jpg",
    associatedMarkingsSummary: [],
    displaySubmitterName: true,
    canChangeSubmitterName: false,
    ...overrides,
  } as CoverDetail;
}

function makeValidNewCover(key = "cover-1", overrides: Partial<WorkflowCoverItem> = {}): WorkflowCoverItem {
  return createBlankCover(key, {
    mode: "new",
    type: "FL",
    coverDate: { unknown: false, year: "1848", month: "5", day: "14" },
    noCoverImage: true,
    ...overrides,
  });
}

function makeValidNewMarking(
  key = "marking-1",
  overrides: Partial<WorkflowMarkingItem> = {},
): WorkflowMarkingItem {
  return createBlankMarking(key, {
    mode: "new",
    type: "TOWNMARK",
    state: "VA",
    town: "Richmond",
    inscriptionTxt: "RICHMOND VA",
    noMarkingImage: true,
    ...overrides,
  });
}

function makeLink(
  coverKey: string,
  markingKey: string,
  overrides: Partial<WorkflowLink> = {},
): WorkflowLink {
  return {
    key: linkKeyFor(coverKey, markingKey),
    coverKey,
    markingKey,
    isBackstamp: false,
    placement: "",
    existingCoverMarkingId: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("blank items, display titles, and batch hydration", () => {
  it("creates blank Cover, blank Marking, and initial workflow state with expected defaults", () => {
    const cover = createBlankCover("cover-a");
    expect(cover.key).toBe("cover-a");
    expect(cover.mode).toBe("new");
    expect(cover.type).toBe("");
    expect(cover.noCoverImage).toBe(false);
    expect(cover.displaySubmitterName).toBe(false);
    expect(cover.canChangeSubmitterName).toBe(true);
    expect(cover.gallery).toEqual([]);

    const marking = createBlankMarking("marking-a");
    expect(marking.key).toBe("marking-a");
    expect(marking.mode).toBe("new");
    expect(marking.type).toBe("TOWNMARK");
    expect(marking.noMarkingImage).toBe(false);
    expect(marking.displaySubmitterName).toBe(false);
    expect(marking.currentCatalogImages).toEqual([]);
    expect(marking.gallery).toEqual([]);

    const initial = createInitialWorkflowState();
    expect(initial.activeStep).toBe("covers");
    expect(initial.covers).toHaveLength(1);
    expect(initial.selectedCoverKey).toBe(initial.covers[0].key);
    expect(initial.markings).toEqual([]);
    expect(initial.links).toEqual([]);
  });

  it("formats Cover and Marking display titles", () => {
    const blankCover = createBlankCover("c1");
    expect(coverDisplayTitle(blankCover, 0)).toBe("Cover 1");

    const datedCover = createBlankCover("c2", {
      type: "FL",
      coverDate: { unknown: false, year: "1848", month: "", day: "" },
    });
    expect(coverDisplayTitle(datedCover, 1)).toBe("Folded Letter - 1848");

    const codedCover = createBlankCover("c3", {
      catalogCode: "VA-C-9",
      type: "ENV",
      coverDate: { unknown: true, year: "", month: "", day: "" },
    });
    expect(coverDisplayTitle(codedCover, 2)).toBe("VA-C-9 - Envelope - Date unknown");

    const blankMarking = createBlankMarking("m1", { type: "" });
    expect(markingDisplayTitle(blankMarking, 1)).toBe("Marking 2");

    const fullMarking = createBlankMarking("m2", {
      town: "Richmond",
      state: "VA",
      inscriptionTxt: "RICHMOND VA",
    });
    expect(markingDisplayTitle(fullMarking, 0)).toBe('Richmond, VA - "RICHMOND VA"');

    const codedMarking = createBlankMarking("m3", {
      type: "",
      catalogCode: "VA-12",
    });
    expect(markingDisplayTitle(codedMarking, 0)).toBe("VA-12");
  });

  it("hydrates a Cover+Marking draft batch on Step 1 with links intact", () => {
    const coverSub = makeSubmission({
      id: 201,
      batchId: 15,
      submittedData: {
        submission_kind: "cover",
        type: "FL",
        cover_date_year: "1849",
        no_cover_image: true,
        description: "Draft cover",
      },
    });
    const markingSub = makeSubmission({
      id: 202,
      batchId: 15,
      submittedData: {
        submission_kind: "marking",
        type: "TOWNMARK",
        state: "VA",
        town: "Norfolk",
        inscription_txt: "NORFOLK VA",
        no_marking_image: true,
      },
    });

    const batch: SubmissionBatchDetail = {
      id: 15,
      contributorId: 7,
      contributorUsername: "alice",
      status: "draft",
      notes: "Norfolk correspondence",
      coverCount: 1,
      markingCount: 1,
      linkCount: 1,
      createdAt: "2026-10-01T12:00:00Z",
      updatedAt: "2026-10-01T12:05:00Z",
      submissions: [
        {
          id: 201,
          batchId: 15,
          kind: "cover",
          status: "draft",
          collectionId: 1,
          markingId: null,
          coverId: null,
          townDisplay: "",
          stateDisplay: "VA",
          typeDisplay: "FL",
          canReview: false,
          submission: coverSub,
        },
        {
          id: 202,
          batchId: 15,
          kind: "marking",
          status: "draft",
          collectionId: 1,
          markingId: null,
          coverId: null,
          townDisplay: "Norfolk",
          stateDisplay: "VA",
          typeDisplay: "TOWNMARK",
          canReview: false,
          submission: markingSub,
        },
      ],
      links: [
        {
          id: 301,
          batchId: 15,
          coverSubmissionId: 201,
          coverId: null,
          markingSubmissionId: 202,
          markingId: null,
          isBackstamp: true,
          placement: "Upper right",
          coverMarkingId: null,
          coverSummary: null,
          markingSummary: null,
        },
      ],
    };

    const hydrated = hydrateWorkflowFromBatch(batch);
    expect(hydrated.batchId).toBe(15);
    expect(hydrated.batchNotes).toBe("Norfolk correspondence");
    expect(hydrated.activeStep).toBe("covers");
    expect(hydrated.covers).toHaveLength(1);
    expect(hydrated.markings).toHaveLength(1);
    expect(hydrated.covers[0].submissionId).toBe(201);
    expect(hydrated.markings[0].submissionId).toBe(202);
    expect(hydrated.links).toEqual([
      {
        key: linkKeyFor(hydrated.covers[0].key, hydrated.markings[0].key),
        coverKey: hydrated.covers[0].key,
        markingKey: hydrated.markings[0].key,
        isBackstamp: true,
        placement: "Upper right",
        existingCoverMarkingId: null,
      },
    ]);
  });

  it("jumps to markings step for a Marking-only draft batch", () => {
    const markingSub = makeSubmission({
      id: 210,
      batchId: 16,
      submittedData: {
        submission_kind: "marking",
        type: "TOWNMARK",
        state: "MD",
        town: "Baltimore",
        inscription_txt: "BALTIMORE MD",
      },
    });
    const batch: SubmissionBatchDetail = {
      id: 16,
      contributorId: 7,
      contributorUsername: "alice",
      status: "draft",
      notes: "",
      coverCount: 0,
      markingCount: 1,
      linkCount: 0,
      createdAt: "2026-10-01T12:00:00Z",
      updatedAt: "2026-10-01T12:00:00Z",
      submissions: [
        {
          id: 210,
          batchId: 16,
          kind: "marking",
          status: "draft",
          collectionId: 1,
          markingId: null,
          coverId: null,
          townDisplay: "Baltimore",
          stateDisplay: "MD",
          typeDisplay: "TOWNMARK",
          canReview: false,
          submission: markingSub,
        },
      ],
      links: [],
    };

    const hydrated = hydrateWorkflowFromBatch(batch);
    expect(hydrated.activeStep).toBe("markings");
    expect(hydrated.covers).toEqual([]);
    expect(hydrated.selectedCoverKey).toBeNull();
    expect(hydrated.markings).toHaveLength(1);
    expect(hydrated.selectedMarkingKey).toBe(hydrated.markings[0].key);
  });

  it("hydrates published existing Cover and Marking endpoints in batch links", () => {
    const newCoverSub = makeSubmission({
      id: 220,
      batchId: 17,
      submittedData: {
        submission_kind: "cover",
        type: "ENV",
        cover_date_unknown: true,
        no_cover_image: true,
      },
    });
    const newMarkingSub = makeSubmission({
      id: 221,
      batchId: 17,
      submittedData: {
        submission_kind: "marking",
        type: "RATEMARK",
        state: "VA",
        town: "Richmond",
        inscription_txt: "5",
        no_marking_image: true,
      },
    });
    const cachedCover = makeCoverDetail({ id: 88, code: "VA-C-88", type: "FL" });
    const cachedMarking = {
      id: 99,
      code: "VA-99",
      state: "Virginia",
      stateAbbrev: "VA",
      town: "Alexandria",
      type: "TOWNMARK",
      inscriptionTxt: "ALEXANDRIA VA",
    } as MarkingRecord;

    const batch: SubmissionBatchDetail = {
      id: 17,
      contributorId: 7,
      contributorUsername: "alice",
      status: "draft",
      notes: "",
      coverCount: 1,
      markingCount: 1,
      linkCount: 2,
      createdAt: "2026-10-01T12:00:00Z",
      updatedAt: "2026-10-01T12:00:00Z",
      submissions: [
        {
          id: 220,
          batchId: 17,
          kind: "cover",
          status: "draft",
          collectionId: 1,
          markingId: null,
          coverId: null,
          townDisplay: "",
          stateDisplay: "VA",
          typeDisplay: "ENV",
          canReview: false,
          submission: newCoverSub,
        },
        {
          id: 221,
          batchId: 17,
          kind: "marking",
          status: "draft",
          collectionId: 1,
          markingId: null,
          coverId: null,
          townDisplay: "Richmond",
          stateDisplay: "VA",
          typeDisplay: "RATEMARK",
          canReview: false,
          submission: newMarkingSub,
        },
      ],
      links: [
        {
          id: 401,
          batchId: 17,
          coverSubmissionId: 220,
          coverId: null,
          markingSubmissionId: null,
          markingId: 99,
          isBackstamp: false,
          placement: "",
          coverMarkingId: null,
          coverSummary: null,
          markingSummary: {
            kind: "marking",
            id: 99,
            status: "approved",
            collectionId: 1,
            type: "TOWNMARK",
            town: "Alexandria",
            state: "VA",
            inscriptionTxt: "ALEXANDRIA VA",
            label: "Alexandria, VA",
            isEdit: false,
            targetMarkingId: 99,
            thumbnailUrl: null,
            canReview: false,
          },
        },
        {
          id: 402,
          batchId: 17,
          coverSubmissionId: null,
          coverId: 88,
          markingSubmissionId: 221,
          markingId: null,
          isBackstamp: false,
          placement: "Reverse",
          coverMarkingId: null,
          coverSummary: {
            kind: "cover",
            id: 88,
            status: "approved",
            collectionId: 1,
            type: "FL",
            label: "VA-C-88",
            dateLabel: "1848",
            isEdit: false,
            targetCoverId: 88,
            thumbnailUrl: null,
            canReview: false,
          },
          markingSummary: null,
        },
      ],
    };

    const hydrated = hydrateWorkflowFromBatch(batch, {
      catalogCoversById: new Map([[88, cachedCover]]),
      catalogMarkingsById: new Map([[99, cachedMarking]]),
    });

    const existingCover = hydrated.covers.find((c) => c.coverId === 88);
    const existingMarking = hydrated.markings.find((m) => m.markingId === 99);
    expect(existingCover?.mode).toBe("existing");
    expect(existingCover?.catalogCode).toBe("VA-C-88");
    expect(existingMarking?.mode).toBe("existing");
    expect(existingMarking?.town).toBe("Alexandria");
    expect(existingMarking?.state).toBe("VA");
    expect(hydrated.links).toHaveLength(2);
  });
});

describe("validation rules and Decision 2 promotion", () => {
  it("requires type, date or unknown, image or noCoverImage, and >=1 link for a new Cover", () => {
    const blank = createBlankCover("cover-1");
    const errs = validateCoverItem(blank, []);
    expect(errs.type).toBeDefined();
    expect(errs.date).toBeDefined();
    expect(errs.images).toBeDefined();
    expect(errs.links).toBeDefined();

    const validWithUnknownAndNoImage = createBlankCover("cover-1", {
      type: "FL",
      coverDate: { unknown: true, year: "", month: "", day: "" },
      noCoverImage: true,
    });
    expect(validateCoverItem(validWithUnknownAndNoImage, [makeLink("cover-1", "marking-1")])).toEqual({});

    // Existing read-only Cover is skipped.
    const existing = createBlankCover("cover-existing", { mode: "existing", coverId: 10 });
    expect(validateCoverItem(existing, [])).toEqual({});
  });

  it("requires type, state, town, inscriptionTxt, and image or noMarkingImage for a new Marking", () => {
    const blank = createBlankMarking("marking-1", { type: "" });
    const errs = validateMarkingItem(blank);
    expect(errs.type).toBeDefined();
    expect(errs.state).toBeDefined();
    expect(errs.town).toBeDefined();
    expect(errs.inscriptionTxt).toBeDefined();
    expect(errs.images).toBeDefined();

    const valid = makeValidNewMarking("marking-1");
    expect(validateMarkingItem(valid)).toEqual({});
  });

  it("does not require an image, town, or inscription on a Marking edit (add images only)", () => {
    const editMarking = createBlankMarking("marking-edit", {
      mode: "edit",
      markingId: 55,
      type: "TOWNMARK",
      state: "VA",
      town: "",
      inscriptionTxt: "",
      gallery: [],
      noMarkingImage: false,
    });
    expect(validateMarkingItem(editMarking)).toEqual({});
  });

  it("promotes an existing Cover linked to an existing Marking when no CoverMarking row exists (Decision 2)", () => {
    const existingCover = createBlankCover("cover-ex", {
      mode: "existing",
      coverId: 42,
      type: "FL",
    });
    const existingMarking = createBlankMarking("marking-ex", {
      mode: "existing",
      markingId: 77,
      state: "VA",
      town: "Richmond",
    });
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      covers: [existingCover],
      markings: [existingMarking],
      links: [makeLink("cover-ex", "marking-ex", { existingCoverMarkingId: null })],
    };

    const result = validateWorkflowBatch(state);
    expect(result.valid).toBe(true);
    expect(result.promotedCoverKeys).toEqual(["cover-ex"]);
    expect(result.submittableCoverKeys).toEqual(["cover-ex"]);
    expect(result.submittableMarkingKeys).toEqual([]);
    expect(result.itemsToSubmitCount).toBe(1);
    expect(result.batchErrors).toEqual([]);
  });

  it("does not promote an unchanged existing Cover when the CoverMarking link is already published", () => {
    const existingCover = createBlankCover("cover-ex", {
      mode: "existing",
      coverId: 42,
      type: "FL",
    });
    const existingMarking = createBlankMarking("marking-ex", {
      mode: "existing",
      markingId: 77,
      state: "VA",
      town: "Richmond",
    });
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      covers: [existingCover],
      markings: [existingMarking],
      links: [makeLink("cover-ex", "marking-ex", { existingCoverMarkingId: 501 })],
    };

    const result = validateWorkflowBatch(state);
    expect(result.promotedCoverKeys).toEqual([]);
    expect(result.submittableCoverKeys).toEqual([]);
    expect(result.itemsToSubmitCount).toBe(0);
    expect(result.valid).toBe(false);
    expect(result.batchErrors).toHaveLength(1);
  });
});

describe("pruneUntouchedOptionalCovers", () => {
  it("strips an untouched blank Cover and its links so a standalone Marking validates cleanly", () => {
    const blankCover = createBlankCover("cover-1");
    const marking = makeValidNewMarking("marking-1");
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      activeStep: "markings",
      covers: [blankCover],
      markings: [marking],
      links: [makeLink("cover-1", "marking-1")],
      selectedCoverKey: "cover-1",
      selectedMarkingKey: "marking-1",
    };

    expect(isUntouchedBlankCover(blankCover)).toBe(true);
    const pruned = pruneUntouchedOptionalCovers(state);
    expect(pruned.covers).toEqual([]);
    expect(pruned.links).toEqual([]);
    expect(pruned.selectedCoverKey).toBeNull();

    const validation = validateWorkflowBatch(pruned);
    expect(validation.valid).toBe(true);
    expect(validation.coverErrors).toEqual({});
    expect(validation.submittableCoverKeys).toEqual([]);
    expect(validation.submittableMarkingKeys).toEqual(["marking-1"]);
  });

  it("keeps the Cover and link once the contributor enters any Cover data", () => {
    const touchedCover = createBlankCover("cover-1", { type: "FL" });
    const marking = makeValidNewMarking("marking-1");
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      activeStep: "markings",
      covers: [touchedCover],
      markings: [marking],
      links: [makeLink("cover-1", "marking-1")],
      selectedCoverKey: "cover-1",
      selectedMarkingKey: "marking-1",
    };

    expect(isUntouchedBlankCover(touchedCover)).toBe(false);
    const pruned = pruneUntouchedOptionalCovers(state);
    expect(pruned.covers).toHaveLength(1);
    expect(pruned.links).toHaveLength(1);
  });
});

describe("candidateRegionsForCover", () => {
  it("prioritizes TOWNMARK regions over RATEMARK/AUXMARK and collapses duplicates", () => {
    const cover = makeValidNewCover("cover-1");
    const rateNY = makeValidNewMarking("m-rate-ny", { type: "RATEMARK", state: "NY" });
    const auxVA = makeValidNewMarking("m-aux-va", { type: "AUXMARK", state: "va" });
    const townVA = makeValidNewMarking("m-town-va", { type: "TOWNMARK", state: "VA" });
    const townMD = makeValidNewMarking("m-town-md", { type: "TOWNMARK", state: "MD" });
    const townDup = makeValidNewMarking("m-town-va-2", { type: "TOWNMARK", state: "VA" });
    const otherCoverMarking = makeValidNewMarking("m-other", { type: "TOWNMARK", state: "PA" });

    const regions = candidateRegionsForCover(cover, {
      markings: [rateNY, auxVA, townVA, townMD, townDup, otherCoverMarking],
      links: [
        makeLink("cover-1", "m-rate-ny"),
        makeLink("cover-1", "m-aux-va"),
        makeLink("cover-1", "m-town-va"),
        makeLink("cover-1", "m-town-md"),
        makeLink("cover-1", "m-town-va-2"),
        makeLink("cover-other", "m-other"),
      ],
    });

    expect(regions).toEqual(["VA", "MD", "NY"]);
  });
});

describe("buildCoverFormData and buildMarkingFormData", () => {
  it("serializes Cover form fields, edit IDs, citations, and images", () => {
    const file = new File(["img-bytes"], "front.jpg", { type: "image/jpeg" });
    const existingImg = makeMarkingImage({
      imageId: 31,
      imageUrl: "https://cdn.example.com/old.jpg",
      isTracing: true,
    });
    const cover = makeValidNewCover("cover-1", {
      mode: "edit",
      submissionId: 12,
      coverId: 42,
      editCoverMarkingId: 8,
      type: "FL",
      coverDate: { unknown: false, year: "1848", month: "5", day: "14" },
      isInstitutional: true,
      description: "Front and back",
      contributorComment: "From family archive",
      noCoverImage: false,
      referenceWorkIds: [3, 4],
      referenceDetailsById: {
        3: { catalogNumber: "VA-10", pageNumber: "45", citationUrl: "https://example.org/ref" },
        4: { pageNumber: "", citationUrl: "" },
      },
      gallery: [
        { kind: "existing", key: "https://cdn.example.com/old.jpg", img: existingImg },
        {
          kind: "pending",
          key: "p-1",
          upload: {
            key: "p-1",
            file,
            tracing: false,
            previewUrl: "blob:front",
            description: "Cover front",
          },
        },
      ],
      removedExistingImageKeys: ["va/removed.jpg"],
    });

    const form = buildCoverFormData(cover, {
      batchId: 9,
      saveAsDraft: true,
      stateRoute: "VA",
      parentMarkingId: 77,
      isBackstamp: true,
    });

    expect(form.get("submission_kind")).toBe("cover");
    expect(form.get("batch_id")).toBe("9");
    expect(form.get("save_as_draft")).toBe("true");
    expect(form.get("edit_submission_id")).toBe("12");
    expect(form.get("edit_cover_id")).toBe("42");
    expect(form.get("edit_cover_marking_id")).toBe("8");
    expect(form.get("state")).toBe("VA");
    expect(form.get("parent_marking_id")).toBe("77");
    expect(form.get("marking_id")).toBe("77");
    expect(form.get("is_backstamp")).toBe("true");
    expect(form.get("type")).toBe("FL");
    expect(form.get("cover_date_year")).toBe("1848");
    expect(form.get("cover_date_month")).toBe("5");
    expect(form.get("cover_date_day")).toBe("14");
    expect(form.get("cover_date")).toBe("1848-05-14");
    expect(form.get("cover_granularity")).toBe("DAY");
    expect(form.getAll("reference_work_ids[]")).toEqual(["3", "4"]);
    expect(JSON.parse(String(form.get("reference_work_details")))).toEqual([
      {
        reference_work_id: 3,
        catalog_number: "VA-10",
        page_number: "45",
        url: "https://example.org/ref",
      },
      { reference_work_id: 4 },
    ]);
    expect(JSON.parse(String(form.get("cover_image_tags")))).toEqual(["photograph"]);
    expect(JSON.parse(String(form.get("cover_image_descriptions")))).toEqual(["Cover front"]);
    expect(JSON.parse(String(form.get("image_order")))).toEqual([
      "https://cdn.example.com/old.jpg",
      "__new__",
    ]);
    expect(JSON.parse(String(form.get("removed_existing_image_keys")))).toEqual(["va/removed.jpg"]);
    expect(JSON.parse(String(form.get("existing_image_tags")))).toEqual({
      "https://cdn.example.com/old.jpg": "tracing",
    });
  });

  it("mirrors width to height for circular shapes and strips editor-only fields for non-editors", () => {
    const marking = makeValidNewMarking("m-circ", {
      shape: "C - Circle",
      shapeId: 2,
      widthMm: "30",
      heightMm: "12",
      catalogCode: "VA-101",
      referenceWorkIds: [5],
      referenceDetailsById: {
        5: { catalogNumber: "ASCC-1", pageNumber: "12", citationUrl: "" },
      },
      markingDatesSeen: [{ dateYear: 1848, dateMonth: 5, dateDay: null }],
      erd: { unknown: false, year: "1847", month: "", day: "" },
      erdBaseline: { unknown: false, year: "", month: "", day: "" },
    });

    const contributorForm = buildMarkingFormData(marking, {
      batchId: 11,
      saveAsDraft: true,
      isEditor: false,
    });
    expect(contributorForm.get("submission_kind")).toBe("marking");
    expect(contributorForm.get("batch_id")).toBe("11");
    expect(contributorForm.get("save_as_draft")).toBe("true");
    expect(contributorForm.get("width_mm")).toBe("30");
    expect(contributorForm.get("height_mm")).toBe("30");
    expect(contributorForm.getAll("reference_work_ids[]")).toEqual(["5"]);
    expect(contributorForm.get("catalog_code")).toBeNull();
    expect(contributorForm.get("marking_dates_seen")).toBeNull();
    expect(contributorForm.get("marking_erd_date_year")).toBeNull();

    const editorForm = buildMarkingFormData(marking, {
      batchId: 11,
      saveAsDraft: false,
      isEditor: true,
    });
    expect(editorForm.get("save_as_draft")).toBeNull();
    expect(editorForm.get("catalog_code")).toBe("VA-101");
    expect(JSON.parse(String(editorForm.get("marking_dates_seen")))).toEqual([
      { date_year: 1848, date_month: 5, date_day: null },
    ]);
    expect(editorForm.get("marking_erd_date_year")).toBe("1847");
    expect(editorForm.get("marking_erd")).toBe("1847-01-01");
    expect(editorForm.get("marking_erd_granularity")).toBe("YEAR");
  });

  it("never sends removed_existing_image_keys or no_marking_image for a catalog Marking edit", () => {
    const editMarking = makeValidNewMarking("m-edit", {
      mode: "edit",
      markingId: 64,
      submissionId: 300,
      noMarkingImage: true,
      removedExistingImageKeys: ["va/existing.jpg"],
      markingModifiedAtBaseline: "2026-09-01T00:00:00Z",
    });

    const form = buildMarkingFormData(editMarking, {
      batchId: 12,
      saveAsDraft: true,
      isEditor: false,
    });
    expect(form.get("edit_marking_id")).toBe("64");
    expect(form.get("marking_modified_at_baseline")).toBe("2026-09-01T00:00:00Z");
    expect(form.get("removed_existing_image_keys")).toBeNull();
    expect(form.get("no_marking_image")).toBeNull();
  });
});

describe("executeWorkflowAction", () => {
  it("mode draft creates a batch, saves Marking and Cover drafts with batch_id, syncs links, and does not submit", async () => {
    (createSubmissionBatch as jest.Mock).mockResolvedValue({ id: 50 });
    (createSubmission as jest.Mock)
      .mockResolvedValueOnce({ submissionId: 501 })
      .mockResolvedValueOnce({ submissionId: 502 });
    (updateSubmissionBatch as jest.Mock).mockResolvedValue({ id: 50 });

    const cover = makeValidNewCover("cover-1");
    const marking = makeValidNewMarking("marking-1");
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      batchNotes: "  Test notes  ",
      covers: [cover],
      markings: [marking],
      links: [makeLink("cover-1", "marking-1", { isBackstamp: true, placement: "Back" })],
    };

    const outcome = await executeWorkflowAction(state, {
      mode: "draft",
      isEditor: false,
    });

    expect(createSubmissionBatch).toHaveBeenCalledWith("  Test notes  ");
    expect(createSubmission).toHaveBeenCalledTimes(2);

    const firstForm = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
    const secondForm = (createSubmission as jest.Mock).mock.calls[1][0] as FormData;
    expect(firstForm.get("submission_kind")).toBe("marking");
    expect(firstForm.get("batch_id")).toBe("50");
    expect(firstForm.get("save_as_draft")).toBe("true");
    expect(secondForm.get("submission_kind")).toBe("cover");
    expect(secondForm.get("batch_id")).toBe("50");
    expect(secondForm.get("save_as_draft")).toBe("true");

    expect(updateSubmissionBatch).toHaveBeenCalledWith(50, {
      notes: "Test notes",
      links: [
        {
          cover_submission_id: 502,
          marking_submission_id: 501,
          is_backstamp: true,
          placement: "Back",
        },
      ],
    });
    expect(submitSubmissionBatch).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      kind: "draft",
      batchId: 50,
      submissionIdsByKey: {
        "marking-1": 501,
        "cover-1": 502,
      },
    });
  });

  it("mode submit abandons removed draft IDs, saves drafts, syncs links, and calls submitSubmissionBatch", async () => {
    (createSubmission as jest.Mock)
      .mockResolvedValueOnce({ submissionId: 901 }) // abandon removed draft 901
      .mockResolvedValueOnce({ submissionId: 601 }) // marking
      .mockResolvedValueOnce({ submissionId: 602 }); // cover
    (updateSubmissionBatch as jest.Mock).mockResolvedValue({ id: 51 });
    (submitSubmissionBatch as jest.Mock).mockResolvedValue({
      batchId: 51,
      status: "submitted",
      submissionIds: [601, 602],
      markingSubmissionIds: [601],
      coverSubmissionIds: [602],
      batch: null,
    });

    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      batchId: 51,
      covers: [makeValidNewCover("cover-1")],
      markings: [makeValidNewMarking("marking-1")],
      links: [makeLink("cover-1", "marking-1")],
      removedSubmissionIds: [901],
    };

    const outcome = await executeWorkflowAction(state, {
      mode: "submit",
      isEditor: false,
    });

    expect(createSubmissionBatch).not.toHaveBeenCalled();
    expect(createSubmission).toHaveBeenNthCalledWith(1, {
      edit_submission_id: 901,
      abandon_draft: true,
    });
    expect(updateSubmissionBatch).toHaveBeenCalledTimes(1);
    expect(submitSubmissionBatch).toHaveBeenCalledWith(51);
    expect(outcome).toEqual({
      kind: "submitted",
      batchId: 51,
      submissionIds: [601, 602],
      markingSubmissionIds: [601],
      coverSubmissionIds: [602],
    });
  });

  it("mode submit-and-approve for 1 Entry calls approveSubmittedEntry and handles approved and refused outcomes", async () => {
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      batchId: 60,
      covers: [],
      markings: [makeValidNewMarking("marking-1")],
      links: [],
    };

    (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 701 });
    (updateSubmissionBatch as jest.Mock).mockResolvedValue({ id: 60 });
    (submitSubmissionBatch as jest.Mock).mockResolvedValue({
      batchId: 60,
      status: "submitted",
      submissionIds: [701],
      markingSubmissionIds: [701],
      coverSubmissionIds: [],
      batch: null,
    });
    const approveResult = { markingId: 88, coverId: null, pendingCoverSubmissionId: null, raw: {} };
    (approveSubmittedEntry as jest.Mock).mockResolvedValueOnce({
      status: "approved",
      result: approveResult,
    });

    const approvedOutcome = await executeWorkflowAction(state, {
      mode: "submit-and-approve",
      isEditor: true,
    });
    expect(approveSubmittedEntry).toHaveBeenCalledWith(701);
    expect(bulkReviewSubmissions).not.toHaveBeenCalled();
    expect(approvedOutcome).toEqual({
      kind: "approved-single",
      batchId: 60,
      submissionId: 701,
      entryKind: "marking",
      result: approveResult,
    });

    (approveSubmittedEntry as jest.Mock).mockResolvedValueOnce({
      status: "not_approved",
      error: "Not assigned to this Region.",
    });
    const refusedOutcome = await executeWorkflowAction(state, {
      mode: "submit-and-approve",
      isEditor: true,
    });
    expect(refusedOutcome).toEqual({
      kind: "approved-single-refused",
      batchId: 60,
      submissionId: 701,
      error: "Not assigned to this Region.",
    });
  });

  it("mode submit-and-approve for 2+ Entries orders Markings before Covers and reports mixed approved + failed Entries", async () => {
    (createSubmissionBatch as jest.Mock).mockResolvedValue({ id: 70 });
    (createSubmission as jest.Mock)
      .mockResolvedValueOnce({ submissionId: 801 }) // marking 1
      .mockResolvedValueOnce({ submissionId: 802 }) // marking 2
      .mockResolvedValueOnce({ submissionId: 803 }); // cover 1
    (updateSubmissionBatch as jest.Mock).mockResolvedValue({ id: 70 });
    (submitSubmissionBatch as jest.Mock).mockResolvedValue({
      batchId: 70,
      status: "submitted",
      submissionIds: [803, 801, 802],
      markingSubmissionIds: [801, 802],
      coverSubmissionIds: [803],
      batch: null,
    });
    (bulkReviewSubmissions as jest.Mock).mockResolvedValue({
      succeeded: [801, 803],
      failed: [{ id: 802, reason: "Outside assigned Region (NY)." }],
    });
    (getSubmissionBatch as jest.Mock).mockResolvedValue({
      id: 70,
      status: "submitted",
      submissions: [
        { id: 801, kind: "marking", markingId: 1001, coverId: null },
        { id: 802, kind: "marking", markingId: null, coverId: null },
        { id: 803, kind: "cover", markingId: null, coverId: 2001 },
      ],
      links: [],
    });

    const cover = makeValidNewCover("cover-1", { type: "FL" });
    const markingVA = makeValidNewMarking("m-va", { state: "VA", town: "Richmond" });
    const markingNY = makeValidNewMarking("m-ny", { state: "NY", town: "Albany" });
    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      covers: [cover],
      markings: [markingVA, markingNY],
      links: [makeLink("cover-1", "m-va"), makeLink("cover-1", "m-ny")],
    };

    const outcome = await executeWorkflowAction(state, {
      mode: "submit-and-approve",
      isEditor: true,
    });

    expect(bulkReviewSubmissions).toHaveBeenCalledWith("approve", [801, 802, 803]);
    expect(getSubmissionBatch).toHaveBeenCalledWith(70);
    expect(outcome).toEqual({
      kind: "approved-batch",
      batchId: 70,
      approvedCount: 2,
      failedCount: 1,
      entries: [
        {
          submissionId: 801,
          kind: "marking",
          label: 'Richmond, VA - "RICHMOND VA"',
          approved: true,
          markingId: 1001,
          coverId: null,
          reason: undefined,
        },
        {
          submissionId: 802,
          kind: "marking",
          label: 'Albany, NY - "RICHMOND VA"',
          approved: false,
          markingId: null,
          coverId: null,
          reason: "Outside assigned Region (NY).",
        },
        {
          submissionId: 803,
          kind: "cover",
          label: "Folded Letter - 05/14/1848",
          approved: true,
          markingId: null,
          coverId: 2001,
          reason: undefined,
        },
      ],
    });
  });

  it("hydrates an existing Cover for Decision 2 link-only promotion and creates a Cover Edit draft", async () => {
    (createSubmissionBatch as jest.Mock).mockResolvedValue({ id: 80 });
    (getCoverById as jest.Mock).mockResolvedValue(makeCoverDetail({ id: 42, type: "FL" }));
    (getImagesForSubject as jest.Mock).mockResolvedValue([makeMarkingImage({ subjectId: 42 })]);
    (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 950 });
    (updateSubmissionBatch as jest.Mock).mockResolvedValue({ id: 80 });

    const existingCover = createBlankCover("cover-ex", {
      mode: "existing",
      coverId: 42,
      type: "",
    });
    const existingMarking = createBlankMarking("marking-ex", {
      mode: "existing",
      markingId: 77,
      state: "VA",
      town: "Richmond",
    });

    const state: WorkflowState = {
      ...createInitialWorkflowState(),
      covers: [existingCover],
      markings: [existingMarking],
      links: [makeLink("cover-ex", "marking-ex", { existingCoverMarkingId: null })],
    };

    const outcome = await executeWorkflowAction(state, {
      mode: "draft",
      isEditor: false,
    });

    expect(getCoverById).toHaveBeenCalledWith(42);
    expect(getImagesForSubject).toHaveBeenCalledWith({
      subjectType: "COVER",
      subjectId: 42,
    });
    expect(createSubmission).toHaveBeenCalledTimes(1);

    const coverForm = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
    expect(coverForm.get("submission_kind")).toBe("cover");
    expect(coverForm.get("edit_cover_id")).toBe("42");
    expect(coverForm.get("batch_id")).toBe("80");
    expect(coverForm.get("save_as_draft")).toBe("true");
    expect(coverForm.get("state")).toBe("VA");

    expect(updateSubmissionBatch).toHaveBeenCalledWith(80, {
      notes: "",
      links: [
        {
          cover_submission_id: 950,
          marking_id: 77,
          is_backstamp: false,
          placement: null,
        },
      ],
    });
    expect(outcome).toEqual({
      kind: "draft",
      batchId: 80,
      submissionIdsByKey: { "cover-ex": 950 },
    });
  });
});

describe("Create Similar copy helpers (T44 parity)", () => {
  it("markingItemCopyFromRaw strips identity, dates, images, and submitter opt-in", () => {
    const raw: RawMarkingRecordLike = {
      id: 33,
      code: "VA-33",
      type: "TOWNMARK",
      state_abbrev: "VA",
      town: "Williamsburg",
      inscription_txt: "WILLIAMSBURG VA",
      shape: 2,
      shape_name: "C - Circle",
      width: "28",
      height: "28",
      color: 1,
      color_name: "Red",
      desc: "Clear strike",
      earliest_seen: "1845-01-01",
      earliest_seen_granularity: "YEAR",
      latest_seen: "1851-06-01",
      latest_seen_granularity: "MONTH",
      dates_seen: [{ id: 1, date: "1845-01-01", granularity: "YEAR", date_year: 1845 }],
      can_edit_dates: true,
      images: [{ image_id: 9, image_url: "/media/m33.jpg" }],
      citations: [{ reference_work: 5, catalog_number: "ASCC-33", citation_detail: "p. 88" }],
      display_submitter_name: true,
      can_change_submitter_name: false,
      modified_date: "2026-08-01T00:00:00Z",
    };

    const copy = markingItemCopyFromRaw(raw, { key: "marking-copy" });
    expect(copy.mode).toBe("new");
    expect(copy.markingId).toBeNull();
    expect(copy.submissionId).toBeNull();
    expect(copy.catalogCode).toBe("");
    expect(copy.displaySubmitterName).toBe(false);
    expect(copy.canChangeSubmitterName).toBe(true);
    expect(copy.currentCatalogImages).toEqual([]);
    expect(copy.gallery).toEqual([]);
    expect(copy.markingDatesSeen).toEqual([]);
    expect(copy.canEditDates).toBe(false);
    expect(copy.erd).toEqual({ unknown: false, year: "", month: "", day: "" });
    expect(copy.lrd).toEqual({ unknown: false, year: "", month: "", day: "" });
    expect(copy.markingModifiedAtBaseline).toBeNull();

    // Preserved catalog attributes and citations
    expect(copy.state).toBe("VA");
    expect(copy.town).toBe("Williamsburg");
    expect(copy.inscriptionTxt).toBe("WILLIAMSBURG VA");
    expect(copy.shape).toBe("C - Circle");
    expect(copy.widthMm).toBe("28");
    expect(copy.color).toBe("Red");
    expect(copy.description).toBe("Clear strike");
    expect(copy.referenceWorkIds).toEqual([5]);
    expect(copy.referenceDetailsById[5]?.catalogNumber).toBe("ASCC-33");
    expect(copy.copySourceLabel).toBe('Started from Williamsburg, VA - "WILLIAMSBURG VA"');
  });

  it("coverItemCopyFromDetail strips identity, dates, images, and submitter opt-in", () => {
    const detail = makeCoverDetail({
      id: 42,
      code: "VA-C-42",
      type: "FL",
      isInstitutional: true,
      description: "Institutional folded letter",
      displaySubmitterName: true,
      canChangeSubmitterName: false,
    });
    const copy = coverItemCopyFromDetail(
      detail,
      [{ referenceWorkId: 3, catalogNumber: "C-1", citationDetail: "p. 14" }],
      { key: "cover-copy" },
    );

    expect(copy.mode).toBe("new");
    expect(copy.coverId).toBeNull();
    expect(copy.submissionId).toBeNull();
    expect(copy.catalogCode).toBeNull();
    expect(copy.coverDate).toEqual({ unknown: false, year: "", month: "", day: "" });
    expect(copy.gallery).toEqual([]);
    expect(copy.displaySubmitterName).toBe(false);
    expect(copy.canChangeSubmitterName).toBe(true);

    // Preserved copyable fields
    expect(copy.type).toBe("FL");
    expect(copy.isInstitutional).toBe(true);
    expect(copy.description).toBe("Institutional folded letter");
    expect(copy.referenceWorkIds).toEqual([3]);
    expect(copy.referenceDetailsById[3]?.catalogNumber).toBe("C-1");
    expect(copy.copySourceLabel).toBe("Started from Cover VA-C-42");
  });
});
