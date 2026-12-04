# Plan: BCCPH2 Importer (`./woco bccph`) And BPMC Rollout In WorldCovers

Target repository: `CoverCensus/worldcovers` (plus one pre-requisite 1-line fix in `CoverCensus/bodger`).
Input bundle: natural-key BCCPH2 CSV bundle + `media/bccph/<abbrev>/*.png` produced by `bodger/tools/bccph_wombler.py` (pilot bundle ready at `/Users/mpc/Developer/bodger/tools/wip/out/bccph_ru`).

---

## 0. Pre-Requisite Fix In `bodger` (Caught Against WorldCovers `models.py`)

- **`Marking.date_fmt` CHECK constraint:** `worldcovers/backend/common/models.py:93` allows only `('MD', 'MDD', 'YD', 'YMD', 'YMDD')` (`marking_date_fmt_valid`). `bodger/tools/bccph_rules.py` currently sets `date_fmt="MDDY"` on 10 dated Willcocks & Jay types (`11`, `16`, `17`, `18`, `32`, `33`, `34`, `46`, `83`, `88`), including Rutland `RU 20` (`Type 16`, `BPMC-RU-M0010`/`M0011`).
- **Fix before dry-run:**
  1. Change `"MDDY"` -> `"YMDD"` in `bodger/tools/bccph_rules.py`.
  2. Update `bodger/docs/devel/TOOLS.md` to show `./woco bccph import` instead of `import_ascc_bundle`.
  3. Rebuild `/Users/mpc/Developer/bodger/tools/wip/out/bccph_ru` and commit/push in `bodger`.

---

## 1. Add Reusable `ISLES` Region Tier And Update `sites/bpmc/site.json`

1. **`backend/common/models.py` (`Region.REGION_TIER_CHOICES`, line 797):**
   - Add `('ISLES', 'Isles')`. (`max_length=9` already fits `'ISLES'`.)
   - Run `./woco makemigrations common` to create the choices migration.
2. **`backend/woco/site_config.py` (`VALID_REGION_TIERS`, line 22):**
   - Add `"ISLES"` so startup validation accepts `ISLES` in any site pack.
3. **`sites/bpmc/site.json`:**
   - Set `primary_region_tiers` to `["COUNTY", "CITY", "ISLES", "OTHER"]`.
   - Removing `"COUNTRY"` matches `sites/apmc/site.json` (`["STATE", "TERRITORY", "DISTRICT"]`), so ISO 3166-1 alpha-3 `GBR` (`United Kingdom`, `COUNTRY`) serves as the parent country without auto-creating an empty `United Kingdom` Collection.
   - Update `rights_statement` (line 11) with provisional RPSL approval covering both catalog text and the 462 embedded tracings.

---

## 2. Generalize Shared Catalog Import Helpers For `BCCPH2`

Keep ASCC and FPHC2 behavior unchanged while allowing `BCCPH2` bundles (whose `ReferenceWork.code` is `BCCPH2`, `Marking.code` prefix is `BCCPH2-`, and `PostOffice.code` uses `<REGION_CODE>-<N>`):

1. **`backend/common/catalog_source_rows.py` (`source_items`, lines 16-74):**
   - Add optional `code_prefix: str | None = None` (default `edition + "-"`).
   - Validate non-`OFFICE` codes against `code_prefix` (`"BCCPH2-"` for `BCCPH2`; unchanged for `ASCC*` and `FPHC2`).
   - Require every `BCCPH2` Marking to carry at least one `BCCPH2` row in `citations.csv` (matching the existing `FPHC2` guard on lines 59 and 68).
2. **`backend/common/catalog_import.py` (`office_candidates` and `import_catalog`, lines 242-312):**
   - Accept and pass `code_prefix=None` to `source_items(...)`.
   - Add `run_manifest.json` and `quarantined.csv` to `protected` (line 288) so `--review-report` cannot overwrite bundle files.
   - Ensure active `Collection` rows are auto-created via `Collection.objects.get_or_create` for all primary `Region` rows in the bundle on `publish=True` as well as `--queue` (currently line 260 skips `Collection` creation when `publish=True`, which would leave freshly imported `Rutland` without a Collection wrapper on `uk.woco.dev`).

---

## 3. Add Dedicated `./woco bccph` Management Command

Create `backend/common/management/commands/bccph.py`, mirroring `backend/common/management/commands/fphc.py` and using existing `tools/bodger_tools.py`, `common.catalog_import`, `common.catalog_bundle`, and `common.collection_removal`.

Subcommands:

1. **`./woco bccph extract [--xlsx PATH] [--out DIR] [--section ABBREVS]`**
   - Runs `bodger/tools/bccph_extract.py` via `bodger_tools.installation()`.
2. **`./woco bccph womble [--cache DIR] [--out DIR] [--media-out DIR] [--section ABBREVS] [--overrides PATH] [--no-images] [--audit-ts TS]`**
   - Runs `bodger/tools/bccph_wombler.py` via `bodger_tools.installation()`.
