/**
 * @jest-environment jsdom
 */
// End-to-end mocked tests for the unified 3-step SubmissionWorkflow page
// (Covers -> Markings -> Review), covering Phase 2 (T154) verification items.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, type InitialEntry } from "react-router-dom";

import { TooltipProvider } from "@/components/ui/tooltip";
import { CARRIED_OVER_LABEL } from "@/lib/coverFromImageHandoff";
import { formatRateValue } from "@/lib/rateDisplay";
import { getCoverById } from "@/services/covers";
import {
  getCoverMarkingsByCover,
  getImagesForSubject,
  getMarkingById,
  getMarkingByIdRaw,
  getMarkingCovers,
  getMarkingsPage,
} from "@/services/markings";
import { getCountyRegions, getRegions } from "@/services/regions";
import type { SiteInfo } from "@/services/site";
import {
  createSubmissionBatch,
  getSubmissionBatch,
  submitSubmissionBatch,
  updateSubmissionBatch,
  type SubmissionBatchDetail,
} from "@/services/submissionBatches";
import {
  approveSubmittedEntry,
  bulkReviewSubmissions,
  createSubmission,
} from "@/services/submissions";

import SubmissionWorkflow from "./SubmissionWorkflow";

const APMC_SITE: SiteInfo = {
  hostname: "woco.dev",
  role: "staging",
  isProduction: false,
  productionUrl: "https://hellowoco.app",
  productionHost: "hellowoco.app",
  siteCode: "apmc",
  appName: "WorldCovers",
  appLongName: "American Postal Markings Catalog",
  orgName: "U.S. Philatelic Classics Society",
  orgUrl: null,
  contactEmail: "info@worldcovers.org",
  defaultReferenceCode: "APMC",
  donateUrl: null,
  rightsStatement: "All catalog data is freely available under CC BY 4.0.",
  aboutSummary: "American postal markings database.",
  homeSubtitle: "Explore historical postal markings.",
  searchSubtitle: "Search postal markings.",
  primaryRegionTiers: ["STATE", "TERRITORY", "DISTRICT"],
  subregionTiers: ["COUNTY", "CITY"],
  regionLabel: "State",
  editorLabel: "State Editor",
  rateUnit: {
    name: "cents",
    singular: "cent",
    symbol: "\u00a2",
    position: "suffix",
    space: false,
  },
  orgSealUrl: null,
  heroImageUrl: null,
};

const BPMC_SITE: SiteInfo = {
  ...APMC_SITE,
  hostname: "uk.woco.dev",
  productionUrl: null,
  productionHost: null,
  siteCode: "bpmc",
  appLongName: "British Postal Markings Catalog",
  orgName: "WorldCovers",
  defaultReferenceCode: "BPMC",
  aboutSummary: "British postal markings database.",
  homeSubtitle: "Explore historical British postal markings across county catalogs.",
  searchSubtitle: "Search British postal markings.",
  primaryRegionTiers: ["COUNTY", "CITY", "COUNTRY", "OTHER"],
  subregionTiers: [],
  regionLabel: "County",
  editorLabel: "County Editor",
  rateUnit: {
    name: "pence",
    singular: "penny",
    symbol: "d",
    position: "suffix",
    space: false,
  },
};

let mockUser: { id: number; role: string; is_superuser: boolean } = {
  id: 1,
  role: "contributor",
  is_superuser: false,
};
let mockSiteInfo: SiteInfo = APMC_SITE;
const mockToast = jest.fn();
const mockLooksLikeWrongKind = jest.fn();
const mockMeasureImageFile = jest.fn();

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => mockSiteInfo }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));

jest.mock("@/services/colors", () => ({ getColors: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/shapes", () => ({ getShapes: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/postOffices", () => ({ getPostOffices: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/similarEntries", () => ({
  getSimilarMarkings: jest.fn().mockResolvedValue({ rows: [], matchCount: 0, relatedCount: 0 }),
}));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"),
  getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({
  listCitationsForSubject: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/regions", () => ({
  getRegions: jest.fn(),
  getCountyRegions: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/covers", () => ({
  getCoverById: jest.fn(),
  searchCovers: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingByIdRaw: jest.fn(),
  getMarkingById: jest.fn(),
  getMarkingCovers: jest.fn().mockResolvedValue({ covers: [] }),
  getCoverMarkingsByCover: jest.fn().mockResolvedValue({ links: [], error: null }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  getMarkingsPage: jest.fn().mockResolvedValue({ results: [], count: 0 }),
  normalizeImageUrl: (value: string | null | undefined) => value ?? "",
}));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  getSubmission: jest.fn(),
  createSubmission: jest.fn(),
  approveSubmittedEntry: jest.fn(),
  bulkReviewSubmissions: jest.fn(),
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "APMC-VA-M0001" }),
}));
jest.mock("@/services/submissionBatches", () => ({
  ...jest.requireActual("@/services/submissionBatches"),
  createSubmissionBatch: jest.fn(),
  getSubmissionBatch: jest.fn(),
  updateSubmissionBatch: jest.fn(),
  submitSubmissionBatch: jest.fn(),
}));
jest.mock("@/lib/imageShape", () => ({
  ...jest.requireActual("@/lib/imageShape"),
  measureImageFile: (...args: unknown[]) => mockMeasureImageFile(...args),
  looksLikeWrongKind: (...args: unknown[]) => mockLooksLikeWrongKind(...args),
}));
jest.mock("@/lib/imageResolution", () => ({
  measureImageDpi: jest.fn().mockResolvedValue(null),
  isBelowPreferredImageDpi: () => false,
}));

function makeBatchDetail(overrides: Partial<SubmissionBatchDetail> = {}): SubmissionBatchDetail {
  return {
    id: 42,
    contributorId: 1,
    contributorUsername: "tester",
    status: "draft",
    notes: "",
    coverCount: 0,
    markingCount: 0,
    linkCount: 0,
    createdAt: "2026-12-14T00:00:00Z",
    updatedAt: "2026-12-14T00:00:00Z",
    submissions: [],
    links: [],
    ...overrides,
  };
}

function getPayloadField(payload: unknown, key: string): string | null {
  if (payload instanceof FormData) {
    const val = payload.get(key);
    return val == null ? null : String(val);
  }
  if (payload && typeof payload === "object") {
    const val = (payload as Record<string, unknown>)[key];
    return val == null ? null : String(val);
  }
  return null;
}

