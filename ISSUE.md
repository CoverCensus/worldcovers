# WorldCovers -- Open Work

This file lists work that is not finished. Nothing else belongs here.

## Rules For This File

1. One row per open item. A row says what remains and when it is done.
2. When an item is accepted, delete its row. Do not leave a closure note.
3. Do not record dated review logs, commit hashes, test counts, deploy
   results, or who did what. Git history and the Trello card hold those.
4. A lasting rule that came out of finished work goes in
   [DECISIONS.md](DECISIONS.md), not here.
5. Keep original numbers (Issue N, Batch #N, T-number, S-number). Gaps in
   the numbering are expected.
6. Do not name individual developers. Trello holds card membership.

[Trello](https://trello.com/b/HDC2qwhi/worldcovers) is the source of truth
for the State column. If a State here differs from the card, the card is
right; correct this file.

Scope: WorldCovers across APMC and BPMC. Dataset-specific items carry an `[APMC]` or `[BPMC]` tag; shared platform items carry no dataset prefix.

## Terms Used In The Tables

State values:

- Backlog: deferred. Not being worked on.
- To Do: active, not started.
- Doing: underway.
- Testing: built; a check or acceptance remains.
- Not recorded: this file has no State for the item. Read the card.

Other terms:

- Hosted check: verify the behavior on `woco.dev` (staging), then on
  `hellowoco.app` (production). Record site, revision, and result on the
  Trello card.
- Acceptance: the requester confirms user-facing or catalog-data results. The
  card moves from Testing to Done, and the row is deleted from this file.
- Internal engineering chores (refactors, dependency updates, dead-code
  removal, test tooling) close directly to Done on merge and passing tests;
  they do not wait in Testing for external stakeholder acceptance.
- For user-facing and catalog-data work, a merge, deploy, or passing test
  alone is not acceptance.

Identifiers:

| Form | Meaning |
|---|---|
| S1-S49 | Story in [design.md](docs/devel/design.md#stories) |
| F1-F13 | Feature in [design.md](docs/devel/design.md#features) |
| T-number | Trello card |
| Issue N | Original beta-feedback issue, numbered 1-34 |
| Batch #N | Item from the MD/MI Editor review batch |
| PR #N | GitHub pull request |

Paths under `tools/wip/`, `backups/`, and `.codex/` are local and ignored by
Git. They can be absent from a checkout. Do not recreate them to satisfy a
reference.

## Feature Implementation Surfaces

Where each feature in [design.md](docs/devel/design.md#features) is
implemented. SPA routes are registered in `frontend/src/App.tsx`.

| Feature | Where implemented |
|---|---|
| F1 Authentication | SPA `/auth`, `/verify-email`, `/reset-password`; django-allauth under `/accounts/`; `backend/common/api/account.py` |
| F2 Collection Discovery | SPA `/`, `/search`, `/record/:id`, `/covers/:coverId`. S5 document exports are not built. |
| F3 Submission Workflow | SPA unified workflow Page (`SubmissionWorkflow.tsx`) at `/contribute`, `/edit/:id`, `/covers/:coverId/edit`, `/record/:id/cover/new`, and `/record/:id/cover/:coverId/edit`; review at `/submission/:id` (`/contribution/:id` redirects); `/dashboard` (single and bulk review). Django `/admin/` has secondary bulk actions. |
| F4 Comment Workflow | Not built (Backlog). A Contributor's note to the Editor travels inside a Submission and is part of F3. |
| F5 Image Attachments | SPA image upload, crop, and rotate inside the submission forms and Entry detail pages. |
| F6 Reference Work Management | SPA `/reference-works`; API `/api/v2/reference-works/`; Django `/admin/`. No delete in the application. |
| F7 Collection Administration | SPA `/admin/collections` (superuser only) and `/editors` (Editor roster); Django `/admin/`. |
| F8 Audit Trail | SPA Record History on Marking and Cover detail pages, with version restore. Full django-reversion history is in Django `/admin/`. |
| F9 Documentation & Help | SPA `/help`, `/help/:docSlug`. Articles are allowlisted repo Markdown. FAQ entries are edited in Django `/admin/`. The SPA has no article editor. |
| F10 System Maintenance | Operator CLI only; see [RUNBOOK.md](docs/devel/RUNBOOK.md). No application screen. |
| F11 Catalog Data Pipeline | Offline tools; see [TOOLS.md](docs/devel/TOOLS.md) and [PIPELINE.md](docs/devel/PIPELINE.md). |
| F12 Engineering | Developer docs, tests, and dependency checks. |
| F13 Project Administration | Design, branding approval, and Trello board governance. |

Deferred stories are listed under
[Backlog Stories](docs/devel/design.md#backlog-stories) in design.md and are
not repeated here.

## F1 Authentication

| ID | Open work | State | Done when |
|---|---|---|---|
| [T84](https://trello.com/c/smLXK7tJ) | Finish hosted acceptance of verified-email Contributor signup. | Testing | Signup, email verification, login, and password change pass on `hellowoco.app`; acceptance. |
| [T104](https://trello.com/c/caXNQ4VL) | Document and verify production signup and Editor assignment by Collection. Resolve stranded staging signups and verify pending Georgia assignments after signup. | Doing | The procedure works end to end, with the staging signups and Georgia access statuses recorded. |

## F2 Collection Discovery

| ID | Open work | State | Done when |
|---|---|---|---|
| [S5](https://trello.com/c/JKENrQ8g) | Build exports: one Entry as DOCX or PDF; a list of Entries as PDF or XLSX. Admin exports and operator backups do not count. | To Do | A Contributor can download all four formats from the SPA. |
| [T95](https://trello.com/c/FXv46Rqx) | Hosted check of list-position return and Previous/Next on the Marking page, and decide whether the Cover page gets Previous/Next. | Testing | Check passes on both sites and Cover Previous/Next decision is recorded on the card. |
| [T116](https://trello.com/c/ZzynsBi2) | Define the Editor county-data file format, load Texas and Arkansas county lists on both sites, and let visitors browse and filter a state by county. | To Do | County data is loaded on both sites, search and browse narrow by county, and towns without a county stay findable. |
| Issue 31 / [T24](https://trello.com/c/2GkfHBtv) | Decide whether a Territory Region also parents under, or aliases to, its successor state for search. Today `region=MI` does not return Michigan Territory Markings. Region filtering is per Post Office, not per Marking. | To Do | Decision recorded in DECISIONS.md, "Account For Historical Regions In Search". |
| [T126](https://trello.com/c/Akpo6NzG) | Make primary Region tiers, subregion tiers, Region/Editor UI labels, and the VA/WV split rule site-configurable so county-based Collections work without changing APMC. See [bpmc.plan](docs/devel/bpmc.plan). | Testing | APMC tests pass unchanged; BPMC tests verify COUNTY-tier Collections in Search, Submissions, catalog codes, and Editor permissions. |

## F3 Submission Workflow

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 13 / [T15](https://trello.com/c/v7KiOTHu) | On each site, verify the Reference Work choices "ASCC Edition 5", "ASCC Edition 6", and "VPHC Catalog 1st Edition" in the Reference Works list and in the Marking and Cover form selectors, including saving a Citation. Repair only confirmed duplicates or omissions. | To Do | IDs and titles recorded on the card for both sites. |
| [T41](https://trello.com/c/LI10JpcC) | Define rescind, the inactivity interval, and whether the request concerns Submissions or published Entries. No new action before that. | To Do | Agreed transitions and permissions are written down. |
| [T42](https://trello.com/c/dfKkGHWl) | Add a Circa qualifier for Marking and Cover dates. Store approximation separately from missing date parts. Needs a model change. | To Do | The qualifier survives submission, review, retrieval, and display for both Entry types. |
| [T68](https://trello.com/c/Y2SycFtn) | Email assigned Editors about pending Submissions. First decide: manual send, one email per Submission, or a digest. | Backlog | Active Editors assigned to the Collection receive a link to the correct site's review queue; drafts and completed reviews are excluded; no duplicate sends. |
| [T111](https://trello.com/c/nm6fkvro) | Verify on `woco.dev` that stored date-format codes survive reopening a draft or returned Marking submission on `SubmissionWorkflow.tsx`, and add a regression test if missing. | Testing | Stored date-format code appears in the form and survives submission, review, and approval unchanged across edit paths. |
| [T112](https://trello.com/c/b9lEwC29) | Decide who may re-target a returned Submission, then allow moving a returned Cover or Marking edit to another listing using the T38 search while keeping images and entered fields. | To Do | Both Entry types can be re-targeted, the review page shows old and new targets, and Collection routing follows the new state. |
| [T113](https://trello.com/c/6WhVdWHh) | Show matching Cover thumbnails in the same-date warning and require confirmation on an exact type-and-date match before submitting. | To Do | Thumbnails render, exact matches ask for confirmation (excluding the Cover being edited), and partial dates remain advisory. |
| [T119](https://trello.com/c/Sbg3DFih) | Replace the Marking page review checkbox with a clear confirmation bar (Confirm / Undo confirmation) and move Cover review above the gallery. | Testing | Hosted check passes on both sites and wording is accepted. |
| [T121](https://trello.com/c/jBlywPqG) | Notify the submitter and Editor on the Cover form and review page when an entered Cover date becomes the Marking's earliest or latest date. | To Do | Qualifying dates show the notice on both screens, partial and unknown dates do not, and wording is accepted. |
| [T124](https://trello.com/c/7cGnpSsa) | Verify Editor "Submit for Review" and "Submit & Approve" / "Submit & Approve All" on the unified workflow Page (`SubmissionWorkflow.tsx`), reusing the existing approval endpoints. | Testing | Hosted check passes on both sites for assigned Collections and refused approval keeps a pending Submission; acceptance. |
| [T149](https://trello.com/c/6Ad2jVxn) | Preserve existing Entry catalog codes on edit approvals, scope `/submissions/ids/` identically to `list()`, exclude recycle-binned Covers from Marking date-range caches, and fix partial-edit merge and PNG handling. | Testing | Promoted to `hellowoco.app` with regression tests and hosted checks passing. |
| [T153](https://trello.com/c/Yq6QlDGE) | Reverse workflow backend: `SubmissionBatch` and `SubmissionLink`, per-item draft upload with atomic batch submit, any-order approval auto-linking, unlinked-Cover Editor responsibility and catalog-code fallback, and `GET /api/v2/covers/?q=...` search. | Testing | Model constraints, draft/submit API, any-order approval auto-linking, bulk approve ordering, Cover search, and legacy regressions pass tests; hosted check and acceptance. |
| [T154](https://trello.com/c/XBYekMAg) | Reverse workflow UI: unified Covers -> Markings -> Review workflow Page (`SubmissionWorkflow.tsx`) that all New and Edit buttons route to, with Editor whole-batch Submit & Approve. | Testing | Unified workflow handles multi-Cover and multi-Marking creates/edits, Backstamp per link, cropping from Cover scans, batch drafts, Editor Submit & Approve, and APMC/BPMC configs; hosted check and acceptance. |
| [T155](https://trello.com/c/TfEee3y2) | Reverse workflow review and Dashboard: show all `batch_links` on Cover and Marking review pages, display draft batches on Dashboard, support `?batch=N` queue filtering, and allow editing unlinked Covers at `/covers/:coverId/edit`. | Testing | Review pages, Dashboard draft batches/filter, unlinked-Cover warnings, and CoverDetail edit routing pass tests; hosted check and acceptance. |

## F5 Image Attachments

| ID | Open work | State | Done when |
|---|---|---|---|
| [T110](https://trello.com/c/Ko7cZzFg) | Hosted check of the "Open full size" upload link and root-cause check of reported image softness against original uploaded pixel dimensions. | Testing | Cause is established and either fixed or documented for contributors. |
| [T120](https://trello.com/c/TnlXOZsT) | Show full uncropped markings in associated-markings thumbnails and other affected grids. | Testing | Hosted check passes on both sites; acceptance. |
| [T156](https://trello.com/c/OQwORWbF) | Fit the Cover image inside the "Crop from Cover image" window on the unified workflow Page so wide scans do not clip off the right side. | Testing | On `woco.dev`, a whole-Cover scan opens completely inside the crop window and the saved crop matches the selected box; promoted with Reverse Workflow UI. |

## F7 Collection Administration

| ID | Open work | State | Done when |
|---|---|---|---|
| [T52](https://trello.com/c/2djEMidu) | Represent each state's catalog section order and cited explanatory prose within its Collection. | Backlog | One representative state keeps section membership, order, and source prose. |

## F9 Documentation & Help

| ID | Open work | State | Done when |
|---|---|---|---|
| [S33](https://trello.com/c/9TH4dywm) | Add field help to the Search page filters. Submission form fields are done. | To Do | Search filters have keyboard-accessible help; acceptance. |
| [T69](https://trello.com/c/BAU8GBYS) | Answer the open rights questions listed under "Not yet confirmed" in [rights-and-attribution.md](docs/rights-and-attribution.md): CC BY 4.0 coverage of catalog-derived listings, reuse of source text and page images, per-image creator and rights records, credit for later editors. | To Do | Answers recorded; the article section is updated; acceptance. |
| [T100](https://trello.com/c/vJVVYwI7) | Verify the revised guidance for imported listings and the updated [Getting Started screenshots](docs/devel/getting-started-screenshots.md) on production, and confirm the training video credit. | Testing | Production Help shows the approved guidance and credit, every guide image renders, and the wording is accepted. |
| [T101](https://trello.com/c/6HTpRHmn) | Add a measurement guide to Help: ruler overlay for slanted rate marks and CDS. | To Do | Article published and allowlisted. |
| [T115](https://trello.com/c/yybhFXaT) | Write a printable, task-based State Editor handbook. Review the revised Guidelines for State Editors before using them as a source. | To Do | Two State Editors review the handbook. It gives steps, screenshots, and reasons, and identifies open policy questions. |
| [T117](https://trello.com/c/bCn8hscj) | Write a Color guide after the Society settles the names and their use. | To Do | Help gives examples and guidance for worn or faded ink, and the Color field links to it. |
| [T122](https://trello.com/c/RmViiKBI) | Write a one-to-two-page plain-language description of the APMC for state society journals, aligned with T69 rights guidance. | To Do | Approved text with a short blank state section is published in Help and shared with Editors. |

## F10 System Maintenance

| ID | Open work | State | Done when |
|---|---|---|---|
| [S25](https://trello.com/c/iFiBBtVn) | Back up the database through the application. Operator scripts do not count. | To Do | An Administrator can start a backup from the SPA. |
| [S26](https://trello.com/c/JNSAeT9c) | Restore from a backup through the application. Operator scripts do not count. | To Do | An Administrator can start a restore from the SPA. |
| [T150](https://trello.com/c/XBsmfLV2) | Fix Django admin inline saves, audit attribution, and `Postcover` crash; add `CatalogSourceItem` to purge archive scope; fix `marking_resources`, Collection transfer, and backup/import integrity bugs. | Testing | Promoted to `hellowoco.app` with admin, purge archive, backup/restore, and Collection transfer regression tests passing. |

## F11 Catalog Data Pipeline

### Data Corrections

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 1 / [T7](https://trello.com/c/0zS0WvY1) | Find the source rows and target IDs for Martinsburg and Shepherdstown, WV, and for the requester's WV Submissions, on each site. Classify each gap as import gap, pending record, or search behavior before any repair. | To Do | Both towns' Markings and the Submissions are findable; root cause recorded. |
| Issue 5 / [T11](https://trello.com/c/eU2o17lO) | Reconcile the Virginia legacy snapshot from worldcovers.org with current records. Record source date, matching keys, target site, counts, and missing or extra records. No import before that. | To Do | Record counts reconcile between source and target. |
| Issue 6 / [T12](https://trello.com/c/AqdYZttW) | Reconcile remaining VPHC source rows, skips, duplicates, and pending Submissions. Depends on Issue 5. | To Do | Target-site coverage confirmed; Editor acceptance. |
| Issue 30 / [T23](https://trello.com/c/u5qtEgAp) | Add Michigan Territory (1805-06-30 to 1837-01-26) and Indiana Territory (1800-07-04 to 1816-12-11) as canonical TERRITORY Regions under USA. Verify the dates against source evidence. Decide names and abbreviations; avoid state-abbreviation collisions. | To Do | Rows exist in the canonical region data and the database. |
| [T49](https://trello.com/c/bvNVhddr) | Check against source pages: cross-reference exclusion (SHIP 1808-60), See State date references, date inheritance and precision, star ownership, ring ornament placement. Trace the second-line latest date for `https://hellowoco.app/record/30841` (HUNTSVILLE, M.T.) through extraction, parsing, import, and date aggregation. Capture the IL illustrated Covers at printed pages 66 and 79 with Citations. No blind reimport. | Doing | Each point has a recorded finding and, where confirmed, a repair on both sites. |
| [T114](https://trello.com/c/0dfpMRMJ) | Decide whether Franklin marks become a Marking type and how existing listings are identified. No code before the decision. | To Do | Decision recorded; if approved, the type is added to the Marking type list, search filter, and glossary. |
| [T118](https://trello.com/c/QicGmA5u) | Decide whether to list Ratemarks and Auxmarks once per Post Office or under each Townmark. Leave the affected rows in place pending the decision. | To Do | Listing rule agreed and recorded. Any later data change has its own scope and preserves Covers and images. |
| [T158](https://trello.com/c/py7uxn0E) | [APMC] Consolidate catalog Colors from 80 names to the 11 approved canonical names (`BLACK`, `BLUE`, `BROWN`, `GRAY`, `GREEN`, `MAGENTA`, `ORANGE`, `PINK`, `RED`, `VIOLET`, `YELLOW`), appending `Original color: <old name>` to `desc` on all merged records, on `woco.dev` first and later `hellowoco.app` after approval. | Doing | `repair_catalog_colors`, `check_catalog_colors.py`, and the site-mapping builder pass tests; `woco.dev` holds only the 11 Colors with all references repointed and verified; stakeholder acceptance (and later `hellowoco.app` rollout). |

### State Rollout

Issue 8 / [T13](https://trello.com/c/kWFoGpi3). State: Testing.

Regular Editor work takes place on `hellowoco.app`. Check coverage by state
and Reference Work before loading data or asking for review.

| Item | Open work | Done when |
|---|---|---|
| State coverage | Confirm which Collections and source loads are on production and which still need review or promotion. | Current list and evidence recorded on T13. |
| Florida (FPHC2) | Confirm the Florida book review handoff, including the hosted bundle and pending Submissions a Florida Editor can open. Guide: [TOOLS.md](docs/devel/TOOLS.md#build-and-import-the-fphc2-bundle). | Review site, revision, coverage, and Editor queue access recorded on T13. |
| North Carolina | Plan the import and review of the county and city catalog PDFs in `NorthCarolina/`. Check their coverage against the existing ASCC load. | Source scope, import plan, and review path recorded on T13. |
| West Virginia | Possible missing Virginia cross-listed entries. See Issue 1. | Issue 1 is done. |
| Virginia | Verify the VPHC additions. See Issue 6. | Issue 6 is done. |
| Each new state | Follow the per-state rule in DECISIONS.md, "Ask For A State's Notation Before Loading It". | Source preparation, staging and production revisions, review, and acceptance recorded on T13. |
| Editor assignments | Check production Collection assignments through T104. | Confirmed assignments and remaining requests recorded. |

### New Sources

| ID | Open work | State | Done when |
|---|---|---|---|
| [T128](https://trello.com/c/ytMtRcld) | [BPMC] Verify the BPMC catalog pipeline (`woco bccph`, `woco pmos`, `Citation.catalog_number`, `ISLES` tier, site rate units) against a real British county catalog sample and load the first county catalog to `uk.woco.dev`. See [bpmc.plan](docs/devel/bpmc.plan). | Doing | Findings and decisions are recorded, and one British county catalog is loaded and browsable on `uk.woco.dev` with verified Collections, catalog codes, and citations. |
| [T85](https://trello.com/c/EEVZea3W) | Scope ASCC Volumes II and III. Confirm the proposed Volume III-first order, page ranges, usable source files, permission, and import logistics. | Doing | Agreed order, scope, permissions, and logistics recorded before import. |
| [T94](https://trello.com/c/3PutrcL0) | Scope the Maine Philatelic Society data import. | Backlog | Scope recorded on the card. |
| [T54](https://trello.com/c/GZp3g2kZ) | Decide whether and where to record Cover and strike condition. The ASCC header distinguishes them; the model has no field. Do not derive grades from prices. | Backlog | Decision recorded in DECISIONS.md. |

## F12 Engineering

| ID | Open work | State | Done when |
|---|---|---|---|
| [T1](https://trello.com/c/AvISZKlp) | Developer documentation review. | Doing | A new developer can set up, find open work, and make a first change from the docs alone. |
| [T2](https://trello.com/c/kXYAFWkw) | Accessibility and internationalization. | Backlog | Scope defined. |
| [T3](https://trello.com/c/R2QCv9o1) | Security configuration review. | To Do | Findings recorded and addressed. |
| [T4](https://trello.com/c/vawmAdKi) | Backend and tools test coverage. Check for regression tests on diameter filtering and on a migrated Editor revising or rejecting their own Submission. | To Do | Both cases have tests, or are shown to be covered. |
| [T5](https://trello.com/c/H7ydiAxO) | Frontend test coverage. | To Do | Scope defined and met. |
| [T6](https://trello.com/c/uIotrsGQ) | Accept a performance baseline. | To Do | Baseline accepted. |
| [T29](https://trello.com/c/p4BvgCcQ) | Long-soak and large-data load runs. | Backlog | Runs recorded. |
| [T125](https://trello.com/c/iMxSsa7i) | Add `WOCO_SITE_DIR` site packs (`sites/apmc` and `sites/bpmc`), move branding, Help docs, favicons, and default catalog code to site config, and show a closed-signup notice on `/auth` when a staging site has no production URL. See [bpmc.plan](docs/devel/bpmc.plan). | Testing | Existing tests pass under `sites/apmc`; new tests under `sites/bpmc` verify BPMC branding, staging closed-signup notice, fail-closed startup, and no APMC/USPCS leakage. |
| [T148](https://trello.com/c/G4hEpWhn) | Optional deduplication of remaining paired frontend pages (`RecordDetail`/`CoverDetail`, `SubmissionDetail`/`CoverSubmissionDetail`, `Search`/`Dashboard`). The `markings.ts` barrel split, `apiHelpers.ts`, and `Contribute`/`CoverEdit` consolidation are done. | To Do | Remaining paired page splits land with no behavior regressions and frontend checks passing. |
| [T151](https://trello.com/c/YAGHXfKq) | Harden cross-Collection direct API write permissions, staging unit helper, SPA view, `settings.py` defaults, deploy/restore scripts, transactions, and 400/404 input guards. | Testing | Promoted to `hellowoco.app` with permission, SPA view, transaction, and script tests passing and hosted security check recorded under T3. |
| [T152](https://trello.com/c/YrDsHqDm) | Fix broken API/frontend workflows, BPMC tier/label parity, missing database indexes, and N+1 query/request bottlenecks. | Testing | Promoted to `hellowoco.app` with index migration, regression/query-count tests, and APMC/BPMC hosted checks passing. |

## F13 Project Administration

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 23 / [T18](https://trello.com/c/E8OcLZaT) | The original request asked for a Society membership link; the latest card comment says none was requested. No membership link is present. Resolve which is right. | To Do | Decision recorded; acceptance. |
| [T86](https://trello.com/c/K5iHL6lw) | Review the revised Guidelines for State Editors and confirm which questions the Society resolved. | To Do | Approved editorial rules are published for State Editors, with open questions recorded. |
| [T105](https://trello.com/c/ef4xlfpW) | Agree on the plan and timing for making `americanpostmarkcatalog.org` the production address. Verify redirects and the production site role during the change. | Doing | Cutover plan and first-step verification recorded on the card. |
| [T106](https://trello.com/c/cHuzTS7r) | Agree on how the Society governs access to the APMC code and data, including source rights and the published license terms. | To Do | The Society records its decisions and any approved changes. |

## Deferred UX Trial

Local-only prototype items (unpushed UX trial branch, not merged to
`staging`; several target retired `Contribute.tsx`/`CoverEdit.tsx`).
Consolidated into [T129](https://trello.com/c/X1b7a2XK) (`T130`-`T145`
archived in Trello). State: Backlog.

## Deferred Wishes

Ideas only. None is designed or scheduled. State for all: Backlog.

| ID | Wish |
|---|---|
| [T53](https://trello.com/c/Q0KacWwW) | Compare sampled image colors with the expected hex, then with approximate Pantone matches. |
| [T56](https://trello.com/c/zwtdxlSz) | Suggest a Marking or Cover Color from an uploaded image. |
| [T57](https://trello.com/c/aGwVExGE) | Parse hand-entered catalog text in a known format into fields, and regenerate the text from edits. |
| [T59](https://trello.com/c/kvaWqzCg) | Suggest structured field values from free text for human review. |
| [T60](https://trello.com/c/E6Wbp7yu) | Evaluate a dedicated versioning layer (Dolt is one candidate). |
| [T61](https://trello.com/c/LXCEAOzU) | Audit licenses and test a fully free distribution. |
| [T62](https://trello.com/c/kShMWNpf) | Saved field ordering on detail pages; show and hide choices in search. |
| [T63](https://trello.com/c/GxfGUqS0) | Generate tracings and suggested details from original photos, with human review. |
| [T64](https://trello.com/c/pufJgNTJ) | Accept PDF, BMP, and RAW uploads. Uploads are PNG and JPEG only today. |

## Not Engineering Work

Listed so nobody opens a card for them here.

- Hosting cost recommendation for the APMC site: a business decision.
- Whether "Covercensus" and "Worldcovers" are the same entity for tax and
  billing: unanswered.
- IanThom.org and ChinaOverprints: a separate project. Not tracked here.