3. **`./woco bccph import <bundle_dir> [options]`**
   - Options: `--dry-run`, `--main-catalog` (default) / `--queue` / `--direct` (mutually exclusive), `--actor INT` (default `1`), `--media-dir PATH` (default `<bundle_dir>/media`), `--review-report PATH`, `--refresh-pending` (requires `--queue`), `--allow-quarantined`, `--truncate` (requires `--direct`).
   - **`check_bccph_package(directory, manifest, media_dir, dry_run, allow_quarantined)`:**
     - Verifies `run_manifest.json` has `catalog == "BCCPH2"` and `reference_works.csv` contains `["BCCPH2"]`.
     - Fails closed if `manifest["quarantined_count"] > 0` unless `--allow-quarantined` is explicitly passed.
     - Verifies SHA-256 of all 11 required CSVs against `manifest["csv_sha256"]`.
     - Validates every `images.csv` `storage_filename` has strict 3-part path `bccph/<abbrev>/<original_filename>` (no `..`, matching `original_filename`), verifies SHA-256 against `<media_dir>/<storage_filename>`, and atomically stages PNGs into `settings.MEDIA_ROOT` (`0o644`, `NamedTemporaryFile` + `os.link`) when `not dry_run`.
   - **Execution modes:**
     - Default / `--main-catalog`: calls `import_catalog(..., edition="BCCPH2", code_prefix="BCCPH2-", publish=True)` so `CatalogSourceItem` receipts are recorded and records publish directly to the main catalog.
     - `--queue`: calls `import_catalog(..., edition="BCCPH2", code_prefix="BCCPH2-", publish=False)` to route Entries into the County Editor review queue.
     - `--direct`: delegates to `CatalogBundleCommand` for maintenance loads or local `--truncate` resets without touching `import_ascc_bundle`.
4. **`./woco bccph drop <region_code> [--dry-run]`**
   - Removes all imported contents for an exact `Region.code` (for example `GBR-RU1`) using `collection_scope` + `delete_contents` (same safe pattern as `drop_ascc_state.py`), supporting clean whole-section reloads in Phase D when overrides un-quarantine rows.

Also update `woco_cli.py` docstring and `worldcovers/docs/devel/TOOLS.md` to document `./woco bccph`.

---

## 4. Test Coverage In WorldCovers

Add `backend/common/tests/test_bccph_command.py` (with `override_settings` using `sites/bpmc`):

- `ISLES` tier accepted by `load_site_config` and `Region.configured_primary_tiers()`; `COUNTRY` excluded from `bpmc` primary tiers so `GBR` creates no Collection.
- `check_bccph_package`: rejects wrong catalog, CSV checksum mismatch, quarantined rows without `--allow-quarantined`, bad/traversal `storage_filename`, missing or mismatched PNG; leaves `MEDIA_ROOT` untouched on `--dry-run`; stages PNG on live import.
- `./woco bccph import --dry-run`: validates Rutland-shape bundle and rolls back all DB writes.
- `./woco bccph import` (`--main-catalog`): creates `GBR` (no Collection), `GBR-RU1` + active `Rutland` Collection, `PostOffice` serials (`GBR-RU1-1`, `GBR-RU1-2`), 22 `Marking`s (`BCCPH2-RU-M0001`..`M0022`) including manuscript (`is_manuscript=True`), `YMDD` date format, `AUXMARK`, `RATEMARK` pence, native `Shape` names with null `code`, all-caps `Color`s, `DateSeen` with `earliest_seen`/`latest_seen` populated, `BCCPH2` `Citation`s, `is_tracing=True` `Image`, and `CatalogSourceItem` receipts; re-running is idempotent (`skip`).
- `./woco bccph import --queue`: routes Entries into pending `Submission`s on the `Rutland` Collection.
- `./woco bccph drop GBR-RU1 --dry-run` and live drop: removes Rutland data cleanly while keeping `GBR` and shared lookups intact.
- `ISLES` regions (`GBR-IW1`, `GBR-IS1`, and top-level `CI` with blank `parent_region`) import and auto-create active Collections cleanly.

---

## 5. Local Verification And `uk.woco.dev` Pilot Rollout (Phase C)

1. Apply the `date_fmt` (`MDDY` -> `YMDD`) fix in `bodger` and rebuild `/Users/mpc/Developer/bodger/tools/wip/out/bccph_ru`.
2. In `worldcovers` under `WOCO_SITE_DIR=sites/bpmc` against local disposable MariaDB:
   ```sh
   ./woco migrate
   ./woco bccph import /Users/mpc/Developer/bodger/tools/wip/out/bccph_ru --dry-run
   ./woco bccph import /Users/mpc/Developer/bodger/tools/wip/out/bccph_ru
   ```
3. Verify locally in browser/API:
   - `Rutland` Collection exists and is active; no empty `United Kingdom` Collection.
   - Search facets show only catalog colors (`BLACK`, `RED`) and native shapes (`Circular`, `Double Arc`, `Straight Line`).
   - Record Detail renders `RU 22` (manuscript), `RU 40` (Auxmark), `RU 17` (Black/Red split + `Size: 32x?` note), `RU 20` (`Double Arc`, `YMDD`), and `RU 34` tracing at `/media/bccph/ru/rua.png`.
4. With Michael's approval, deploy WorldCovers changes to `uk.woco.dev`, run `./woco bccph import` for Rutland on `uk.woco.dev`, verify live pages, and post evidence on Trello `T128`.

---

## 6. Phase D Expansion (Remaining 25 Sections)

1. Build reviewed overrides (`tools/wip/in/bccph_overrides.csv`) for the 4 `CITY` sections (`BM`, `BS`, `LL`, `M`), womble via `./woco bccph womble --section BM,BS,LL,M`, and import via `./woco bccph import` to exercise `CITY` Collections and pence `RATEMARK` formatting (`1/2d`..`8d`).
2. Import `IW`/`IS`/`CI` to exercise `ISLES` Collections, then roll out the remaining English counties using `./woco bccph drop <REGION_CODE>` + `./woco bccph import` whenever overrides resolve quarantined rows.
