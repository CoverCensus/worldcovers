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
- Acceptance: the requester confirms the result. The card moves from
  Testing to Done, and the row is deleted from this file.
- A merge, a deploy, or a passing test is not acceptance.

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
| [T30](https://trello.com/c/wDojGejL) | Repair the production mail sender and relay. | Testing | A message sent by production reaches an authorized test recipient. |
| [T84](https://trello.com/c/smLXK7tJ) | Finish hosted acceptance of verified-email Contributor signup. Depends on T30. | Testing | Signup, email verification, login, and password change pass on `hellowoco.app`; acceptance. |
| [T104](https://trello.com/c/caXNQ4VL) | Document and verify production signup and Editor assignment by Collection. Resolve stranded staging signups and verify pending Georgia assignments after signup. | Doing | The procedure works end to end, with the staging signups and Georgia access statuses recorded. |
| [T107](https://trello.com/c/XuNSaaes) | Keep `woco.dev` for upgrade testing. Verify the account cleanup and correct its site role. | Testing | Approved test accounts still work, regular Editor and Contributor access is retired, and `woco.dev` reports `staging` and points signup to production. |
| [T142](https://trello.com/c/LqZjCBmK) | Return the user to the page they wanted after signing in or signing up. | Doing | Sign-in and sign-up return to the requested page; hosted check and acceptance. |

## F2 Collection Discovery

| ID | Open work | State | Done when |
|---|---|---|---|
| [S5](https://trello.com/c/JKENrQ8g) | Build exports: one Entry as DOCX or PDF; a list of Entries as PDF or XLSX. Admin exports and operator backups do not count. | To Do | A Contributor can download all four formats from the SPA. |
| [T78](https://trello.com/c/dCdskX07) | Hosted check that public Entry list, detail, and nested responses expose no email, account flags, or nested user objects, for Guest and Contributor reads. | Testing | Check passes on production; acceptance. |
| [T78](https://trello.com/c/dCdskX07) | Decide whether public `CoverMarking.reviewer_username` and integer audit IDs on lookup responses may stay public. | Testing | Decision recorded in DECISIONS.md. |
| [T82](https://trello.com/c/aX5MzTQA) | Hosted visual check of Color text shown in its stored hex value in Catalog Search and Marking detail. | Testing | Acceptance. |
| [T83](https://trello.com/c/F5gzAlhh) | Hosted check that Catalog Search and both Dashboard tabs default to 25 rows and keep an explicit choice in the URL. | Testing | Acceptance. |
| [T95](https://trello.com/c/FXv46Rqx) | Hosted check of list-position return and Previous/Next on the Marking page. | Doing | Check passes on both sites. |
| [T95](https://trello.com/c/FXv46Rqx) | Decide whether the Cover page gets Previous/Next. | Doing | Decision recorded on the card. |
| [T116](https://trello.com/c/ZzynsBi2) | Define the Editor county-data file format, load Texas counties on both sites, and let visitors browse and filter a state by county. | To Do | Texas county data is loaded on both sites, search and browse narrow by county, and towns without a county stay findable. |
| Issue 31 / [T24](https://trello.com/c/2GkfHBtv) | Decide whether a Territory Region also parents under, or aliases to, its successor state for search. Today `region=MI` does not return Michigan Territory Markings. Region filtering is per Post Office, not per Marking. | Doing | Decision recorded in DECISIONS.md, "Account For Historical Regions In Search". |
| (no card) | Hosted check that Manuscript Markings hide Shape and Dimensions in search results, and that Manuscripts: Only clears those filters. | Not recorded | Check passes on both sites, or a card is opened. |
| [T126](https://trello.com/c/Akpo6NzG) | Make primary Region tiers, subregion tiers, Region/Editor UI labels, and the VA/WV split rule site-configurable so county-based Collections work without changing APMC. See [bpmc.plan](docs/devel/bpmc.plan). | Testing | APMC tests pass unchanged; BPMC tests verify COUNTY-tier Collections in Search, Submissions, catalog codes, and Editor permissions. |
| [T134](https://trello.com/c/FWfkgNKQ) | Keep the searcher's place in catalog search: filters never lock, result count is announced, and focus returns to the row after Back. | Doing | Hosted check passes on both sites; acceptance. |
| [T135](https://trello.com/c/LCCItpOV) | Move between Markings without a blank page, make Back one step, and open zoom from the picture. | Doing | Hosted check passes on both sites; acceptance. |
| [T138](https://trello.com/c/0cqIyVDe) | Make "Markings from this town" on the Post Office page return that office only. | Doing | Hosted check passes on both sites; acceptance. |
| [T143](https://trello.com/c/PUMItGev) | Open catalog search with three initial filters and a visible Sort menu. | Doing | Hosted check passes on both sites; acceptance. |

## F3 Submission Workflow

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 13 / [T15](https://trello.com/c/v7KiOTHu) | On each site, verify the Reference Work choices "ASCC Edition 5", "ASCC Edition 6", and "VPHC Catalog 1st Edition" in the Reference Works list and in the Marking and Cover form selectors, including saving a Citation. Repair only confirmed duplicates or omissions. | To Do | IDs and titles recorded on the card for both sites. |
| [T32](https://trello.com/c/VkbZnDZ1) | Hosted check of Catalog Marking code and Catalog Cover code labels and Entry-specific error messages. | Testing | Acceptance. |
| [T32](https://trello.com/c/VkbZnDZ1) | As an Editor, open `https://hellowoco.app/contribution/91` and confirm its Entry kind label is correct. Old payloads without `submission_kind` use a heuristic. | Testing | Label confirmed, or the mismatch is repaired. |
| [T34](https://trello.com/c/L5tx4C7m) | Hosted check of the image upload warning that suggests creating a Cover. | Testing | Acceptance. |
| [T37](https://trello.com/c/u1f8iyjw) | Hosted check of Create cover from this image. Use `https://hellowoco.app/record/21032` and a safe staging equivalent. Confirm that removing the image from the Marking on approval, not on submission, meets the request. | Testing | Acceptance. |
| [T37](https://trello.com/c/u1f8iyjw) | Decide draft, Return, Reject, and parent/child behavior for a Marking submitted together with its Cover. | Testing | Decisions added to DECISIONS.md, "Submit A Marking And Its Cover Together, Approve Each". |
| [T39](https://trello.com/c/YtcnoRop) | Acceptance of the side-by-side current and proposed values on Submission review. | Testing | An Editor can tell changed from unchanged values before deciding. |
| [T40](https://trello.com/c/vqYH3R2Z) | Hosted check that only the original Contributor can change their public-name choice. | Testing | Acceptance. |
| [T40](https://trello.com/c/vqYH3R2Z) | Decide cumulative credit for later editors and how each person opts in. | Testing | Decision recorded in DECISIONS.md. |
| [T41](https://trello.com/c/LI10JpcC) | Define rescind, the inactivity interval, and whether the request concerns Submissions or published Entries. No new action before that. | Testing | Agreed transitions and permissions are written down. |
| [T42](https://trello.com/c/dfKkGHWl) | Add a Circa qualifier for Marking and Cover dates. Store approximation separately from missing date parts. Needs a model change. | To Do | The qualifier survives submission, review, retrieval, and display for both Entry types. |
| [T44](https://trello.com/c/rkYy8Yqd) | Acceptance of starting a new Submission prefilled from an existing Entry. | Testing | Acceptance. |
| [T48](https://trello.com/c/gQ639Ld4) | Browser check on each site of the "Similar existing Markings" and "Similar existing Covers" panels. | Testing | Acceptance. |
| [T68](https://trello.com/c/Y2SycFtn) | Email assigned Editors about pending Submissions. First decide: manual send, one email per Submission, or a digest. Depends on T30. | Backlog | Active Editors assigned to the Collection receive a link to the correct site's review queue; drafts and completed reviews are excluded; no duplicate sends. |
| [T70](https://trello.com/c/u6OfTiMR) | Hosted check on `woco.dev` of County selection on the Marking forms through draft, review, and approval. | Testing | Acceptance. |
| [T70](https://trello.com/c/u6OfTiMR) | The Post Office page shows only the state. Decide whether it should show the County. | Testing | Decision recorded on the card. |
| [T71](https://trello.com/c/By0kwVmn) | Hosted check of manual Postmaster entry from the Post Office page. | Testing | Acceptance. |
| [T72](https://trello.com/c/FOS1WZHa) | Hosted check: select two Reference Works with details, carry them through draft, submit, review, and approval; then clear them explicitly. | Testing | Acceptance. |
| [T88](https://trello.com/c/A6WuUara) | Hosted check that a Cover edit without a date keeps the current date. | Doing | Check passes on both sites. |
| [T89](https://trello.com/c/DrMz2Wnj) | Hosted check of Dates Seen on the new and edit Marking forms: placement, range visibility, draft persistence, approval, and permissions. | Doing | Check passes on both sites. |
| [T93](https://trello.com/c/obBYLbrF) | Find which site holds Contribution 4339 and verify its review page there. Repeat the combined Marking-plus-Cover workflow with images on the deployed revision. | Testing | Both checks recorded on the card. |
| [T96](https://trello.com/c/PTNeonZ9) | Hosted check of Dashboard submission counts. | Testing | Acceptance. |
| [T97](https://trello.com/c/NOY0Ws2m) | Hosted check that a Submission's title and status Badge open the review page. | Doing | Check passes on both sites. |
| [T111](https://trello.com/c/nm6fkvro) | Reproduce and fix date-format code loss when reopening a draft or returned Marking submission on the edit form. | Doing | Stored date-format code appears in the form and survives submission, review, and approval unchanged across all edit paths, with regression tests. |
| [T112](https://trello.com/c/b9lEwC29) | Decide who may re-target a returned Submission, then allow moving a returned Cover or Marking edit to another listing using the T38 search while keeping images and entered fields. | To Do | Both Entry types can be re-targeted, the review page shows old and new targets, and Collection routing follows the new state. |
| [T113](https://trello.com/c/6WhVdWHh) | Show matching Cover thumbnails in the same-date warning and require confirmation on an exact type-and-date match before submitting. | To Do | Thumbnails render, exact matches ask for confirmation (excluding the Cover being edited), and partial dates remain advisory. |
| [T119](https://trello.com/c/Sbg3DFih) | Replace the Marking page review checkbox with a clear confirmation bar (Confirm / Undo confirmation) and move Cover review above the gallery. | Testing | Hosted check passes on both sites and wording is accepted. |
| [T121](https://trello.com/c/jBlywPqG) | Notify the submitter and Editor on the Cover form and review page when an entered Cover date becomes the Marking's earliest or latest date. | To Do | Qualifying dates show the notice on both screens, partial and unknown dates do not, and wording is accepted. |
| [T124](https://trello.com/c/7cGnpSsa) | Show "Submit for Review" and "Submit & Approve" buttons for Editors on the Marking and Cover forms, reusing the existing approval endpoint. | Testing | Hosted check passes on both sites for assigned Collections, refused approval keeps a pending Submission, and linked Covers still review separately; acceptance. |
| [S35](https://trello.com/c/bR07CJPm) | Verify bulk approval. Known limit: the unknown-field safeguard that disables Approve on the single review page does not apply to bulk review. | Doing | Acceptance. |
| [T130](https://trello.com/c/kXGGoHx9) | Keep a half-filled submission form when the session check or reference list fails. | Doing | Hosted check passes on both sites; acceptance. |
| [T131](https://trello.com/c/0nxafEX8) | Prevent Enter and double clicks from accidentally submitting a form. | Doing | Hosted check passes on both sites; acceptance. |
| [T132](https://trello.com/c/YyXRH7fU) | Make bulk approve and reject ask for confirmation and act only on rows shown as selected. | Doing | Hosted check passes on both sites; acceptance. |
| [T136](https://trello.com/c/HV1SAIgD) | Show loading, empty, and failed states truthfully and place errors beside the field, not only in a toast. | Doing | Hosted check passes on both sites; acceptance. |
| [T137](https://trello.com/c/rlhTdlxN) | Entry form details: warn when Town drops a character, accept pasted dates, label required fields, support keyboard crop, and use worded delete dialogs. | Doing | Hosted check passes on both sites; acceptance. |
| [T140](https://trello.com/c/qjr9vfMm) | Show "Contribute" in the top menu for signed-in users. | Doing | Hosted check passes on both sites; acceptance. |
| [T141](https://trello.com/c/3tMIZYb1) | Show a clear next step on the signed-in home page. | Doing | Hosted check passes on both sites; acceptance. |
| [T149](https://trello.com/c/6Ad2jVxn) | Preserve existing Entry catalog codes on edit approvals, scope `/submissions/ids/` identically to `list()`, exclude recycle-binned Covers from Marking date-range caches, and fix partial-edit merge and PNG handling. | To Do | Regression tests pass for edit code preservation, `/submissions/ids/` filtering, Cover date cache, partial-edit merge, and PNG normalization; hosted check and acceptance. |
| [T153](https://trello.com/c/Yq6QlDGE) | Reverse workflow backend: add `SubmissionBatch` and `SubmissionLink`, per-item draft upload with atomic batch submit, any-order approval auto-linking, unlinked-Cover Editor responsibility and catalog-code fallback, and `GET /api/v2/covers/?q=...` search. | Testing | Model constraints, draft/submit API, any-order approval auto-linking, bulk approve ordering, Cover search, and legacy regressions pass tests; hosted check and acceptance. |
| [T154](https://trello.com/c/XBYekMAg) | Reverse workflow UI: replace separate Marking and Cover forms with one unified Covers -> Markings -> Review workflow Page that all New and Edit buttons route to, with Editor whole-batch Submit & Approve. Depends on T153 and T129-T145 coordination. | To Do | Unified workflow handles multi-Cover and multi-Marking creates/edits, Backstamp per link, cropping from Cover scans, batch drafts, Editor Submit & Approve, and APMC/BPMC configs; hosted check and acceptance. |
| [T155](https://trello.com/c/TfEee3y2) | Reverse workflow review and Dashboard: show all `batch_links` on Cover and Marking review pages, display draft batches on Dashboard, support `?batch=N` queue filtering, and allow editing unlinked Covers at `/covers/:coverId/edit`. Depends on T153. | To Do | Review pages, Dashboard draft batches/filter, unlinked-Cover warnings, and CoverDetail edit routing pass tests; hosted check and acceptance. |

## F5 Image Attachments

| ID | Open work | State | Done when |
|---|---|---|---|
| [T33](https://trello.com/c/9XzQrOLb) | Check the two-row thumbnail action layout on desktop and narrow screens. | Testing | Acceptance. |
| [T35](https://trello.com/c/8GLvhowq) | Check that galleries and Marking previews refresh after an image move, including failure feedback. | Testing | Acceptance. |
| [T43](https://trello.com/c/h55E9wFA) | Acceptance of per-image captions on the submission forms. | Testing | A caption persists and shows after review. |
| [T66](https://trello.com/c/bnjVBgXI) | Browser check of free-angle rotation: saved orientation, original kept, thumbnails, metadata, permissions, later crops. | Testing | Acceptance. |
| [T73](https://trello.com/c/wgtwKkWr) | Hosted check that an Editor cannot change images outside assigned Collections through direct API calls, and that allowed writes and moves still work. Check file retention and image order after a move. | Testing | Acceptance. |
| [T87](https://trello.com/c/zYso8noz) | Acceptance of caption editing on saved images. | Testing | Acceptance. |
| [T92](https://trello.com/c/GRCAFvqL) | Hosted check of the Cover draft offered from a whole-cover upload during a Marking edit. Known limit: an image already saved with an edit draft gets no offer on resume. | Testing | Acceptance. |
| [T110](https://trello.com/c/Ko7cZzFg) | Hosted check of the "Open full size" upload link and root-cause check of reported image softness against original uploaded pixel dimensions. | Doing | Cause is established and either fixed or documented for contributors. |
| [T120](https://trello.com/c/TnlXOZsT) | Show full uncropped markings in associated-markings thumbnails and other affected grids. | Testing | Hosted check passes on both sites; acceptance. |
| [T145](https://trello.com/c/lENdN0oc) | Offer "Add a picture" from a listing that has no images. | Doing | Hosted check passes on both sites; acceptance. |

## F6 Reference Work Management

| ID | Open work | State | Done when |
|---|---|---|---|
| [S19](https://trello.com/c/u7u9gKwR) | Browser check of `/reference-works` on each site, once as an Editor and once as a Contributor. | Testing | Acceptance. |

## F7 Collection Administration

| ID | Open work | State | Done when |
|---|---|---|---|
| [T45](https://trello.com/c/9MUNA89m) | Browser check of the staff Admin Panel shortcut and the superuser-only links to Django admin change forms. | Testing | Acceptance. |
| [T45](https://trello.com/c/9MUNA89m) | Review the deprecated `Postcover` admin registration before hiding or removing it. | Testing | Decision recorded on the card. |
| [T52](https://trello.com/c/2djEMidu) | Represent each state's catalog section order and cited explanatory prose within its Collection. | Backlog | One representative state keeps section membership, order, and source prose. |

## F8 Audit Trail

| ID | Open work | State | Done when |
|---|---|---|---|
| [S23](https://trello.com/c/udRiEsnv) | Acceptance of Entry history viewing. | Doing | Acceptance. |
| [T74](https://trello.com/c/eX68bPRW) | On `woco.dev`, then `hellowoco.app`: as an Editor, restore an older version from Record History and confirm a "Restored version" event appears. Confirm an anonymous `GET /api/v2/markings/<id>/restore-preview/?version_no=1` returns 401 or 403. | Testing | Acceptance. |
| (no card) | Version restore offers only the 10 history events shown; add a picker for older versions. Snapshots do not record `is_tracing`. | Not recorded | A card is opened or the limits are accepted. |

## F9 Documentation & Help

| ID | Open work | State | Done when |
|---|---|---|---|
| [S24](https://trello.com/c/lqyysKov) | Acceptance of the public Help library, glossary, and FAQ. | Testing | Acceptance. |
| [S33](https://trello.com/c/9TH4dywm) | Add field help to the Search page filters. Both submission forms are done. | Testing | Search filters have keyboard-accessible help; acceptance. |
| [S34](https://trello.com/c/F7fYDJLl) | Acceptance of the article authoring workflow: add or edit an article, publish it, confirm public rendering, confirm internal docs stay unpublished. | Testing | Acceptance. |
| [T69](https://trello.com/c/BAU8GBYS) | Answer the open rights questions listed under "Not yet confirmed" in [rights-and-attribution.md](docs/rights-and-attribution.md): CC BY 4.0 coverage of catalog-derived listings, reuse of source text and page images, per-image creator and rights records, credit for later editors. | Testing | Answers recorded; the article section is updated; acceptance. |
| [T91](https://trello.com/c/Ffca8oa3) | Acceptance of the IanThom Foundation funding line in Acknowledgements. | Testing | Acceptance. |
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
| [S27](https://trello.com/c/tT4fnM4W) | Verify the manual deploy steps in [DEPLOY.md](docs/devel/DEPLOY.md#deploy-flow). | Testing | Target site, revision, and result recorded on the card; acceptance. |
| [T51](https://trello.com/c/os08ghUA) | Operator dry-run of `purge_recycle_bin` and `verify_media_integrity` on each site. | Testing | Acceptance. |
| [T51](https://trello.com/c/os08ghUA) | Decide whether to add an orphan-file sweep. Files on disk are never deleted today. | Testing | Decision recorded in DECISIONS.md, "Archive Before A Permanent Purge". |
| [T127](https://trello.com/c/K4u6CFFD) | [BPMC] Migrate APMC staging on `woco.dev` (`wocod` / `/srv/woco` / `worldcovers` -> `apmc` / `/srv/apmc` / `apmc`) and provision an isolated `uk.woco.dev` instance (`bpmc` user, `/srv/bpmc`, `bpmc` database, port 8001, shared nginx `log_format`, certbot TLS, independent nightly backups) plus redirect from `britishpostmarkcatalog.org` to `https://uk.woco.dev`. See [bpmc.plan](docs/devel/bpmc.plan). | Testing | `woco.dev` runs APMC cleanly under `apmc`, `hellowoco.app` stays untouched, `uk.woco.dev` serves BPMC staging with closed signup, `britishpostmarkcatalog.org` redirects to it, and isolated backups succeed for both instances. |
| [T150](https://trello.com/c/XBsmfLV2) | Fix Django admin inline saves, audit attribution, and `Postcover` crash; add `CatalogSourceItem` to purge archive scope; fix `marking_resources`, Collection transfer, and backup/import integrity bugs. | To Do | Admin, purge archive, backup/restore, and Collection transfer regression tests pass; acceptance. |

## F11 Catalog Data Pipeline

### Data Corrections

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 1 / [T7](https://trello.com/c/0zS0WvY1) | Find the source rows and target IDs for Martinsburg and Shepherdstown, WV, and for the requester's WV Submissions, on each site. Classify each gap as import gap, pending record, or search behavior before any repair. | Testing | Both towns' Markings and the Submissions are findable; root cause recorded. |
| Issue 2 / [T8](https://trello.com/c/YUs5t7yl) | Ask the feedback contacts to confirm that production Markings 23010 and 23011 (`RICHMD.VA.`, Post Office RICHMOND) answer the Richmond complaint. | Testing | Confirmation recorded. |
| Issue 3 / [T9](https://trello.com/c/TF3jpD2V) | Finish the Amelia rate check on matching Virginia Markings in staging, or accept production-only scope. | Testing | One of the two is recorded on the card. |
| Issue 4 / [T10](https://trello.com/c/GgrdimJ1) | Finish the New Glasgow Shape check on matching Virginia Markings in staging, or accept production-only scope. | Testing | One of the two is recorded on the card. |
| Issue 5 / [T11](https://trello.com/c/eU2o17lO) | Reconcile the Virginia legacy snapshot from worldcovers.org with current records. Record source date, matching keys, target site, counts, and missing or extra records. No import before that. | Testing | Record counts reconcile between source and target. |
| Issue 6 / [T12](https://trello.com/c/AqdYZttW) | Reconcile remaining VPHC source rows, skips, duplicates, and pending Submissions. Depends on Issue 5. | Testing | Target-site coverage confirmed; Editor acceptance. |
| Issue 19 / [T17](https://trello.com/c/Vf3dOZAe) | Show a plain rate ("5") differently from a rate in a circle. | Testing | Cumberland and Curdsville display their correct rate styling. |
| Issue 24 / [T19](https://trello.com/c/FN102Dm0) | Acceptance of the production source-Citation pass and the Massachusetts BPM2 Citation pass. Staging was not audited. | Testing | Acceptance. |
| Issue 30 / [T23](https://trello.com/c/u5qtEgAp) | Add Michigan Territory (1805-06-30 to 1837-01-26) and Indiana Territory (1800-07-04 to 1816-12-11) as canonical TERRITORY Regions under USA. Verify the dates against source evidence. Decide names and abbreviations; avoid state-abbreviation collisions. | To Do | Rows exist in the canonical region data and the database. |
| [T47](https://trello.com/c/8AVh7K9r) | Run `./woco report_duplicate_markings` on each site. Matches do not authorize a merge or deletion. | Testing | Counts and revision recorded on the card; acceptance. |
| [T49](https://trello.com/c/bvNVhddr) | Check against source pages: cross-reference exclusion (SHIP 1808-60), See State date references, date inheritance and precision, star ownership, ring ornament placement. Trace the second-line latest date for `https://hellowoco.app/record/30841` (HUNTSVILLE, M.T.) through extraction, parsing, import, and date aggregation. Capture the IL illustrated Covers at printed pages 66 and 79 with Citations. No blind reimport. | Doing | Each point has a recorded finding and, where confirmed, a repair on both sites. |
| [T50](https://trello.com/c/B25HULz7) | Final check that child inscriptions no longer carry added parent town text. Do not rerun `repair_ascc_child_inscriptions`. | Testing | Acceptance. |
| [T77](https://trello.com/c/lGfEJzSw) | Production record 30876 shows `rough C`; an earlier report said `rough c`. Compare source, import text, and record history. | Testing | Cause and correction recorded, or the evidence gap is stated. |
| [T114](https://trello.com/c/0dfpMRMJ) | Decide whether Franklin marks become a Marking type and how existing listings are identified. No code before the decision. | To Do | Decision recorded; if approved, the type is added to the Marking type list, search filter, and glossary. |
| [T118](https://trello.com/c/QicGmA5u) | Decide whether to list Ratemarks and Auxmarks once per Post Office or under each Townmark. Leave the affected rows in place pending the decision. | To Do | Listing rule agreed and recorded. Any later data change has its own scope and preserves Covers and images. |
| Batch #25 / [T25](https://trello.com/c/nSiEkCYk) | Acceptance: Dates Seen, Amelia no-date handling, VA `(1)` rule for WV. | Testing | Acceptance. |
| Batch #29, #37 / [T26](https://trello.com/c/S7ZsuqjL) | Acceptance: institutional designation, including the MI leading-star listings. | Testing | Acceptance. |
| Batch #31 / [T27](https://trello.com/c/cq72B5NA) | Acceptance: per-state notification and Editor review. | Testing | Acceptance. |
| Batch #35 / [T28](https://trello.com/c/UpnN07Yq) | Acceptance: MD Ann.MD and B M House source entries. | Testing | Acceptance. |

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
| [T58](https://trello.com/c/MhF6jQex) | Verify a clean install of the optional bodger checkout per [PIPELINE.md](docs/devel/PIPELINE.md#optional-bodger-setup). | Testing | Install verified; acceptance. |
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
| [T79](https://trello.com/c/XLmTGnjK) | Acceptance of the faster backend test timing (MD5 test password hasher under `TESTING`). | Testing | Acceptance. |
| [T90](https://trello.com/c/A3dTmufk) | Acceptance of the Django REST framework 3.18.3 upgrade. | Testing | Acceptance. |
| [T125](https://trello.com/c/iMxSsa7i) | Add `WOCO_SITE_DIR` site packs (`sites/apmc` and `sites/bpmc`), move branding, Help docs, favicons, and default catalog code to site config, and show a closed-signup notice on `/auth` when a staging site has no production URL. See [bpmc.plan](docs/devel/bpmc.plan). | Testing | Existing tests pass under `sites/apmc`; new tests under `sites/bpmc` verify BPMC branding, staging closed-signup notice, fail-closed startup, and no APMC/USPCS leakage. |
| [T129](https://trello.com/c/X1b7a2XK) | Visual refresh trial: restore focus rings, dropdown highlight contrast, and reserved image space. | Doing | Checks pass on the trial build and after deploy; acceptance. |
| [T133](https://trello.com/c/yKY3YgQT) | Interaction basics: consistent focus ring, pressed state, reduced motion, dialogs that return focus, and a title per page. | Doing | Hosted check passes on both sites; acceptance. |
| [T139](https://trello.com/c/8aeQeNOx) | Use plain error messages without "HTTP", status numbers, or raw client text. | Doing | Hosted check passes on both sites; acceptance. |
| [T144](https://trello.com/c/OOM0C18p) | Readability polish: one main button color, clear result titles, badge contrast, and 44 px targets. | Doing | Hosted check passes on both sites; acceptance. |
| [T146](https://trello.com/c/BFTYbpCh) | Remove dead backend/frontend code, obsolete commands and one-off repair scripts, and unused Python/npm dependencies. | Testing | Dead files, commands, and unused dependencies are removed; docs updated; full verification suites pass with no migrations. |
| [T147](https://trello.com/c/mFZsQeBE) | Split backend monoliths (`views.py`, `submission_apply.py`) into packages and deduplicate shared helpers, commands, and resources. | To Do | Packages and shared mixins/helpers replace monoliths with no behavior regressions and full backend/tools tests passing. |
| [T148](https://trello.com/c/G4hEpWhn) | Split `frontend/src/services/markings.ts` behind a barrel and deduplicate paired frontend pages after T129-T145 merges. | To Do | Markings service split lands without conflicts; page splits land cleanly after T129-T145 with frontend checks passing. |
| [T151](https://trello.com/c/YAGHXfKq) | Harden cross-Collection direct API write permissions, staging unit helper, SPA view, `settings.py` defaults, deploy/restore scripts, transactions, and 400/404 input guards. | To Do | Permission, SPA view, transaction, and script regression tests pass; `DECISIONS.md` updated; hosted security check recorded under T3. |
| [T152](https://trello.com/c/YrDsHqDm) | Fix broken API/frontend workflows, BPMC tier/label parity, missing database indexes, and N+1 query/request bottlenecks. | Testing | Index migration applies cleanly, regression and query-count tests pass, and APMC/BPMC hosted checks pass. |

## F13 Project Administration

| ID | Open work | State | Done when |
|---|---|---|---|
| Issue 23 / [T18](https://trello.com/c/E8OcLZaT) | The original request asked for a Society membership link; the latest card comment says none was requested. No membership link is present. Resolve which is right. | Doing | Decision recorded; acceptance. |
| [T98](https://trello.com/c/XBh5X1AK) | Hosted acceptance of APMC branding: Society logo and the name "APMC" on every screen. | Testing | Acceptance. |
| [T99](https://trello.com/c/SUDGkiF0) | Hosted acceptance of the "Support the APMC" donation block on the home page. | Testing | Acceptance. |
| [T102](https://trello.com/c/11AB0eZj) | Confirm acceptance of the earlier domain and hosting options review. T105 tracks the current domain plan. | Testing | Acceptance. |
| [T105](https://trello.com/c/ef4xlfpW) | Agree on the plan and timing for making `americanpostmarkcatalog.org` the production address. Verify redirects and the production site role during the change. | Doing | Cutover plan and first-step verification recorded on the card. |
| [T106](https://trello.com/c/cHuzTS7r) | Agree on how the Society governs access to the APMC code and data, including source rights and the published license terms. | To Do | The Society records its decisions and any approved changes. |
| [T86](https://trello.com/c/K5iHL6lw) | Review the revised Guidelines for State Editors and confirm which questions the Society resolved. | Testing | Approved editorial rules are published for State Editors, with open questions recorded. |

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