function openWorkflow(entry: InitialEntry = "/contribute") {
  return render(
    <TooltipProvider delayDuration={0}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/contribute" element={<SubmissionWorkflow />} />
          <Route path="/edit/:id" element={<SubmissionWorkflow />} />
          <Route path="/record/:id/cover/new" element={<SubmissionWorkflow />} />
          <Route path="/record/:id/cover/:coverId/edit" element={<SubmissionWorkflow />} />
          <Route path="/covers/:coverId/edit" element={<SubmissionWorkflow />} />
          <Route path="/dashboard" element={<div data-testid="dashboard-page">Dashboard</div>} />
          <Route path="/record/:id" element={<div data-testid="record-page">Record</div>} />
          <Route path="/covers/:coverId" element={<div data-testid="cover-page">Cover</div>} />
          <Route path="/submission/:id" element={<div data-testid="submission-page">Submission</div>} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>,
  );
}

async function selectCoverType(user: ReturnType<typeof userEvent.setup>, optionLabel: string) {
  const trigger = document.getElementById("cover-type") as HTMLElement;
  expect(trigger).toBeTruthy();
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: optionLabel }));
}

async function fillNewCover(
  user: ReturnType<typeof userEvent.setup>,
  opts: { typeLabel?: string; noImage?: boolean } = {},
) {
  await selectCoverType(user, opts.typeLabel ?? "FL - Folded Letter");
  await user.click(screen.getByLabelText("Date unknown"));
  if (opts.noImage !== false) {
    await user.click(screen.getByRole("checkbox", { name: "No image is available to upload" }));
  }
}

async function fillNewMarking(
  user: ReturnType<typeof userEvent.setup>,
  opts: {
    regionLabel?: string;
    regionOption: string;
    town: string;
    inscription: string;
    noImage?: boolean;
  },
) {
  await user.click(
    screen.getByRole("combobox", { name: opts.regionLabel ?? "State/Territory" }),
  );
  await user.click(await screen.findByRole("option", { name: opts.regionOption }));
  const townInput = document.getElementById("town") as HTMLInputElement;
  await user.clear(townInput);
  await user.type(townInput, opts.town);
  const inscriptionInput = document.getElementById("inscription-text") as HTMLTextAreaElement;
  await user.clear(inscriptionInput);
  await user.type(inscriptionInput, opts.inscription);
  if (opts.noImage !== false) {
    await user.click(screen.getByRole("checkbox", { name: "No image is available to upload" }));
  }
}

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  global.URL.createObjectURL = jest.fn((file: Blob) => {
    const name = file instanceof File ? file.name : "blob";
    return `blob:${name}`;
  });
  global.URL.revokeObjectURL = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  Element.prototype.hasPointerCapture = jest.fn().mockReturnValue(false);
  Element.prototype.setPointerCapture = jest.fn();
  Element.prototype.releasePointerCapture = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 1, role: "contributor", is_superuser: false };
  mockSiteInfo = APMC_SITE;
  mockMeasureImageFile.mockResolvedValue({ width: 1200, height: 800 });
  mockLooksLikeWrongKind.mockReturnValue(false);

  (getRegions as jest.Mock).mockResolvedValue([
    { value: "VA", label: "Virginia", id: 5, abbrev: "VA" },
    { value: "MD", label: "Maryland", id: 6, abbrev: "MD" },
  ]);
  (getCountyRegions as jest.Mock).mockResolvedValue([
    { id: 9, name: "Henrico" },
  ]);
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [] });
  (getCoverMarkingsByCover as jest.Mock).mockResolvedValue({ links: [], error: null });
  (getImagesForSubject as jest.Mock).mockResolvedValue([]);

  (createSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 42 }));
  (updateSubmissionBatch as jest.Mock).mockImplementation(async (batchId: number) =>
    makeBatchDetail({ id: batchId }),
  );
  let nextSubId = 100;
  (createSubmission as jest.Mock).mockImplementation(async () => {
    nextSubId += 1;
    return { submissionId: nextSubId };
  });
  (submitSubmissionBatch as jest.Mock).mockImplementation(async (batchId: number) => ({
    batchId,
    status: "submitted",
    submissionIds: [101, 102],
    markingSubmissionIds: [101],
    coverSubmissionIds: [102],
    batch: null,
  }));
});

