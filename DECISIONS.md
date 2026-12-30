# Decisions: Rules For Code Changes

Standing rules that prevent data loss, permission bugs, and silent regressions.
Keep entries short and practical; code and tests hold feature details, and
[ISSUE.md](ISSUE.md) holds open work. For VPHC ingestion rules, see
[VPHC decisions](docs/devel/VPHC-DECISIONS.md).

## Keep Entry Types And Relationships Clear

**Do:** Use Marking for the cataloged postal Marking and Cover for the physical
Cover, linked through `CoverMarking`. Use Entry when referring to either. A
Collection groups institutional work for one primary Region and its Editors.

**Don't:** Add an Entry table, copy Marking classification fields onto Cover,
or reuse institutional Collections for personal holdings.

**Why:** One Cover can carry several Markings, one Marking can appear on
several Covers, and Collections define review responsibility.

**Evidence:** [model.md](docs/devel/model.md#domain-tables),
[models.py](backend/common/models.py),
[test_cover_submission_apply.py](backend/common/tests/test_cover_submission_apply.py).

**Open work:** [S49](docs/devel/design.md#backlog-stories) (Personal
Collections) is deferred and needs a separate model.

## Enforce Permissions In The Backend

**Do:** Check role and assigned-Collection responsibility in the API for every
write: single and bulk Submission review, direct Marking create/update
(including destination Post Office), Cover updates, CoverValuation,
CoverMarking, Citation, DateSeen, Image writes/moves (both source and
destination), and Entry removal. Cover writes and removal require
responsibility for every linked Marking Region (Administrators have a separate
override). Restrict DELETE on shared lookup endpoints (Colors, Shapes,
Letterings, Regions, Post Offices, Reference Works, Collections) to
Administrators and return HTTP 409 on protected references. Allow Editors and
Administrators to add/edit Reference Works through `/reference-works` and the
API (refusing code edits when Citations rely on that code). Keep direct
unreviewed `POST /api/v2/cover-markings/` and link removal restricted to
Editors and Administrators.

**Don't:** Rely on hidden buttons or filtered screens for authorization, rely
on ungranted Django model permissions for Editors, or expose Editor email
addresses in `/api/v2/editor-roster/` or `/api/v2/collections/<id>/editors/`
for non-Administrators.

**Why:** Clients can call the API directly, and role membership alone does not
grant responsibility for another Region's Collection.

**Evidence:** [permissions.py](backend/common/api/v2/permissions.py),
[test_bulk_review.py](backend/common/tests/test_bulk_review.py),
[test_entry_remove_permissions.py](backend/common/tests/test_entry_remove_permissions.py),
[test_image_write_permissions.py](backend/common/tests/test_image_write_permissions.py),
[test_reference_work_api.py](backend/common/tests/test_reference_work_api.py).

**Open work:** [T151](ISSUE.md#f12-engineering) tracks promotion of the
expanded cross-Collection write checks.

## Keep Submissions Separate From Publication

**Do:** Keep draft, pending, needs revision, rejected, and approved states
distinct. Apply proposed catalog changes only through approval. Keep Editor
"Submit & Approve" / "Submit & Approve All" on the unified workflow Page wired
through the existing submit and single/bulk approve endpoints (never a
publish-on-submit flag), and keep outside Contributor Submissions individually
reviewed. Define frontend Submission shapes once in
[submission.ts](frontend/src/lib/submission.ts); if a review payload contains
an unrecognized field, keep known details readable and disable approval.

**Don't:** Publish pending edits on save, let Submission withdrawal
hard-delete an approved Entry, or add per-page JSON field whitelists.

**Why:** Review, catalog-code minting, Collection scoping, and audit logging
must stay consistent across every submission path.

**Evidence:** [submission_review.py](backend/common/api/v2/views/submission_review.py),
[submission.ts](frontend/src/lib/submission.ts),
[test_submission_withdraw.py](backend/common/tests/test_submission_withdraw.py),
[SubmitAndApprove.test.tsx](frontend/src/pages/SubmitAndApprove.test.tsx).

**Open work:** [T41](ISSUE.md#f3-submission-workflow) defines any future
rescind or inactivity rule.

## Submit Covers And Markings Together In A Batch, Approve Each

**Do:** Group multi-Entry drafts in `SubmissionBatch` and proposed
Cover-to-Marking links in `SubmissionLink`. Enforce at the database that every
`SubmissionLink` has at least one `Submission` side so no link bypasses review.
Allow `Submission.collection` to be `NULL` only for drafts, and resolve every
Collection and validate every child atomically on batch submit. Allow Editors
to approve a batch's Cover and Marking Submissions in any order: auto-link
already-published siblings via `CoverMarking`, refresh Marking date bounds,
write version/transaction logs, keep responsible Editor access on an unlinked
approved Cover via its creating Submission's Collection, and warn before
rejecting the last pending Marking for an unlinked approved Cover. Preserve
legacy `submitted_data["pending_cover"]` backend approval and
`PendingCoverCard` display for already-queued T37 rows.

**Don't:** Allow published-to-published `SubmissionLink` rows without a
`Submission` side, assign an arbitrary fallback Collection to an unrouted
draft, let an Editor bulk-approve outside their assigned Collections, or skip
`purge_archive.collect_scope` coverage for new foreign keys to `Cover`,
`Marking`, `CoverMarking`, or `Submission`.

**Why:** Contributors enter Covers and Markings together while Editors review
each Entry safely and in any order.

**Evidence:** [0030_submission_batch_and_links.py](backend/common/migrations/0030_submission_batch_and_links.py),
[submission_batches.py](backend/common/api/v2/views/submission_batches.py),
[SubmissionWorkflow.tsx](frontend/src/pages/SubmissionWorkflow.tsx),
[test_submission_batch.py](backend/common/tests/test_submission_batch.py),
[test_pending_cover.py](backend/common/tests/test_pending_cover.py).

**Open work:** [T153](ISSUE.md#f3-submission-workflow),
[T154](ISSUE.md#f3-submission-workflow), and
[T155](ISSUE.md#f3-submission-workflow) remain in Testing pending promotion
and acceptance.

## Preserve Data That An Edit Does Not Change

**Do:** Preserve stored field values when an approved Marking or Cover edit
omits them; handle explicit clears according to field validation. For
Citations, an omitted list preserves stored Citations, a supplied list replaces
them, and an explicit empty list clears them. For Cover dates, rebuild
`DateSeen` only when the edit includes a `_COVER_DATE_KEYS` key. On Marking
edits, keep existing images read-only and append new uploads only
(`additive_only=True`).

**Don't:** Overwrite omitted fields with empty defaults, or allow a Marking
edit submission to remove, retag, or reorder existing catalog images.

**Why:** Partial edits describe only changed fields; treating omissions as
empty erases catalog data and hides image deletions during review.

**Evidence:** [submission_apply/](backend/common/submission_apply/),
[test_marking_edit_merge.py](backend/common/tests/test_marking_edit_merge.py),
[test_submission_citations.py](backend/common/tests/test_submission_citations.py),
[MarkingEditImages.test.tsx](frontend/src/pages/MarkingEditImages.test.tsx).

## Link A Submitted County To The Town Only When It Has None

**Do:** When `COUNTY` is in `subregion_tiers` (APMC), accept `county_id` on a
Marking submission and link it through `PostOfficeRegion` at approval only if
the Post Office has no county link yet. Treat absent/empty `county_id` as
no-op, validate that the sent county matches its parent Region, and carry
unlisted counties as text (`county_proposed`). When `COUNTY` is a primary tier
(BPMC), omit the secondary County field and refuse `county_id`.

**Don't:** Replace, re-date, or delete an existing county link from a
submission, add a second county to a town, use county to resolve the Post
Office, or grant Contributors Region-creation rights.

**Why:** Post Offices are shared across Markings, so replacing an existing
county moves records the Contributor never reviewed.

**Evidence:** [geography.py](backend/common/submission_apply/geography.py),
[test_county_link_on_approval.py](backend/common/tests/test_county_link_on_approval.py).

## Serialize Only Approved Public Credit, Never User Objects

**Do:** Expose Marking and Cover submitter names only through opt-in
`submitter_name` derived from the original Contributor (`created_by`). Preserve
that preference across edits by other users; only the original Contributor may
change it.

**Don't:** Expose nested user objects, emails, or account flags in public
Entry responses, or let an Editor or Administrator overwrite another person's
opt-in choice.

**Why:** Corrections must not leak private account data or reverse a
Contributor's privacy choice.

**Evidence:** [serializers.py](backend/common/api/v2/serializers.py),
[test_marking_public_user_fields.py](backend/common/tests/test_marking_public_user_fields.py),
[test_submitter_name_preference.py](backend/common/tests/test_submitter_name_preference.py).

**Open work:** [T69](ISSUE.md#f9-documentation--help) tracks cumulative credit
policy for later editors.

## Preserve Date Evidence And Precision

**Do:** Store known date components and precision in `DateSeen`. Derive
Marking earliest/latest bounds from observations on the Marking and its linked
Covers, refreshing bounds whenever observations or Cover recycle-bin status
change.

**Don't:** Turn a year-only or month-year observation into a claimed exact day,
or treat a partial date as Circa (approximate).

**Why:** Missing date parts and approximate dates represent different
historical uncertainties and must not be conflated.

**Evidence:** [date_range.py](backend/common/date_range.py),
[test_marking_date_range.py](backend/common/tests/test_marking_date_range.py),
[test_date_range_cache.py](backend/common/tests/test_date_range_cache.py).

**Open work:** [T42](ISSUE.md#f3-submission-workflow) adds a separate Circa
qualifier.

## Account For Historical Regions In Search

**Do:** Keep one Marking record when it spans multiple historical Regions,
using its Post Office's `PostOfficeRegion` relationships and date evidence.
Treat a historical Territory as distinct from any single successor state.

**Don't:** Duplicate a Marking to list it under another Region, equate search
membership with editing permission, or apply the dated VA/WV split rule to
every territorial change.

**Why:** Political boundaries shifted over time; finding an Entry under a
Region does not establish who may edit it.

**Evidence:** [model.md](docs/devel/model.md#post_office_regions),
[filters.py](backend/common/filters.py),
[test_marking_list_fanout.py](backend/common/tests/test_marking_list_fanout.py).

**Open work:** [Issue 31 / T24](ISSUE.md#f2-collection-discovery) tracks
general territory/successor-state search policy.

## Preserve Audit History And Distinguish Recovery Actions

**Do:** Write change logs and version snapshots inside the same database
transaction as approvals and direct edits (per Submission in bulk review).
Keep `restore-preview` and `restore-version` driven by the single plan in
[version_restore.py](backend/common/version_restore.py), stating restore
limitations before execution.

**Don't:** Bypass audit logging with raw updates, delete image files during a
version restore, or conflate version restore, recycle-bin restore, and backup
restore.

**Why:** Catalog history must stay traceable, and each recovery path has
different scope and permissions.

**Evidence:** [audit.py](backend/common/audit.py),
[version_restore.py](backend/common/version_restore.py),
[test_version_restore.py](backend/common/tests/test_version_restore.py).

## Archive Before A Permanent Purge

**Do:** Write and re-hash a restorable archive under `tools/wip/out/` before
`purge_recycle_bin` hard-deletes binned records, covering every cascaded and
`SET_NULL` model (including `CatalogSourceItem` and image bytes) verified
against Django's deletion collector inside the delete transaction. Keep
surviving rows in a separate fixture so restore never overwrites live data.

**Don't:** Hard-delete any row absent from the archive, delete image files on
disk during a purge (storage filenames are shared across Image rows and pending
submissions), or sweep orphan files from `verify_media_integrity`.

**Why:** A purge cascades across Contributions and versions, and database
dumps carry no image bytes.

**Evidence:** [purge_archive.py](backend/common/purge_archive.py),
[test_purge_recycle_bin.py](backend/common/tests/test_purge_recycle_bin.py),
[test_verify_media_integrity.py](backend/common/tests/test_verify_media_integrity.py).

## Protect Image Originals And Keep Image Writes Audited

**Do:** Save uploads, browser crops, and server crops/rotations as lossless
PNG with EXIF orientation applied before storage. Send cross-subject crops
(Cover -> imageless approved Marking) only through `POST /api/v2/images/{id}/crop/`
with `subject_type`/`subject_id`, keeping the original image on the Cover.
Write catalog rotations (`POST /api/v2/images/{id}/rotate/`) to a new PNG
filename and repoint the `Image` row; edit saved captions through
`POST /api/v2/images/{id}/caption/` (capped at 500 chars) so both actions log
audit transactions and version snapshots. Keep eligible image actions visible
(disabled with a visible reason when unavailable).

**Don't:** Overwrite or delete existing image files on disk (`/media/` is
cached 30 days and filenames can be shared), compose client-side crop-then-move
calls, audit caption edits through `PATCH /images/{id}/`, or restore the
removed "Move to another marking" and "Link existing cover" actions on Marking
detail.

**Why:** Shared storage paths, long browser caching, and Collection-scoped
audits require immutable files and single-request atomic endpoints.

**Evidence:** [images.py](backend/common/images.py),
[views/images.py](backend/common/api/v2/views/images.py),
[test_image_crop.py](backend/common/tests/test_image_crop.py),
[test_image_rotate.py](backend/common/tests/test_image_rotate.py),
[test_image_caption_edit.py](backend/common/tests/test_image_caption_edit.py).

## Verify New Contributor Accounts With Allauth

**Do:** Require django-allauth email verification (explicit confirmation POST;
3-day expiry; no auto-login) before new accounts sign in on any login route.
Treat the Django session as the source of truth, invalidate all sessions on
password change, and keep CSRF, verification, and shared MariaDB cache rate
limits (`./woco createcachetable`) active on every login alias and Django
admin. Build every account email link from `settings.FRONTEND_BASE_URL`,
normalized once at startup by `woco.site_role.absolute_frontend_url`.

**Don't:** Treat `is_active` as email verification, reactivate a suspended
account via email verification or password reset, drop the permissionless
`Legacy email verification exemption` group (migration 0024) from auth backups,
reopen `POST /login-requests/` (returns 410), or log credentials, tokens, or
emails.

**Why:** Email ownership and administrative activation are separate facts, and
unnormalized `.env` URLs break confirmation links on production.

**Evidence:** [account_adapter.py](backend/common/account_adapter.py),
[account.py](backend/common/api/account.py),
[site_role.py](backend/woco/site_role.py),
[test_email_signup.py](backend/common/tests/test_email_signup.py),
[test_auth_reliability.py](backend/common/tests/test_auth_reliability.py).

**Open work:** [T84](ISSUE.md#f1-authentication) tracks final production
signup acceptance.

## End Every SPA API URL In A Slash

**Do:** Call every `/api/v2/` route from the SPA with a trailing slash, and
keep both slashed and slashless aliases registered on account routes (both
listed in `common.auth_diagnostics.OPERATIONS`).

**Don't:** Add a slashless SPA API call or rely on host nginx config to pass
one through without redirecting.

**Why:** A host nginx 301 redirect turns a browser POST into a GET, breaking
sign-in, signup, and email verification.

**Evidence:** [account.py](backend/common/api/account.py),
[account.ts](frontend/src/services/account.ts),
[test_auth_reliability.py](backend/common/tests/test_auth_reliability.py).

## Point Test-Site Signup At Production And Gate Closed-Signup Sites

**Do:** Report site hostname, role, and `production_url` from the backend
(`GET /api/v2/site/`, derived from `DJANGO_APP_HOSTNAME` or validated
`WOCO_SITE_ROLE`). On non-production sites with a `production_url`, link
"Create account" to production `/auth` and badge the footer "Test site"; when
`WOCO_PRODUCTION_URL` is empty, show a closed-signup notice with no link. Keep
legacy pending login requests superuser-only on the Dashboard.

**Don't:** Sniff hostnames in the SPA, fall back to `https://hellowoco.app`
when `production_url` is empty, auto-copy accounts between sites, or expose
requester emails to non-Administrators.

**Why:** Staging and production look identical, so unguarded staging signups
strand new users and misconfigured staging hosts must fail closed.

**Evidence:** [test_site_and_pending_requests.py](backend/common/tests/test_site_and_pending_requests.py),
[Auth.testSite.test.tsx](frontend/src/pages/Auth.testSite.test.tsx).

## Publish Help Content Explicitly And State Rights As Stated

**Do:** Publish Help articles only through the explicit allowlist in
[help.py](backend/common/api/help.py) (top-level `*.md` files in the active
site pack's `docs/`, non-recursive). In public Help, report only rights terms
the project has actually stated, keep a "Not yet confirmed" section for open
terms, and keep Editor rosters restricted to `/editors` (`Editor`/`Administrator`).

**Don't:** Publish every file under `docs/`, invent or claim reuse licenses
that owners have not granted, quote private correspondence, or change the
footer's rights claim without project director approval.

**Why:** Help is public to Guests; accidental publication leaks internal notes,
and overstated rights claims create legal and contributor-trust errors.

**Evidence:** [help.py](backend/common/api/help.py),
[rights-and-attribution.md](docs/rights-and-attribution.md),
[test_help_docs_allowlist.py](backend/common/tests/test_help_docs_allowlist.py),
[test_editor_roster.py](backend/common/tests/test_editor_roster.py).

**Open work:** [T69](ISSUE.md#f9-documentation--help) tracks the unresolved
rights questions.

## Select Society Branding, Theme, And Region Tiers From Site Packs

**Do:** Keep one shared WorldCovers codebase and drive branding, Help docs,
favicons, `donate_url`, `rate_unit`, `primary_region_tiers`, `subregion_tiers`,
`region_label`, `editor_label`, and `enable_va_wv_split` from the active site
pack (`WOCO_SITE_DIR/site.json`, default `sites/apmc`), validated fail-closed
at Django startup and exposed via `GET /api/v2/site/` and `window.__WOCO_SITE__`.
Theme non-default sites through `:root[data-site="<site_code>"]` CSS tokens in
[index.css](frontend/src/index.css) via [siteTheme.ts](frontend/src/lib/siteTheme.ts).
Hide Donate/Support UI when `donate_url` is null, and pass `site_name` through
`escape()` in hand-built email bodies.

**Don't:** Fork the repo per society, hardcode society names or colors in
components/templates, hardcode APMC Region tiers in live queries or UI, walk a
primary `COUNTY` Region up to `COUNTRY`, rename `worldcovers_*` localStorage
keys (that signs users out), or change real `worldcovers.org` mail addresses.

**Why:** APMC (State/Territory + optional County) and BPMC (County primary
tier) share one codebase without cross-site branding or query leakage.

**Evidence:** [site_config.py](backend/woco/site_config.py),
[siteTheme.ts](frontend/src/lib/siteTheme.ts),
[test_site_config.py](backend/common/tests/test_site_config.py),
[test_region_tier_config.py](backend/common/tests/test_region_tier_config.py),
[SiteBranding.bpmc.test.tsx](frontend/src/components/SiteBranding.bpmc.test.tsx).

**Open work:** [T125](ISSUE.md#f12-engineering),
[T126](ISSUE.md#f2-collection-discovery), and
[T128](ISSUE.md#new-sources).

## Report Duplicate Or Similar Entries Without Blocking Or Merging

**Do:** Share the matching keys (`primary_region_subquery`, `town_match_key`)
in [matching.py](backend/common/matching.py) across `report_duplicate_markings`
and the advisory `GET /api/v2/markings/similar/` endpoint. Keep duplicate
reports read-only and submission-time similar-Entry panels advisory only.

**Don't:** Auto-merge or delete Markings from duplicate reports, block
submission on similar-Entry matches, or group duplicates across primary states.

**Why:** Two Markings with matching attributes can still be distinct devices
requiring human review against source evidence.

**Evidence:** [matching.py](backend/common/matching.py),
[test_report_duplicate_markings.py](backend/common/tests/test_report_duplicate_markings.py),
[test_similar_markings_api.py](backend/common/tests/test_similar_markings_api.py).

## Distinguish Application Features From Operator Tools

**Do:** Match each story to its required interface (SPA, Django admin, or
operator CLI). Follow [RUNBOOK.md](docs/devel/RUNBOOK.md),
[BACKUP.md](docs/devel/BACKUP.md), and [DEPLOY.md](docs/devel/DEPLOY.md) for
server operations, and verify destination records and media before removing a
source Collection during a transfer.

**Don't:** Count CLI backup/restore scripts as completing application stories
S25/S26, or copy server versions and deploy logs into this file.

**Why:** Server shell access and in-app Administrator workflows are distinct
surfaces with different permissions.

**Evidence:** [worldcovers-backup.sh](deploy/worldcovers-backup.sh),
[worldcovers-restore.sh](deploy/worldcovers-restore.sh),
[test_backup_scripts.py](tools/tests/test_backup_scripts.py).

**Open work:** [S25/S26](ISSUE.md#f10-system-maintenance).

## Keep Bodger Optional And Follow Utility Conventions

**Do:** Keep `bodger` as an optional separate checkout running in its own
Python environment for catalog extraction only. Keep base WoCo and prepared
bundle imports independent of `bodger`. Utilities that modify data commit by
default and offer `--dry-run`; utility scratch files belong under
`tools/wip/in`, `tools/wip/out`, and `tools/wip/cache`.

**Don't:** Add `bodger` to default WoCo dependencies, import it at app startup,
invent new utility scratch directories, or make `--commit` required for normal
utility operation.

**Why:** Societies must be able to run WorldCovers without private extraction
tools, and `bodger` rejects database drivers.

**Evidence:** [bodger_tools.py](tools/bodger_tools.py),
[test_bodger_tools.py](tools/tests/test_bodger_tools.py),
[PIPELINE.md](docs/devel/PIPELINE.md).

## Keep Test-Only Settings Under `TESTING`

**Do:** Keep test-speed and quiet-logging overrides (MD5 password hasher,
`WARNING` log level) strictly inside `if TESTING:` in
[settings.py](backend/woco/settings.py). Measure timing changes with
`manage.py test --timing --durations 25`.

**Don't:** Delete or weaken tests for speed, leak test settings into
production, or enable `--parallel` on MariaDB without proving per-worker test
clones are populated (`mysqldump | mysql` clone errors can silently produce
empty MariaDB clones).

**Why:** PBKDF2 hashing in `setUp()` dominated suite runtime; MD5 under
`TESTING` fixes speed while keeping every test intact.

**Evidence:** [settings.py](backend/woco/settings.py).

## Keep Commit Work In Sync With Trello

**Do:** Use [worldcovers-sync-plan](.agents/skills/worldcovers-sync-plan/SKILL.md)
to reconcile code, docs, and Trello. Keep only active work in `Doing` and move
implemented work to `Testing` within the approved scope.

**Don't:** Treat a push or deploy alone as stakeholder acceptance, or skip
checking live Trello before changing scope.

**Why:** Keeping code, [ISSUE.md](ISSUE.md), and Trello aligned prevents
re-running completed work or losing track of open items.

**Evidence:** [worldcovers-sync-plan](.agents/skills/worldcovers-sync-plan/SKILL.md).

## Cite The Catalog A Listing Came From

**Do:** Attach a Citation to the source Reference Work an imported listing
actually came from (original v1 catalog text -> `ASCC6`; Florida Type-labeled
listings -> `FPHC2`), preserving existing Citations.

**Don't:** Cite `ASCC6` from importer-generated text, invent page locators,
treat uncited newly contributed Entries as defects, or generalize from Marking
21789's one-time `VPHC1` override.

**Why:** A wrong Citation asserts authority a source catalog never made.

**Evidence:** [models.py](backend/common/models.py).

## Ask For A State's Notation Before Loading It

**Do:** Before running a new state through the catalog pipeline, consult Ian
Gibson-Smith on that state's notation and quirks, and record source prep,
revisions, review, and acceptance on Trello card T13.

**Don't:** Treat a completed state batch as authorization for another import or
Editor invitation, or assume staging and production hold identical records.

**Why:** State sections use distinct notation that produces parsing errors if
imported blind.

**Evidence:** MD/MI review Batch #31.

**Open work:** [State rollout](ISSUE.md#state-rollout).

## Color Display Values Are Screen Choices, Not Measurements

**Do:** Display Color text using its stored hex value (plain text fallback when
absent), populated via `./woco set_color_display_hex --actor <user id>`.

**Don't:** Present display hex values as measured ink colors or Pantone
matches, or alter Color names, Pantone codes, or Entry links when setting hex.

**Why:** Display values are screen approximations and must not be mistaken for
measured philatelic ink data.

**Evidence:** [set_color_display_hex.py](backend/common/management/commands/set_color_display_hex.py).

**Open work:** Measured ink comparison is deferred wish
[T53](ISSUE.md#deferred-wishes).
