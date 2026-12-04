# WorldCovers | Model

## Summary

This document defines the tables that hold catalog data. It is pure
specification: it says what the tables mean, not what is built.

Read the [ER diagram](#er-diagram) first, then the table you need.

### The Five Ideas To Hold

1. **`markings` is the center.** A row is one catalog entry: a Townmark,
   Ratemark, or Auxmark. One `type` field tells them apart. The row holds
   the catalog text and the inscription on the device.
2. **A Marking belongs to one Post Office.** `post_offices` is a fixed
   place. Its jurisdiction can change over time, so `post_office_regions`
   links it to rows in `regions`, each link with dates.
3. **A Cover is an observation of Markings.** `covers` link to `markings`
   through `cover_markings`. That link row also records where the Marking
   sits on the Cover and its review state.
4. **A Marking's Region context is derived, not stored.** Take the Post
   Office's Region links and keep the ones whose dates overlap the
   Marking's `dates_seen`. `dates_seen` rows can hang on the Marking itself
   or on its Covers; both count.
5. **A Collection is review responsibility for one Region.** Each row in
   `collections` wraps exactly one Region. A Submission for that Region is
   routed to that Collection's Editors.

### Table Groups

| Group | Tables |
|---|---|
| Entries | `markings`, `covers`, `cover_markings` |
| Evidence on an Entry | `dates_seen`, `images`, `citations`, `cover_valuations` |
| Classification | `shapes`, `letterings`, `colors` |
| Place | `post_offices`, `regions`, `post_office_regions` |
| People at a Post Office | `postmasters`, `postmaster_tenures` |
| Sources | `reference_works` |
| Review responsibility | `collections` |

That is seventeen tables. Two of them are junction tables for many-to-many
links: `cover_markings` (Covers to Markings) and `post_office_regions`
(Post Offices to Regions).

### Limits Of This Document

- `shapes` and `letterings` are provisional vocabularies. They keep the
  source catalogs' usage, including known inconsistencies. Do not treat
  them as complete or non-overlapping.
- A Postmaster's service span shown in the UI is inferred from appointment
  events for display. It is not stored as a sourced date.
- Workflow tables are not described here: Submissions, Submission
  transactions, version snapshots, recycle-bin rows, FAQ entries, and role
  assignments. Their only definition is `backend/common/models.py`.

## Domain Tables

`postmasters` and `postmaster_tenures` below name the domain concepts. Their
Django models are `Postmaster` and `PostmasterTenure`; their SQL table names
are `postmaster` and `postmaster_tenure`.

### citations

Links a reference work to a cover or marking.

*Fields:*

* catalog_number - Catalog entry number within the reference work (e.g., `AB35`, `RU 1`); blank for page-only references.  
* citation_detail - Specific location within the reference work (e.g., page number, section, url); blank when only a catalog number is recorded.  
* reference_work_id - Related reference work.  
* subject_id - Identifier of the cited resource.  
* subject_type - Type of the cited resource.

*Invariants:*

* reference_work_id references exactly one row in reference_works.  
* subject_type is one of COVER, or MARKING.  
* subject_id references exactly one resource of the type specified by subject_type.

*Relationships:*

* References exactly one reference work.  
* Targets exactly one cover or marking.

### collections

An institutional curatorial unit associated with exactly one region. Contributions submitted within a collection's region are routed to that collection for editorial review. A collection is the unit of curatorial scope: it carries the human-facing identity (display name, description, active state) under which a region's holdings are presented and reviewed, independent of who is currently assigned to work it.

The ASCC importer creates Collections only for State, Territory, and District
Regions. Under APMC (`COUNTY` in `subregion_tiers`), County jurisdiction
remains on PostOfficeRegion and a County-only Post Office uses its parent
primary Region for responsibility. Under a site pack where `COUNTY` is in
`primary_region_tiers` (such as BPMC), a County Region owns its own
Collection directly. This is site-config, importer, and permission behavior,
not a Collection database constraint.

*Fields:*

* description - Curatorial description of the collection.  
* is_active - Whether the collection is currently accepting submissions and editorial work.  
* name - Display name for the collection (e.g., "Virginia").  
* region_id - Related region; one collection per region.

*Invariants:*

* name is non-empty.  
* region_id references exactly one row in regions.  
* region_id is unique across all collections (one-to-one with regions). v2 realizes the vision-doc multi-catalog goal via this region axis only: historical eras are expressed through the time-bounded regions hierarchy, and specialty-axis catalogs are out of v2 scope.  
* is_active defaults to true.

*Relationships:*

* References exactly one region (one-to-one).

### colors

Value table of ink or cover material colors.

*Fields:*

* hex_val (nullable) - Hexadecimal color code for display rendering.  
* name - Display name of the color.  
* pantone_code (nullable) - Pantone reference code for precise color matching.

*Seed values:*

* BLACK  
* BLUE  
* RED  
* GREEN  
* BROWN  
* ORANGE  
* PURPLE  
* MAGENTA  
* VIOLET

*Invariants:*

* name is unique across all rows in colors.  
* hex_val defaults to "#FFFFFF".  
* The canonical color rows are supplied by the import pipeline, so a bare database has none. Imported bundles commonly include BLACK, but `markings.color_id` is nullable and has no model-level default.

*Relationships:*

* Referenced by zero or more rows in markings and covers.

### covers

A physical postal cover bearing one or more recorded markings. A cover is conceptually an observation of the markings it bears; each cover records a single-instance date and physical context for the markings it carries.

*Fields:*

* code - An editor-assigned reference identifier.  
* color_id - Ink or material color of the cover itself.  
* description - Freetext notes about the cover, shown on the public cover detail page.
* display_submitter_name - Whether the submitter opted in to show their name on the public cover detail page.
* type (nullable) - Physical form of the postal cover.  
* has_adhesive - Whether the cover bears an adhesive postage stamp alongside stampless markings.  
* height (nullable) - Vertical dimension of the cover.  
* is_institutional - Whether the cover is institutionally owned (museum, society, etc.).  
* width (nullable) - Horizontal dimension of the cover.

*Invariants:*

* color_id references zero or one row in colors; it is nullable with no default.  
* code, if blank on save, is auto-assigned as `C-<pk>` and made unique by suffixing when needed.
* display_submitter_name defaults to false.
* width and height are decimals in millimeters.  
* has_adhesive defaults to false.  
* is_institutional is nullable; a null value means the current data does not state institutional ownership.
* type, if set, stores one of: `FL` (Folded Letter), `FLF` (Folded Letter Front), `ENV` (Envelope), `ENVF` (Envelope Front), `FC` (Folded Cover, legacy), or `UNK` (Unknown).

*Relationships:*

* Associated with one or more markings (via cover_markings).  
* Has zero or more dates_seen entries.  
* Has zero or more cover_valuations entries.  
* References zero or one color.  
* Referenced by zero or more citations.

### cover_markings

Junction linking a cover to a marking, with positional context describing how the marking appears on that particular cover.

*Fields:*

* cover_id - Related cover.  
* is_backstamp - Whether this marking appears on the reverse of the cover.  
* marking_id - Related marking.  
* placement (nullable) - Positional qualifier for the marking's location on the cover.
* contributor_comment (nullable) - Optional note from the contributor for reviewers.
* review_status - Review state for this cover-to-marking association.
* reviewer_id (nullable) - User who reviewed this association.
* review_notes - Editor feedback for this association.
* reviewed_at (nullable) - Review timestamp.

*Invariants:*

* cover_id references exactly one row in covers.  
* marking_id references exactly one row in markings.  
* The combination of cover_id and marking_id is unique.  
* is_backstamp defaults to false.  
* placement vocabulary is editorial and not yet enumerated; values should be drawn from an agreed controlled list once established.
* review_status is one of pending, approved, rejected, or needs_revision; it defaults to approved.
* reviewer_id and reviewed_at are nullable.

*Relationships:*

* References exactly one cover.  
* References exactly one marking.

### cover_valuations

An estimated collector market value for a cover, as published in a reference source.

*Fields:*

* amt (nullable) - Estimated collector market value.  
* appraisal_date (nullable) - Date of the valuation source.
* cover_id - Related cover.

*Invariants:*

* cover_id references exactly one row in covers.  
* amt, if set, represents a decimal USD amount; a null amt indicates an unpriced catalog entry.
* appraisal_date, if set, is the date (or nominal date) of the valuation source.
* The combination of cover_id and appraisal_date is unique.

*Relationships:*

* Belongs to exactly one cover.

### dates_seen

A single date point observed for either a cover or a marking. When attached to a cover, the date is anchored to a specific physical artifact. When attached directly to a marking, the date records a use of the marking that is not tied to a cover row -- for example, a catalog-attested date for a marking whose cover has not been recorded, or a documentary date drawn from a reference work.

*Fields:*

* date - Calendar date of the observed use.  
* granularity - Granularity of the recorded date.  
* subject_id - Identifier of the dated resource.  
* subject_type - Type of the dated resource.

*Invariants:*

* subject_type is one of COVER, or MARKING.  
* subject_id references exactly one resource of the type specified by subject_type.  
* granularity is one of DAY, MONTH, or YEAR.  
* If granularity is MONTH, the day component of date is synthetic (set to 01).  
* If granularity is YEAR, the month and day components of date are synthetic (set to 01).
* The combination of subject_type, subject_id, date, and granularity is unique.

*Relationships:*

* Targets exactly one cover or marking.

### images

Polymorphic image metadata for a file attached to either a cover or a marking.

*Fields:*

* display_order - Subject-local display position for gallery ordering.
* file_checksum - SHA-256 checksum of the stored file.
* file_size_bytes - Stored file size in bytes.
* image_description - Caption: contributor text from the upload forms (blank when none; never null). v1 imports store their view label here (Front, Back, Details).
* image_height - Pixel height.
* image_view - View type appropriate to the subject.
* image_width - Pixel width.
* is_tracing - Whether the image is a tracing or diagram rather than a photograph.
* mime_type - Stored file MIME type.
* original_filename - Original uploaded or source filename.
* storage_filename - Path below the media root.
* subject_id - Identifier of the imaged resource.
* subject_type - Type of the imaged resource.

*Invariants:*

* subject_type is one of COVER, or MARKING.
* subject_id references exactly one resource of the type specified by subject_type.
* image_view is one of FULL or DETAIL when subject_type is MARKING.
* image_view is one of FRONT, BACK, INTERIOR, or DETAIL when subject_type is COVER.
* storage_filename alone is not unique; the same file may be reused across different subjects.
* The combination of storage_filename, subject_type, and subject_id is unique.

*Relationships:*

* Targets exactly one cover or marking.

### letterings

Editorial value table for textual styling assigned to a postal marking. This vocabulary is intentionally provisional: current seed values preserve catalog usage and may mix type family, weight, stroke treatment, and stylistic descriptors.

*Fields:*

* code (nullable) - An editor-assigned reference identifier.  
* name - Display name of the typeface/style category.

*Seed values:*

* Italic  
* Serif  
* Sans-serif  
* Small  
* Large  
* Outline  
* Bold  
* Block  
* Gothic
* Thick
* Thin

*Invariants:*

* name is unique across all rows in letterings.  
* lettering values are editorial assignment categories and are not guaranteed to be mutually exclusive in a strict typographic sense.

*Relationships:*

* Referenced by zero or more rows in markings.

### markings

A postal marking -- town marking, rate marking, or auxiliary marking -- as observed on one or more covers. A marking may be a handstamped device or a manuscript inscription. All marking types share the same physical-device vocabulary (shape, lettering, impression, dimensions, color); the type discriminator captures functional role.

*Fields:*

* catalog_txt - Authoritative catalog entry text for this listing.  
* code - An editor-assigned reference identifier.  
* color_id (nullable) - Ink color of this marking.
* date_fmt (nullable) - Arrangement of date components inscribed on the device.  
* desc (nullable) - Freetext field for contributor to provide annotations.  
* height (nullable) - Vertical dimension of the marking impression.  
* impression (nullable) - Printing technique of the handstamp device.  
* inscription_txt - Text as physically inscribed on the marking.  
* is_irreg (nullable) - Whether the handstamp outline is non-uniform.  
* is_manuscript - Whether this is a handwritten marking rather than a handstamped device.  
* is_reviewed - Whether a state editor has personally vetted this record.
* lettering_id (nullable) - Typeface style observed on the handstamp.  
* post_office_id - Post office that produced this marking.  
* rate_val (nullable) - Numeric postal rate amount, where applicable.  
* shape_id (nullable) - Base geometric outline of the handstamp device.  
* type - Functional classification of this marking.  
* width (nullable) - Horizontal dimension of the marking impression.

*Invariants:*

* type is one of TOWNMARK, RATEMARK, or AUXMARK.  
* If is_manuscript is true, lettering_id must be null.  
* If is_manuscript is true, shape_id must be null.  
* If is_manuscript is false, shape_id may reference one row in shapes.
* lettering_id, if set, references exactly one row in letterings.  
* color_id references zero or one row in colors; it is nullable with no default.
* If is_manuscript is true, is_irreg must be null.  
* If is_manuscript is false, is_irreg is required.  
* is_reviewed defaults to false.
* width and height are decimals in millimeters.  
* date_fmt, if set, is one of: MD, MDD, YD, YMD, YMDD.  
* rate_val, if set, is a non-negative decimal representing the rate amount;  
* rate_val may be populated for any type but is most commonly associated with RATEMARK and with integrated-rate TOWNMARK devices.  
* catalog_txt is the authoritative ASCC catalog entry text for this listing.  
* inscription_txt is the text as it appears on the physical marking.  
* post_office_id references exactly one row in post_offices.  
* impression, if set, is one of: Normal, Stencil, Negative.  
* A marking may exist without any cover_markings rows; imported v1 bundles can omit cover rows, and users can add cover observations later.
* A marking's earliest and latest use dates are derived by aggregating two sources: dates_seen rows attached directly to the marking, and dates_seen rows attached to covers associated with the marking (via cover_markings). The marking row itself does not store its date range. A marking with no directly attached dates_seen and no associated covers therefore has no derivable date range.  
* A marking's region context is derived by joining its post office to post_office_regions and intersecting each linked region's date window with the marking's aggregated dates_seen (both direct and cover-mediated, as defined above). A marking may resolve to multiple regions when its observed dates span a region transition (e.g., a marking observed before and after a territory becomes a state). A marking with no derivable date range has no derivable region context.

*Relationships:*

* Associated with zero or more covers (via cover_markings).  
* Has zero or more dates_seen entries.  
* References zero or one shape.  
* References zero or one lettering.  
* References zero or one color.  
* Referenced by zero or more citations.  
* Belongs to exactly one post office.

### post_offices

A postal facility identified as a fixed geographic place. Its political jurisdiction over time is recorded as a set of associations to regions in post_office_regions; the post office row itself does not name a single region.

*Fields:*

* code - Editor-assigned reference identifier. Munger-generated values use `{catalog_region_code}-{serial}`, e.g. `USA-MA1-3`.
* name - Normalized town name used for filtering and grouping.

*Invariants:*

* code, if set, is unique across all rows in post_offices.
* name is the normalized town name (e.g., Abingdon, Richmond).  
* name is not constrained to be unique. Same-name post offices that fall within a single editor's scope (e.g., two "Princeton"s within Mercer County, NJ) are distinguished by editorial naming convention (e.g., "Princeton City", "Princeton Township") rather than by a database constraint.

*Relationships:*

* Associated with one or more regions (via post_office_regions).  
* Referenced by zero or more rows in markings.
* Has zero or more appointment or office events in postmaster_tenures.

### post_office_regions

Junction linking a post office to a region under whose jurisdiction it operated. The active window of each association is inherited from the region's established_date and defunct_date; the junction itself carries no temporal columns.

*Fields:*

* post_office_id - Related post office.  
* region_id - Related region.

*Invariants:*

* post_office_id references exactly one row in post_offices.  
* region_id references exactly one row in regions.  
* The combination of post_office_id and region_id is unique.  
* Temporal bounds of an association are derived from regions.established_date / regions.defunct_date; no per-association dates are stored.  
* A post office's regions are not constrained to be non-overlapping in time, since two regions linked to the same post office may have intentionally overlapping windows during administrative succession.

*Relationships:*

* References exactly one post office.  
* References exactly one region.

### postmasters

A person named in a post office appointment record. The person and their
appointment events are separate so one person can serve at more than one
office or return to the same office.

*Fields:*

* name - Name as printed in the source.
* sort_name - Surname-first form used for ordering and matching.

*Invariants:*

* Neither name nor sort_name has a database uniqueness constraint. Matching
  names alone does not establish that two records refer to the same person.

*Relationships:*

* Referenced by zero or more postmaster_tenures events.

### postmaster_tenures

An appointment or office event, not a complete term of service.

*Fields:*

* tenure_id - Event identifier.
* post_office_id - Office to which the event applies.
* postmaster_id (nullable) - Person named in the event. An office closure or
  other office-level event can have no person.
* event - One of appointment, discontinued, reappointment, or unknown.
* date_appointed (nullable) - Event date; null when no usable date is recorded.
* date_appointed_granularity (nullable) - DAY, MONTH, or YEAR precision from
  the source. Interpret the date together with this field.
* source_ref - Source cell locator, such as `T3:r15904`; empty on manually
  entered rows.
* origin - IMPORT for a row decoded from a source workbook by
  `import_vphc_reference`, MANUAL for a row an Editor entered in the
  application.
* source_note - Citation in words for a manually entered event; empty on
  imported rows.
* rules_version (nullable) - Version of the extraction rules used for the row.

*Invariants:*

* Each event references exactly one post office and zero or one postmaster.
* origin is IMPORT for workbook rows and MANUAL for Editor-entered rows.
  source_ref is empty on MANUAL rows; source_note is empty on IMPORT rows
  unless an Editor later corrected the row. Editing an IMPORT row keeps its
  origin; the change is recorded as a Submission Transaction.
* No service end date is stored. A displayed end is an inference from a later
  event at the same office, not a date stated by the source.
* For display, a later appointment, office closure, or named event ends the
  preceding term. A reappointment without a named person does not end it.
* Displayed terms use years. Named events with no usable date remain visible
  without a guessed place in the sequence. An open end means there is no later
  terminating record; it does not assert that the person still holds office.
* Inferred ends stay in the display layer and are not added to API event data.

*Relationships:*

* References exactly one post office.
* References zero or one postmaster.

### reference_works

A citable publication or source.

*Fields:*

* code (nullable) - An editor-assigned reference identifier.  
* authorship - Author(s) or editor(s) of the publication.  
* isbn (nullable) - International Standard Book Number.  
* publication_year - Year of publication.  
* edition (nullable) - Released version of publication.  
* volume (nullable) - Identifier for a multi-volume series.  
* publisher - Publishing entity.  
* title - Name of the publication.  
* url (nullable) - Web address of the publication or digital resource.

*Invariants:*

* None beyond field presence.

*Relationships:*

* Referenced by zero or more citations.

### regions

A named geographic or administrative area used to organize post offices within a historical hierarchy.

*Fields:*

* established_date - First date on which this region definition is considered in force.  
* defunct_date (nullable) - Last date on which this region definition is considered in force.  
* code - Editor-assigned reference identifier.
* name - Canonical region name for the applicable historical period.  
* abbrev - Canonical two or three character abbreviation.  
* parent_region_id (nullable) - Immediate containing region in the hierarchy.  
* region_tier - Administrative level of this region.

*Invariants:*

* region_tier is one of COUNTRY, TERRITORY, STATE, PROVINCE, COUNTY, CITY, DISTRICT, or OTHER.  
* parent_region_id, if set, references exactly one row in regions.  
* A region cannot parent itself.  
* If both established_date and defunct_date are set, established_date must be less than or equal to defunct_date.  
* code, if set, is unique across all rows in regions.
* A region with a non-null defunct_date is considered inactive. A null defunct_date indicates the region is still considered active within the modeled historical hierarchy.  
* Region identity is historical rather than purely modern; records with the same name may exist for different periods or different parents.

*Relationships:*

* May belong to zero or one parent region.  
* May contain zero or more child regions.  
* Associated with zero or more post offices (via post_office_regions).  
* Referenced by zero or one collection (one-to-one).

### shapes

Editorial value table for the primary form assigned to a postal marking. This vocabulary is intentionally provisional: while many values describe base geometry, some records reflect catalog terminology that may combine geometry, motif, framing treatment, or construction style. Compound ASCC codes (e.g., DC, DLC, DLDC, DO, DLO, DLDO, NOR) are carried verbatim as rows in shapes rather than decomposed into separate shape-and-framing axes.

*Fields:*

* code (nullable) - An editor-assigned reference identifier.  
* name - Display name of the assigned form category.

*Invariants:*

* name is unique across all rows in shapes.  
* shape values are editorial assignment categories and are not guaranteed to be mutually exclusive in a strict taxonomic sense.

*Relationships:*

* Referenced by zero or more rows in markings.

## ER Diagram

```mermaid

erDiagram

citations {  
int id PK  
int reference_work_id FK  
string subject_type  
int subject_id  
string citation_detail  
}

collections {  
int id PK  
string name  
string description  
int region_id FK  
boolean is_active  
}

colors {  
int id PK  
string name  
string hex_val  
string pantone_code  
}

covers {  
int id PK  
string code
int color_id FK  
decimal width  
decimal height  
boolean has_adhesive  
string type
boolean is_institutional  
boolean display_submitter_name
string description
}

cover_markings {  
int id PK  
int cover_id FK  
int marking_id FK  
boolean is_backstamp  
string placement  
string contributor_comment
string review_status
int reviewer_id FK
string review_notes
datetime reviewed_at
}

cover_valuations {  
int id PK  
int cover_id FK  
decimal amt  
date appraisal_date  
}

dates_seen {  
int id PK  
int subject_id  
string subject_type  
date date  
string granularity  
}

images {
int id PK
int subject_id
string subject_type
string original_filename
string storage_filename
string file_checksum
string mime_type
int image_width
int image_height
int file_size_bytes
string image_view
string image_description
boolean is_tracing
int display_order
}

letterings {  
int id PK  
string code
string name  
}

markings {  
int id PK  
string code  
string type  
boolean is_manuscript
string desc
int shape_id FK  
int lettering_id FK  
int color_id FK  
boolean is_irreg  
boolean is_reviewed
decimal width  
decimal height  
string date_fmt  
string catalog_txt  
string inscription_txt  
int post_office_id FK  
string impression  
decimal rate_val  
}

post_offices {  
int id PK  
string code
string name  
}

post_office_regions {  
int id PK  
int post_office_id FK  
int region_id FK  
}

postmasters {
int id PK
string name
string sort_name
}

postmaster_tenures {
int tenure_id PK
int post_office_id FK
int postmaster_id FK
string event
date date_appointed
string date_appointed_granularity
string source_ref
int rules_version
}

reference_works {  
int id PK  
string code  
string title  
string authorship  
string edition  
string volume  
string publisher  
int publication_year  
string isbn  
string url  
}

regions {  
int id PK  
string code
string name  
string abbrev  
string region_tier  
int parent_region_id FK  
date established_date  
date defunct_date  
}

shapes {  
int id PK  
string code  
string name  
}

covers ||--|{ cover_markings : "has"  
markings ||--|{ cover_markings : "observed on"  
covers ||--o{ cover_valuations : "valued"  
covers ||--o{ dates_seen : "dated"  
markings ||--o{ dates_seen : "dated"  
covers ||--o{ images : "imaged"
markings ||--o{ images : "imaged"
shapes o|--o{ markings : "classifies"  
letterings o|--o{ markings : "classifies"  
colors o|--o{ markings : "colors"  
colors o|--o{ covers : "colors"  
reference_works ||--o{ citations : "cited in"  
covers o|--o{ citations : "referenced by"  
markings o|--o{ citations : "referenced by"  
regions o|--o{ regions : "contains"  
post_offices ||--|{ post_office_regions : "associated"  
regions ||--|{ post_office_regions : "associated"  
post_offices ||--o{ markings : "operates"  
post_offices ||--o{ postmaster_tenures : "records events"
postmasters o|--o{ postmaster_tenures : "named in"
regions ||--o| collections : "curated as"

```
