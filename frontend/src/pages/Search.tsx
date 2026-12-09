import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious, PaginationEllipsis } from "@/components/ui/pagination";
import { Grid3x3, List, Search as SearchIcon, SlidersHorizontal, Loader2, Plus, ArrowUp, ArrowDown, ChevronDown } from "lucide-react";
import { useState, useEffect, useRef, useMemo, useCallback, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import imageNotAvailable from "@/assets/image-not-available.svg";
import {
  getMarkingsPage,
  type MarkingRecord,
  type MarkingTypeValue,
} from "@/services/markings";
import { getReferenceWorkOptions } from "@/services/referenceWorks";
import { getPostOfficeLabel, parsePostOfficeId, postOfficeLabelKey } from "@/services/postOffices";
import { buildCatalogSearchRow } from "@/lib/catalogRecordDisplay";
import { CatalogRecordFields } from "@/components/CatalogRecordFields";
import { AdminEditLink } from "@/components/AdminEditLink";
import { ActiveFilterChips, type ActiveFilterChip } from "@/components/ActiveFilterChips";
import { LoadFailed } from "@/components/LoadFailed";
import { useFilterOptions } from "@/hooks/useFilterOptions";
import { useFlushableDebounce } from "@/hooks/useDebounce";
import { useMarkingYearRange } from "@/hooks/useMarkingYearRange";
import { useAuth } from "@/hooks/useAuth";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { pluralizeLabel, resolveSiteBrand } from "@/services/site";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isTrueCircleShapeName } from "@/lib/shapeDisplay";
import { catalogHref, rememberCatalogLocation } from "@/lib/catalogParams";
import { rememberCatalogQuery, rememberCatalogRow, rememberedRowPage, takeCatalogRow, takeLeftMarking } from "@/lib/catalogCursor";

// How long typing may pause before the catalog searches on its own. Enter skips the wait.
const DEBOUNCE_MS = 800;
/** An office's name and state change rarely; one lookup serves a browsing session's worth of paging. */
const POST_OFFICE_LABEL_STALE_MS = 5 * 60 * 1000;

const FILTER_PANEL_ID = "catalog-filters";
// While a new search runs the rows on screen are the old ones. Only their pictures are dimmed:
// fading the whole row took the secondary text under 4.5:1 at any opacity low enough to notice
// (0.9 already gives 4.46:1 on the BPMC muted surface), and the rows stay readable and clickable.
const STALE_RESULTS_CLASS = "[&_img]:opacity-50";

type ViewMode = "gallery" | "list";

const MARK_TYPE_LABELS: Record<string, string> = {
  townmark: "Townmark",
  ratemark: "Ratemark",
  auxmark: "Auxmark",
};

type SubmissionQueueSortOption = "newest" | "oldest";

/**
 * Catalog sort is an ordered list of (field, direction) entries. Insertion
 * order = priority: the first entry is the primary sort, the second is the
 * tiebreaker, and so on. Clicking an arrow on a filter label appends/modifies
 * the entry for that field; clicking the same-direction arrow again removes
 * the entry (toggle off).
 */
type SortField = "state" | "town" | "type" | "shape" | "color" | "earliest" | "latest";
type SortDir = "asc" | "desc";
type SortEntry = { field: SortField; dir: SortDir };

const SORT_FIELD_COLUMN: Record<SortField, string> = {
  // Not the post_office_regions path: ordering across that junction fans a
  // marking out once per region link and LIMIT/OFFSET then drops an equal
  // number of other markings off the end. The backend exposes a
  // primary_region_name annotation instead. Old bookmarked URLs carrying the
  // junction spelling are rewritten server-side. (issue #103)
  state: "primary_region_name",
  town: "post_office__name",
  type: "type",
  shape: "shape__name",
  color: "color__name",
  earliest: "earliest_seen",
  latest: "latest_seen",
};

const DEFAULT_SORT: SortEntry[] = [
  { field: "state", dir: "asc" },
  { field: "town", dir: "asc" },
  { field: "earliest", dir: "asc" },
];

function parseSortParam(raw: string | null): SortEntry[] {
  if (raw === null) return [...DEFAULT_SORT];
  if (raw === "none" || raw === "") return [];
  const entries: SortEntry[] = [];
  const seen = new Set<SortField>();
  for (const token of raw.split(",")) {
    const t = token.trim();
    if (!t) continue;
    const m = t.match(/^(state|town|type|shape|color|earliest|latest)_(asc|desc)$/);
    if (!m) continue;
    const field = m[1] as SortField;
    if (seen.has(field)) continue;
    seen.add(field);
    entries.push({ field, dir: m[2] as SortDir });
  }
  return entries;
}

function serializeSort(entries: SortEntry[]): string {
  return entries.map((e) => `${e.field}_${e.dir}`).join(",");
}

function isDefaultSort(entries: SortEntry[]): boolean {
  return (
    entries.length === DEFAULT_SORT.length &&
    entries.every((e, i) => e.field === DEFAULT_SORT[i].field && e.dir === DEFAULT_SORT[i].dir)
  );
}

/**
 * Build the DRF `?ordering=` value from the entries. Appends sensible
 * tiebreakers (region, post office name) and finally `id` for determinism,
 * skipping any that the user already explicitly picked.
 */
function orderingParamForSort(entries: SortEntry[]): string {
  if (entries.length === 0) return "id";
  if (isDefaultSort(entries)) {
    return [
      "primary_region_name",
      "is_manuscript",
      "post_office__name",
      "earliest_seen",
      "id",
    ].join(",");
  }
  const cols: string[] = [];
  for (const e of entries) {
    const col = SORT_FIELD_COLUMN[e.field];
    cols.push((e.dir === "desc" ? "-" : "") + col);
  }
  cols.push("id");
  return cols.join(",");
}

function validateYearString(raw: string, minYear: number, maxYear: number): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.length !== 4) return null; // wait until user types 4 digits
  const n = Number(v);
  if (Number.isNaN(n)) return "Year must be a number";
  if (n < minYear || n > maxYear) {
    return `Year must be between ${minYear} and ${maxYear}`;
  }
  return null;
}

/** Read a single search param with default */
function getSearchParam(params: URLSearchParams, key: string, defaultValue: string): string {
  const v = params.get(key);
  return v ?? defaultValue;
}

/** The label of the chosen option, or the raw value while the option list is still loading. */
function optionLabel(options: ReadonlyArray<{ value: string; label: string }> | undefined, value: string): string {
  const list = Array.isArray(options) ? options : [];
  return list.find((option) => option.value === value)?.label ?? value;
}

/** What a screen reader hears once a search settles (WCAG 4.1.3). */
function describeResultCount(count: number, capped: boolean): string {
  if (count === 0) return "No markings found.";
  if (count === 1 && !capped) return "1 marking found.";
  return `${count.toLocaleString()}${capped ? "+" : ""} markings found.`;
}

/**
 * Dimensions count as an active filter only when the input parses to a positive
 * number. Module scope so the mount-time "did this filter change?" refs can seed
 * from the same rule the render path uses -- see prevHeightFilterRef.
 */
function normalizeDimensionInput(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return "";
  return t;
}

const noImageClassName = "w-full h-full min-w-0 min-h-0 object-cover bg-muted";

/** Placeholder when image is missing or fails to load. Shows fallback artwork instead of text. */
function ImageOrPlaceholder({
  src,
  alt,
  className,
}: {
  src: string | null;
  alt: string;
  className?: string;
}) {
  const [error, setError] = useState(false);
  if (error) {
    return (
      <img
        src={imageNotAvailable}
        alt="No image available"
        className={cn(noImageClassName, className)}
      />
    );
  }
  if (!src) {
    return (
      <img
        src={imageNotAvailable}
        alt="No image available"
        className={cn(noImageClassName, className)}
      />
    );
  }
  return <img src={src} alt={alt} className={className} onError={() => setError(true)} />;
}

/**
 * A result's title as a real link to its record. Its ::after stretches over the whole card
 * (the Card is `relative`), so a click anywhere on the card still opens the record, while
 * keyboard users get one Tab stop with the title as its name. The admin edit link sits above
 * it with `z-10`, so it stays clickable.
 */