describe("SubmissionWorkflow (Phase 2 / T154)", () => {
  it("completes default /contribute Covers -> Markings -> Review end-to-end for a Contributor", async () => {
    const user = userEvent.setup();
    openWorkflow("/contribute");

    const step1 = await screen.findByRole("button", { name: /1\. Covers/ });
    expect(step1.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Covers (1)")).toBeTruthy();

    // Step 1: fill Cover 1 (FL, Date unknown, no image) and advance to Step 2.
    await fillNewCover(user, { typeLabel: "FL - Folded Letter", noImage: true });
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));

    const step2 = screen.getByRole("button", { name: /2\. Markings/ });
    expect(step2.getAttribute("aria-current")).toBe("step");
    expect(within(step2).getByText("1")).toBeTruthy();

    // Step 2 nests the active Marking card inside the Cover parent container.
    const coverContainer = screen.getByTestId("cover-parent-container");
    const markingCard = within(coverContainer).getByTestId("marking-editor-card");
    expect(within(markingCard).getByRole("button", { name: "Close" })).toBeTruthy();

    // Step 2 automatically displays a new Marking linked to Cover 1; fill VA / Richmond / RICHMOND VA, no image.
    await fillNewMarking(user, {
      regionOption: "Virginia",
      town: "Richmond",
      inscription: "RICHMOND VA",
      noImage: true,
    });
    await user.click(screen.getByRole("button", { name: /Next: Review/ }));

    const step3 = screen.getByRole("button", { name: /3\. Review/ });
    expect(step3.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText(/Ready to submit 2 Entries\./)).toBeTruthy();

    // Contributor sees Submit Batch only (no Editor approve buttons).
    const submitBtn = screen.getByRole("button", { name: "Submit Batch" });
    expect(submitBtn).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit & Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit & Approve All" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit for Review" })).toBeNull();

    await user.click(submitBtn);

    expect(await screen.findByTestId("dashboard-page")).toBeTruthy();

    expect(createSubmissionBatch).toHaveBeenCalledTimes(1);
    expect(createSubmission).toHaveBeenCalledTimes(2);

    // Marking draft is saved first, then Cover draft, both with batch_id and save_as_draft.
    const markingPayload = (createSubmission as jest.Mock).mock.calls[0][0];
    expect(getPayloadField(markingPayload, "submission_kind")).toBe("marking");
    expect(getPayloadField(markingPayload, "batch_id")).toBe("42");
    expect(getPayloadField(markingPayload, "save_as_draft")).toBe("true");
    expect(getPayloadField(markingPayload, "state")).toBe("VA");
    expect(getPayloadField(markingPayload, "town")).toBe("Richmond");
    expect(getPayloadField(markingPayload, "inscription_txt")).toBe("RICHMOND VA");
    expect(getPayloadField(markingPayload, "no_marking_image")).toBe("true");

    const coverPayload = (createSubmission as jest.Mock).mock.calls[1][0];
    expect(getPayloadField(coverPayload, "submission_kind")).toBe("cover");
    expect(getPayloadField(coverPayload, "batch_id")).toBe("42");
    expect(getPayloadField(coverPayload, "save_as_draft")).toBe("true");
    expect(getPayloadField(coverPayload, "type")).toBe("FL");
    expect(getPayloadField(coverPayload, "cover_date_unknown")).toBe("true");
    expect(getPayloadField(coverPayload, "no_cover_image")).toBe("true");
    expect(getPayloadField(coverPayload, "state")).toBe("VA");

    expect(updateSubmissionBatch).toHaveBeenCalledWith(42, {
      notes: "",
      links: [
        {
          cover_submission_id: 102,
          marking_submission_id: 101,
          is_backstamp: false,
          placement: null,
        },
      ],
    });
    expect(submitSubmissionBatch).toHaveBeenCalledWith(42);
    expect(bulkReviewSubmissions).not.toHaveBeenCalled();
    expect(approveSubmittedEntry).not.toHaveBeenCalled();
  });

  describe("entry-point routing", () => {
    const rawMarking7 = {
      id: 7,
      code: "APMC-VA-M0007",
      state: "Virginia",
      state_abbrev: "VA",
      town: "Richmond",
      type: "TOWNMARK",
      inscription_txt: "RICHMOND VA",
      is_manuscript: false,
      images: [
        {
          image_id: 71,
          image_url: "https://hellowoco.app/media/va/m7.jpg",
          is_tracing: false,
        },
      ],
      citations: [],
    };

    it("opens /edit/7 on Step 2 with Marking 7 in Edit mode and read-only current images strip", async () => {
      (getMarkingByIdRaw as jest.Mock).mockResolvedValue(rawMarking7);
      openWorkflow("/edit/7");

      const strip = await screen.findByTestId("current-marking-images");
      expect(screen.getByRole("button", { name: /2\. Markings/ }).getAttribute("aria-current")).toBe(
        "step",
      );
      expect((document.getElementById("town") as HTMLInputElement).value).toBe("Richmond");
      expect((document.getElementById("inscription-text") as HTMLTextAreaElement).value).toBe(
        "RICHMOND VA",
      );
      expect(within(strip).getByAltText("Current marking image 1")).toBeTruthy();
      expect(within(strip).queryByRole("button")).toBeNull();
      expect(screen.queryByText("No image is available to upload")).toBeNull();
    });

    it("opens /contribute?copy=7 on Step 2 with Create Similar prefill and Started from banner", async () => {
      (getMarkingByIdRaw as jest.Mock).mockResolvedValue(rawMarking7);
      openWorkflow("/contribute?copy=7");

      expect(
        await screen.findByText(/Started from Richmond, VA - "RICHMOND VA"/),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: /2\. Markings/ }).getAttribute("aria-current")).toBe(
        "step",
      );
      expect((document.getElementById("town") as HTMLInputElement).value).toBe("Richmond");
      expect((document.getElementById("inscription-text") as HTMLTextAreaElement).value).toBe(
        "RICHMOND VA",
      );
      expect(screen.queryByTestId("current-marking-images")).toBeNull();
      expect(screen.getByText("No image is available to upload")).toBeTruthy();
    });

    it("opens /record/7/cover/new on Step 1 pre-linked to Marking 7 and honors carried-over image", async () => {
      const user = userEvent.setup();
      (getMarkingByIdRaw as jest.Mock).mockResolvedValue(rawMarking7);
      (getMarkingById as jest.Mock).mockResolvedValue({
        id: 7,
        code: "APMC-VA-M0007",
        state: "Virginia",
        stateAbbrev: "VA",
        town: "Richmond",
        type: "TOWNMARK",
        inscriptionTxt: "RICHMOND VA",
      });

      openWorkflow({
        pathname: "/record/7/cover/new",
        state: {
          sourceMarkingImage: {
            imageId: 71,
            imageUrl: "https://hellowoco.app/media/va/m7-cover.jpg",
            originalFilename: "m7-cover.jpg",
          },
        },
      });

      expect(await screen.findByText(CARRIED_OVER_LABEL)).toBeTruthy();
      expect(screen.getByRole("button", { name: /1\. Covers/ }).getAttribute("aria-current")).toBe(
        "step",
      );
      const carriedImg = document.querySelector(
        'img[src="https://hellowoco.app/media/va/m7-cover.jpg"]',
      );
      expect(carriedImg).toBeTruthy();

      await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
      expect(screen.getByRole("button", { name: /2\. Markings/ }).getAttribute("aria-current")).toBe(
        "step",
      );
      // Pre-linked existing Marking starts collapsed by default on the Cover card.
      const coverContainer = screen.getByTestId("cover-parent-container");
      const toggleBtn = within(coverContainer).getByRole("button", {
        name: /Richmond, VA - "RICHMOND VA"/,
      });
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(within(coverContainer).queryByTestId("marking-editor-card")).toBeNull();
      expect(within(coverContainer).queryByRole("button", { name: "Edit this Marking" })).toBeNull();

      // Expanding reveals the Marking details and a Close button to collapse it again.
      await user.click(toggleBtn);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
      const expandedCard = within(coverContainer).getByTestId("marking-editor-card");
      expect((document.getElementById("town") as HTMLInputElement).value).toBe("Richmond");
      await user.click(within(expandedCard).getByRole("button", { name: "Close" }));
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(within(coverContainer).queryByTestId("marking-editor-card")).toBeNull();
    });

    it("opens /covers/55/edit on Step 1 with unlinked Cover 55 in Edit mode cleanly", async () => {
      (getCoverById as jest.Mock).mockResolvedValue({
        id: 55,
        code: "APMC-VA-C0055",
        type: "ENV",
        datesSeen: [{ id: 1, date: "1849-05-01", granularity: "MONTH", dateYear: 1849, dateMonth: 5, dateDay: null }],
        isInstitutional: false,
        description: "Unlinked envelope cover",
        thumbnailUrl: null,
        associatedMarkingsSummary: [],
        isRemoved: false,
        canRemove: false,
        createdDate: "2026-01-01T00:00:00Z",
        modifiedDate: "2026-01-01T00:00:00Z",
        displaySubmitterName: false,
        canChangeSubmitterName: true,
        submitterName: null,
      });
      (getCoverMarkingsByCover as jest.Mock).mockResolvedValue({ links: [], error: null });

      openWorkflow("/covers/55/edit");

      const desc = (await screen.findByLabelText("Description")) as HTMLTextAreaElement;
      expect(desc.value).toBe("Unlinked envelope cover");
      expect(screen.getByRole("button", { name: /1\. Covers/ }).getAttribute("aria-current")).toBe(
        "step",
      );
      const step2Btn = screen.getByRole("button", { name: /2\. Markings/ });
      expect(within(step2Btn).getByText("0")).toBeTruthy();
      expect(getCoverById).toHaveBeenCalledWith(55);
      expect(getCoverMarkingsByCover).toHaveBeenCalledWith(55);
    });
  });

  it("supports multi-Cover, shared batch Marking, per-link Backstamp, and multi-Region routing", async () => {
    const user = userEvent.setup();
    openWorkflow("/contribute");

    // Step 1: fill Cover 1 (FL), add Cover 2 (ENV).
    await screen.findByText("Covers (1)");
    await fillNewCover(user, { typeLabel: "FL - Folded Letter", noImage: true });

    await user.click(screen.getByRole("button", { name: "New Cover" }));
    expect(screen.getByText("Covers (2)")).toBeTruthy();
    await fillNewCover(user, { typeLabel: "ENV - Envelope", noImage: true });

    // Select Cover 1 (Folded Letter) and advance to Step 2; Marking 1 is automatically ready for Cover 1.
    const coverRail = screen.getByLabelText("Covers in this batch");
    await user.click(within(coverRail).getByRole("button", { name: /^Folded Letter/ }));
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    const rail = screen.getByLabelText("Markings in this batch");

    // Fill auto-created Marking 1 (VA) linked to Cover 1.
    await fillNewMarking(user, {
      regionOption: "Virginia",
      town: "Richmond",
      inscription: "RICHMOND VA",
      noImage: true,
    });

    // Add Marking 2 (MD) linked to Cover 1 so Cover 1 spans VA and MD.
    await user.click(screen.getByRole("button", { name: "New Marking" }));
    await fillNewMarking(user, {
      regionOption: "Maryland",
      town: "Baltimore",
      inscription: "BALTIMORE MD",
      noImage: true,
    });

    // Switch to Cover 2 (Envelope) and attach the shared Richmond VA Marking from the batch.
    await user.click(within(rail).getByRole("button", { name: /Envelope/ }));
    await user.click(screen.getByRole("button", { name: /Attach Marking from Batch/ }));
    await user.click(
      await screen.findByRole("menuitem", { name: /Richmond, VA - "RICHMOND VA"/ }),
    );

    // Toggle Backstamp on Cover 2's link only.
    const backstampBox = screen.getByRole("checkbox", { name: "Backstamp" });
    await user.click(backstampBox);

    // Advance to Step 3 (Review) and verify both Covers, shared Marking, Backstamp, and multi-Region routing.
    await user.click(screen.getByRole("button", { name: /Next: Review/ }));
    expect(screen.getByText("Covers and Associated Markings (2)")).toBeTruthy();

    // Multi-Region routing selector appears for Cover 1 (spanning VA and MD).
    expect(screen.getByText("Collection Region for this Cover Submission")).toBeTruthy();
    const routingTrigger = document.getElementById("cover-routing-region-cover-1") as HTMLElement;
    expect(routingTrigger).toBeTruthy();
    await user.click(routingTrigger);
    await user.click(await screen.findByRole("option", { name: "MD" }));

    // Both Covers list the shared Richmond VA Marking, and Backstamp badge appears only once (on Cover 2).
    const richmondMatches = screen.getAllByText('Richmond, VA - "RICHMOND VA"');
    expect(richmondMatches).toHaveLength(2);
    const backstampBadges = screen.getAllByText("Backstamp");
    expect(backstampBadges).toHaveLength(1);

    // Verify Cover 2's card contains the Backstamp badge and Cover 1's card does not.
    const coverCards = screen.getAllByRole("button", { name: "Edit Cover" }).map((btn) =>
      btn.closest("div.rounded-md") as HTMLElement,
    );
    expect(coverCards).toHaveLength(2);
    expect(within(coverCards[0]).queryByText("Backstamp")).toBeNull();
    expect(within(coverCards[1]).getByText("Backstamp")).toBeTruthy();

    // Submit the batch to confirm multi-Region routing (MD) and per-link Backstamp flags.
    await user.click(screen.getByRole("button", { name: "Submit Batch" }));
    expect(await screen.findByTestId("dashboard-page")).toBeTruthy();

    // Markings (101=VA, 102=MD) saved first, then Covers (103=Cover 1 routed to MD, 104=Cover 2 routed to VA).
    expect(createSubmission).toHaveBeenCalledTimes(4);
    const cover1Payload = (createSubmission as jest.Mock).mock.calls[2][0];
    const cover2Payload = (createSubmission as jest.Mock).mock.calls[3][0];
    expect(getPayloadField(cover1Payload, "state")).toBe("MD");
    expect(getPayloadField(cover2Payload, "state")).toBe("VA");

    expect(updateSubmissionBatch).toHaveBeenCalledWith(42, {
      notes: "",
      links: [
        {
          cover_submission_id: 103,
          marking_submission_id: 101,
          is_backstamp: false,
          placement: null,
        },
        {
          cover_submission_id: 103,
          marking_submission_id: 102,
          is_backstamp: false,
          placement: null,
        },
        {
          cover_submission_id: 104,
          marking_submission_id: 101,
          is_backstamp: true,
          placement: null,
        },
      ],
    });
  });

  it("offers Crop from Cover image on Step 2 and opens crop dialog over the Cover scan", async () => {
    const user = userEvent.setup();
    openWorkflow("/contribute");

    await screen.findByText("Covers (1)");
    const coverZone = document.getElementById("cover-images-zone") as HTMLElement;
    const coverFileInput = coverZone.querySelector('input[type="file"]') as HTMLInputElement;
    const coverScan = new File(["cover-bytes"], "cover-scan.png", { type: "image/png" });
    fireEvent.change(coverFileInput, { target: { files: [coverScan] } });

    expect(await screen.findByText("cover-scan.png")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));

    const cropBtn = await screen.findByRole("button", { name: /Crop from Cover image/ });
    await user.click(cropBtn);

    expect(await screen.findByText("Crop Marking from Cover image")).toBeTruthy();
    const cropImg = screen.getByAltText("Select the marking to crop") as HTMLImageElement;
    expect(cropImg.getAttribute("src")).toBe("blob:cover-scan.png");
    expect(screen.getByRole("button", { name: "Add cropped Marking image" })).toBeTruthy();
  });

  it("warns on whole-cover upload in Step 2 and moves the image to Step 1 (Covers)", async () => {
    const user = userEvent.setup();
    mockLooksLikeWrongKind.mockReturnValue(true);

    openWorkflow("/contribute");
    await screen.findByText("Covers (1)");
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));

    const markingInput = document.getElementById("marking-images-input") as HTMLInputElement;
    const wholeCover = new File(["whole-cover"], "whole-cover.png", { type: "image/png" });
    fireEvent.change(markingInput, { target: { files: [wholeCover] } });

    expect(await screen.findByTestId("wrong-image-kind-warning")).toBeTruthy();
    const moveBtn = await screen.findByRole("button", {
      name: "Move image to Step 1 (Covers)",
    });
    await user.click(moveBtn);

    // Workflow moves back to Step 1 with the image added to Cover 1's gallery.
    expect(screen.getByRole("button", { name: /1\. Covers/ }).getAttribute("aria-current")).toBe(
      "step",
    );
    expect(await screen.findByText("whole-cover.png")).toBeTruthy();

    // Returning to Step 2 confirms the image and warning were removed from the Marking.
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    expect(screen.queryByTestId("wrong-image-kind-warning")).toBeNull();
    expect(screen.queryByAltText("Marking image 1")).toBeNull();
  });

  it("saves a batch draft without submitting and hydrates a resumed ?batch=42 draft", async () => {
    const user = userEvent.setup();
    const firstRender = openWorkflow("/contribute");

    await screen.findByText("Covers (1)");
    await fillNewCover(user, { typeLabel: "FL - Folded Letter", noImage: true });
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    await fillNewMarking(user, {
      regionOption: "Virginia",
      town: "Richmond",
      inscription: "RICHMOND VA",
      noImage: true,
    });

    await user.click(screen.getByRole("button", { name: "Save Draft" }));

    await waitFor(() => expect(updateSubmissionBatch).toHaveBeenCalledTimes(1));
    expect(createSubmissionBatch).toHaveBeenCalledTimes(1);
    expect(createSubmission).toHaveBeenCalledTimes(2);
    for (const call of (createSubmission as jest.Mock).mock.calls) {
      expect(getPayloadField(call[0], "save_as_draft")).toBe("true");
      expect(getPayloadField(call[0], "batch_id")).toBe("42");
    }
    expect(submitSubmissionBatch).not.toHaveBeenCalled();
    expect(await screen.findByText(/Draft #42/)).toBeTruthy();

    firstRender.unmount();
    jest.clearAllMocks();

    // Resume /contribute?batch=42 and confirm Covers, Markings, and links hydrate.
    const resumedBatch = makeBatchDetail({
      id: 42,
      status: "draft",
      notes: "Saved draft notes",
      coverCount: 1,
      markingCount: 1,
      linkCount: 1,
      submissions: [
        {
          id: 301,
          batchId: 42,
          kind: "marking",
          status: "draft",
          collectionId: 5,
          markingId: null,
          coverId: null,
          townDisplay: "Richmond",
          stateDisplay: "VA",
          typeDisplay: "TOWNMARK",
          canReview: false,
          submission: {
            id: 301,
            batchId: 42,
            batchItemCount: 2,
            batchLinks: [],
            collectionId: 5,
            contributorId: 1,
            contributorUsername: "tester",
            status: "draft",
            submittedData: {
              submission_kind: "marking",
              state: "VA",
              town: "Richmond",
              type: "TOWNMARK",
              inscription_txt: "RICHMOND VA",
              no_marking_image: true,
            },
            townDisplay: "Richmond",
            stateDisplay: "VA",
            typeDisplay: "TOWNMARK",
            reviewNotes: "",
            markingId: null,
            coverId: null,
            createdAt: "2026-12-14T00:00:00Z",
            updatedAt: "2026-12-14T00:00:00Z",
            sourceMarkingImage: null,
            editBaseline: null,
            countyIntent: null,
          },
        },
        {
          id: 302,
          batchId: 42,
          kind: "cover",
          status: "draft",
          collectionId: 5,
          markingId: null,
          coverId: null,
          townDisplay: "",
          stateDisplay: "VA",
          typeDisplay: "FL",
          canReview: false,
          submission: {
            id: 302,
            batchId: 42,
            batchItemCount: 2,
            batchLinks: [],
            collectionId: 5,
            contributorId: 1,
            contributorUsername: "tester",
            status: "draft",
            submittedData: {
              submission_kind: "cover",
              state: "VA",
              type: "FL",
              cover_date_unknown: true,
              no_cover_image: true,
              description: "Draft cover note",
            },
            townDisplay: "",
            stateDisplay: "VA",
            typeDisplay: "FL",
            reviewNotes: "",
            markingId: null,
            coverId: null,
            createdAt: "2026-12-14T00:00:00Z",
            updatedAt: "2026-12-14T00:00:00Z",
            sourceMarkingImage: null,
            editBaseline: null,
            countyIntent: null,
          },
        },
      ],
      links: [
        {
          id: 901,
          batchId: 42,
          coverSubmissionId: 302,
          coverId: null,
          markingSubmissionId: 301,
          markingId: null,
          coverMarkingId: null,
          isBackstamp: true,
          placement: "Reverse",
          coverSummary: null,
          markingSummary: null,
        },
      ],
    });
    (getSubmissionBatch as jest.Mock).mockResolvedValue(resumedBatch);

    openWorkflow("/contribute?batch=42");

    expect(await screen.findByText(/Draft #42/)).toBeTruthy();
    expect(getSubmissionBatch).toHaveBeenCalledWith(42);
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe(
      "Draft cover note",
    );

    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    expect((document.getElementById("town") as HTMLInputElement).value).toBe("Richmond");
    expect((document.getElementById("inscription-text") as HTMLTextAreaElement).value).toBe(
      "RICHMOND VA",
    );
    const backstampBox = screen.getByRole("checkbox", { name: "Backstamp" });
    expect(backstampBox.getAttribute("data-state")).toBe("checked");
    const placementInput = screen.getByPlaceholderText("Placement (optional)") as HTMLInputElement;
    expect(placementInput.value).toBe("Reverse");
  });

  describe("Editor whole-batch Submit & Approve", () => {
    async function buildTwoEntryBatchAndOpenReview(user: ReturnType<typeof userEvent.setup>) {
      openWorkflow("/contribute");
      await screen.findByText("Covers (1)");
      await fillNewCover(user, { typeLabel: "FL - Folded Letter", noImage: true });
      await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
      await fillNewMarking(user, {
        regionOption: "Virginia",
        town: "Richmond",
        inscription: "RICHMOND VA",
        noImage: true,
      });
      await user.click(screen.getByRole("button", { name: /Next: Review/ }));
    }

    it("submits and approves all Entries in a 2-Entry batch and links to published records", async () => {
      mockUser = { id: 2, role: "editor", is_superuser: false };
      const user = userEvent.setup();

      (createSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 99 }));
      let subSeq = 200;
      (createSubmission as jest.Mock).mockImplementation(async () => {
        subSeq += 1;
        return { submissionId: subSeq };
      });
      (submitSubmissionBatch as jest.Mock).mockResolvedValue({
        batchId: 99,
        status: "submitted",
        submissionIds: [201, 202],
        markingSubmissionIds: [201],
        coverSubmissionIds: [202],
        batch: null,
      });
      (bulkReviewSubmissions as jest.Mock).mockResolvedValue({
        succeeded: [201, 202],
        failed: [],
      });
      (getSubmissionBatch as jest.Mock).mockResolvedValue(
        makeBatchDetail({
          id: 99,
          status: "submitted",
          submissions: [
            {
              id: 201,
              batchId: 99,
              kind: "marking",
              status: "approved",
              collectionId: 5,
              markingId: 701,
              coverId: null,
              townDisplay: "Richmond",
              stateDisplay: "VA",
              typeDisplay: "TOWNMARK",
              canReview: true,
              submission: null,
            },
            {
              id: 202,
              batchId: 99,
              kind: "cover",
              status: "approved",
              collectionId: 5,
              markingId: null,
              coverId: 802,
              townDisplay: "",
              stateDisplay: "VA",
              typeDisplay: "FL",
              canReview: true,
              submission: null,
            },
          ],
        }),
      );

      await buildTwoEntryBatchAndOpenReview(user);

      expect(screen.getByRole("button", { name: "Submit for Review" })).toBeTruthy();
      const approveAllBtn = screen.getByRole("button", { name: "Submit & Approve All" });
      expect(approveAllBtn).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Submit Batch" })).toBeNull();

      await user.click(approveAllBtn);

      expect(await screen.findByText("Batch Submission Complete")).toBeTruthy();
      expect(submitSubmissionBatch).toHaveBeenCalledWith(99);
      expect(bulkReviewSubmissions).toHaveBeenCalledWith("approve", [201, 202]);

      expect(screen.getByText(/Batch #99: 2 approved\./)).toBeTruthy();
      expect(screen.getByText("Approved Entries (2)")).toBeTruthy();
      expect(screen.queryByText(/Pending Review/)).toBeNull();

      const markingLink = screen.getByRole("link", { name: /View Marking/ });
      expect(markingLink.getAttribute("href")).toBe("/record/701");
      const coverLink = screen.getByRole("link", { name: /View Cover/ });
      expect(coverLink.getAttribute("href")).toBe("/covers/802");
    });

    it("renders partial Collection approval outcome with failure reason and submission link", async () => {
      mockUser = { id: 2, role: "editor", is_superuser: false };
      const user = userEvent.setup();

      (createSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 99 }));
      let subSeq = 200;
      (createSubmission as jest.Mock).mockImplementation(async () => {
        subSeq += 1;
        return { submissionId: subSeq };
      });
      (submitSubmissionBatch as jest.Mock).mockResolvedValue({
        batchId: 99,
        status: "submitted",
        submissionIds: [201, 202],
        markingSubmissionIds: [201],
        coverSubmissionIds: [202],
        batch: null,
      });
      (bulkReviewSubmissions as jest.Mock).mockResolvedValue({
        succeeded: [201],
        failed: [{ id: 202, reason: "You are not assigned as Editor for this Collection." }],
      });
      (getSubmissionBatch as jest.Mock).mockResolvedValue(
        makeBatchDetail({
          id: 99,
          status: "submitted",
          submissions: [
            {
              id: 201,
              batchId: 99,
              kind: "marking",
              status: "approved",
              collectionId: 5,
              markingId: 701,
              coverId: null,
              townDisplay: "Richmond",
              stateDisplay: "VA",
              typeDisplay: "TOWNMARK",
              canReview: true,
              submission: null,
            },
            {
              id: 202,
              batchId: 99,
              kind: "cover",
              status: "pending",
              collectionId: 6,
              markingId: null,
              coverId: null,
              townDisplay: "",
              stateDisplay: "MD",
              typeDisplay: "FL",
              canReview: false,
              submission: null,
            },
          ],
        }),
      );

      await buildTwoEntryBatchAndOpenReview(user);
      await user.click(screen.getByRole("button", { name: "Submit & Approve All" }));

      expect(await screen.findByText("Batch Submission Complete")).toBeTruthy();
      expect(bulkReviewSubmissions).toHaveBeenCalledWith("approve", [201, 202]);
      expect(screen.getByText(/Batch #99: 1 approved, 1 left pending review\./)).toBeTruthy();

      expect(screen.getByText("Approved Entries (1)")).toBeTruthy();
      expect(screen.getByRole("link", { name: /View Marking/ }).getAttribute("href")).toBe(
        "/record/701",
      );

      expect(screen.getByText("Pending Review (1)")).toBeTruthy();
      expect(
        screen.getByText("You are not assigned as Editor for this Collection."),
      ).toBeTruthy();
      expect(screen.getByRole("link", { name: /View Submission/ }).getAttribute("href")).toBe(
        "/submission/202",
      );
    });
  });

  it("applies BPMC COUNTY-tier labels, hides APMC secondary County, and uses pence/d rate guidance", async () => {
    mockSiteInfo = BPMC_SITE;
    (getRegions as jest.Mock).mockResolvedValue([
      { value: "Kent", label: "Kent", id: 10, abbrev: "KEN" },
      { value: "Surrey", label: "Surrey", id: 11, abbrev: "SRY" },
    ]);
    const user = userEvent.setup();

    openWorkflow("/contribute?step=markings");

    // Primary Region is labeled "County", not "State" / "State/Territory".
    const primaryRegionCombo = await screen.findByRole("combobox", { name: "County" });
    expect(primaryRegionCombo).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "State/Territory" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "State" })).toBeNull();

    // Secondary APMC County selector and "County not listed" are hidden.
    expect(screen.queryByLabelText("County not listed")).toBeNull();

    // Switch Marking Type to Ratemark to inspect pence rate guidance.
    const markingTypeTrigger = document.getElementById("marking-type") as HTMLElement;
    await user.click(markingTypeTrigger);
    await user.click(await screen.findByRole("option", { name: "Ratemark" }));

    expect(await screen.findByLabelText("Rate Value (pence)")).toBeTruthy();
    expect(screen.queryByLabelText("Rate Value (cents)")).toBeNull();

    // Focus/hover the Rate Value FieldHelp to verify pence/penny guidance renders.
    const rateHelpBtn = screen.getByRole("button", { name: "Help for Rate Value" });
    await user.hover(rateHelpBtn);
    await waitFor(() => {
      const matches = screen.getAllByText(/decimal value in pence\. A 3-penny rate/i);
      expect(matches.length).toBeGreaterThan(0);
    });

    // Confirm BPMC rateUnit formats with "d" suffix.
    expect(formatRateValue("3", BPMC_SITE.rateUnit)).toBe("3d");
  });

  it("shows the Add Cover heading, orders Cover and Marking fields as requested, and defaults submitter name to No", async () => {
    openWorkflow("/contribute");

    const heading = await screen.findByRole("heading", { level: 1, name: "Add Cover" });
    expect(heading).toBeTruthy();

    const imagesZone = document.getElementById("cover-images-zone") as HTMLElement;
    const noImageCheckbox = screen.getByRole("checkbox", {
      name: "No image is available to upload",
    });
    const typeSelect = document.getElementById("cover-type") as HTMLElement;
    const descriptionInput = document.getElementById("cover-description") as HTMLElement;
    const dateSection = document.getElementById("cover-date") as HTMLElement;
    const referenceWorksLabel = screen.getByText("Reference Works");
    const institutionalCheckbox = screen.getByRole("checkbox", {
      name: "Institutionally Owned",
    });
    const commentInput = document.getElementById("cover-contributor-comment") as HTMLElement;
    const submitterGroup = screen.getByRole("group", {
      name: "Would you like your name to display as the submitter?",
    });

    expect(imagesZone.contains(noImageCheckbox)).toBe(true);

    const orderedNodes = [
      imagesZone,
      typeSelect,
      descriptionInput,
      dateSection,
      referenceWorksLabel,
      institutionalCheckbox,
      commentInput,
      submitterGroup,
    ];
    for (let i = 0; i < orderedNodes.length - 1; i += 1) {
      const relation = orderedNodes[i].compareDocumentPosition(orderedNodes[i + 1]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    const yesRadio = within(submitterGroup).getByRole("radio", { name: "Yes" }) as HTMLInputElement;
    const noRadio = within(submitterGroup).getByRole("radio", { name: "No" }) as HTMLInputElement;
    expect(yesRadio.checked).toBe(false);
    expect(noRadio.checked).toBe(true);

    // Step 2 mirrors Cover ordering: Marking images first, then Marking Type, Description, Date format, Reference Works, Comment, Submitter name.
    fireEvent.click(screen.getByRole("button", { name: /Next: Markings/ }));
    const markingImagesZone = document.getElementById("marking-images-zone") as HTMLElement;
    const markingType = document.getElementById("marking-type") as HTMLElement;
    const markingDescription = document.getElementById("description") as HTMLElement;
    const markingDateFormat = document.getElementById("date-format") as HTMLElement;
    const markingRefWorks = screen.getByText("Reference Works");
    const markingComment = document.getElementById("marking-contributor-comment") as HTMLElement;
    const markingSubmitterGroup = screen.getByRole("group", {
      name: "Would you like your name to display as the submitter?",
    });
    const markingNodes = [
      markingImagesZone,
      markingType,
      markingDescription,
      markingDateFormat,
      markingRefWorks,
      markingComment,
      markingSubmitterGroup,
    ];
    for (let i = 0; i < markingNodes.length - 1; i += 1) {
      const relation = markingNodes[i].compareDocumentPosition(markingNodes[i + 1]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("supports bulk checkbox selection with catalog-style rows in Select Existing Marking modal", async () => {
    const user = userEvent.setup();
    (getMarkingsPage as jest.Mock).mockResolvedValue({
      results: [
        {
          id: 77,
          code: "ASCC6-VA-M2110",
          type: "TOWNMARK",
          postOfficeName: "Richmond",
          town: "Richmond",
          state: "Virginia",
          stateAbbrev: "VA",
          inscriptionTxt: "RICHMOND VA",
          isManuscript: false,
          shapeName: "C - Circle",
          letteringName: "Serif",
          width: "30",
          height: "30",
          colorName: "Red",
          earliestSeen: "1845-01-01",
          earliestSeenGranularity: "YEAR",
          latestSeen: "1852-06-01",
          latestSeenGranularity: "MONTH",
          mainImage: null,
          secondImage: null,
        },
        {
          id: 78,
          code: "ASCC6-VA-M2115",
          type: "AUXMARK",
          postOfficeName: "Richmond",
          town: "Richmond",
          state: "Virginia",
          stateAbbrev: "VA",
          inscriptionTxt: "PAID",
          isManuscript: false,
          shapeName: "SL - Straight Line",
          letteringName: "Serif",
          width: "18",
          height: "6",
          colorName: "Black",
          earliestSeen: "1846-01-01",
          earliestSeenGranularity: "YEAR",
          latestSeen: "1851-01-01",
          latestSeenGranularity: "YEAR",
          mainImage: null,
          secondImage: null,
        },
      ],
      count: 2,
    });

    openWorkflow("/contribute");
    await screen.findByText("Covers (1)");
    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    await user.click(screen.getByRole("button", { name: "Link Existing Marking" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Select Existing Marking")).toBeTruthy();
    expect(within(dialog).queryByText("Link without editing")).toBeNull();
    expect(within(dialog).queryByText("Edit this Marking")).toBeNull();

    const searchInput = within(dialog).getByLabelText("Search Markings");
    await user.type(searchInput, "Richmond");

    const firstCheckbox = await within(dialog).findByRole("checkbox", {
      name: 'Richmond, VA - "RICHMOND VA"',
    });
    const secondCheckbox = within(dialog).getByRole("checkbox", {
      name: 'Richmond, VA - "PAID"',
    });
    expect(within(dialog).getByText("Townmark")).toBeTruthy();
    expect(within(dialog).getByText("C - Circle")).toBeTruthy();
    expect(within(dialog).getByText("30 mm diameter")).toBeTruthy();
    expect(within(dialog).getByText("Red")).toBeTruthy();
    expect(within(dialog).queryByText("ASCC6-VA-M2110")).toBeNull();

    await user.click(firstCheckbox);
    await user.click(secondCheckbox);
    expect(within(dialog).getByText("Selected (2):")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Link 2 Markings" }));

    // Both newly linked existing Markings appear collapsed by default on the Cover card.
    const coverContainer = screen.getByTestId("cover-parent-container");
    const firstToggle = await within(coverContainer).findByRole("button", {
      name: /Richmond, VA - "RICHMOND VA"/,
    });
    const secondToggle = within(coverContainer).getByRole("button", {
      name: /Richmond, VA - "PAID"/,
    });
    expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
    expect(secondToggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(coverContainer).queryByTestId("marking-editor-card")).toBeNull();
    expect(within(coverContainer).queryByRole("button", { name: "Edit this Marking" })).toBeNull();

    // Expanding loads full details and Close collapses it again.
    (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
      id: 77,
      code: "ASCC6-VA-M2110",
      state: "Virginia",
      state_abbrev: "VA",
      town: "Richmond",
      type: "TOWNMARK",
      inscription_txt: "RICHMOND VA",
      is_manuscript: false,
      images: [],
      citations: [],
    });
    await user.click(firstToggle);
    expect(firstToggle.getAttribute("aria-expanded")).toBe("true");
    const expanded = await within(coverContainer).findByTestId("marking-editor-card");
    await waitFor(() =>
      expect((document.getElementById("town") as HTMLInputElement).value).toBe("Richmond"),
    );
    await user.click(within(expanded).getByRole("button", { name: "Close" }));
    expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(coverContainer).queryByTestId("marking-editor-card")).toBeNull();
  });

  it("submits a standalone Marking cleanly from mode=new-marking when the optional Cover is left untouched", async () => {
    const user = userEvent.setup();
    (createSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 91 }));
    (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 501 });
    (updateSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 91 }));
    (submitSubmissionBatch as jest.Mock).mockResolvedValue({
      batchId: 91,
      batch: makeBatchDetail({ id: 91, status: "submitted" }),
      submissionIds: [501],
      markingSubmissionIds: [501],
      coverSubmissionIds: [],
    });

    openWorkflow("/contribute?step=markings&mode=new-marking");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Add New Marking" }),
    ).toBeTruthy();

    await fillNewMarking(user, {
      regionOption: "Virginia",
      town: "Richmond",
      inscription: "RICHMOND VA",
    });

    await user.click(screen.getByRole("button", { name: /Next: Review/ }));
    expect(await screen.findByText(/Ready to submit 1 Entry\./i)).toBeTruthy();
    expect(screen.queryByText(/Add at least one Cover image/i)).toBeNull();
    expect(screen.queryByText(/Choose a Cover type/i)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Submit Marking" }));

    await waitFor(() => expect(submitSubmissionBatch).toHaveBeenCalledWith(91));
    expect(createSubmission).toHaveBeenCalledTimes(1);
    const payload = (createSubmission as jest.Mock).mock.calls[0][0];
    expect(getPayloadField(payload, "type")).toBe("TOWNMARK");
    expect(getPayloadField(payload, "inscription_txt")).toBe("RICHMOND VA");
    expect(updateSubmissionBatch).toHaveBeenCalledWith(91, { notes: "", links: [] });
  });

  it("targets the existing route Marking in crop-only edit mode when cropping from a new Cover under a Marking", async () => {
    const user = userEvent.setup();
    (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
      id: 7,
      code: "ASCC6-FL-M1001",
      state: "Florida",
      state_abbrev: "FL",
      town: "Pensacola",
      type: "TOWNMARK",
      inscription_txt: "PENSACOLA",
      is_manuscript: false,
      images: [],
      citations: [],
    });
    (getMarkingById as jest.Mock).mockResolvedValue({
      id: 7,
      code: "ASCC6-FL-M1001",
      type: "TOWNMARK",
      state: "Florida",
      stateAbbrev: "FL",
      town: "Pensacola",
      inscriptionTxt: "PENSACOLA",
    });
    (createSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 92 }));
    (createSubmission as jest.Mock)
      .mockResolvedValueOnce({ submissionId: 601 })
      .mockResolvedValueOnce({ submissionId: 602 });
    (updateSubmissionBatch as jest.Mock).mockResolvedValue(makeBatchDetail({ id: 92 }));
    (submitSubmissionBatch as jest.Mock).mockResolvedValue({
      batchId: 92,
      batch: makeBatchDetail({ id: 92, status: "submitted" }),
      submissionIds: [601, 602],
      markingSubmissionIds: [601],
      coverSubmissionIds: [602],
    });

    openWorkflow("/record/7/cover/new");
    await screen.findByRole("heading", { level: 1, name: "Add Cover" });

    await fillNewCover(user, { noImage: false });
    const coverFile = new File(["cover-bytes"], "cover-scan.png", { type: "image/png" });
    const coverInput = document.querySelector(
      '#cover-images-zone input[type="file"]',
    ) as HTMLInputElement;
    expect(coverInput).toBeTruthy();
    fireEvent.change(coverInput, { target: { files: [coverFile] } });
    await screen.findByText("Default");

    await user.click(screen.getByRole("button", { name: /Next: Markings/ }));
    expect(await screen.findByText("Markings on this Cover (1)")).toBeTruthy();

    await user.click(
      screen.getByRole("button", { name: "Crop marking image from this cover" }),
    );

    // Must target the existing Marking #7 (not add a 2nd new Marking) in crop-only mode.
    expect(screen.getByText("Markings on this Cover (1)")).toBeTruthy();
    const cropDialog = await screen.findByRole("dialog");
    await user.click(within(cropDialog).getByRole("button", { name: "Cancel" }));

    const markingCard = await screen.findByTestId("marking-editor-card");
    expect(within(markingCard).queryByLabelText(/Inscription Text/i)).toBeNull();

    // Attaching a marking image promotes Marking #7 to an edit that validates and submits cleanly.
    const markingFile = new File(["marking-bytes"], "strike.png", { type: "image/png" });
    const markingInput = document.getElementById("marking-images-input") as HTMLInputElement;
    fireEvent.change(markingInput, { target: { files: [markingFile] } });

    await user.click(screen.getByRole("button", { name: /Next: Review/ }));
    expect(await screen.findByText(/Ready to submit 2 Entries\./i)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Submit Batch" }));

    await waitFor(() => expect(submitSubmissionBatch).toHaveBeenCalledWith(92));
    expect(createSubmission).toHaveBeenCalledTimes(2);
    const markingPayload = (createSubmission as jest.Mock).mock.calls[0][0];
    const coverPayload = (createSubmission as jest.Mock).mock.calls[1][0];
    expect(getPayloadField(markingPayload, "edit_marking_id")).toBe("7");
    expect(getPayloadField(markingPayload, "inscription_txt")).toBe("PENSACOLA");
    expect(getPayloadField(coverPayload, "submission_kind")).toBe("cover");
    expect(getPayloadField(coverPayload, "type")).toBe("FL");
    expect(updateSubmissionBatch).toHaveBeenCalledWith(92, {
      notes: "",
      links: [
        {
          is_backstamp: false,
          placement: null,
          cover_submission_id: 602,
          marking_submission_id: 601,
        },
      ],
    });
  });
});
