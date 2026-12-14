# Decisions: Rules For Code Changes

Use these rules when changing WorldCovers. They connect the design to
behaviour supported by code and tests. Read the evidence for the area you
change; a rule here does not prove that every endpoint follows it.

[ISSUE.md](ISSUE.md) holds work and status. A linked task is not permission
to invent its unresolved policy. If sources disagree, state the difference
before making a behaviour change. These notes do not establish deployment
or acceptance. Update a rule when its design choice changes, not after every
repair or test run.

For VPHC ingestion rules, including postmaster data, see
[VPHC decisions](docs/devel/VPHC-DECISIONS.md). Earlier engineering
reasoning is in Git history only; it does not override the rules here.

## Keep Entry Types And Relationships Clear

**Do:** Use Marking for the cataloged postal Marking and Cover for the physical
Cover. Link them through `CoverMarking`. Use Entry when referring to either.
A Collection groups work for one Region and has assigned Editors.

**Don't:** Add an Entry table, copy Marking classification fields onto a
Cover, or use the existing Collection model for a person's private holdings.

**Why:** A Cover can carry several Markings, and a Marking can appear on
several Covers. Combining their data loses that distinction. A Collection
also sets responsibility for review.

**Evidence:** [Domain model](docs/devel/model.md#domain-tables);
[models](backend/common/models.py) (`Marking`, `Cover`, `CoverMarking`,
`Collection`); [Cover approval tests](backend/common/tests/test_cover_submission_apply.py)
check separate Cover creation and its Marking link.

**Open work:** [S49](docs/devel/design.md#backlog-stories), Personal Collections,
is deferred and requires a separate model concept. Do not add it as part of
a repair to institutional Collections.

## Enforce Permissions In The Backend

**Do:** Check the user's role and permission for the specific operation in
the API. Preserve assigned-Collection checks for Submission review, including
each item in a bulk action. Enforce Region responsibility on direct Marking
create/update (including destination Post Office), Cover updates, CoverValuation
writes, CoverMarking writes, Citation writes, DateSeen writes, Image writes
(source and destination on moves), and Entry removal. Cover writes and removal
require responsibility for all linked Marking Regions; the Administrator has a
separate override. Restrict DELETE on shared lookup endpoints (Colors, Shapes,
Letterings, Regions, Post Offices, Reference Works, and Collections) to
Administrators and return HTTP 409 on protected references. A County-only Post
Office uses its parent primary Region for responsibility when `COUNTY` is in
`subregion_tiers` (APMC); when `COUNTY` is a primary tier (BPMC), the County
owns its own Collection (see "Drive Primary Region Tiers And VA/WV Split From
Site Config"). County jurisdiction remains on PostOfficeRegion.

**Don't:** Rely on a hidden button, a filtered screen, or permission to enter
the review area as proof that the user may change any Entry.

**Why:** Other clients can call the API directly. A role check alone does
not establish responsibility for a Collection.

**Evidence:** [Roles](docs/devel/design.md#roles) and
[API-first design](docs/devel/design.md#technical-constraints);
[permission checks](backend/common/api/v2/permissions.py);
[bulk review tests](backend/common/tests/test_bulk_review.py) and
[Entry removal tests](backend/common/tests/test_entry_remove_permissions.py);
[Image API](backend/common/api/v2/views/images.py) and
[image write tests](backend/common/tests/test_image_write_permissions.py).

The [T20 decision](https://trello.com/c/yEfLz6cC) keeps direct unreviewed
existing-record linking (`POST /api/v2/cover-markings/` and link removal)
restricted to Editors and Administrators. Contributors may propose links
between an existing Cover and an existing Marking inside a reviewed Cover edit
Submission through `SubmissionLink`, which applies only upon Editor approval.

**Open work:** [T37](ISSUE.md#f3-submission-workflow) covers related image and
destination workflows, not approval to widen access.
[T73](ISSUE.md#f5-image-attachments)
tracks hosted verification and acceptance of Image write checks.

## Keep Submissions Separate From Publication

**Do:** Keep draft, pending, needs revision, rejected, and approved states
distinct. Apply a Contributor's proposed catalog changes through approval.
Allow owners to withdraw their unapproved Submissions. Use the existing
Entry removal and recycle-bin flow for published Markings and Covers.

**Don't:** Publish a pending edit when saving it, or let Submission withdrawal
hard-delete an approved Entry. Hard-delete means permanent database deletion.

**Why:** Review must happen before a proposed change affects the catalog.
Removing a proposal and removing a published Entry have different effects
and permissions.

**Evidence:** [Submission stories S6-S15](docs/devel/design.md#stories);
[approval and removal paths](backend/common/api/v2/views/);
[withdrawal tests](backend/common/tests/test_contribution_withdraw.py) and
[approval tests](backend/common/tests/test_cover_submission_apply.py).

**Open work:** [T41](ISSUE.md#f3-submission-workflow) covers further rescind and
inactivity rules. Do not invent an expiry period or automatic deletion rule.

## Submit Covers And Markings Together In A Batch, Approve Each

**Do:** Group multi-Entry drafts in `SubmissionBatch` and proposed
Cover-to-Marking associations in `SubmissionLink`. Require at least one side of
every `SubmissionLink` to be a `Submission` (enforced by database constraints)
so no association bypasses review. Allow `Submission.collection` to be `NULL`
only while `status == "draft"`, and resolve every child `Collection` and
validate every child atomically on `POST /api/v2/submission-batches/{id}/submit/`.
Allow Editors to approve a batch's Cover and Marking Submissions in any order:
approving a Cover creates the `Cover` immediately and materializes `CoverMarking`
rows for already-published Markings; approving each sibling Marking later
auto-creates its `CoverMarking` row, refreshes `Marking` date bounds, and logs
a `CoverVersion` and `SubmissionTransaction`. Keep responsible Editor access on
an unlinked approved Cover via its approved creating Submission's `Collection`.
Warn an Editor who rejects the last pending Marking for an unlinked approved
Cover. Allow Editors to submit and bulk-approve an entire batch in one flow
(ordering Markings before Covers in `bulk-approve` while enforcing per-row
Collection scoping); keep outside Contributor Submissions individually reviewed.
Route each Cover Submission to its first linked Townmark's Collection by default
and honor an explicit Region choice among its linked Markings' Regions when a
Cover spans multiple Collections.

**Don't:** Allow published-to-published `SubmissionLink` rows without a
`Submission` side, assign an arbitrary fallback `Collection` to an unrouted
draft, let one Editor bulk-approve Submissions outside their assigned
Collections, or skip `purge_archive.collect_scope` coverage for new foreign
keys pointing at `Cover`, `Marking`, `CoverMarking`, or `Submission`.

**Why:** Contributors prefer entering Covers first and submitting related
Covers and Markings in one pass instead of waiting for multiple approval rounds.
Separate per-Entry moderation preserves careful Editor review for Contributor
work while letting Editors fast-track their own batches safely.

**Evidence:** [Models](backend/common/models.py) (`SubmissionBatch`,
`SubmissionLink`, `Submission`), [batch API](backend/common/api/v2/views/submission_batches.py),
[review and auto-linking](backend/common/api/v2/views/submission_review.py),
[Cover permissions](backend/common/api/v2/permissions.py),
[catalog codes](backend/common/catalog_codes.py),
[purge scope](backend/common/purge_archive.py);
[batch tests](backend/common/tests/test_submission_batch.py) and
[Cover search tests](backend/common/tests/test_cover_search_api.py).

**Open work:** [T154](ISSUE.md#f3-submission-workflow) builds the unified
3-step frontend workflow Page (`Covers -> Markings -> Review`) and
[T155](ISSUE.md#f3-submission-workflow) adds batch link panels and draft batch
views to the review screens and Dashboard.

## Preserve Data That An Edit Does Not Change

**Do:** Preserve existing field values when an approved Marking or Cover edit
omits them. Handle a requested clear according to that field's validation.
Keep the form and approval code in agreement about omission and clearing.
For Citations, an omitted list preserves the stored set; a supplied list
replaces it, and an explicit empty list clears it.
Preserve every selected Citation and its details in multipart and JSON
submissions, including draft save, resume, review, and approval.

**Don't:** Build a replacement Entry using empty defaults for missing fields.
Do not assume every empty value is valid, or that supplied image, Citation,
and relationship lists are always appended to existing data.

**Why:** A partial edit describes only part of an Entry. Treating missing
values as empty can erase information the Contributor never changed.

**Evidence:** [Edit story S7](docs/devel/design.md#stories);
[approval helpers](backend/common/submission_apply/)
(`_apply_marking_edit`, `_apply_cover_edit`, `_sync_citations`,
`_sync_cover_date_seen`);
[merge tests](backend/common/tests/test_marking_edit_merge.py) and
[Cover/edit tests](backend/common/tests/test_cover_submission_apply.py);
[submission tests](backend/common/tests/test_submission_citations.py) and
[form tests](frontend/src/pages/SubmissionCitations.test.tsx).

The Cover date follows the same rule: approval
rewrites the cover's DateSeen only when the edit mentions a cover date key
(`_COVER_DATE_KEYS`); any mention, even a blank key or
`cover_date_unknown=false`, rebuilds the date from the edit alone, so a
mention without a usable date clears it. The Cover form refuses a blank
date, so its explicit clear is "Date unknown"; the rule also covers API, script and
older payloads. The review comparison is below in "Compare An Edit Against
The Current Entry Before Approval".
[T72](ISSUE.md#f3-submission-workflow) tracks
hosted verification and acceptance of Citation preservation and explicit
clearing through the form workflow. [T40](ISSUE.md#f3-submission-workflow) covers
cumulative credit; preserve the public-credit rule below when changing edits.


## Link A Submitted County To The Town Only When It Has None

**Do:** When `COUNTY` is in `subregion_tiers` (`Region.has_subregion_county()`,
as in APMC), let a Marking submission name the county of its Post Office
(`county_id`, a COUNTY Region under the submitted state) and, at approval,
link it through `PostOfficeRegion` when the town has no county link yet.
When `COUNTY` is a primary Region tier (as in BPMC), omit the secondary County
field and refuse `county_id` (see "Drive Primary Region Tiers And VA/WV Split
From Site Config").
Treat an absent or empty `county_id` as silence: no link changes. Show the
Editor, before approval, whether the county will be linked or differs from
the catalog's, computed on the server (`describe_county_intent`, exposed as
`county_intent`) from the Region and the town the submission points at. Let
a county that is not in the list travel as text (`county_proposed`) for an
Editor to create through the Regions API.

**Don't:** Replace, re-date or delete an existing county link from a
submission; add a second county beside one the town already has; let the
county take part in resolving the Post Office (that stays state + town);
trust the client-sent county name (an id whose sent name disagrees with the
Region is refused, at submit and at approval); or give Contributors
Region-creation rights.

**Why:** The Post Office is shared by every Marking at that town, so a
replaced county would move records the Contributor never saw. Existing
county links came from the VPHC import and may be right or wrong; that is an
Administrator's call, surfaced by the review comparison, not an approval
side effect.

**Evidence:** Trello T70; [`_link_county` and `describe_county_intent`](backend/common/submission_apply/geography.py);
[approval and verdict tests](backend/common/tests/test_county_link_on_approval.py);
[edit baseline](backend/common/edit_baseline.py);
[review comparison](frontend/src/lib/editComparison.ts) and
[form](frontend/src/pages/Contribute.tsx).

## Serialize Only Approved Public Credit, Never User Objects

**Do:** Expose Marking and Cover submitter names only through the opt-in
`submitter_name`, using the original Contributor in `created_by`. Preserve
that Contributor's public-name preference when another person edits the
Entry. Only the original Contributor can change their choice through an
approved Submission, direct API edit, or admin edit form. Keep internal
audit identity and the separate permission checks for audit access.

**Don't:** Expose nested account objects, email, or account flags in public
Entry responses. Do not treat Editor review or Administrator authority as
consent to change another person's public-name preference.

**Why:** Corrections must preserve privacy and credit. A username alone can
identify a Contributor who chose not to receive public credit.

**Evidence:** [serializers](backend/common/api/v2/serializers.py),
[approval helpers](backend/common/submission_apply/), and
[admin forms](backend/common/admin.py);
[public-response tests](backend/common/tests/test_marking_public_user_fields.py),
[preference tests](backend/common/tests/test_submitter_name_preference.py), and
[form tests](frontend/src/pages/SubmitterNamePreference.test.tsx).

**Open work:** [T40](ISSUE.md#f3-submission-workflow) requires a cumulative-credit
model and each person's opt-in.
[T78](ISSUE.md#f2-collection-discovery)
retains hosted verification and acceptance. Public reviewer usernames and
integer audit IDs remain a separate policy question; this rule does not
claim that every public identity field has been removed.

## Preserve Date Evidence And Precision

**Do:** Store the known date components and their precision in `DateSeen`.
Keep displayed earliest/latest Marking bounds derived from observations on
the Marking and its associated Covers. Preserve the existing date-range
calculation and its refresh when observations change.

**Don't:** Turn a year-only observation into a claimed exact day. A generated
date used for sorting does not supply missing evidence. Do not replace the
observations with a free-text Years Seen field or treat a partial date as
Circa, which means an approximate date.

**Why:** A missing month and an approximate year are different uncertainties.
Search and display must not make source evidence more precise than it is.

**Evidence:** [Date model](docs/devel/model.md#dates_seen);
[date calculation](backend/common/date_range.py);
[date-range tests](backend/common/tests/test_marking_date_range.py) and
[refresh tests](backend/common/tests/test_date_range_cache.py).

**Open work:** [T42](ISSUE.md#f3-submission-workflow) adds a separate approximation
qualifier for Markings and Covers. Partial dates do not implement it.
The [glossary](docs/glossary.md) and
[Editor submission tests](backend/common/tests/test_contribution_submit.py)
support direct Editor changes to Marking dates; Contributors supply dates
through Covers. Preserve the working Editor path.

## Account For Historical Regions In Search

**Do:** Preserve one Marking when it belongs in more than one historical
Region context. Use its Post Office's Region relationships and the date
evidence. Treat a territory that later became parts of several states as
a historical Region, not as another name for just one modern state.

**Don't:** Duplicate a Marking to list it under another Region. Do not equate
historical jurisdiction, displayed state, search membership, and permission
to edit. Do not apply the VA/WV date rule to every territorial change.

**Why:** Political boundaries change. Finding an Entry under a Region does
not by itself establish who may edit it.

**Evidence:** [Region relationships](docs/devel/model.md#post_office_regions)
and [Marking context](docs/devel/model.md#markings);
[current filters](backend/common/filters.py);
[search-result tests](backend/common/tests/test_marking_list_fanout.py).

**Open work:** [Issue 31 / T24](ISSUE.md#f2-collection-discovery)
tracks broader territory search policy. The model describes date-based
Region context; general filtering currently follows Post Office links,
with a separate dated VA/WV exception. That exception does not implement
a general solution for former territories or their successor states.

## Preserve Audit History And Distinguish Recovery Actions

**Do:** Use the existing approval and direct-edit paths that write the
change log and version snapshot. A snapshot is a saved state of an Entry.
Keep approval and its history writes in the same database transaction so
they succeed or fail together. Bulk review does this separately for each
Submission. Keep date edits audited against their actual Marking or Cover.

**Don't:** Replace these paths with a database update that skips history.
Do not treat viewing history, restoring a version, returning an Entry from
the recycle bin, and restoring a backup as equivalent actions.

**Why:** The catalog needs a traceable account of changes. A saved history
entry does not prove that every field and relationship can be restored.

**Evidence:** [Audit stories S22/S23](docs/devel/design.md#stories);
[approval paths](backend/common/api/v2/views/submission_review.py) and
[snapshot code](backend/common/audit.py);
[bulk audit tests](backend/common/tests/test_bulk_review.py) and
[date audit tests](backend/common/tests/test_date_seen_permissions.py).

**Version restore (Trello T74):** restoring a version
reconciles the Entry to its snapshot through one plan object
([version_restore.py](backend/common/version_restore.py)) that both the
`restore-preview` read and the `restore-version` write use, so the preview
shows exactly what the restore does. Do list the limitations before the
action (files no longer in storage, markings since removed, a snapshot that
did not record a relationship, Marking->Cover links on a Marking version).
Don't delete image files during a restore, and don't equate this with the
recycle-bin restore or a backup restore.
[S23](ISSUE.md#f8-audit-trail) remains
the history-viewing story; [tests](backend/common/tests/test_version_restore.py).

## Archive Before A Permanent Purge

**Do:** Write and verify a restorable archive before `purge_recycle_bin`
hard-deletes anything. The archive covers every row the delete removes or
alters, as the ORM's on_delete rules define it: the binned Markings and
Covers and their sidecars, the cascaded Contributions, archive sidecars,
version snapshots, valuations and cover links, the polymorphic image, date
and citation rows, the transactions, crop Images, and CatalogSourceItem rows
whose link is set to NULL, and the image bytes of the deleted Image rows. Keep
the rows that
survive the purge in their own fixture so a restore never overwrites a live
row by accident. Before deleting, ask Django's deletion collector whether
the hand-kept scope is still complete, re-read the archive and re-hash its
files; inside the delete transaction lock the recycle-bin rows, confirm the
bin and the scope are unchanged, and compare the rows deleted per model
with the manifest. Report the scope in dry-run, and write the archive in
dry-run only when asked. Put archives under `tools/wip/out/` and mark them
`PURGED` only after the delete commits.

**Don't:** Delete a row the archive does not hold, delete image files during
a purge (storage filenames are shared across Image rows and pending
submissions reference files that have no row yet), or treat the archive
restore (`loaddata` plus a media copy) as the editor recycle-bin restore, a
version restore, or the S25/S26 application backup. Do not sweep orphan rows
or files from `verify_media_integrity`'s report; it only reports.

**Why:** A purge cascades through Contributions and versions that the
command line never names, and a database dump carries none of the image
bytes (BACKUP.md, "both halves, always"). Orphan rows are invisible to the
database because the polymorphic subject link is not a foreign key
(Trello T51).

**Evidence:**
`common/purge_archive.py`, `test_purge_recycle_bin.py` (round trip through
`loaddata`, damaged-archive refusal, per-model count coverage),
`test_verify_media_integrity.py`.

## Manage Reference Works Through The Editor Page

**Do:** Let Editors and Administrators add and edit Reference Works on the
Reference Works page, and make the API's write rule the project's Editor
definition (a Collection assignment, the review permission, or superuser),
the same rule the Color, Shape and Lettering endpoints use. Let anyone,
signed in or not, read Reference Works: they are public bibliography, and the
signed-out cover page loads the list. Trim text, store
a blank code as NULL, refuse a title and edition that already exist, bound
the year, and refuse a change to a code that existing Citations rely on,
because catalog codes are generated from it. Show a Reference Work on the
submission forms as its title, then the first author plus "et al." when the
authorship names several people, with edition, volume and year.

**Don't:** Offer delete in the application (the API refuses it for everyone
but a superuser, and a Citation protects its Reference Work at the database).
Don't rely on Django model permissions that no code grants to the Editors
group. Any Editor may edit a Reference Work that every Collection cites; that
is the project's Editor definition, the same as for Colors and Shapes, and the
code guard is what keeps generated catalog codes stable. Don't split an authorship string on a
comma: only a semicolon or an "and" / "&" between names separates people,
so a single person written "Briggs, Deane R." stays whole; the full
authorship is unchanged in storage and on the detail pages. Don't create a
second VPHC1 or ASCC row; edit the existing one.

**Why:** Model permissions that no code grants give Editors a 403 while
admin and superusers can write. API or admin access alone does not satisfy
the workflow; Editors need the page. Splitting authorship on a comma breaks
a single person's name (Trello S19).

**Evidence:**
`common/api/v2/permissions.py` (`CanManageReferenceWorks`),
`test_reference_work_api.py`, `frontend/src/lib/referenceWorkDisplay.ts` and
its test, `frontend/src/pages/ReferenceWorks.tsx` and its test.

## Verify New Contributor Accounts With Allauth

**Do:** Collect name, email, and password at signup. Use django-allauth's
browser APIs, verification records, signed links, and rate limits. Require
email verification before a new account can sign in through any supported
login route. Require an explicit confirmation POST; links expire after three
days and confirmation does not sign the user in. Share password rules with
the existing reset and change APIs. Verification grants Contributor access;
an Administrator selects Editor and assigns Collections separately.

Use the Django session as the source of truth. Check it even without browser
storage. Route guards wait for the initial check and offer retry when the
server is unavailable. Only a confirmed Guest response clears an uncertain
session. Logout is repeatable; an active session still requires CSRF. Ignore
requests that started before an account change, including changes in another
tab. Recheck on tab return and browser page restoration. A lost login response
or conflict requires a session check; never repeat credentials automatically
or accept a different account as the requested login.

Preserve password characters exactly. At login, try the exact value first,
then one trimmed value for passwords saved by older forms. Do not rewrite
hashes for this compatibility check. Match username first, then one current
email address, without case sensitivity. This includes usernames containing
`@`. Refuse ambiguous email recovery with a support message; do not merge
accounts. Require verification of the current address, not a former address.

After a successful password change, end the current session and invalidate
other sessions. Clear the displayed identity and require a new sign-in. A
password reset does not sign anyone in. Setting a password in operator tools
does not activate an account; activation is an explicit Administrator action.

Keep verification, CSRF, and allauth rate limits on every supported login
alias and the Administrator login form. For nginx -> Gunicorn, trust one
proxy hop and use the shared MariaDB cache table. Create that table during
setup and deployment. Record an account operation, outcome, status, duration,
and server request ID; exclude credentials, tokens, bodies, and email
addresses. Keep query tokens and Referer URLs out of access logs. Bound SMTP
waits below the browser request timeout and report mail failure truthfully.

**Don't:** Treat `is_active` as email verification, restore a suspended
account by verifying or resetting a password, or mark old addresses verified.
The permissionless `Legacy email verification exemption` group preserves
pre-rollout accounts' access, including later manual activation of old pending
requests. Only migration 0024 seeds it; new signup never grants it. Preserve
this group in auth backups. Do not reopen the retired manual-request API or
an authentication route that bypasses the verification check.

**Why:** Address ownership and administrative suspension are separate
facts. Verification is required only for new accounts; old pending requests
keep manual handling. Existing accounts must not lose access or receive
fabricated verification records.

**Evidence:** [account adapter](backend/common/account_adapter.py),
[browser endpoints](backend/common/api/account.py),
[verification tests](backend/common/tests/test_email_signup.py), and
[auth restore tests](backend/common/tests/test_restore_auth.py),
[account regressions](backend/common/tests/test_auth_reliability.py), and
[shared-cache test](backend/common/tests/test_auth_shared_cache.py).

**Open work:** [Production rollout and remaining acceptance](ISSUE.md#f1-authentication)
are tracked in ISSUE.md as T84. Rollout steps, in order:

1. Back up auth data (`./woco backup_auth`).
2. Pause account creation.
3. Apply migration 0024 and the code together.
4. Create the `account_rate_cache` table before workers start
   (`./woco createcachetable`).
5. Apply the nginx access-log change.

After new signups exist, retain the verification guards during rollback;
disable signup if needed rather than restoring an unguarded login route.

## Point Test-Site Signup At Production, Show Legacy Pending Requests To Administrators

**Do:** Let the backend say which site it is (`GET /api/v2/site/`: hostname,
role, production URL, derived from `DJANGO_APP_HOSTNAME`, overridable with
`WOCO_SITE_ROLE`) and let the SPA ask it once per page load. On a
non-production site with a configured `production_url`, turn the sign-in
page's "Create account" into a link to production's `/auth` with a
one-sentence notice, and badge the footer "Test site". When a staging site
has an empty `WOCO_PRODUCTION_URL` (no production host yet), show a
closed-signup notice with no link instead (see "Select Society Branding And
Help Through WOCO_SITE_DIR Site Packs"). Give Administrators a Dashboard card listing login requests (inactive
accounts with no usable password that have never signed in, left from the
old request flow) with a link to each account in Django admin, where manual
activation still happens. Keep that list superuser-only, because it carries
names and email addresses; cap it at the newest 200 rows and send the true
count. New signups use allauth's rate limits. Derive the role by comparing
the hostname with the host of the production URL (with or without "www."),
validate any `WOCO_SITE_ROLE` override at start-up, treat an unknown or
failed site answer as unknown in the SPA, and keep signup unavailable with
a retry control until the site is known.

**Don't:** Post a request from one site to the other, or copy accounts
between sites through this feature; a stranded account moves only on
an Administrator's explicit instruction. The old `POST /login-requests/` returns 410 on both
sites. New Contributor signup depends on verification email; old pending
requests still use manual activation in admin. Do not send bulk activation
email or move old requests into the new flow. Do not put requester emails
in any public or Editor-level response.

**Why:** The two sites look identical, and a login request is only an
inactive User row that nothing reports, so sign-ups made on the test site
go unnoticed. The site signal comes from the backend, not from hostname
sniffing in the SPA (Trello T84).

**Evidence:**
`test_site_and_pending_requests.py`, `Auth.testSite.test.tsx`,
`PendingLoginRequestsCard.test.tsx`, `Footer.test.tsx`.

## State Rights As Stated, Never As Verified

**Do:** In public Help, report the rights statements the project has
actually made (the software licence, the footer's CC BY 4.0 sentence for
catalog records, the source catalogs cited on their own authority, the
Contributor name opt-in) and attribute each to where it is stated. Keep a
"Not yet confirmed" section that names the terms nobody has written down,
and tell readers to ask before reusing those. Give worked credit lines in
the Creative Commons title / author / source / licence form, with the
changes made.

**Don't:** Choose a licence, promise a permission, or describe a reuse right
in Help that the owner of the material has not granted. Don't quote private
correspondence or publish contact details beyond the public address. Don't
change the footer's rights sentence through a Help card; a change to a public
rights claim needs approval from the project directors named in
[acknowledgements.md](docs/acknowledgements.md).

**Why:** The repo holds no confirmed terms for ASCC, VPHC or FPHC listings
or for uploaded images. Help publishes the stated facts and marks the gaps;
it does not select a license or publish a rights policy (Trello T69).

**Evidence:** `docs/rights-and-attribution.md`,
`backend/common/api/help.py` allowlist, `test_help_docs_allowlist.py`,
`Footer.test.tsx`.

## Publish Help Content Explicitly

**Do:** Publish Help articles only through the explicit document-name
allowlist in the Help API, reading only top-level `*.md` files from the active
site pack's `docs/` directory (non-recursive). Keep engineering notes and
private rosters out of that list. Generate the Editor roster from active users
assigned to active Collections. Restrict its names and state assignments to
Editors and Administrators through `/editors` and `/api/v2/editor-roster/`. Do
not include email addresses in the Editor roster or in
`/api/v2/collections/<id>/editors/` responses for non-Administrators.

**Don't:** Publish every Markdown file under `docs/`, or assume placing a
file under `docs/devel/` alone prevents publication. The API checks names,
not just directories. Do not publish proposed appointments or private
contact details in public Help. The restricted Editor roster is a separate
application page, not a Help article.

**Why:** Help is readable by Guests. Adding an internal file must not expose
it to the public.

**Evidence:** [Help stories S24/S34](docs/devel/design.md#stories);
[Help API](backend/common/api/help.py);
[publication tests](backend/common/tests/test_help_docs_allowlist.py);
[roster tests](backend/common/tests/test_editor_roster.py).

**Open work:** [S24/S34](ISSUE.md#f9-documentation--help)
cover Help and article authoring. Repo Markdown is the current article source;
there is no general article editor in the web interface.
[T78](ISSUE.md#f2-collection-discovery)
tracks verification and acceptance of the core public-user disclosure fix,
plus the remaining public-identity policy question. Roster permission tests
do not establish privacy on other endpoints.

## Distinguish Application Features From Operator Tools

**Do:** Check which interface a design story requires: the application,
Django admin, or operator tools. Follow the existing
[runbook](docs/devel/RUNBOOK.md), [backup guide](docs/devel/BACKUP.md), and
[deployment guide](docs/devel/DEPLOY.md) for server work.
For a Collection transfer, verify its complete records and media on the
destination before source removal. Follow the
[Collection transfer procedure](docs/devel/RUNBOOK.md#collection-transfer-between-instances).

**Don't:** Count a command-line backup as the application backup feature,
or build an application update screen to satisfy S27. Do not copy server
versions, commands, or deployment status into this file.

**Why:** Application permissions and server access are different. A tool
can work correctly without meeting the interface required by a story.

**Evidence:** [Maintenance stories S25-S27](docs/devel/design.md#stories);
[backup script](deploy/worldcovers-backup.sh),
[restore script](deploy/worldcovers-restore.sh), and
[manual deploy flow](docs/devel/DEPLOY.md#deploy-flow);
[backup/restore safeguards tests](tools/tests/test_backup_scripts.py).

**Open work:** [S25/S26](ISSUE.md#f10-system-maintenance)
require application backup and restore. Existing operator tools do not
complete them. S27 uses
operator tools and does not require an application update interface.

## Utilities Commit By Default

**Do:** Utilities that change data commit by default. Provide `--dry-run`
to preview changes without writing.

**Don't:** Make dry run the default or require `--commit` to perform the
utility's normal operation.

**Why:** Running the utility should perform its stated task. Testing
without changes is an explicit option.

**Evidence:** Project decision; no code enforces it.

## Use The Existing Utility Work Directories

**Do:** Use `tools/wip/in` for utility input files, `tools/wip/out` for
generated output, and `tools/wip/cache` for intermediate or cached files.

**Don't:** Invent another input, output, intermediate, or cache location for
a utility.

**Why:** One known working area makes utility files easier to find, review,
and clean up.

**Evidence:** [pipeline paths](docs/devel/PIPELINE.md) and [ignore rules](.gitignore).

## Keep Bodger Optional For Base WorldCovers

**Do:** Require a separate bodger checkout only for catalog extraction and
munging. Run its scripts with its own Python environment. Keep prepared-bundle
imports and base WoCo commands independent of bodger and private GitHub access.

**Don't:** Add bodger to the default WoCo dependency set, import its modules
during application startup, or run its VPHC comparison scripts in Django's
environment. Do not add a subscription check to base catalog functions.

**Why:** A society must be able to build its catalog from its own Entries
without buying extraction services. Bodger's VPHC tools also reject database
drivers, so sharing WoCo's environment breaks their stated boundary.

**Evidence:** [integration](tools/bodger_tools.py), [ASCC wrapper](tools/ascc_cli.py),
[boundary tests](tools/tests/test_bodger_tools.py),
[setup and paths](docs/devel/PIPELINE.md).

**Open work:** [T58](ISSUE.md#new-sources): installation verification and
acceptance remain.
Annual service access and licensing terms are proposals, not implemented policy.

## Keep Commit Work In Sync With Trello

**Do:** Use worldcovers-sync-plan for the whole reconciliation workflow.
Assign the relevant Trello cards and move only the work in the current commit
to Doing within the approved board scope. Review affected code, tests,
documents, and Trello before implementation. Develop and test the change,
then verify the affected rules, local corrections, and board state before
pushing or deploying. Move implemented work to Testing within the approved
scope. Reuse current evidence and approval instead of repeating the review.

**Don't:** Treat the push or deployment as acceptance, or move cards from
Testing to Done as part of this commit workflow.

**Why:** The cards, code, and documents stay aligned as work moves forward.
Acceptance can be checked separately after the workflow ends.

**Evidence:** [unified sync plan](.agents/skills/worldcovers-sync-plan/SKILL.md).

## Keep Test-Only Settings Under `TESTING`

**Do:** Put behaviour that exists only to make the suite fast or quiet (the MD5
password hasher, the WARNING log level) inside the `if TESTING:` block in
`backend/woco/settings.py`. Measure with `manage.py test --timing --durations 25`
before and after any change that claims a speed-up.

**Don't:** Delete, skip, or weaken a test to buy time, enable `--parallel` on
MariaDB without first proving the per-worker clone is populated, or let a
test-only setting leak into a production code path.

**Why:** The suite's cost is PBKDF2 password hashing in `setUp()`, not the
number of tests; the MD5 hasher removes it with every test still running.
On MariaDB, Django clones the test database through a `mysqldump | mysql`
pipe whose failure it ignores, so `--parallel` can run against empty clones.

**Evidence:** the `if TESTING:` block in [settings](backend/woco/settings.py).

## Show Eligible Image Actions With A Reason, Never Hide Them

**Do:** On the Marking and Cover detail screens, render an editor's per-image
controls whenever the editor may act at all (`canManageImages` /
`imageActionState.showControls`), and disable a control with its reason as
visible text when the image is unsaved or its destination is missing
(`lib/imageActionState.ts`, `lib/coverImageActionState.ts`). Keep "Create
cover from this image" as the Marking-to-Cover path.

**Don't:** Hide a control because a destination list is empty, show a reason
only in a tooltip, or restore "Move to another marking" or "Link existing cover" on Marking
detail (both were removed on request). Do not widen who may act: roles are
unchanged and T20 owns any Contributor change.

**Why:** A hidden control reads as a missing feature, and an Editor cannot
tell why an action is unavailable.

**Evidence:** `EntryAssociatedThumbnailsCard.test.tsx`, `CoverDetail.imageActions.test.tsx`,
`coverImageActionState.test.ts`.

## Submit A Marking And Its Cover Together, Approve Each

**Do:** Let a contributor submitting a NEW Marking also submit the Cover it is
on, in the same form. The Cover's fields and uploads travel inside the
Marking contribution as `submitted_data["pending_cover"]` (type, date or
unknown, institutional and backstamp flags, description, its own image
metas). Enforce the Cover form's three rules at final submit (type, date or
unknown, image or affirmation); let a draft be incomplete; keep saved cover
images across a resubmit unless the contributor removes them. When the
Marking is approved, singly or in bulk, create an ordinary pending cover
contribution for the new Marking in the same transaction (same contributor
and Collection, real `parent_marking_id`, `created_from_contribution_id`),
stamp `pending_cover_contribution_id` on the parent, and return it. Review
the Cover on the existing cover page. On the form, keep the uncropped
original of a cropped upload and seed the Cover's images with it; offer the
section on every new-Marking form and point the whole-cover warning at it.

**Don't:** Add a parent FK, a kind column or any migration for this; the
link is the two stamped ids. Don't create the Cover row before the Marking
exists, approve both with one click, or let a Marking edit carry a cover (a
published Marking's Covers are managed from its record page; see T92).
Don't cascade a rejection: rejecting or returning the Marking creates
nothing, and a rejected Marking's cover scan stays only on that row. Don't
crop on the server or link the two uploads with `cropped_from`.

**Why:** A Marking and a Cover are separate Entries and each needs its own
review (Trello T37). Two stamped ids give the link without a migration. A
parent foreign key is the upgrade path if side-by-side review is wanted.

**Evidence:** `test_pending_cover.py`,
`Contribute.pendingCover.test.tsx`, `contributionDisplay.pendingCover.test.ts`.

## Let Editors Submit And Approve In One Step

**Do:** On the Marking form (`Contribute.tsx`) and the Cover form
(`CoverEdit.tsx`), show editor, administrator, and superuser roles two
buttons: "Submit for Review" and "Submit & Approve". "Submit & Approve"
creates the submission through `POST /submissions/` exactly as the other
button does, then calls the existing `POST /submissions/{id}/approve/`
through `approveSubmittedEntry` (`frontend/src/services/submissions.ts`).
Send no catalog code on that approve call, so the server keeps the stored
code or mints one, as bulk approve does. If approval fails, keep the pending
submission and tell the Editor it is in the review queue.

**Don't:** Add a server flag or endpoint that publishes on submit, check
collection assignment in the browser, or approve the Cover submission that a
new Marking's approval creates.

**Why:** Editors were submitting their own work and then approving it from
the queue. Two requests reuse the one approval path, so permissions
(`_user_may_review_submission`), catalog codes, and the audit trail stay the
same. The Submission still passes through pending to approved, so "Keep
Submissions Separate From Publication" holds. "Submit A Marking And Its Cover
Together, Approve Each" still applies to the Cover.

**Evidence:** `SubmitAndApprove.test.tsx`,
`submissions.submitAndApprove.test.ts`.

## Use One Frontend Submission Definition

**Do:** Define Submission fields and their input readers together in
`frontend/src/lib/submission.ts`. Use its inferred types in forms, draft
loading, lists, comparisons, and review pages. Read API data once, including
legacy names and nested Cover data. Preserve omitted, empty, and null values.
Add review tests when a field changes what an Editor must see.

**Don't:** Cast `submittedData` to an open JSON record or add a separate
page-level key whitelist. If an API field is unrecognized, keep known details
readable and disable approval on that review page until it can show the data.

**Why:** Separate per-page field lists miss fields such as `pending_cover`,
which stops Editors from reading valid Submissions. Django still stores
the data on a Contribution; `submission.ts` defines its frontend shape.

**Evidence:** `submission.test.ts`, `SubmissionDetail.pendingCover.test.tsx`, and
`SubmissionDetail.permissions.test.tsx`.

## Approve Images In The Order The Contributor Arranged

**Do:** Record the carried marking image's gallery index as
`source_marking_image_position` when a cover submission is saved
(`image_order` is consumed at submit and never stored), expose it on the
contribution detail as `source_marking_image.position`, and let approval place
the repointed row at that slot, shifting later rows by one
(`_repoint_source_marking_image`). Honor `source_marking_image_id` on a cover
edit exactly as on a create, including the "no metas, one carried image" case.

**Don't:** Append the carried image after the uploads, copy or re-upload it,
delete and recreate it, or run `_sync_images` after the repoint.

**Why:** The form and the review page show the carried tile where the
Contributor put it (first by default). Appending it last on approval makes
the published Cover disagree with what both screens showed.

**Evidence:** `CarriedOverMarkingImageTests`, `CarriedOverImageOnCoverEditTests`,
`CarriedImagePositionHelperTests`, `coverFromImageHandoff.test.ts`.

## Crop Into A Destination Only Through The Crop Endpoint

**Do:** Send a crop to another record with the optional `subject_type` /
`subject_id` on `POST /images/{id}/crop/`. Accept only a Marking linked to
the source Cover by an approved `CoverMarking` that currently has no image;
check the editor's responsibility for both the source and the destination;
validate the view before writing any file; keep the original image on the
Cover. On the cover screen offer "Crop into marking" only as this
destination action, visible and disabled with a reason when no Marking
qualifies.

**Don't:** Compose crop-then-move in the client, accept a destination the
server has not validated, let a same-subject cover crop appear without a
request behind it, or move or delete the source.

**Why:** One request keeps the operation atomic and auditable through a
single row with `cropped_from`; a client composition would leave a stray
Cover image whenever the second call failed. Both crop and ordinary Image
writes check Collection responsibility (T73); keep those checks when
adding a destination. The default same-subject crop stays a separate
operation.

**Evidence:** `ImageCropIntoMarkingTests`; `permissions.py`
`user_is_responsible_for_subject`; `coverImageActionState.test.ts`.

## Marking Edits Add Images Only

**Do:** On Submit Edit to Existing Marking (and a resumed draft of one), show
the Marking's current images as a read-only strip and let the form add new
images only, placed after the current ones. At submit, rebuild the stored list
as the current Image rows followed by the contributor's uploads
(`_keep_marking_images_on_edit`). At approval, create only the new rows
(`_sync_images(additive_only=True)`). Change existing images on the Marking
page, where editor responsibility is checked.

**Don't:** Accept `removed_existing_image_keys`, `existing_image_tags`, a
reorder of current images, or "No image is available" from a Marking edit, or
require a Marking edit to carry an image. New-Marking submissions and Cover
edits keep their full gallery controls.

**Why:** Otherwise any signed-in user can propose deleting every image on a
Marking, and the review screen shows only the resulting list, never the
removals, so an Editor can approve a deletion without seeing it. Approval
enforces the rule independently of the form, so older queued payloads
cannot delete either.

**Evidence:**
`test_marking_edit_cannot_remove_retag_or_clear_existing_images`,
`test_approved_marking_edit_keeps_current_images_and_appends_uploads`,
`MarkingEditImages.test.tsx`.

## Crop An Upload In The Browser Before It Is Submitted

**Do:** On the Marking form (Submit New Marking and Submit Edit to Existing
Marking), offer Crop on each new upload and from the "may show a whole Cover"
warning. Crop in the browser (`lib/cropImageFile.ts`, drawn from the element
the selection was made on) and replace the upload with the crop, keeping its
position and Tracing flag. Save browser crops, catalog crops, and new JPEG
or PNG uploads as PNG to avoid further JPEG compression loss. On both server
upload paths, apply EXIF rotation or mirroring before storage, remove the
orientation tag, and compute dimensions, size, and checksum from the PNG.
Preserve resolution, color profiles, and supported credit metadata on server
uploads. Share the selection UI with the server crop (`CropSelectionDialog`).

**Don't:** Send a pending upload's crop to `POST /images/{id}/crop/` (the file
is not an Image row yet, and that endpoint is editor-only and writes the
catalog at once), submit the uncropped original alongside the crop, or offer
Crop on a Marking's current images in the form (they are read-only; editors
crop them on the Marking page).

**Why:** Contributors usually hold a scan of the whole Cover. Cropping
before submission keeps the change inside the normal review flow: the
reviewer sees exactly the image that would be published. The crop replaces
the upload among the Marking's images. This does not conflict with "Crop
Into A Destination Only Through The Crop Endpoint", which governs catalog
images. A canvas keeps no metadata, so the low-resolution notice keeps the
result measured on the original. PNG avoids further JPEG compression loss.

**Evidence:** `cropImageFile.test.ts`. Normalization and pixel preservation are covered by
`ImageUploadNormalizationTests` and `ImageCropOrientationTests`; multipart
storage is covered by `ImageWritePermissionTests`.

## Rotate Marking And Cover Images Freely, In Place And While Cropping

**Do:** Offer Rotate beside Crop for an editor on the Marking page
(`ThumbnailImageActions`) and on the Cover page (`EntryAssociatedThumbnailsCard`),
and for a contributor on each new upload in the Marking form and the Cover
form. All four use `RotateImageDialog`: drag the image (or the round rotate
handle, `RotateControls`) round its centre to any angle, as many turns as you
like in either direction, then save once. The angle snaps to 0/90/180/270
within 3 degrees (hold Alt to turn it off); "Turn 90 degrees left/right" are
shortcuts; the handle is a keyboard slider. Only the final angle, normalised
to (-180, 180] at 0.1 degrees, is sent. On either page,
`POST /images/{id}/rotate/ {angle}` (clockwise degrees) writes the turned
pixels to a new PNG file beside the original and points the same Image row at
it, keeping its position, view, caption and Tracing flag. It logs
`image_rotated` (with `angle` and the previous `storage_filename`) on the
image's own Marking or Cover and writes that Entry's MarkingVersion or
CoverVersion; a move of the image during the turn returns 409. On the forms,
`lib/rotateImageFile.ts` turns the upload in the browser and replaces it in
place.

The three crop screens (`CropSelectionDialog`) get the same handle above the
image, so a tilted strike can be straightened before it is cut out; dragging
on the image still draws the box, and turning clears it. The box is in the
turned image's pixels: the server's `crop` takes an optional `angle` and
turns before cutting; an upload crop draws only the cropped area of the
turned image. The source is never changed.

Right angles are exact pixel moves (`transpose`). Any other angle is BICUBIC
with the canvas grown to hold the whole turned image (Pillow `expand`) and
white corners. `lib/imageRotation.ts` `rotatedSize` repeats Pillow's expand
arithmetic so the browser preview and the server agree; a crop box that
overshoots the turned bounds by up to 2 px is clamped.

**Don't:** cut off the edges of a turned image, overwrite the original file or
reuse its filename, delete the previous file, store the running (unbounded)
handle angle, or rotate a pending submission's image on the review page.

**Why:** Editors need to straighten a tilted strike, on Markings and on
Covers, before cropping it (Trello T66). Quarter turns alone cannot do
that. A rotated copy added
like a crop would leave the sideways image as the default. `/media/` is
served with `expires 30d`, so only a new filename shows the turn at once,
and `storage_filename` can be shared by several rows, so the old file stays.
The review page has no pending-image edit path; an editor approves, then
rotates.

**Evidence:** `test_image_rotate.py`, `test_image_crop.py`,
`imageRotation.test.ts`, `rotateImageFile.test.ts`, `cropImageFile.test.ts`,
`markings.rotate.test.ts`, `markings.cropDestination.test.ts`,
`CoverDetail.imageActions.test.tsx`, `ImageCaptions.test.tsx`.

## Caption New Uploads Through Their Image Metas

**Do:** Give each new upload on the Marking and Cover forms an optional
"Caption (optional)" field (`ImageCaptionInput`). The form sends the captions as
`marking_image_descriptions` / `cover_image_descriptions`, a JSON list
positional over the uploaded files like `*_image_tags`. The submit view strips
each one, rejects any over 500 characters before writing a file, and stores it
as that upload's `image_description` meta; approval already copies the meta
onto `Image.image_description`. Show a caption as a `<figcaption>` under the
main image on the Marking and Cover pages and both review pages; show a
draft's saved caption read-only on its tile.

The Cover staged on a new-Marking form (T37, `PendingCoverSection`) captions
its images the same way: `pending_cover_image_descriptions` is positional over
`pending_cover_image`, and `pending_cover_existing_image_descriptions`
({storage filename or displayed URL: caption}, "" clears) recaptions images
saved with the draft. Both land on `pending_cover.image_metas`, which the child
cover submission carries to approval. Seeding the section from a Marking tile
copies that tile's caption. The T92 "Cover draft" offer on a Marking edit sends
the tile's caption as `cover_image_descriptions`. Pending-cover captions are
checked with the other captions, before any file is written.

**Don't:** Edit the caption of a catalog image through a Marking or Cover edit
(Marking edits stay add-only; a Cover edit's kept rows keep their caption) --
saved captions change through "Edit A Saved Image's Caption As An Audited
Action" below. Don't copy the caption into `alt`, or hide the
"Front"/"Back"/"Details" view labels that v1 imports wrote into the same field.

**Why:** Captions reuse `image_description` (Trello T43). Riding the metas needs no model change and no approval
change, and drafts already keep metas as they are. Django does not enforce
`max_length` on a `TextField`, so the API sets the cap. WAI advises that alt
text should not repeat a caption. Changing the v1 view labels is a separate
data decision.

**Evidence:** `test_image_captions.py`, `test_pending_cover.py`, `ImageCaptions.test.tsx`,
`Contribute.draftCover.test.tsx`.

## Compare An Edit Against The Current Entry Before Approval

**Do:** On the review page of a pending (or returned-for-revision) Marking or
Cover edit, show the Editor a Field | Current | Proposed table. The
contribution detail API sends `edit_baseline`: the target as it stands now, in
the same keys the edit forms submit and built from what those forms prefill
from (`backend/common/edit_baseline.py`). `lib/editComparison.ts` lays the
edit's fields over that baseline the way approval does: an omitted field keeps
its value, `""` clears it, a manuscript drops shape and lettering, marking
ERD/LRD are added as recorded dates, an empty Cover type or flag keeps its
value, and an omitted Cover date keeps its value (T88). Both columns go through
the same formatter. Changed rows carry a "Changed" badge as well as a tint, and
every compared row stays listed.

**Don't:** Format the live record with the record-page helpers and compare
those strings with the submission (state name vs abbreviation, `28.00` vs
`28`, and the description field differ). Don't run approval code to work out a
preview, and don't send the baseline to anyone but a reviewer or for a decided
edit.

**Why:** An Editor must be able to tell changed from unchanged values
before deciding (Trello T39). Mirroring approval's merge rules is what makes the table tell
the truth about the Approve button. WCAG 1.4.1 asks that colour not be the only
signal of a change.

**Evidence:** `test_contribution_edit_baseline.py`, `editComparison.test.ts`,
`EditComparisonCard.test.tsx`.


## Start A Submission From A Similar Entry

**Do:** Offer "Create Similar Marking" and "Create Similar Cover" beside Submit
Edit on the Marking and Cover pages (same gating: signed in, Entry not
removed). They open the ordinary new-submission form with `?copy=<id>`
(`/contribute?copy=<markingId>`, `/record/<markingId>/cover/new?copy=<coverId>`),
which prefills only what a sibling Entry plausibly shares:
- Marking: type, state, town, inscription, manuscript, shape, lettering,
  irregular, color, size, impression, rate, date format, description and
  Citations, through the same `prefillMarkingFields` the Submit Edit form uses.
- Cover: type, institutionally owned, backstamp, description and Citations,
  under the same parent Marking.

The prefill runs once, after the option lists load.

**Don't:**
- Copy the catalog code, the submitter-name choice, images, the Marking's
  ERD/LRD, the Cover's date or the contributor comment.
- Send any key that targets an Entry: `edit_marking_id`, `edit_cover_*`,
  `original_marking_id`, `marking_id` or `cover_id`.
- Record a "copied from" key.

**Why:** A copy must never update the source Entry or inherit its approval
or identity (Trello T44). Leaving out the target keys makes the
backend treat a copy as a plain create: a new row, a new catalog code and a
fresh review. The catalog code is unique, so carrying it would fail approval.
The submitter-name choice belongs to the source's creator. Images, dates and
the comment describe the source item itself. The provenance keys the code
already reads are target keys, so recording a source through them would turn a
copy into an edit and remove the copier's pending edits of the source.
Similar-entry warnings are a separate rule, below.

**Evidence:** `CreateSimilar.test.tsx`.

## Edit A Saved Image's Caption As An Audited Action

**Do:** Let a responsible editor change a saved image's caption from the
Marking page (`ThumbnailImageActions`) or the Cover page
(`EntryAssociatedThumbnailsCard`) with "Edit caption". It calls
`POST /api/v2/images/{id}/caption/ {image_description}`, which is guarded like
rotate (`IsEditorOrAdminWrite` + `IsResponsibleForImageSubject`), strips the
text and caps it at `MAX_IMAGE_DESCRIPTION_LENGTH` (500, `common/images.py`).
In one `transaction.atomic` it logs an `image_caption_changed` transaction on
the image's Marking or Cover, with the previous and new caption in
`extra_payload`, and writes a Marking or Cover version. An unchanged caption
logs nothing. Both changelogs expose the two strings as `caption_change`, and
Record History shows `Caption: "old" -> "new"`. The Cover page's Record History
reads the Cover's own changelog rather than its parent Marking's.

On a resumed draft, images saved with the draft also take an editable caption.
The form sends only changed ones as `existing_image_descriptions`
({image URL: caption}), and the submit view writes them into the draft's
stored metas before merging, so approval copies them as for a new upload.

**Don't:** Audit caption edits through `PATCH /images/{id}/`: reorder and
set-default use it, and it logs nothing. Don't recaption a Marking's current
images through a Marking-edit draft (they are rebuilt from the catalog,
add-only), a Cover edit's kept images, or the image carried by "Create cover
from this image" (none of these were in scope). Don't return a transaction's
whole `extra_payload` from the changelog; rotate stores storage details there.

**Why:** A caption change must be saved, appear in Record History, and show
on the detail page (Trello T87). "Marking Edits Add Images Only" already
says existing images change on the Marking page, where editor responsibility is
checked.

**Evidence:** migration `0021_image_caption_changed_action`, `test_image_caption_edit.py`, `CoverDetail.imageActions.test.tsx`,
`EntryRecordHistoryCard.caption.test.tsx`, `ImageCaptions.test.tsx`.


## Report Duplicate Markings, Never Merge Them

**Do:** Find candidate duplicate Markings with the read-only
`report_duplicate_markings` command and let a person decide. It scans
`Marking.objects` (recycle bin excluded), takes each Marking's state from
`primary_region_subquery` (a correlated subquery, never a join across
`post_office_regions`), and groups on a NEAR key: primary state, town key
(`town_match_key`: letters and digits only, uppercased), type, inscription
key (same normalisation, so ornaments such as `*` are ignored), shape, and
colour family (uppercased, hyphens to spaces, GRAY to GREY, words sorted).
Within a NEAR bucket, width and height must agree within 0.5 mm where both
are known; an unknown size never separates two rows. A group is EXACT when
every column except `code`, `catalog_txt`, and the audit columns is equal,
which is the pipeline's `merge_equal_v1_markings` rule on database rows;
otherwise it is NEAR, and each row names its identical twins. Dates are
shown per row with a group `dates_overlap` verdict and only filtered on
`--require-date-overlap`. T48's submission-time "similar Entries" warning
reuses this key rather than inventing a second one. The keys,
`primary_region_subquery` and `town_match_key` live in `common/matching.py`;
the report, the API and approval all import them from there.

**Don't:** Merge, archive, or recycle-bin anything from the report; the card
says matches do not authorize it. Don't group by `post_office_id` alone: the
catalog holds spelling variants of one town on different PostOffice rows
(issue #129). Don't group across primary states: Martinsburg VA and
Martinsburg WV are different towns (#94), and one Marking cross-listed under
two Regions is one Marking ("Account For Historical Regions In Search").
Don't resolve `--state` with a bare abbreviation lookup; county rows carry
the state's abbrev (#103), so use `Region.primary_for_state_term`.

**Why:** Two Markings that match on these attributes may still be two real
devices; only a person with the source can tell. The munger's own merge
rule needs the raw v1 source row, which the database does not hold, so only
its attribute half carries over (Trello T47).

**Evidence:**
`test_report_duplicate_markings.py`; `docs/devel/TOOLS.md`
"report_duplicate_markings".

## Warn About Similar Entries, Never Block

**Do:** While a Contributor fills in the Marking form, ask
`GET /api/v2/markings/similar/` 800 ms after the key fields settle and show
what comes back in an amber advisory panel (`SimilarEntriesPanel`,
`role="status"`) directly under the Colour field. The endpoint resolves the
typed town to the state's post offices by `town_match_key` (so the #129
spelling variants meet, exactly as approval does), reads only Markings on
those offices, keeps the ones whose primary region is that state, and labels
each as **match** (T47's full NEAR key with width/height within 0.5 mm and
the same manuscript flag when the form sent one) or **related** (same state,
town key, type and inscription key; other details differ). Match rows first,
ten at most, with the uncapped counts so the heading stays honest. Rows carry
no catalog code and no user identity, link to `/record/<id>` in a new tab so
unsaved input survives, and `?exclude=` drops the Marking being edited. An
incomplete or unrecognised form is an empty `200`, never a `4xx`: the panel is
advice, not validation. On the Cover form the same panel is fed client-side
from the parent Marking's sibling covers (`findSimilarCovers`): same type
where both are known (`UNK` is unknown, not different), compatible date on
every component both sides know, and nothing at all until a year is typed.

**Don't:** Disable Submit, require an acknowledgement, or record in the
submission that candidates were shown. Don't hide the `?copy=` source: only
the Entry being edited is excluded, and an unchanged copy is exactly what the
panel exists to flag. Don't reuse `GET /markings/` for this (its `town` is
`icontains`, `color` is `iexact`, sizes are exact, `state` pulls in
cross-listed WV and there is no inscription filter), and don't introduce
react-query into the forms: their tests render without a provider, and the
catalog-code suggestion effect already shows the effect-and-cancel pattern.
Don't flash a "checking..." box on every settled keystroke; the panel renders
only when it has rows and keeps them while a refresh is in flight.

**Why:** The panel offers candidate previews without claiming identity
(Trello T48). Advisory-only follows the repo's own precedent
(`alert.tsx` warning is "advisory, not an error"; image warnings say "you can
still submit"; T34 keeps acknowledge-and-continue). The office-first lookup
bounds the cost to one town (Richmond, the largest, is ~150 rows) on a public
endpoint with no throttle classes.

**Evidence:** `test_similar_markings_api.py`,
`SimilarEntriesPanel.test.tsx`, `Contribute.similar.test.tsx`,
`lib/similarEntries.test.ts`.

## Tooltips Define, Visible Text Instructs

**Do:** Give every textual field on the Marking and Cover submission forms a
`FieldHelp` tooltip (Trello S33) whose text is the glossary's definition of
the term (`docs/glossary.md`, served at `/help/glossary`), kept in
`labels/guidelines.ts` as one named export per field. Place it as a sibling
of the field's `Label` inside a `flex items-center gap-1` row, as on
Lettering, Impression and Is Irregular. For a checkbox
named by a wrapping `<label>`, put the help outside that label. Keep the
existing visible helper text where a field needs an instruction (Inscription,
Town, Date format, dimensions): persistent text for touch and screen-reader
users, never hover-only. Keep in-app wording in step with the glossary; it is
the project's defined terms.

**Don't:** Put a help button inside a wrapping `<label>` (it renames the
control to "... Help for ..." and toggles it on click), inside an image drop zone
(the click opens the file picker), or on the current-images strip, captions,
tracing or submitter-name controls. Don't repeat visible helper text in a
tooltip beside it. Don't change `FieldHelp`'s contract (it describes its own
button through `aria-describedby`; linking the input itself is a possible
later refinement). Don't let in-app help drift from the glossary: for
example, MD means "Month date only", and the type names are Townmark,
Ratemark and Auxmark.

**Why:** Field help uses the project's defined terms so the form and the
glossary never disagree (Trello S33). Hover-only text is unreachable on
touch screens. Every test that renders a form needs a `TooltipProvider`.

**Evidence:** `FieldHelpCoverage.test.tsx`, `guidelines.test.ts`,
`FieldHelp.test.tsx`.

## Offer A Draft Cover From A Marking Edit

**Do:** On a Marking edit, when an upload looks like a whole cover, offer
"Make this a Cover for this Marking" in the whole-cover warning. Taking it
posts a cover DRAFT through the ordinary submit path (`submission_kind=cover`,
`save_as_draft`, `parent_marking_id`, the file as `cover_image`, the
uncropped original when the contributor already cropped), removes the tile
from the edit once the server holds the draft, and names the draft in a
notice that links to the cover editor. On the record page, list the
signed-in viewer's own cover drafts for the Marking under Associated Covers
with a "Draft - not yet submitted" badge, outside the count; fetch them as
draft rows at the largest page the API allows. Keep the edit-mode warning
copy separate from the new-Marking copy, which points at the Cover section.

**Don't:** Create the Cover as pending from the edit form (final submit needs
a type, a date or unknown, and an image; the edit has only the image). Don't
copy the image so it stays on the Marking edit; it moves, or stays only when
the draft request failed. Don't show pending or returned cover submissions
on the record page (they live on the Dashboard until approval, like every
other submission), and never list a draft to anyone but its author: the
contributions list is owner-scoped and `?mode=editor` excludes drafts, which
`test_cover_draft_visibility.py` pins (an Editor assigned to the Collection or
an Administrator can still open a draft by id, as before; that retrieve rule
needs a model-level decision to change). Don't add a server filter by parent
marking, a model field, or an Editor path for this; linking existing
Entries stays Editor-only (T20). The offer measures uploads made in the
current session: an image already saved with an edit draft comes back as a
URL, is not re-measured, and gets no offer; the contributor removes it from
the resumed edit and uploads it on Submit New Cover instead.

**Why:** A draft made from an edit has no other natural home, and its
author must be able to find and finish it (Trello T92). This is the one
case where a draft appears on the record page.

**Evidence:**
`frontend/src/pages/Contribute.draftCover.test.tsx`,
`frontend/src/services/markings.coverDrafts.test.ts`,
`frontend/src/components/WrongImageKindWarning.test.tsx`,
`backend/common/tests/test_cover_draft_visibility.py`.

## Name The Product From One Place

**Do:** Select active society branding, labels, and assets from the active
site pack (`WOCO_SITE_DIR/site.json`, default `sites/apmc`), exposed by
`GET /api/v2/site/` and `window.__WOCO_SITE__`, consumed through
`useSiteInfo()` / `resolveSiteBrand()` on the frontend (with
`frontend/src/constants/brand.ts` as the APMC fallback) and through
`settings.SITE_NAME` and `settings.WOCO_SITE_CONFIG` on the backend, including
every email subject and body, the API schema title, the admin header, and the
allauth templates (the account adapter injects `site_name` into their context).
Keep APMC's seal as a PNG on a white background, regenerated into every icon
from the one source file, with the icon file names unchanged. Pass the site
name through `escape()` wherever an email body is built by hand.

**Don't:** Type "APMC", "BPMC", "WorldCovers", or a Society's name into a
page, template, subject line, or document by hand. Do not rename the
localStorage keys (`worldcovers_user`, `worldcovers.*`): that signs every user
out. Do not change the `worldcovers.org` mail addresses; they are real.

**Why:** Each hosted catalog presents its sponsoring Society's name and seal
on every screen while sharing one codebase. Keeping branding in one site pack
per catalog prevents leakage and makes updates localized. Internal identifiers
are not branding. See also "Select Society Branding And Help Through
WOCO_SITE_DIR Site Packs" below.

**Evidence:** [site_config.py](backend/woco/site_config.py),
[brand constants](frontend/src/constants/brand.ts),
[site service](frontend/src/services/site.ts),
[account adapter](backend/common/account_adapter.py),
[brand wording tests](backend/common/tests/test_brand_wording.py),
[site config tests](backend/common/tests/test_site_config.py),
[header test](frontend/src/components/Navigation.brand.test.tsx), and
[BPMC branding test](frontend/src/components/SiteBranding.bpmc.test.tsx).

## End Every SPA API URL In A Slash

**Do:** Call every `/api/v2/` route from the SPA with a trailing slash,
including the allauth account routes (`/auth/login/`, `/auth/signup/`,
`/auth/email/verify/`, `/auth/session/`). Register a slashless route in
both forms (`path(route + suffix, ...)` over `("", "/")`) and list both
forms in `common.auth_diagnostics.OPERATIONS`, which is what gives the
account responses `Cache-Control: no-store` and an `X-Request-ID`.

**Don't:** Add an SPA call to a slashless URL, or rely on the server's
nginx config to route one. Do not drop the slashless account routes while
an older bundle may still be cached.

**Why:** A host's nginx can answer a slashless request with its own 301 to
the slashed URL. A browser replays a redirected POST as a GET, so sign-in,
signup and email verification fail for everyone on that host. The repo
nginx template has no such rule, but a host's config can drift from it.

**Evidence:** [account routes](backend/common/api/account.py),
[diagnostics map](backend/common/auth_diagnostics.py),
[route test](backend/common/tests/test_auth_reliability.py),
[SPA call](frontend/src/services/account.ts).

## Build Every Account Email Link From settings.FRONTEND_BASE_URL

**Do:** Build links in account emails (confirm, reset, activation) from
`settings.FRONTEND_BASE_URL`, which `woco.site_role.absolute_frontend_url`
normalizes once at start-up: a scheme is added when the `.env` value has
none, and the trailing slash is removed.

**Don't:** Re-normalize the value at a call site, or build an email link
from a raw `.env` value.

**Why:** A host's `.env` can set `FRONTEND_BASE_URL=hellowoco.app` with no
scheme. allauth then treats the confirm link as relative and resolves it
against the signup API path:
`https://hellowoco.app/api/v2/auth/signup/hellowoco.app/verify-email?key=...`,
a 404 for every new account.

**Evidence:** [normalizer](backend/woco/site_role.py),
[settings](backend/woco/settings.py),
[tests](backend/common/tests/test_site_and_pending_requests.py).

## Return To The Row You Left

**Do:** Keep the catalog cursor (the exact list query the catalog ran and
the row that was opened) in sessionStorage beside the view mirror
(`frontend/src/lib/catalogCursor.ts`). Scroll the opened row
back into view when the same view renders again. Derive Previous/Next on
a Marking page by replaying that stored query, so the sequence is the
list's own sort (the backend ordering always ends in `id`). Skip the
route-level scroll-to-top on a history pop. Stepping moves the cursor
with the viewer, so after a chain of steps Back returns to the last row
stepped to, not to an earlier record reached through the browser's own
history; a record opened from the Dashboard gets no catalog neighbours.

**Don't:** Use `navigate(-1)` or router location state for the return
path (a deep link leaves the site; state is lost on reload). Store a
pixel scroll offset (it breaks when the page size or viewport changes).
Parse the catalog URL a second time to rebuild the list query; the
catalog hands over the options object it used.

**Why:** Without the cursor, Back from a Marking drops an Editor at the top
of a long list, and there is no way to step to the next Marking. The
return path is a sessionStorage
mirror, not router state, because detail pages are reloaded and reached
several navigations deep, and router state survives neither. The cursor
extends that one mechanism (Trello T95).

**Evidence:** [cursor](frontend/src/lib/catalogCursor.ts),
[scroll reset](frontend/src/components/ScrollToTop.tsx),
[neighbours](frontend/src/hooks/useCatalogNeighbours.ts),
[catalog restore test](frontend/src/pages/Search.returnRow.test.tsx).

## Cite The Catalog A Listing Came From

**Do:** Give an imported Marking a Citation to the Reference Work its
listing came from. A legacy (v1) Marking that has original catalog text
cites `ASCC6`. A Florida Marking that has a catalog Type label cites
`FPHC2`. Keep the Citations a Marking already has when adding one.

**Don't:** Add `ASCC6` because a Marking has catalog text that the importer
generated from split fields; that text does not show the listing came from
the ASCC. Don't treat a Marking with no Citation as a defect: completely
new work may be uncited. Don't invent a page number or other locator.
Don't generalize from Marking 21789 (North Mountain), which was revised
from the VPHC and cites `VPHC1` only by a one-time decision; ask before
replacing a Citation on any other Marking.

**Why:** A listing taken from a catalog is accepted as genuine on that
catalog's authority. A wrong Citation claims a source that did not say it.

**Evidence:** [Citation and ReferenceWork models](backend/common/models.py).

**Open work:** [Issue 24 / T19](ISSUE.md#data-corrections) tracks acceptance
of the production Citation pass.

## Ask For A State's Notation Before Loading It

**Do:** Before running a new state through the catalog pipeline, notify
Ian Gibson-Smith so he can supply that state's notation and quirks. Record
source preparation, the staging and production revisions, review, and
acceptance on Trello card T13 as the state moves.

**Don't:** Treat a finished batch as permission for another import or for
new Editor invitations. Don't treat a suggested Editor as an appointment
or a permission assignment. Don't assume staging and production hold the
same records.

**Why:** Each state's catalog section uses its own notation. Loading
without it produces parsing errors that Editors then have to find by hand.

**Evidence:** MD/MI review Batch #31.

**Open work:** [State rollout](ISSUE.md#state-rollout).

## Color Display Values Are Screen Choices, Not Measurements

**Do:** Show a Color's name in its stored hex value in Catalog Search and
on Marking detail, on a contrasting background, with plain text as the
fallback when no value is stored. Set values with
`./woco set_color_display_hex --actor <user id>`; add `--dry-run` to
preview. Run from the repo root; expected exit code 0.

**Don't:** Describe a display value as a measured ink color or a Pantone
match. Don't change a Color's name, Pantone code, or Entry links when
setting a display value.

**Why:** The values were chosen by eye for the screen. Catalog readers
would otherwise take them as evidence about the ink.

**Evidence:** [command](backend/common/management/commands/set_color_display_hex.py).

**Open work:** [T82](ISSUE.md#f2-collection-discovery) hosted visual check.
Measured comparison is the separate deferred wish T53.

## Hide Shape And Dimensions For Manuscript Markings

**Do:** Omit Shape and Dimensions for a Manuscript Marking in catalog
search results and on Marking detail. When the Manuscripts: Only filter is
on, hide the Shape and Dimensions filters and clear their values,
including values that arrive in a saved search URL.

**Don't:** Show an empty Shape or Dimensions field for a Manuscript
Marking, or let a stale Shape filter empty a Manuscripts: Only search.

**Why:** A Manuscript Marking has no Shape (see the glossary). A hidden
filter that still applies returns no results and looks like missing data.

**Evidence:** [display tests](frontend/src/components/CatalogRecordFields.test.tsx)
and [search tests](frontend/src/pages/Search.manuscripts.test.tsx).

**Open work:** [Hosted check](ISSUE.md#f2-collection-discovery); no card.

## Select Society Branding And Help Through WOCO_SITE_DIR Site Packs

**Do:** Keep one shared WorldCovers core codebase and select society
branding, default catalog code prefix, public Help Markdown, and favicons/assets
via `WOCO_SITE_DIR` (default `sites/apmc`). Validate `site.json` fail-closed at
Django startup, serve public branding through `GET /api/v2/site/` and the SPA
bootstrap payload, hide Donate and Support UI whenever `donate_url` is null,
and show a closed-signup notice on `/auth` when a staging site has an empty
`WOCO_PRODUCTION_URL`.

**Don't:** Fork the repository or maintain a long-lived society branch for
branding changes, fall back to `https://hellowoco.app` when `production_url` is
empty or invalid, or let a non-APMC site fall back to APMC favicons, Help docs,
or PayPal links.

**Why:** One shared codebase prevents bug-fix and security drift across
catalogs while keeping each society's identity, assets, and staging signup
behavior isolated.

**Evidence:** [site_config.py](backend/woco/site_config.py),
[views.py](backend/woco/views.py),
[site.ts](frontend/src/services/site.ts),
[test_site_config.py](backend/common/tests/test_site_config.py), and
[SiteBranding.bpmc.test.tsx](frontend/src/components/SiteBranding.bpmc.test.tsx).

**Open work:** [T125](ISSUE.md#f12-engineering) hosted verification;
[T126](ISSUE.md#f2-collection-discovery) hosted verification.

## Theme Each Site Through CSS Tokens Keyed On data-site

**Do:** Keep APMC colors and fonts as the default tokens on `:root` in
[index.css](frontend/src/index.css) and override them for another site under
`:root[data-site="<site_code>"]`. Set the attribute only through
[siteTheme.ts](frontend/src/lib/siteTheme.ts) from the site's `site_code`.
Color the header and footer with the `nav-*` and `footer-*` tokens, whose
defaults reproduce the APMC look. Model BPMC on the RPSL website: RPSL blue
`#215387` bar (with a 4px gold bottom divider bar via `--nav-border` /
`--nav-border-width`) and page titles, cool neutral grays, square corners,
Palatino headings, Lato body text, and a near-black footer.

**Don't:** Branch on `siteCode` in components to pick colors, hardcode a
site's colors or fonts in component classes, or point Tailwind theme keys at
literal font names (they would ignore the per-site override).

**Why:** Each sponsor society expects its catalog to look like its own site.
Token overrides keep one component tree for every site and leave APMC
unchanged.

**Evidence:** [index.css](frontend/src/index.css) (BPMC block lists each
sampled RPSL color), [Navigation.tsx](frontend/src/components/Navigation.tsx),
[Footer.tsx](frontend/src/components/Footer.tsx), and
[siteTheme.test.ts](frontend/src/lib/siteTheme.test.ts).

## Drive Primary Region Tiers And VA/WV Split From Site Config

**Do:** Read `primary_region_tiers`, `subregion_tiers`, `region_label`,
`editor_label`, `rate_unit`, and `enable_va_wv_split` from the active site pack
(`WOCO_SITE_CONFIG` on the backend; `GET /api/v2/site/` and
`window.__WOCO_SITE__` on the frontend). Resolve primary Regions, subregion
inheritance (`Region.including_counties`), `PostOffice.region`, catalog code
prefixes, Editor permissions, Region selectors, secondary County fields, and
Ratemark rate display/form labels through those configured fields. Gate the
Virginia/West Virginia pre-statehood cross-listing rule on `enable_va_wv_split`.

**Don't:** Hardcode `("COUNTY", "CITY")` as subregions or
`("STATE", "TERRITORY", "DISTRICT")` as primary tiers in live query or UI paths,
walk a primary `COUNTY` Region up to its parent `COUNTRY` when `COUNTY` is not
in `subregion_tiers`, or render a duplicate secondary County selector when
`COUNTY` is already the primary Region tier.

**Why:** APMC organizes Collections by State/Territory with optional County
subregions, while BPMC organizes Collections directly by County. Reading tiers
and labels from site config keeps both catalogs on one codebase without
breaking APMC's State-and-County behavior.

**Evidence:** [models.py](backend/common/models.py),
[filters.py](backend/common/filters.py),
[regions.ts](frontend/src/services/regions.ts),
[test_region_tier_config.py](backend/common/tests/test_region_tier_config.py),
and [RegionTiers.bpmc.test.tsx](frontend/src/pages/RegionTiers.bpmc.test.tsx).

**Open work:** [T126](ISSUE.md#f2-collection-discovery) hosted verification;
[T128](ISSUE.md#f11-catalog-data-pipeline) to confirm BPMC's final non-county
tiers against a real British county catalog sample.