function ResultTitleLink({
  recordId,
  onOpen,
  children,
}: {
  recordId: number;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      to={`/record/${recordId}`}
      state={{ fromSearch: true }}
      onClick={onOpen}
      data-result-title=""
      // visited:text-muted-foreground marks a record already opened: 7.2:1 on the card
      // (6.2:1 on BPMC). :visited may only change colour, which is all this does.
      className="visited:text-muted-foreground hover:underline focus-visible:outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
    >
      {children}
    </Link>
  );
}

/** Build compact page numbers for pagination (handles 500+ pages) */
function getPaginationPages(currentPage: number, totalPages: number): (number | "ellipsis")[] {
  const delta = 2;
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | "ellipsis")[] = [1];
  if (currentPage > delta + 2) pages.push("ellipsis");
  const start = Math.max(2, currentPage - delta);
  const end = Math.min(totalPages - 1, currentPage + delta);
  for (let i = start; i <= end; i++) pages.push(i);
  if (currentPage < totalPages - delta - 1) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

/**
 * Filter label with hover-revealed up/down arrows that drive the multi-column
 * catalogSort list. The active direction is visible but inert; clicking the
 * opposite arrow flips the direction and makes this field primary.
 */
function SortableLabel({
  htmlFor,
  label,
  field,
  currentSort,
  onToggle,
}: {
  htmlFor?: string;
  label: string;
  field: SortField;
  currentSort: SortEntry[];
  onToggle: (field: SortField, dir: SortDir) => void;
}) {
  const entry = currentSort.find((e) => e.field === field) ?? null;
  const isAsc = entry?.dir === "asc";
  const isDesc = entry?.dir === "desc";
  return (
    <div className="group flex items-center gap-1">
      <Label htmlFor={htmlFor}>{label}</Label>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Sort by ${label} ascending`}
            aria-pressed={isAsc}
            disabled={isAsc}
            onClick={() => onToggle(field, "asc")}
            className={cn(
              "p-0.5 rounded transition-opacity disabled:cursor-default disabled:hover:bg-transparent",
              isAsc
                ? "text-foreground opacity-100"
                : "text-muted-foreground opacity-0 hover:bg-muted group-hover:opacity-100 focus:opacity-100",
            )}
          >
            <ArrowUp className="h-3 w-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Sort by Ascending</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`Sort by ${label} descending`}
            aria-pressed={isDesc}
            disabled={isDesc}
            onClick={() => onToggle(field, "desc")}
            className={cn(
              "p-0.5 rounded transition-opacity disabled:cursor-default disabled:hover:bg-transparent",
              isDesc
                ? "text-foreground opacity-100"
                : "text-muted-foreground opacity-0 hover:bg-muted group-hover:opacity-100 focus:opacity-100",
            )}
          >
            <ArrowDown className="h-3 w-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent>Sort by Descending</TooltipContent>
      </Tooltip>
    </div>
  );
}

const Search = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  // In the URL so Back and a reload bring the same view back (Trello T134).
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    getSearchParam(searchParams, "view", "") === "gallery" ? "gallery" : "list",
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersToggleRef = useRef<HTMLButtonElement>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusResultsWhenSettledRef = useRef(false);
  const pagerRef = useRef<HTMLDivElement>(null);
  const focusResultsHeading = useCallback(() => resultsHeadingRef.current?.focus(), []);
  const navigate = useNavigate();
  const authUser = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const regionLabel = brand.regionLabel;
  const regionLower = regionLabel.toLowerCase();
  const regionPlural = pluralizeLabel(regionLabel);
  const regionPluralLower = regionPlural.toLowerCase();

  // Fetch filter options from API (colors, marking shapes, states)
  const { colorOptions, shapeOptions, stateOptions, isLoading: isLoadingFilters, error: filterError } =
    useFilterOptions();

  // Catalog's earliest/latest observed year -- used for input placeholders and validation bounds.
  const { earliestYear: minYear, latestYear: maxYear } = useMarkingYearRange();

  // Filter states - initialize from URL so filters persist when navigating back from detail
  const [keywordSearch, setKeywordSearch] = useState(() => getSearchParam(searchParams, "q", ""));
  const [stateFilter, setStateFilter] = useState(() => getSearchParam(searchParams, "state", "all"));
  const [townFilter, setTownFilter] = useState(() => getSearchParam(searchParams, "town", ""));
  // One exact post office, set only by a link (the post office page) and removed by its chip.
  // Unlike Town, which matches part of a name, this lists that office and no other (Trello T138).
  const [postOfficeId, setPostOfficeId] = useState(() => parsePostOfficeId(searchParams.get("post_office")));
  const [referenceWorkFilter, setReferenceWorkFilter] = useState(() =>
    getSearchParam(searchParams, "referenceWork", "all"),
  );
  const [beginYear, setBeginYear] = useState(() => getSearchParam(searchParams, "from", ""));
  const [endYear, setEndYear] = useState(() => getSearchParam(searchParams, "to", ""));
  const [heightFilter, setHeightFilter] = useState(() => getSearchParam(searchParams, "height", ""));
  const [widthFilter, setWidthFilter] = useState(() => getSearchParam(searchParams, "width", ""));
  const [shapeFilter, setShapeFilter] = useState(() =>
    getSearchParam(searchParams, "shape", "") || getSearchParam(searchParams, "type", "all"),
  );
  const [typeFilter, setTypeFilter] = useState(() => getSearchParam(searchParams, "markType", "all"));
  const [colorFilter, setColorFilter] = useState(() => getSearchParam(searchParams, "color", "all"));
  const [valuationFilter, setValuationFilter] = useState("all");
  const [manuscriptFilter, setManuscriptFilter] = useState<"both" | "only" | "none">(() => {
    const raw = getSearchParam(searchParams, "manuscripts", "");
    if (raw === "only" || raw === "none" || raw === "both") return raw;
    if (getSearchParam(searchParams, "noManuscripts", "") === "true") return "none";
    return "both";
  });
  const [imagesOnly, setImagesOnly] = useState(() => getSearchParam(searchParams, "images", "") === "true");
  // Issue #133. "Has covers" and "Institutional Only" are different questions --
  // the second asks whether one of those covers is institutionally owned -- so
  // they are separate controls and compose when both are ticked.
  const [coversOnly, setCoversOnly] = useState(
    () => getSearchParam(searchParams, "covers", "") === "true",
  );
  const [institutionalOnly, setInstitutionalOnly] = useState(
    () => getSearchParam(searchParams, "institutional", "") === "true",
  );
  const [reviewedFilter, setReviewedFilter] = useState<"all" | "reviewed" | "unreviewed">(() => {
    const raw = getSearchParam(searchParams, "reviewed", "");
    return raw === "reviewed" || raw === "unreviewed" ? raw : "all";
  });
  const [submissionQueueSort, setSubmissionQueueSort] = useState<SubmissionQueueSortOption>(
    () => (getSearchParam(searchParams, "sort", "newest") === "oldest" ? "oldest" : "newest"),
  );
  const [catalogSort, setCatalogSort] = useState<SortEntry[]>(() =>
    parseSortParam(searchParams.get("order")),
  );

  // Apply an up/down arrow click on a filter label. The clicked field becomes
  // the primary sort; clicking the already-active direction leaves it alone.
  const toggleSort = (field: SortField, dir: SortDir) => {
    setCatalogSort((prev) => {
      const idx = prev.findIndex((e) => e.field === field);
      if (idx === -1) return [{ field, dir }, ...prev];
      if (prev[idx].dir === dir) return prev;
      return [{ field, dir }, ...prev.filter((_, i) => i !== idx)];
    });
  };

  const catalogSortKey = useMemo(() => serializeSort(catalogSort), [catalogSort]);

  // Debounced values for text inputs - API called only after user stops typing
  const [debouncedKeywordSearch, applyKeywordSearch] = useFlushableDebounce(keywordSearch, DEBOUNCE_MS);
  const [debouncedTownFilter, applyTownFilter] = useFlushableDebounce(townFilter, DEBOUNCE_MS);
  const [debouncedBeginYear, applyBeginYear] = useFlushableDebounce(beginYear, DEBOUNCE_MS);
  const [debouncedEndYear, applyEndYear] = useFlushableDebounce(endYear, DEBOUNCE_MS);
  const [debouncedHeightFilter, applyHeightFilter] = useFlushableDebounce(heightFilter, DEBOUNCE_MS);
  const [debouncedWidthFilter, applyWidthFilter] = useFlushableDebounce(widthFilter, DEBOUNCE_MS);

  // Enter in any typed filter searches at once instead of waiting out the pause.
  const handleFiltersSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyKeywordSearch(keywordSearch);
    applyTownFilter(townFilter);
    applyBeginYear(beginYear);
    applyEndYear(endYear);
    applyHeightFilter(heightFilter);
    applyWidthFilter(widthFilter);
  };

  // Pagination - 25 records per page by default.
  const navigationType = useNavigationType();
  const [currentPage, setCurrentPage] = useState(() => {
    // Trello T135: arriving by Back from a Marking the viewer reached with Previous/Next on
    // another page of this list, open the page that Marking is on (the address still names the
    // page they left). Only when a Marking page was just left, and only on a history pop: a link
    // to the catalog, a reload, a bookmark or a typed address opens the page it says.
    const cameBack = takeLeftMarking() && navigationType === "POP";
    const steppedTo = cameBack ? rememberedRowPage(searchParams.toString()) : null;
    if (steppedTo != null) return steppedTo;
    const p = searchParams.get("page");
    const n = p ? parseInt(p, 10) : 1;
    return Number.isNaN(n) || n < 1 ? 1 : n;
  });
  const [goToPageInput, setGoToPageInput] = useState("");
  const [itemsPerPage, setItemsPerPage] = useState(() => {
    const raw = searchParams.get("pageSize") || searchParams.get("page_size") || "";
    const n = raw ? parseInt(raw, 10) : 25;
    if (n === 10 || n === 25 || n === 50 || n === 100) return n;
    return 25;
  });

  const prevKeywordRef = useRef(debouncedKeywordSearch);
  const prevShapeFilterRef = useRef(shapeFilter);
  const prevColorFilterRef = useRef(colorFilter);
  const prevStateFilterRef = useRef(stateFilter);
  const prevTownFilterRef = useRef(debouncedTownFilter);
  const prevPostOfficeIdRef = useRef(postOfficeId);
  const prevReferenceWorkFilterRef = useRef(referenceWorkFilter);
  const prevBeginYearRef = useRef(debouncedBeginYear.trim().length === 4 ? debouncedBeginYear.trim() : "");
  const prevEndYearRef = useRef(debouncedEndYear.trim().length === 4 ? debouncedEndYear.trim() : "");
  // Seeded from the restored value, like every other prev*Ref here. Hardcoding
  // "" made the reset-to-page-1 effect fire on mount for any view carrying a
  // height/width filter, which threw away a restored ?page=N.
  const prevHeightFilterRef = useRef(normalizeDimensionInput(heightFilter));
  const prevWidthFilterRef = useRef(normalizeDimensionInput(widthFilter));
  const prevImagesOnlyRef = useRef(imagesOnly);
  const prevCoversOnlyRef = useRef(coversOnly);
  const prevInstitutionalOnlyRef = useRef(institutionalOnly);
  const prevManuscriptFilterRef = useRef(manuscriptFilter);
  const prevReviewedFilterRef = useRef(reviewedFilter);
  const prevTypeFilterRef = useRef(typeFilter);
  const prevSortRef = useRef(submissionQueueSort);
  const prevCatalogSortRef = useRef(catalogSortKey);

  const beginYearError = useMemo(
    () => validateYearString(beginYear, minYear, maxYear),
    [beginYear, minYear, maxYear],
  );
  const endYearError = useMemo(
    () => validateYearString(endYear, minYear, maxYear),
    [endYear, minYear, maxYear],
  );

  // Manuscript-only searches do not use Shape or Dimensions.
  useEffect(() => {
    if (manuscriptFilter !== "only") return;
    setShapeFilter("all");
    setHeightFilter("");
    setWidthFilter("");
  }, [manuscriptFilter]);

  // Circle-family shapes whose width == height == diameter. Matched by the
  // shape code prefix (the part before " - " in the label) so the UI collapses
  // height/width into a single Diameter input. Explicit allow-list because
  // other curved shapes (ARC - Arc or Semi-circle) are not true circles.
  const isCircleShape = useMemo(() => {
    if (manuscriptFilter === "only" || shapeFilter === "all") return false;
    const opts = Array.isArray(shapeOptions) ? shapeOptions : [];
    const selected = opts.find((s) => s.value === shapeFilter);
    if (!selected) return false;
    return isTrueCircleShapeName(selected.label);
  }, [manuscriptFilter, shapeFilter, shapeOptions]);
  // While the circle UI is showing, keep widthFilter mirrored to heightFilter so
  // the API sees height == width and the URL persistence stays symmetric.
  useEffect(() => {
    if (isCircleShape && widthFilter !== heightFilter) {
      setWidthFilter(heightFilter);
    }
  }, [isCircleShape, heightFilter, widthFilter]);

  // Reset page to 1 when filters change
  useEffect(() => {
    const currentNormalizedBegin = debouncedBeginYear.trim().length === 4 ? debouncedBeginYear.trim() : "";
    const currentNormalizedEnd = debouncedEndYear.trim().length === 4 ? debouncedEndYear.trim() : "";

    const searchJustChanged = prevKeywordRef.current !== debouncedKeywordSearch;
    const shapeFilterJustChanged = prevShapeFilterRef.current !== shapeFilter;
    const colorFilterJustChanged = prevColorFilterRef.current !== colorFilter;
    const stateFilterJustChanged = prevStateFilterRef.current !== stateFilter;
    const townFilterJustChanged = prevTownFilterRef.current !== debouncedTownFilter;
    const postOfficeJustChanged = prevPostOfficeIdRef.current !== postOfficeId;
    const referenceWorkFilterJustChanged = prevReferenceWorkFilterRef.current !== referenceWorkFilter;
    const beginYearJustChanged = prevBeginYearRef.current !== currentNormalizedBegin;
    const endYearJustChanged = prevEndYearRef.current !== currentNormalizedEnd;
    // normalizedHeight / normalizedWidth are declared later (TDZ), so go
    // straight to the shared module-level rule.
    const currentNormalizedHeight = normalizeDimensionInput(debouncedHeightFilter);
    const currentNormalizedWidth = normalizeDimensionInput(debouncedWidthFilter);
    const heightFilterJustChanged = prevHeightFilterRef.current !== currentNormalizedHeight;
    const widthFilterJustChanged = prevWidthFilterRef.current !== currentNormalizedWidth;
    const imagesOnlyJustChanged = prevImagesOnlyRef.current !== imagesOnly;
    const coversOnlyJustChanged = prevCoversOnlyRef.current !== coversOnly;
    const institutionalOnlyJustChanged = prevInstitutionalOnlyRef.current !== institutionalOnly;
    const manuscriptFilterJustChanged = prevManuscriptFilterRef.current !== manuscriptFilter;
    const reviewedFilterJustChanged = prevReviewedFilterRef.current !== reviewedFilter;
    const typeFilterJustChanged = prevTypeFilterRef.current !== typeFilter;
    const sortJustChanged = prevSortRef.current !== submissionQueueSort;
    const catalogSortJustChanged = prevCatalogSortRef.current !== catalogSortKey;
    if (searchJustChanged) prevKeywordRef.current = debouncedKeywordSearch;
    if (shapeFilterJustChanged) prevShapeFilterRef.current = shapeFilter;
    if (colorFilterJustChanged) prevColorFilterRef.current = colorFilter;
    if (stateFilterJustChanged) prevStateFilterRef.current = stateFilter;
    if (townFilterJustChanged) prevTownFilterRef.current = debouncedTownFilter;
    if (postOfficeJustChanged) prevPostOfficeIdRef.current = postOfficeId;
    if (referenceWorkFilterJustChanged) prevReferenceWorkFilterRef.current = referenceWorkFilter;
    if (beginYearJustChanged) prevBeginYearRef.current = currentNormalizedBegin;
    if (endYearJustChanged) prevEndYearRef.current = currentNormalizedEnd;
    if (heightFilterJustChanged) prevHeightFilterRef.current = currentNormalizedHeight;
    if (widthFilterJustChanged) prevWidthFilterRef.current = currentNormalizedWidth;
    if (imagesOnlyJustChanged) prevImagesOnlyRef.current = imagesOnly;
    if (coversOnlyJustChanged) prevCoversOnlyRef.current = coversOnly;
    if (institutionalOnlyJustChanged) prevInstitutionalOnlyRef.current = institutionalOnly;
    if (manuscriptFilterJustChanged) prevManuscriptFilterRef.current = manuscriptFilter;
    if (reviewedFilterJustChanged) prevReviewedFilterRef.current = reviewedFilter;
    if (typeFilterJustChanged) prevTypeFilterRef.current = typeFilter;
    if (sortJustChanged) prevSortRef.current = submissionQueueSort;
    if (catalogSortJustChanged) prevCatalogSortRef.current = catalogSortKey;

    const anyFilterChanged =
      searchJustChanged ||
      shapeFilterJustChanged ||
      colorFilterJustChanged ||
      stateFilterJustChanged ||
      townFilterJustChanged ||
      postOfficeJustChanged ||
      referenceWorkFilterJustChanged ||
      beginYearJustChanged ||
      endYearJustChanged ||
      heightFilterJustChanged ||
      widthFilterJustChanged ||
      imagesOnlyJustChanged ||
      coversOnlyJustChanged ||
      institutionalOnlyJustChanged ||
      manuscriptFilterJustChanged ||
      reviewedFilterJustChanged ||
      typeFilterJustChanged ||
      sortJustChanged ||
      catalogSortJustChanged;
    if (anyFilterChanged) {
      setCurrentPage(1);
    }
  }, [debouncedKeywordSearch, shapeFilter, stateFilter, debouncedTownFilter, postOfficeId, referenceWorkFilter, debouncedBeginYear, debouncedEndYear, debouncedHeightFilter, debouncedWidthFilter, imagesOnly, coversOnly, institutionalOnly, colorFilter, manuscriptFilter, reviewedFilter, typeFilter, submissionQueueSort, catalogSortKey]);

  // Treat years as active filters only when they are valid and 4 digits.
  const normalizedBeginYear = useMemo(() => {
    return validateYearString(debouncedBeginYear, minYear, maxYear)
      ? ""
      : (debouncedBeginYear.trim().length === 4 ? debouncedBeginYear.trim() : "");
  }, [debouncedBeginYear, minYear, maxYear]);
  const normalizedEndYear = useMemo(() => {
    return validateYearString(debouncedEndYear, minYear, maxYear)
      ? ""
      : (debouncedEndYear.trim().length === 4 ? debouncedEndYear.trim() : "");
  }, [debouncedEndYear, minYear, maxYear]);
  const normalizedHeight = useMemo(
    () => manuscriptFilter === "only" ? "" : normalizeDimensionInput(debouncedHeightFilter),
    [manuscriptFilter, debouncedHeightFilter],
  );
  const normalizedWidth = useMemo(
    () => manuscriptFilter === "only" ? "" : normalizeDimensionInput(debouncedWidthFilter),
    [manuscriptFilter, debouncedWidthFilter],
  );

  // Map UI typeFilter ("all" | "townmark" | "ratemark" | "auxmark") to API value.
  const typeFilterApi: MarkingTypeValue | "all" =
    typeFilter === "townmark"
      ? "TOWNMARK"
      : typeFilter === "ratemark"
        ? "RATEMARK"
        : typeFilter === "auxmark"
          ? "AUXMARK"
          : "all";

  const {
    data: referenceWorkOptionsRaw = [],
    isLoading: referenceWorkOptionsLoading,
    error: referenceWorkOptionsError,
  } = useQuery({
    queryKey: ["reference-work-options"],
    queryFn: getReferenceWorkOptions,
    staleTime: 5 * 60 * 1000,
  });

  const referenceWorkOptions = useMemo(
    () =>
      referenceWorkOptionsRaw.map((option) => ({
        value: option.code,
        label: option.label,
      })),
    [referenceWorkOptionsRaw],
  );

  // The options object handed to getMarkingsPage. Built once per filter state
  // so the same object is remembered as the catalog cursor (Trello T95): the
  // marking page replays this exact call to find its neighbours.
  const listOptions = useMemo(
    () => ({
      search: debouncedKeywordSearch.trim() || undefined,
      shapeId: manuscriptFilter !== "only" && shapeFilter !== "all" ? shapeFilter : undefined,
      type: typeFilterApi,
      manuscripts: manuscriptFilter,
      color: colorFilter !== "all" ? colorFilter : undefined,
      state: stateFilter !== "all" ? stateFilter : undefined,
      town: debouncedTownFilter.trim() || undefined,
      postOfficeId: postOfficeId ?? undefined,
      referenceWorkCode: referenceWorkFilter !== "all" ? referenceWorkFilter : undefined,
      beginYear: normalizedBeginYear || undefined,
      endYear: normalizedEndYear || undefined,
      height: normalizedHeight || undefined,
      width: normalizedWidth || undefined,
      hasImages: imagesOnly,
      hasCovers: coversOnly,
      institutional: institutionalOnly,
      reviewed: reviewedFilter !== "all" ? reviewedFilter : undefined,
      ordering: orderingParamForSort(catalogSort),
    }),
    [
      debouncedKeywordSearch,
      manuscriptFilter,
      shapeFilter,
      typeFilterApi,
      colorFilter,
      stateFilter,
      debouncedTownFilter,
      postOfficeId,
      referenceWorkFilter,
      normalizedBeginYear,
      normalizedEndYear,
      normalizedHeight,
      normalizedWidth,
      imagesOnly,
      coversOnly,
      institutionalOnly,
      reviewedFilter,
      catalogSort,
    ],
  );

  // Fetch markings with React Query - cached so Back shows previous results immediately.
  // The unified /markings/ endpoint already returns one row per marking with its
  // own type discriminator, so no client-side fan-out is needed.
  const {
    data: queryData,
    isLoading: queryLoading,
    isFetching: queryFetching,
    error: queryError,
    refetch: refetchCatalog,
  } = useQuery({
    queryKey: [
      "markings",
      currentPage,
      debouncedKeywordSearch,
      shapeFilter,
      stateFilter,
      debouncedTownFilter,
      postOfficeId,
      referenceWorkFilter,
      normalizedBeginYear,
      normalizedEndYear,
      normalizedHeight,
      normalizedWidth,
      imagesOnly,
      coversOnly,
      institutionalOnly,
      colorFilter,
      manuscriptFilter,
      reviewedFilter,
      typeFilterApi,
      itemsPerPage,
      catalogSortKey,
    ],
    queryFn: async () => {
      const { results, count, count_capped } = await getMarkingsPage(currentPage, itemsPerPage, listOptions);
      return { records: results, count, count_capped };
    },
    // Always refetch when the user navigates to a different page (or changes
    // any other filter / sort). Without this, going back to a previously
    // visited page returned the cached result and skipped the API call,
    // which made it look like pagination "stopped working" when navigating
    // to lower page numbers.
    staleTime: 0,
    // Keep the previous page's records on screen during the refetch instead
    // of flashing the empty/loading state when paginating.
    placeholderData: keepPreviousData,
  });

  const catalogRecords: MarkingRecord[] = useMemo(() => queryData?.records ?? [], [queryData]);
  const totalCount = queryData?.count ?? 0;
  const countCapped = queryData?.count_capped ?? false;
  // Show loading only when we have no data; when we have cached data, show it (no spinner)
  const loading = queryLoading || (queryFetching && catalogRecords.length === 0);
  // The filters are never disabled while this runs: disabling the box someone is typing in
  // drops their focus and their next keystrokes (Trello T134). The results show the wait instead.
  const refreshing = queryFetching && !loading;
  // The reviewed/confirmed filter is a state-editor workflow tool (Issue #22);
  // only surface it to editors/admins. (The flag itself is in the public
  // serializer, so this is a UI affordance, not a security boundary.)
  const isEditor =
    !!authUser &&
    (authUser.role === "editor" ||
      authUser.role === "administrator" ||
      authUser.is_superuser === true);

  // A search that failed is not a search that found nothing (Trello T136): the
  // results area says it could not be loaded and offers to try again, and the
  // page and filters the viewer chose stay as they are.
  const loadFailed = !!queryError && !loading && catalogRecords.length === 0;

  // Serialize the view for the URL, the return-path mirror and the catalog
  // cursor. One builder so all three always agree.
  const catalogSearchString = useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedKeywordSearch.trim()) params.set("q", debouncedKeywordSearch.trim());
    if (stateFilter !== "all") params.set("state", stateFilter);
    if (debouncedTownFilter.trim()) params.set("town", debouncedTownFilter.trim());
    if (postOfficeId != null) params.set("post_office", String(postOfficeId));
    if (referenceWorkFilter !== "all") params.set("referenceWork", referenceWorkFilter);
    // Only persist valid years (normalized values) to the URL
    if (normalizedBeginYear) params.set("from", normalizedBeginYear);
    if (normalizedEndYear) params.set("to", normalizedEndYear);
    if (normalizedHeight) params.set("height", normalizedHeight);
    if (normalizedWidth) params.set("width", normalizedWidth);
    if (manuscriptFilter !== "only" && shapeFilter !== "all") params.set("shape", shapeFilter);
    if (typeFilter !== "all") params.set("markType", typeFilter);
    if (colorFilter !== "all") params.set("color", colorFilter);
    if (manuscriptFilter !== "both") params.set("manuscripts", manuscriptFilter);
    if (imagesOnly) params.set("images", "true");
    if (coversOnly) params.set("covers", "true");
    if (institutionalOnly) params.set("institutional", "true");
    if (reviewedFilter !== "all") params.set("reviewed", reviewedFilter);
    if (submissionQueueSort !== "newest") params.set("sort", submissionQueueSort);
    // Empty list (user toggled off all sorts) -> persist as the sentinel
    // "none" so a page reload distinguishes that intent from "no param".
    if (!isDefaultSort(catalogSort)) params.set("order", catalogSortKey || "none");
    if (itemsPerPage !== 25) params.set("pageSize", String(itemsPerPage));
    if (viewMode !== "list") params.set("view", viewMode);
    if (currentPage > 1) params.set("page", String(currentPage));
    return params.toString();
  }, [viewMode, currentPage, debouncedKeywordSearch, stateFilter, debouncedTownFilter, postOfficeId, referenceWorkFilter, normalizedBeginYear, normalizedEndYear, normalizedHeight, normalizedWidth, shapeFilter, typeFilter, colorFilter, manuscriptFilter, imagesOnly, coversOnly, institutionalOnly, reviewedFilter, submissionQueueSort, catalogSort, catalogSortKey, itemsPerPage]);

  // Persist filters to URL so they survive navigation (Back from detail page)
  useEffect(() => {
    const next = catalogSearchString;
    const current = searchParams.toString();
    // Mirror before the equality check: a deep link arrives with the URL already
    // correct, and that view still has to be remembered for the trip back.
    rememberCatalogLocation(next);
    rememberCatalogQuery({ search: next, page: currentPage, pageSize: itemsPerPage, options: listOptions });
    if (next !== current) {
      setSearchParams(next ? new URLSearchParams(next) : {}, { replace: true });
    }
  }, [catalogSearchString, currentPage, itemsPerPage, listOptions, searchParams, setSearchParams]);

  // Trello T95: coming back from a marking, put the row that was opened back
  // in view. Deferred a frame so it runs after the route-level scroll-to-top
  // (a parent effect, which fires after this one) on the in-page Back, which
  // is a forward navigation. Trello T134: keyboard focus goes back to that
  // row's link too, so the next Tab carries on down the list instead of
  // starting again at the top of the page.
  useEffect(() => {
    if (catalogRecords.length === 0) return;
    const rowId = takeCatalogRow(catalogSearchString);
    if (rowId == null) return;
    const frame = window.requestAnimationFrame(() => {
      const row = document.querySelector(`[data-marking-id="${rowId}"]`);
      row?.scrollIntoView({ block: "center" });
      const rowLink = row?.querySelector<HTMLAnchorElement>("a[data-result-title]");
      // The row can be gone (the record was changed or removed meanwhile): the top of the
      // results is the nearest place that still exists.
      if (rowLink) rowLink.focus({ preventScroll: true });
      else focusResultsHeading();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [catalogRecords, catalogSearchString, focusResultsHeading]);

  // Say the new count once each search settles. Keyed on the filters and sort,
  // not the page: a page change moves focus to the results heading instead,
  // which reads the new range. Emptied while a new search runs so the same
  // count for a different search is still spoken.
  const filterSignature = useMemo(() => JSON.stringify(listOptions), [listOptions]);
  const [resultsAnnouncement, setResultsAnnouncement] = useState("");
  const announcedSignatureRef = useRef<string | null>(null);
  useEffect(() => {
    if (announcedSignatureRef.current === filterSignature) return;
    if (queryFetching) {
      setResultsAnnouncement("");
      return;
    }
    // A failed search is announced by its own message in the results area.
    if (queryError || !queryData) return;
    announcedSignatureRef.current = filterSignature;
    setResultsAnnouncement(describeResultCount(queryData.count, queryData.count_capped ?? false));
  }, [filterSignature, queryFetching, queryError, queryData]);

  // A page change leaves focus on the pager at the foot of the list while the
  // page scrolls to the top. Once the new rows are in, move focus up with it,
  // but only if the viewer is still where they pressed: someone who has gone
  // on to type in a filter while a slow page loads keeps their place.
  const goToPage = (page: number) => {
    if (page === currentPage) return;
    focusResultsWhenSettledRef.current = true;
    setCurrentPage(page);
  };
  useEffect(() => {
    // A new filter or sort is a new search, not the page that was asked for.
    focusResultsWhenSettledRef.current = false;
  }, [filterSignature]);
  useEffect(() => {
    if (!focusResultsWhenSettledRef.current || queryFetching) return;
    focusResultsWhenSettledRef.current = false;
    const active = document.activeElement;
    const stillAtPager = !active || active === document.body || pagerRef.current?.contains(active);
    if (stillAtPager) focusResultsHeading();
  }, [queryFetching, currentPage, focusResultsHeading]);

  const totalPages = Math.ceil(totalCount / itemsPerPage) || 1;
  const pageStart = (currentPage - 1) * itemsPerPage;
  const pageEnd = Math.min(currentPage * itemsPerPage, totalCount);
  // Render exactly what the server returned. Sorting is fully server-side via
  // the `?ordering=` param built in orderingParamForSort(catalogSort); a prior
  // client-side re-sort by id was silently overriding the user's chosen
  // "Sort Results" column.
  const paginatedResults = catalogRecords;

  useEffect(() => {
    // Not after a failed search: there is no count to clamp to, and sending the
    // viewer back to page 1 would lose their place for the retry.
    if (!queryLoading && !queryError && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, queryLoading, queryError, totalPages]);

  // Clear all filters and URL params
  const handleClearAllFilters = () => {
    setKeywordSearch("");
    setStateFilter("all");
    setTownFilter("");
    setPostOfficeId(null);
    setReferenceWorkFilter("all");
    setBeginYear("");
    setEndYear("");
    setHeightFilter("");
    setWidthFilter("");
    setShapeFilter("all");
    setTypeFilter("all");
    setColorFilter("all");
    setValuationFilter("all");
    setManuscriptFilter("both");
    setImagesOnly(false);
    setCoversOnly(false);
    setInstitutionalOnly(false);
    setReviewedFilter("all");
    // Clear also puts the order back to the default. The arrows on the filter labels can only
    // add a sort or flip one, never take it off, so this is the one way back to the default order.
    setSubmissionQueueSort("newest");
    setCatalogSort([...DEFAULT_SORT]);
    setCurrentPage(1);
    // The page size and the list/gallery view are not filters, so they stay.
    // The typed filters are applied now rather than after the typing pause.
    applyKeywordSearch("");
    applyTownFilter("");
    applyBeginYear("");
    applyEndYear("");
    applyHeightFilter("");
    applyWidthFilter("");
  };

  const closeFilters = () => {
    setFiltersOpen(false);
    filtersToggleRef.current?.focus();
  };

  // The post office filter arrives as an id; its chip shows the office's name and state. While
  // that loads the chip reads "Post office" alone, and an id with no office says so, never the id.
  const { data: postOfficeLabel } = useQuery({
    queryKey: postOfficeLabelKey(postOfficeId ?? 0),
    queryFn: () => getPostOfficeLabel(postOfficeId as number),
    enabled: postOfficeId != null,
    staleTime: POST_OFFICE_LABEL_STALE_MS,
  });
  const postOfficeChipValue =
    postOfficeLabel === null
      ? "not found"
      : [postOfficeLabel?.name, postOfficeLabel?.region].filter(Boolean).join(", ");

  // The filters as they are applied to the list on screen (the debounced, validated values),
  // each with the way to take it off again.
  const activeFilterChips: ActiveFilterChip[] = [];
  const addChip = (key: string, label: string, value: string, onRemove: () => void) =>
    activeFilterChips.push({ key, label, value, onRemove });
  if (debouncedKeywordSearch.trim()) {
    addChip("q", "Search", debouncedKeywordSearch.trim(), () => { setKeywordSearch(""); applyKeywordSearch(""); });
  }
  if (stateFilter !== "all") {
    addChip("state", regionLabel, optionLabel(stateOptions, stateFilter), () => setStateFilter("all"));
  }
  if (debouncedTownFilter.trim()) {
    addChip("town", "Town", debouncedTownFilter.trim(), () => { setTownFilter(""); applyTownFilter(""); });
  }
  if (postOfficeId != null) {
    // Page 1 in the same update, so no request goes out for the old page of the wider list.
    addChip("post_office", "Post office", postOfficeChipValue, () => { setPostOfficeId(null); setCurrentPage(1); });
  }
  if (referenceWorkFilter !== "all") {
    addChip("referenceWork", "Citation", optionLabel(referenceWorkOptions, referenceWorkFilter), () => setReferenceWorkFilter("all"));
  }
  if (normalizedBeginYear) {
    addChip("from", "Begin Year", normalizedBeginYear, () => { setBeginYear(""); applyBeginYear(""); });
  }
  if (normalizedEndYear) {
    addChip("to", "End Year", normalizedEndYear, () => { setEndYear(""); applyEndYear(""); });
  }
  if (manuscriptFilter !== "only" && shapeFilter !== "all") {
    addChip("shape", "Shape", optionLabel(shapeOptions, shapeFilter), () => setShapeFilter("all"));
  }
  const removeHeight = () => { setHeightFilter(""); applyHeightFilter(""); };
  const removeWidth = () => { setWidthFilter(""); applyWidthFilter(""); };
  if (isCircleShape && normalizedHeight) {
    addChip("diameter", "Diameter", `${normalizedHeight} mm`, () => { removeHeight(); removeWidth(); });
  } else {
    if (normalizedHeight) addChip("height", "Height", `${normalizedHeight} mm`, removeHeight);
    if (normalizedWidth) addChip("width", "Width", `${normalizedWidth} mm`, removeWidth);
  }
  if (typeFilter !== "all") {
    addChip("markType", "Type", MARK_TYPE_LABELS[typeFilter] ?? typeFilter, () => setTypeFilter("all"));
  }
  if (colorFilter !== "all") {
    addChip("color", "Color", optionLabel(colorOptions, colorFilter), () => setColorFilter("all"));
  }
  if (manuscriptFilter !== "both") {
    addChip("manuscripts", "Manuscripts", manuscriptFilter === "only" ? "Only" : "None", () => setManuscriptFilter("both"));
  }
  if (reviewedFilter !== "all") {
    addChip("reviewed", "Review Status", reviewedFilter === "reviewed" ? "Reviewed" : "Unreviewed", () => setReviewedFilter("all"));
  }
  if (imagesOnly) addChip("images", "Images Only", "", () => setImagesOnly(false));
  if (coversOnly) addChip("covers", "Has Covers", "", () => setCoversOnly(false));
  if (institutionalOnly) addChip("institutional", "Institutional Only", "", () => setInstitutionalOnly(false));

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 bg-background focus:outline-none">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          {/* Header */}
          <div className="mb-8">
            <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-2">
              Catalog Search
            </h1>
            <p className="text-muted-foreground">
              {brand.searchSubtitle}
            </p>
          </div>

          <div className="flex flex-col lg:flex-row gap-6">
            {/* Below 1024 px (a 1366 px laptop at 150 % zoom) the filters fold away behind this
                button. It sits before the panel in the page, so the panel opens right under it
                and the button stays where it was pressed (Trello T134). */}
            <div className="lg:hidden">
              <Button
                ref={filtersToggleRef}
                variant="outline"
                size="sm"
                aria-expanded={filtersOpen}
                aria-controls={FILTER_PANEL_ID}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <SlidersHorizontal className="h-4 w-4 mr-2" aria-hidden="true" />
                Filters
                <ChevronDown className={cn("h-4 w-4 ml-2", filtersOpen && "rotate-180")} aria-hidden="true" />
              </Button>
            </div>

            {/* Filters Sidebar */}
            <aside
              id={FILTER_PANEL_ID}
              className={`lg:w-80 space-y-6 ${filtersOpen ? 'block' : 'hidden lg:block'}`}
            >
              <Card className="shadow-archival-md">
                {/* A real form, so Enter in any typed filter searches at once (HTML implicit
                    submission). It stands in for CardContent and carries the same padding. */}
                <form
                  role="search"
                  aria-label="Catalog filters"
                  className="p-6 space-y-4"
                  onSubmit={handleFiltersSubmit}
                >
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="font-heading text-lg font-semibold">Filters</h2>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-auto p-0 text-sm font-normal text-muted-foreground hover:text-foreground"
                        onClick={handleClearAllFilters}
                      >
                        Clear filters
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="lg:hidden"
                        onClick={closeFilters}
                      >
                        Close
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="keyword-search">Search</Label>
                    <div className="relative">
                      <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="keyword-search"
                        type="search"
                        placeholder="Search records, citations..."
                        value={keywordSearch}
                        onChange={(e) => setKeywordSearch(e.target.value)}
                        className="pl-9"
                        aria-label={`Search records by code, inscription text, town, ${regionLower}, shape, lettering, color, or reference work code or name`}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="state"
                      label={regionLabel}
                      field="state"
                      currentSort={catalogSort}
                      onToggle={toggleSort}
                    />
                    <SearchableSelect
                      id="state"
                      value={stateFilter}
                      onValueChange={setStateFilter}
                      placeholder={`All ${regionPlural}`}
                      allOption={{ value: "all", label: `All ${regionPlural}` }}
                      options={Array.isArray(stateOptions) ? stateOptions : []}
                      loading={isLoadingFilters}
                      error={!!filterError}
                      errorMessage={`Failed to load ${regionPluralLower}`}
                      searchPlaceholder={`Search ${regionPluralLower}...`}
                      emptyMessage={`No ${regionLower} found.`}
                      aria-label={`Filter by ${regionLower}`}
                    />
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="town"
                      label="Town"
                      field="town"
                      currentSort={catalogSort}
                      onToggle={toggleSort}
                    />
                    <Input
                      id="town"
                      placeholder="Enter town name..."
                      value={townFilter}
                      onChange={(e) => setTownFilter(e.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="citation-reference">Citation</Label>
                    <SearchableSelect
                      id="citation-reference"
                      value={referenceWorkFilter}
                      onValueChange={setReferenceWorkFilter}
                      placeholder="All References"
                      allOption={{ value: "all", label: "All References" }}
                      options={referenceWorkOptions}
                      loading={referenceWorkOptionsLoading}
                      error={!!referenceWorkOptionsError}
                      errorMessage="Failed to load references"
                      searchPlaceholder="Search reference code or name..."
                      emptyMessage="No reference found."
                      aria-label="Filter by citation reference work"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="beginYear"
                        label="Begin Year"
                        field="earliest"
                        currentSort={catalogSort}
                        onToggle={toggleSort}
                      />
                      <Input
                        id="beginYear"
                        type="number"
                        placeholder={String(minYear)}
                        inputMode="numeric"
                        value={beginYear}
                        onChange={(e) => {
                          const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                          setBeginYear(v);
                        }}
                        className={cn(
                          "[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                          beginYearError ? "border-destructive" : ""
                        )}
                      />
                      {beginYearError && (
                        <p className="text-sm text-destructive">{beginYearError}</p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="endYear"
                        label="End Year"
                        field="latest"
                        currentSort={catalogSort}
                        onToggle={toggleSort}
                      />
                      <Input
                        id="endYear"
                        type="number"
                        placeholder={String(maxYear)}
                        inputMode="numeric"
                        value={endYear}
                        onChange={(e) => {
                          const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                          setEndYear(v);
                        }}
                        className={cn(
                          "[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none",
                          endYearError ? "border-destructive" : ""
                        )}
                      />
                      {endYearError && (
                        <p className="text-sm text-destructive">{endYearError}</p>
                      )}
                    </div>
                  </div>

                  {manuscriptFilter !== "only" && (
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="shape"
                        label="Shape"
                        field="shape"
                        currentSort={catalogSort}
                        onToggle={toggleSort}
                      />
                      <SearchableSelect
                        id="shape"
                        value={shapeFilter}
                        onValueChange={setShapeFilter}
                        placeholder="All Shapes"
                        allOption={{ value: "all", label: "All Shapes" }}
                        options={Array.isArray(shapeOptions) ? shapeOptions : []}
                        loading={isLoadingFilters}
                        error={!!filterError}
                        errorMessage="Failed to load shapes"
                        searchPlaceholder="Search shapes..."
                        emptyMessage="No shape found."
                        aria-label="Filter by shape"
                      />
                    </div>
                  )}

                  {manuscriptFilter !== "only" && (isCircleShape ? (
                    <div className="space-y-2">
                      <Label htmlFor="diameterFilter">Diameter (mm)</Label>
                      <Input
                        id="diameterFilter"
                        type="text"
                        placeholder="Any"
                        inputMode="decimal"
                        value={heightFilter}
                        onChange={(e) => {
                          let v = e.target.value.replace(/[^0-9.]/g, "");
                          const firstDot = v.indexOf(".");
                          if (firstDot !== -1) {
                            v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, "");
                          }
                          setHeightFilter(v);
                          setWidthFilter(v);
                        }}
                        className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        aria-label="Filter by diameter in millimeters"
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="heightFilter">Height (mm)</Label>
                        <Input
                          id="heightFilter"
                          type="text"
                          placeholder="Any"
                          inputMode="decimal"
                          value={heightFilter}
                          onChange={(e) => {
                            let v = e.target.value.replace(/[^0-9.]/g, "");
                            const firstDot = v.indexOf(".");
                            if (firstDot !== -1) {
                              v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, "");
                            }
                            setHeightFilter(v);
                          }}
                          className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Filter by height in millimeters"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="widthFilter">Width (mm)</Label>
                        <Input
                          id="widthFilter"
                          type="text"
                          placeholder="Any"
                          inputMode="decimal"
                          value={widthFilter}
                          onChange={(e) => {
                            let v = e.target.value.replace(/[^0-9.]/g, "");
                            const firstDot = v.indexOf(".");
                            if (firstDot !== -1) {
                              v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, "");
                            }
                            setWidthFilter(v);
                          }}
                          className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Filter by width in millimeters"
                        />
                      </div>
                    </div>
                  ))}

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="mark-type"
                      label="Type"
                      field="type"
                      currentSort={catalogSort}
                      onToggle={toggleSort}
                    />
                    <Select value={typeFilter} onValueChange={setTypeFilter}>
                      <SelectTrigger id="mark-type">
                        <SelectValue placeholder="All Types" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Types</SelectItem>
                        <SelectItem value="townmark">Townmark</SelectItem>
                        <SelectItem value="ratemark">Ratemark</SelectItem>
                        <SelectItem value="auxmark">Auxmark</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="color"
                      label="Color"
                      field="color"
                      currentSort={catalogSort}
                      onToggle={toggleSort}
                    />
                    <SearchableSelect
                      id="color"
                      value={colorFilter}
                      onValueChange={setColorFilter}
                      placeholder="All Colors"
                      allOption={{ value: "all", label: "All Colors" }}
                      options={Array.isArray(colorOptions) ? colorOptions : []}
                      loading={isLoadingFilters}
                      error={!!filterError}
                      errorMessage="Failed to load colors"
                      searchPlaceholder="Search colors..."
                      emptyMessage="No color found."
                      aria-label="Filter by color"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="manuscripts">Show Manuscripts</Label>
                    <Select
                      value={manuscriptFilter}
                      onValueChange={(v) => setManuscriptFilter(v as "both" | "only" | "none")}
                    >
                      <SelectTrigger id="manuscripts" aria-label="Show manuscripts">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="both">Both (Default)</SelectItem>
                        <SelectItem value="only">Only</SelectItem>
                        <SelectItem value="none">None</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {isEditor && (
                    <div className="space-y-2">
                      <Label htmlFor="reviewed">Review Status</Label>
                      <Select
                        value={reviewedFilter}
                        onValueChange={(v) =>
                          setReviewedFilter(v as "all" | "reviewed" | "unreviewed")
                        }
                      >
                        <SelectTrigger id="reviewed" aria-label="Filter by review status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All (Default)</SelectItem>
                          <SelectItem value="reviewed">Reviewed</SelectItem>
                          <SelectItem value="unreviewed">Unreviewed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="space-y-3 pt-2">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="imagesOnly"
                        checked={imagesOnly}
                        onCheckedChange={(checked) => setImagesOnly(checked as boolean)}
                      />
                      <label
                        htmlFor="imagesOnly"
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                      >
                        Images Only
                      </label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="coversOnly"
                        checked={coversOnly}
                        onCheckedChange={(checked) => setCoversOnly(checked as boolean)}
                      />
                      <label
                        htmlFor="coversOnly"
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                      >
                        Has Covers
                      </label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="institutionalOnly"
                        checked={institutionalOnly}
                        onCheckedChange={(checked) => setInstitutionalOnly(checked as boolean)}
                      />
                      <label
                        htmlFor="institutionalOnly"
                        className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                      >
                        Institutional Only
                      </label>
                    </div>
                  </div>
                  {/* Enter needs a submit button to act through; the filters also apply as they
                      change, so it is kept out of sight and out of the Tab order. */}
                  <button type="submit" tabIndex={-1} aria-hidden="true" className="sr-only">
                    Search
                  </button>
                </form>
              </Card>
            </aside>

            {/* Results */}
            <section aria-label="Search results" className="flex-1 space-y-4">
              {/* Results Header */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-card p-4 rounded-lg border border-border shadow-archival-sm">
                <div className="flex items-center gap-3">
                  {/* The heading of the results, and where focus lands after a page change. */}
                  <h2
                    ref={resultsHeadingRef}
                    tabIndex={-1}
                    className="font-body text-sm font-normal text-muted-foreground rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    {loading ? (
                      "Loading markings..."
                    ) : loadFailed ? (
                      "Markings could not be loaded"
                    ) : totalCount === 0 ? (
                      "0 markings"
                    ) : (
                      <>
                        Showing <span className="font-semibold text-foreground">{pageStart + 1}-{pageEnd}</span> of <span className="font-semibold text-foreground">{countCapped ? `${totalCount.toLocaleString()}+` : totalCount.toLocaleString()}</span> markings
                      </>
                    )}
                  </h2>
                  {/* In the page before its text changes, so the new count is announced (ARIA22). */}
                  <p role="status" className="sr-only">{resultsAnnouncement}</p>
                </div>
                {/* flex-wrap: at 320 px (400 % zoom) Submit New Marking moves under the view toggles
                    instead of pushing the page sideways (WCAG 1.4.10). */}
                <div className="flex flex-wrap items-center gap-2">
                  {refreshing && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      Updating...
                    </div>
                  )}
                  <div className="flex border border-border rounded-md" aria-label="Catalog result view mode">
                    <Button
                      type="button"
                      variant={viewMode === "list" ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => setViewMode("list")}
                      className="rounded-r-none"
                      aria-label="Show results as list"
                      aria-pressed={viewMode === "list"}
                    >
                      <List className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant={viewMode === "gallery" ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => setViewMode("gallery")}
                      className="rounded-l-none"
                      aria-label="Show results as gallery"
                      aria-pressed={viewMode === "gallery"}
                    >
                      <Grid3x3 className="h-4 w-4" />
                    </Button>
                  </div>
                  <Button
                    size="sm"
                    onClick={() =>
                      navigate("/contribute", {
                        state: { from: catalogHref(searchParams.toString()) },
                      })
                    }
                    className="shrink-0 bg-green-800 hover:bg-green-900 text-white"
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Submit New Marking
                  </Button>
                </div>
              </div>

              <ActiveFilterChips
                chips={activeFilterChips}
                onClearAll={handleClearAllFilters}
                onEmptied={focusResultsHeading}
              />

              {/* Results Grid/List. While a new search runs the rows on screen are the old ones:
                  they are marked busy and their pictures dimmed rather than left looking current. */}
              {loading ? (
                <div className="flex flex-col justify-center items-center gap-3 py-12 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                  <p className="text-muted-foreground">Loading catalog records...</p>
                </div>
              ) : loadFailed ? (
                <LoadFailed
                  what="the catalog"
                  onRetry={() => void refetchCatalog()}
                  restoreFocusTo={resultsHeadingRef}
                  className="py-12"
                />
              ) : catalogRecords.length === 0 ? (
                <div className="flex flex-col justify-center items-center gap-2 py-12 text-center">
                  <p className="text-muted-foreground">No catalog records found.</p>
                  {activeFilterChips.length > 0 && (
                    <p className="text-sm text-muted-foreground">
                      Remove a filter above, or choose Clear all, to widen the search.
                    </p>
                  )}
                </div>
              ) : viewMode === "list" ? (
                <div aria-busy={refreshing} className={cn("space-y-4", refreshing && STALE_RESULTS_CLASS)}>
                  {paginatedResults.map((record) => {
                    const row = buildCatalogSearchRow(record, brand.rateUnit);
                    return (
                      <Card
                        key={row.cardId}
                        data-marking-id={record.id}
                        className="relative shadow-archival-md hover:shadow-archival-lg transition-shadow cursor-pointer"
                        // The whole card opens the record through the title link's stretched ::after
                        // (ResultTitleLink); a card-level onClick could not be reached by keyboard.
                      >
                        <AdminEditLink
                          user={authUser}
                          kind="marking"
                          recordId={record.id}
                          className="absolute right-3 top-3 z-10 bg-background"
                        />
                        <CardContent className={authUser?.is_superuser === true ? "p-4 pr-16" : "p-4"}>
                          <div className="flex gap-6 md:flex-row flex-col">
                            <div
                              className={cn(
                                "shrink-0 rounded bg-muted p-2 overflow-hidden",
                                // PoC: a row with no picture keeps a small quiet tile, so rows that
                                // do have one stand out and the list is shorter.
                                row.image ? "md:w-32 md:h-32 w-full h-48" : "w-20 h-20",
                              )}
                            >
                              <ImageOrPlaceholder
                                src={row.image}
                                alt={row.title}
                                className="h-full w-full object-contain"
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-3 mb-2">
                                <h3 className="font-heading text-xl font-semibold text-foreground min-w-0 break-words">
                                  <ResultTitleLink
                                    recordId={record.id}
                                    onOpen={() => rememberCatalogRow(catalogSearchString, record.id)}
                                  >
                                    {row.title}
                                  </ResultTitleLink>
                                </h3>
                              </div>
                              {row.crossListedNote && (
                                <p className="text-sm text-muted-foreground mb-2 italic">
                                  {row.crossListedNote}
                                </p>
                              )}
                              <CatalogRecordFields row={row} record={record} variant="list" />
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              ) : (
                <div
                  aria-busy={refreshing}
                  className={cn("grid sm:grid-cols-2 lg:grid-cols-3 gap-6", refreshing && STALE_RESULTS_CLASS)}
                >
                  {paginatedResults.map((record) => {
                    const row = buildCatalogSearchRow(record, brand.rateUnit);
                    return (
                      <Card
                        key={row.cardId}
                        data-marking-id={record.id}
                        className={`relative shadow-archival-md hover:shadow-archival-lg transition-shadow cursor-pointer overflow-hidden ${authUser?.is_superuser === true ? "pt-14" : ""}`}
                      >
                        <AdminEditLink
                          user={authUser}
                          kind="marking"
                          recordId={record.id}
                          className="absolute right-3 top-3 z-10 bg-background"
                        />
                        {row.image2 ? (
                          <div className="grid grid-cols-2 gap-1 bg-muted">
                            <div className="h-48 border-r border-border p-2">
                              <ImageOrPlaceholder
                                src={row.image}
                                alt={row.title}
                                className="h-full w-full object-contain"
                              />
                            </div>
                            <div className="h-48 p-2">
                              <ImageOrPlaceholder
                                src={row.image2}
                                alt={`${row.title} (2)`}
                                className="h-full w-full object-contain"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="h-48 border-b border-border bg-muted p-2">
                            <ImageOrPlaceholder
                              src={row.image}
                              alt={row.title}
                              className="h-full w-full object-contain"
                            />
                          </div>
                        )}
                        <CardContent className="p-4">
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <h3 className="font-heading text-lg font-semibold text-foreground min-w-0 break-words">
                              <ResultTitleLink
                                recordId={record.id}
                                onOpen={() => rememberCatalogRow(catalogSearchString, record.id)}
                              >
                                {row.title}
                              </ResultTitleLink>
                            </h3>
                          </div>
                          <CatalogRecordFields row={row} record={record} variant="gallery" />
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}

              {/* Pagination - compact for 500+ pages */}
              {!loading && catalogRecords.length > 0 && (
                <div ref={pagerRef} className="mt-8 flex flex-col items-center gap-4">
                  {totalPages > 1 && (
                    <Pagination>
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious
                            onClick={() => goToPage(Math.max(1, currentPage - 1))}
                            disabled={currentPage === 1}
                          />
                        </PaginationItem>

                        {getPaginationPages(currentPage, totalPages).map((p, i) =>
                          p === "ellipsis" ? (
                            <PaginationItem key={`ellipsis-${i}`}>
                              <PaginationEllipsis />
                            </PaginationItem>
                          ) : (
                            <PaginationItem key={p}>
                              <PaginationLink
                                onClick={() => goToPage(p)}
                                isActive={currentPage === p}
                                className="cursor-pointer"
                              >
                                {p}
                              </PaginationLink>
                            </PaginationItem>
                          )
                        )}

                        <PaginationItem>
                          <PaginationNext
                            onClick={() => goToPage(Math.min(totalPages, currentPage + 1))}
                            disabled={currentPage === totalPages}
                          />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className="text-sm text-muted-foreground">Records shown</span>
                    <Select
                      value={String(itemsPerPage)}
                      onValueChange={(v) => {
                        const n = parseInt(v, 10);
                        if (n === 10 || n === 25 || n === 50 || n === 100) {
                          if (n !== itemsPerPage) {
                            setCurrentPage(1);
                            setGoToPageInput("");
                          }
                          setItemsPerPage(n);
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 w-[80px]" aria-label="Records shown per page">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10</SelectItem>
                        <SelectItem value="25">25</SelectItem>
                        <SelectItem value="50">50</SelectItem>
                        <SelectItem value="100">100</SelectItem>
                      </SelectContent>
                    </Select>
                    {totalPages > 1 && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm text-muted-foreground">Go to page</span>
                        <Input
                          type="number"
                          min={1}
                          max={totalPages}
                          placeholder="Page"
                          value={goToPageInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === "") {
                              setGoToPageInput("");
                              return;
                            }
                            const n = parseInt(raw, 10);
                            if (Number.isNaN(n)) return;
                            const clamped = Math.max(1, Math.min(totalPages, n));
                            setGoToPageInput(String(clamped));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const n = parseInt(goToPageInput, 10);
                              if (!Number.isNaN(n)) {
                                goToPage(Math.max(1, Math.min(totalPages, n)));
                                setGoToPageInput("");
                              }
                            }
                          }}
                          className="h-9 w-16 text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Go to page number"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-9"
                          onClick={() => {
                            const n = parseInt(goToPageInput, 10);
                            if (!Number.isNaN(n)) {
                              goToPage(Math.max(1, Math.min(totalPages, n)));
                              setGoToPageInput("");
                            }
                          }}
                        >
                          Go
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Search;
