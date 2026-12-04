"""Tests for ./woco bccph, BCCPH2 catalog import, ISLES tier, and drop."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings
from PIL import Image as PILImage

from common.management.commands.bccph import check_bccph_package
from common.models import (
    CatalogSourceItem,
    Citation,
    Collection,
    Color,
    DateSeen,
    Image,
    Lettering,
    Marking,
    PostOffice,
    PostOfficeRegion,
    ReferenceWork,
    Region,
    Shape,
    Submission,
)
from woco.site_config import load_site_config

REPO_ROOT = Path(__file__).resolve().parents[3]
BPMC_SITE_CONFIG = load_site_config(REPO_ROOT / "sites" / "bpmc")
AUDIT_TS = "2026-12-01T00:00:00+00:00"
User = get_user_model()


def _png_bytes(width: int = 24, height: int = 12, color: tuple[int, int, int] = (0, 0, 0)) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", (width, height), color).save(buf, format="PNG")
    return buf.getvalue()


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def _audit(actor_id: int) -> dict[str, str]:
    uid = str(actor_id)
    return {
        "created_date": AUDIT_TS,
        "modified_date": AUDIT_TS,
        "created_by": uid,
        "modified_by": uid,
    }


def _build_bundle(
    root: Path,
    actor_id: int,
    *,
    regions: list[dict[str, str]],
    post_offices: list[dict[str, str]],
    post_office_regions: list[dict[str, str]],
    markings: list[dict[str, str]],
    dates_seen: list[dict[str, str]],
    citations: list[dict[str, str]],
    images: list[dict[str, str]] | None = None,
    media_blobs: dict[str, bytes] | None = None,
    colors: list[str] | None = None,
    shapes: list[str] | None = None,
    letterings: list[str] | None = None,
    catalog: str = "BCCPH2",
    ref_codes: list[str] | None = None,
    quarantined_count: int = 0,
) -> tuple[Path, dict]:
    """Write a complete BCCPH2-format bundle and return (bundle_dir, manifest)."""
    root.mkdir(parents=True, exist_ok=True)
    stamp = _audit(actor_id)

    color_names = colors if colors is not None else ["BLACK", "RED"]
    shape_names = shapes if shapes is not None else ["Circular", "Double Arc", "Straight Line"]
    lettering_names = letterings if letterings is not None else ["Serif"]
    ref_code_list = ref_codes if ref_codes is not None else [catalog]

    _write_csv(
        root / "colors.csv",
        ["name", "hex_val", "pantone_code", "created_date", "modified_date", "created_by", "modified_by"],
        [{"name": name, "hex_val": "", "pantone_code": "", **stamp} for name in color_names],
    )
    _write_csv(
        root / "letterings.csv",
        ["name", "created_date", "modified_date", "created_by", "modified_by"],
        [{"name": name, **stamp} for name in lettering_names],
    )
    _write_csv(
        root / "shapes.csv",
        ["name", "code", "created_date", "modified_date", "created_by", "modified_by"],
        [{"name": name, "code": "", **stamp} for name in shape_names],
    )
    _write_csv(
        root / "regions.csv",
        [
            "created_date", "modified_date", "created_by", "modified_by",
            "code", "name", "abbrev", "region_tier", "parent_region",
            "established_date", "defunct_date",
        ],
        [
            {
                **stamp,
                "established_date": "",
                "defunct_date": "",
                **row,
            }
            for row in regions
        ],
    )
    _write_csv(
        root / "reference_works.csv",
        [
            "created_date", "modified_date", "created_by", "modified_by",
            "code", "title", "authorship", "publisher", "publication_year",
            "edition", "volume", "isbn", "url",
        ],
        [
            {
                **stamp,
                "code": code,
                "title": "The British County Catalog of Postal History",
                "authorship": "Willcocks, R.M.; Jay, B.",
                "publisher": "R.M. Willcocks",
                "publication_year": "1996",
                "edition": "2",
                "volume": "Vols. 1 & 2",
                "isbn": "0 9502797 8 1",
                "url": "",
            }
            for code in ref_code_list
        ],
    )
    _write_csv(
        root / "post_offices.csv",
        ["name", "code", "created_date", "modified_date", "created_by", "modified_by"],
        [{**row, **stamp} for row in post_offices],
    )
    _write_csv(
        root / "post_office_regions.csv",
        ["post_office", "region", "created_date", "modified_date", "created_by", "modified_by"],
        [{**row, **stamp} for row in post_office_regions],
    )
    marking_headers = [
        "code", "type", "catalog_txt", "inscription_txt", "desc", "is_manuscript",
        "shape", "lettering", "color", "is_irreg", "width", "height", "date_fmt",
        "impression", "rate_val", "post_office",
        "created_date", "modified_date", "created_by", "modified_by",
    ]
    _write_csv(
        root / "markings.csv",
        marking_headers,
        [
            {
                "desc": "",
                "is_manuscript": "False",
                "shape": "",
                "lettering": "",
                "color": "",
                "is_irreg": "False",
                "width": "",
                "height": "",
                "date_fmt": "",
                "impression": "",
                "rate_val": "",
                **row,
                **stamp,
            }
            for row in markings
        ],
    )
    _write_csv(
        root / "dates_seen.csv",
        [
            "subject_type", "subject_id", "date", "granularity",
            "date_year", "date_month", "date_day",
            "created_date", "modified_date", "created_by", "modified_by",
        ],
        [
            {
                "subject_type": "MARKING",
                "granularity": "YEAR",
                "date_month": "",
                "date_day": "",
                **row,
                **stamp,
            }
            for row in dates_seen
        ],
    )
    _write_csv(
        root / "citations.csv",
        [
            "reference_work", "subject_type", "subject_id", "catalog_number", "citation_detail",
            "created_date", "modified_date", "created_by", "modified_by",
        ],
        [{"subject_type": "MARKING", "catalog_number": "", "citation_detail": "", **row, **stamp} for row in citations],
    )

    image_rows = images or []
    _write_csv(
        root / "images.csv",
        [
            "subject_type", "subject_id", "original_filename", "storage_filename",
            "file_checksum", "mime_type", "image_width", "image_height",
            "file_size_bytes", "image_view", "image_description", "is_tracing",
            "display_order", "uploaded_by",
            "created_date", "modified_date", "created_by", "modified_by",
        ],
        [
            {
                "subject_type": "MARKING",
                "mime_type": "image/png",
                "image_view": "FULL",
                "is_tracing": "True",
                "display_order": "1",
                "uploaded_by": str(actor_id),
                **row,
                **stamp,
            }
            for row in image_rows
        ],
    )
    _write_csv(
        root / "quarantined.csv",
        ["src", "row_num", "section_abbrev", "reason_codes", "number", "type_code", "marking", "color", "year_start", "year_end"],
        [],
    )

    media_root = root / "media"
    for rel_name, blob in (media_blobs or {}).items():
        dst = media_root / rel_name
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(blob)

    csv_hashes = {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.glob("*.csv"))
    }
    manifest = {
        "catalog": catalog,
        "rules_version": 1,
        "counts": {
            "colors": len(color_names),
            "letterings": len(lettering_names),
            "shapes": len(shape_names),
            "regions": len(regions),
            "reference_works": len(ref_code_list),
            "post_offices": len(post_offices),
            "post_office_regions": len(post_office_regions),
            "markings": len(markings),
            "dates_seen": len(dates_seen),
            "citations": len(citations),
            "images": len(image_rows),
        },
        "csv_sha256": csv_hashes,
        "quarantined_count": quarantined_count,
        "media_count": len(media_blobs or {}),
    }
    (root / "run_manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="ascii",
    )
    return root, manifest


def _build_rutland_bundle(
    root: Path,
    actor_id: int,
    *,
    quarantined_count: int = 0,
    catalog: str = "BCCPH2",
    ref_codes: list[str] | None = None,
) -> tuple[Path, dict, bytes]:
    """Build a 22-marking Rutland-shape bundle covering all BCCPH2 features."""
    png = _png_bytes(32, 16)
    png_hash = hashlib.sha256(png).hexdigest()

    regions = [
        {"code": "GBR", "name": "United Kingdom", "abbrev": "GBR", "region_tier": "COUNTRY", "parent_region": ""},
        {"code": "GBR-RU1", "name": "Rutland", "abbrev": "RU", "region_tier": "COUNTY", "parent_region": "GBR"},
    ]
    post_offices = [
        {"name": "Oakham", "code": "GBR-RU1-1"},
        {"name": "Uppingham", "code": "GBR-RU1-2"},
    ]
    post_office_regions = [
        {"post_office": "GBR-RU1-1", "region": "GBR-RU1"},
        {"post_office": "GBR-RU1-2", "region": "GBR-RU1"},
    ]

    markings: list[dict[str, str]] = []
    dates_seen: list[dict[str, str]] = []
    citations: list[dict[str, str]] = []

    def add_marking(num: int, spec: dict[str, str], years: list[int], cite: str) -> None:
        code = f"BCCPH2-RU-M{num:04d}"
        markings.append({"code": code, **spec})
        for yr in years:
            dates_seen.append({"subject_id": code, "date": f"{yr}-01-01", "date_year": str(yr)})
        citations.append({"reference_work": catalog, "subject_id": code, "catalog_number": cite, "citation_detail": ""})

    # M0001..M0009: Oakham standard markings (straight line, circular, double arc, uncertain size).
    add_marking(1, {"type": "TOWNMARK", "catalog_txt": "RU 10 | OAKHAM", "inscription_txt": "OAKHAM", "desc": "Rarity: G", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "43", "height": "6", "post_office": "GBR-RU1-1"}, [1795], "RU 10")
    add_marking(2, {"type": "TOWNMARK", "catalog_txt": "RU 12 | OAKHAM/98", "inscription_txt": "OAKHAM/98", "desc": "Rarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "28", "height": "11", "post_office": "GBR-RU1-1"}, [1801, 1816], "RU 12")
    add_marking(3, {"type": "TOWNMARK", "catalog_txt": "RU 13 | OAKHAM/96", "inscription_txt": "OAKHAM/96", "desc": "Rarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "32", "height": "10", "post_office": "GBR-RU1-1"}, [1818, 1824], "RU 13")
    add_marking(4, {"type": "TOWNMARK", "catalog_txt": "RU 14 | OAKHAM/96", "inscription_txt": "OAKHAM/96", "desc": "Rarity: E", "shape": "Circular", "color": "BLACK", "width": "25", "height": "25", "post_office": "GBR-RU1-1"}, [1824, 1826], "RU 14")
    add_marking(5, {"type": "TOWNMARK", "catalog_txt": "RU 14 (cont.) | Red", "inscription_txt": "OAKHAM/96", "shape": "Circular", "color": "RED", "width": "25", "height": "25", "post_office": "GBR-RU1-1"}, [1828], "RU 14")
    add_marking(6, {"type": "TOWNMARK", "catalog_txt": "RU 16 | OAKHAM/96", "inscription_txt": "OAKHAM/96", "desc": "? reuse\nRarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "32", "height": "10", "post_office": "GBR-RU1-1"}, [1827], "RU 16")
    add_marking(7, {"type": "TOWNMARK", "catalog_txt": "RU 17 | OAKHAM | 32x?", "inscription_txt": "OAKHAM", "desc": "mileage erased\nSize: 32x?\nRarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "post_office": "GBR-RU1-1"}, [1829, 1830], "RU 17")
    add_marking(8, {"type": "TOWNMARK", "catalog_txt": "RU 17 | OAKHAM | 32x? | Red", "inscription_txt": "OAKHAM", "desc": "mileage erased\nSize: 32x?\nRarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "RED", "post_office": "GBR-RU1-1"}, [1829, 1830], "RU 17")
    add_marking(9, {"type": "TOWNMARK", "catalog_txt": "RU 19 | OAKHAM", "inscription_txt": "OAKHAM", "desc": "Rarity: C", "shape": "Double Arc", "color": "BLACK", "width": "24", "height": "24", "post_office": "GBR-RU1-1"}, [1834, 1838], "RU 19")
    # M0010..M0011: Dated Type 16 with YMDD date_fmt.
    add_marking(10, {"type": "TOWNMARK", "catalog_txt": "RU 20 | OAKHAM | Black", "inscription_txt": "OAKHAM", "desc": "Rarity: B", "shape": "Double Arc", "color": "BLACK", "width": "29", "height": "29", "date_fmt": "YMDD", "post_office": "GBR-RU1-1"}, [1841, 1851], "RU 20")
    add_marking(11, {"type": "TOWNMARK", "catalog_txt": "RU 20 | OAKHAM | Red", "inscription_txt": "OAKHAM", "desc": "Rarity: B", "shape": "Double Arc", "color": "RED", "width": "29", "height": "29", "date_fmt": "YMDD", "post_office": "GBR-RU1-1"}, [1841, 1851], "RU 20")
    # M0012: Manuscript marking (CHECK constraint: blank shape, lettering, is_irreg, width, height).
    add_marking(12, {"type": "TOWNMARK", "catalog_txt": "RU 22 | upingham | manuscript", "inscription_txt": "upingham", "desc": "manuscript", "is_manuscript": "True", "is_irreg": "", "post_office": "GBR-RU1-2"}, [1711], "RU 22")
    # M0013..M0020: Uppingham townmarks and tracing target M0019.
    add_marking(13, {"type": "TOWNMARK", "catalog_txt": "RU 23 | UPING/HAM", "inscription_txt": "UPING/HAM", "desc": "Rarity: H", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "18", "height": "8", "post_office": "GBR-RU1-2"}, [1739, 1743], "RU 23")
    add_marking(14, {"type": "TOWNMARK", "catalog_txt": "RU 24 | UPPINGHAM", "inscription_txt": "UPPINGHAM", "desc": "Rarity: G", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "47", "height": "5", "post_office": "GBR-RU1-2"}, [1789], "RU 24")
    add_marking(15, {"type": "TOWNMARK", "catalog_txt": "RU 26 | UPPINGHAM", "inscription_txt": "UPPINGHAM", "desc": "Rarity: F", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "40", "height": "4", "post_office": "GBR-RU1-2"}, [1809], "RU 26")
    add_marking(16, {"type": "TOWNMARK", "catalog_txt": "RU 28 | UPPINGHAM/98", "inscription_txt": "UPPINGHAM/98", "desc": "Rarity: D", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "45", "height": "11", "post_office": "GBR-RU1-2"}, [1811, 1816], "RU 28")
    add_marking(17, {"type": "TOWNMARK", "catalog_txt": "RU 30 | UPPINGHAM/90", "inscription_txt": "UPPINGHAM/90", "desc": "Rarity: E", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "40", "height": "11", "post_office": "GBR-RU1-2"}, [1819], "RU 30")
    add_marking(18, {"type": "TOWNMARK", "catalog_txt": "RU 32 | UPPINGHAM/90", "inscription_txt": "UPPINGHAM/90", "desc": "Rarity: C", "shape": "Circular", "color": "BLACK", "width": "25", "height": "25", "post_office": "GBR-RU1-2"}, [1825, 1829], "RU 32")
    add_marking(19, {"type": "TOWNMARK", "catalog_txt": "RU 34 | Type A | Uppingham", "inscription_txt": "Uppingham", "desc": "Rarity: G", "color": "BLACK", "width": "34", "height": "6", "post_office": "GBR-RU1-2"}, [1830, 1831], "RU 34")
    add_marking(20, {"type": "TOWNMARK", "catalog_txt": "RU 36 | UPPINGHAM", "inscription_txt": "UPPINGHAM", "desc": "Rarity: C", "shape": "Double Arc", "color": "BLACK", "width": "25", "height": "25", "post_office": "GBR-RU1-2"}, [1834, 1840], "RU 36")
    # M0021: RATEMARK with decimal pence rate_val.
    add_marking(21, {"type": "RATEMARK", "catalog_txt": "RU 39 | Addl 1/2", "inscription_txt": "Addl 1/2", "desc": "Rarity: E", "color": "RED", "width": "20", "height": "6", "rate_val": "0.50", "post_office": "GBR-RU1-2"}, [1835], "RU 39")
    # M0022: AUXMARK.
    add_marking(22, {"type": "AUXMARK", "catalog_txt": "RU 40 | Type 71 | Missent to", "inscription_txt": "Missent to", "desc": "Rarity: F", "shape": "Straight Line", "lettering": "Serif", "color": "BLACK", "width": "28", "height": "4", "post_office": "GBR-RU1-2"}, [1830, 1831], "RU 40")

    images = [
        {
            "subject_id": "BCCPH2-RU-M0019",
            "original_filename": "rua.png",
            "storage_filename": "bccph/ru/rua.png",
            "file_checksum": png_hash,
            "image_width": "32",
            "image_height": "16",
            "file_size_bytes": str(len(png)),
            "image_description": "BCCPH2 plate RUA",
        }
    ]

    bundle_dir, manifest = _build_bundle(
        root,
        actor_id,
        regions=regions,
        post_offices=post_offices,
        post_office_regions=post_office_regions,
        markings=markings,
        dates_seen=dates_seen,
        citations=citations,
        images=images,
        media_blobs={"bccph/ru/rua.png": png},
        catalog=catalog,
        ref_codes=ref_codes,
        quarantined_count=quarantined_count,
    )
    return bundle_dir, manifest, png


@override_settings(WOCO_SITE_CONFIG=BPMC_SITE_CONFIG)
class BccphCommandTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("bccph_admin", "admin@example.com", "pw")

    def test_isles_tier_configured_and_country_excluded_from_bpmc_primary_tiers(self):
        cfg = load_site_config(REPO_ROOT / "sites" / "bpmc")
        self.assertIn("ISLES", cfg.primary_region_tiers)
        self.assertNotIn("COUNTRY", cfg.primary_region_tiers)
        self.assertEqual(Region.configured_primary_tiers(), ("COUNTY", "CITY", "ISLES", "OTHER"))

    def test_check_bccph_package_validation_and_media_staging(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, manifest, png = _build_rutland_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                # Dry run validates without writing to MEDIA_ROOT.
                check_bccph_package(bundle, manifest, bundle / "media", dry_run=True, allow_quarantined=False)
                self.assertFalse((media_root / "bccph" / "ru" / "rua.png").exists())

                # Live run stages PNG atomically with 0644 permissions.
                check_bccph_package(bundle, manifest, bundle / "media", dry_run=False, allow_quarantined=False)
                staged = media_root / "bccph" / "ru" / "rua.png"
                self.assertTrue(staged.is_file())
                self.assertEqual(staged.read_bytes(), png)
                self.assertEqual(staged.stat().st_mode & 0o777, 0o644)

                # Wrong catalog rejected.
                bad_manifest = dict(manifest, catalog="ASCC6")
                with self.assertRaisesRegex(ValueError, "Expected a BCCPH2 bundle"):
                    check_bccph_package(bundle, bad_manifest, bundle / "media", dry_run=True, allow_quarantined=False)

                # Quarantined rows rejected unless --allow-quarantined.
                q_manifest = dict(manifest, quarantined_count=3)
                with self.assertRaisesRegex(ValueError, "quarantined"):
                    check_bccph_package(bundle, q_manifest, bundle / "media", dry_run=True, allow_quarantined=False)
                check_bccph_package(bundle, q_manifest, bundle / "media", dry_run=True, allow_quarantined=True)

            # CSV checksum mismatch rejected.
            tampered, t_manifest, _ = _build_rutland_bundle(root / "tampered", self.admin.pk)
            (tampered / "markings.csv").write_text("tampered\n", encoding="utf-8")
            with override_settings(MEDIA_ROOT=str(media_root)):
                with self.assertRaisesRegex(ValueError, "Bundle checksum mismatch: markings.csv"):
                    check_bccph_package(tampered, t_manifest, tampered / "media", dry_run=True, allow_quarantined=False)

            # Bad or traversal storage_filename rejected.
            for bad_storage in (
                "../ru/rua.png",
                "bccph/../rua.png",
                "fl/rua.png",
                "bccph/ru/other.png",
                "bccph/ru/sub/rua.png",
            ):
                with self.subTest(bad_storage=bad_storage):
                    bad_dir = root / f"bad_path_{abs(hash(bad_storage))}"
                    b_dir, b_manifest, _ = _build_rutland_bundle(bad_dir, self.admin.pk)
                    img_text = (b_dir / "images.csv").read_text(encoding="utf-8").replace(
                        "bccph/ru/rua.png", bad_storage
                    )
                    (b_dir / "images.csv").write_text(img_text, encoding="utf-8")
                    b_manifest["csv_sha256"]["images.csv"] = hashlib.sha256(
                        (b_dir / "images.csv").read_bytes()
                    ).hexdigest()
                    with override_settings(MEDIA_ROOT=str(media_root)):
                        with self.assertRaisesRegex(ValueError, "Invalid BCCPH media path"):
                            check_bccph_package(b_dir, b_manifest, b_dir / "media", dry_run=True, allow_quarantined=False)

            # Missing or mismatched PNG rejected.
            miss_dir, miss_manifest, _ = _build_rutland_bundle(root / "missing_png", self.admin.pk)
            (miss_dir / "media" / "bccph" / "ru" / "rua.png").unlink()
            empty_media = root / "empty_served_media"
            empty_media.mkdir()
            with override_settings(MEDIA_ROOT=str(empty_media)):
                with self.assertRaisesRegex(ValueError, "Missing package image"):
                    check_bccph_package(miss_dir, miss_manifest, miss_dir / "media", dry_run=True, allow_quarantined=False)

                (miss_dir / "media" / "bccph" / "ru" / "rua.png").write_bytes(b"corrupt")
                with self.assertRaisesRegex(ValueError, "Image checksum mismatch"):
                    check_bccph_package(miss_dir, miss_manifest, miss_dir / "media", dry_run=True, allow_quarantined=False)

    def test_import_dry_run_rolls_back_db_and_leaves_media_untouched(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _ = _build_rutland_bundle(root / "bundle", self.admin.pk)

            out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command(
                    "bccph", "import", str(bundle),
                    "--dry-run", "--actor", str(self.admin.pk),
                    stdout=out,
                )

            self.assertIn("Dry run rolled back.", out.getvalue())
            self.assertEqual(Region.objects.count(), 0)
            self.assertEqual(Collection.objects.count(), 0)
            self.assertEqual(PostOffice.objects.count(), 0)
            self.assertEqual(Marking.objects.count(), 0)
            self.assertEqual(CatalogSourceItem.objects.count(), 0)
            self.assertFalse((media_root / "bccph" / "ru" / "rua.png").exists())

    def test_import_main_catalog_creates_full_rutland_graph_and_is_idempotent(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, png = _build_rutland_bundle(root / "bundle", self.admin.pk)

            out1 = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("bccph", "import", str(bundle), "--actor", str(self.admin.pk), stdout=out1)

            self.assertIn("Main catalog import complete.", out1.getvalue())
            self.assertTrue((media_root / "bccph" / "ru" / "rua.png").is_file())
            self.assertEqual((media_root / "bccph" / "ru" / "rua.png").read_bytes(), png)

            # GBR exists as COUNTRY with no Collection; Rutland has an active Collection.
            gbr = Region.objects.get(code="GBR")
            self.assertEqual(gbr.region_tier, "COUNTRY")
            self.assertFalse(Collection.objects.filter(region=gbr).exists())

            rutland = Region.objects.get(code="GBR-RU1")
            self.assertEqual(rutland.parent_region, gbr)
            ru_col = Collection.objects.get(region=rutland)
            self.assertTrue(ru_col.is_active)
            self.assertEqual(ru_col.name, "Rutland")
            self.assertEqual(Collection.objects.count(), 1)

            # PostOffice serial codes.
            self.assertEqual(
                list(PostOffice.objects.order_by("code").values_list("code", "name")),
                [("GBR-RU1-1", "Oakham"), ("GBR-RU1-2", "Uppingham")],
            )

            # All 22 Markings created with expected attributes.
            self.assertEqual(Marking.objects.count(), 22)
            self.assertEqual(
                list(Marking.objects.order_by("code").values_list("code", flat=True)),
                [f"BCCPH2-RU-M{i:04d}" for i in range(1, 23)],
            )

            ms = Marking.objects.get(code="BCCPH2-RU-M0012")
            self.assertTrue(ms.is_manuscript)
            self.assertIsNone(ms.shape)
            self.assertIsNone(ms.lettering)
            self.assertIsNone(ms.color)
            self.assertIsNone(ms.width)
            self.assertIsNone(ms.height)
            self.assertEqual(ms.earliest_seen, date(1711, 1, 1))
            self.assertEqual(ms.latest_seen, date(1711, 1, 1))

            dated = Marking.objects.get(code="BCCPH2-RU-M0010")
            self.assertEqual(dated.date_fmt, "YMDD")
            self.assertEqual(dated.shape.name, "Double Arc")
            self.assertIsNone(dated.shape.code)
            self.assertEqual(dated.earliest_seen, date(1841, 1, 1))
            self.assertEqual(dated.latest_seen, date(1851, 1, 1))

            rate = Marking.objects.get(code="BCCPH2-RU-M0021")
            self.assertEqual(rate.type, "RATEMARK")
            self.assertEqual(rate.rate_val, Decimal("0.50"))

            aux = Marking.objects.get(code="BCCPH2-RU-M0022")
            self.assertEqual(aux.type, "AUXMARK")
            self.assertEqual(aux.inscription_txt, "Missent to")

            # Native shapes with null code and uppercase colors.
            self.assertEqual(
                list(Shape.objects.order_by("name").values_list("name", "code")),
                [("Circular", None), ("Double Arc", None), ("Straight Line", None)],
            )
            self.assertEqual(
                list(Color.objects.order_by("name").values_list("name", flat=True)),
                ["BLACK", "RED"],
            )

            # Citations, DateSeen, tracing Image, and CatalogSourceItem receipts.
            self.assertEqual(Citation.objects.filter(reference_work__code="BCCPH2").count(), 22)
            cite_m1 = Citation.objects.get(
                reference_work__code="BCCPH2",
                subject_type="MARKING",
                subject_id=Marking.objects.get(code="BCCPH2-RU-M0001").pk,
            )
            self.assertEqual(cite_m1.catalog_number, "RU 10")
            self.assertEqual(cite_m1.citation_detail, "")
            self.assertGreater(DateSeen.objects.count(), 22)
            img = Image.objects.get(storage_filename="bccph/ru/rua.png")
            self.assertTrue(img.is_tracing)
            self.assertEqual(img.subject_type, "MARKING")
            self.assertEqual(img.subject_id, Marking.objects.get(code="BCCPH2-RU-M0019").pk)
            self.assertEqual(
                CatalogSourceItem.objects.filter(reference_work__code="BCCPH2", applied=True).count(),
                24,  # 2 offices + 22 markings
            )
            self.assertEqual(Submission.objects.count(), 0)

            # Re-running is idempotent (all items skipped).
            out2 = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("bccph", "import", str(bundle), "--actor", str(self.admin.pk), stdout=out2)
            self.assertIn("MARKING skip: 22", out2.getvalue())
            self.assertIn("OFFICE skip: 2", out2.getvalue())
            self.assertEqual(Marking.objects.count(), 22)

    def test_import_queue_creates_pending_submissions_on_rutland_collection(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _ = _build_rutland_bundle(root / "bundle", self.admin.pk)

            out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command(
                    "bccph", "import", str(bundle),
                    "--queue", "--actor", str(self.admin.pk),
                    stdout=out,
                )

            self.assertIn("Import review complete.", out.getvalue())
            self.assertEqual(Marking.objects.count(), 0)
            ru_col = Collection.objects.get(region__code="GBR-RU1")
            self.assertTrue(ru_col.is_active)
            self.assertEqual(
                Submission.objects.filter(collection=ru_col, status=Submission.STATUS_PENDING).count(),
                22,
            )

    def test_drop_dry_run_and_live_keeps_gbr_and_shared_lookups_and_allows_reload(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _ = _build_rutland_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("bccph", "import", str(bundle), "--actor", str(self.admin.pk), stdout=io.StringIO())

                dry_out = io.StringIO()
                call_command("bccph", "drop", "GBR-RU1", "--dry-run", stdout=dry_out)
                self.assertIn("[DRY RUN]", dry_out.getvalue())
                self.assertEqual(Marking.objects.count(), 22)
                self.assertEqual(PostOffice.objects.count(), 2)

                live_out = io.StringIO()
                call_command("bccph", "drop", "GBR-RU1", stdout=live_out)
                self.assertIn("Region GBR-RU1 contents removed", live_out.getvalue())

                # Rutland contents removed; GBR, lookups, and staged media retained.
                self.assertEqual(Marking.objects.count(), 0)
                self.assertEqual(PostOffice.objects.count(), 0)
                self.assertEqual(PostOfficeRegion.objects.count(), 0)
                self.assertEqual(DateSeen.objects.count(), 0)
                self.assertEqual(Citation.objects.count(), 0)
                self.assertEqual(Image.objects.count(), 0)
                self.assertEqual(CatalogSourceItem.objects.count(), 0)
                self.assertTrue(Region.objects.filter(code="GBR").exists())
                self.assertTrue(ReferenceWork.objects.filter(code="BCCPH2").exists())
                self.assertEqual(Color.objects.count(), 2)
                self.assertEqual(Shape.objects.count(), 3)
                self.assertEqual(Lettering.objects.count(), 1)
                self.assertTrue((media_root / "bccph" / "ru" / "rua.png").is_file())

                # Whole-section reload succeeds cleanly after drop.
                reload_out = io.StringIO()
                call_command("bccph", "import", str(bundle), "--actor", str(self.admin.pk), stdout=reload_out)
                self.assertIn("MARKING create: 22", reload_out.getvalue())
                self.assertEqual(Marking.objects.count(), 22)

    def test_isles_regions_import_and_auto_create_active_collections(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _ = _build_bundle(
                root / "isles_bundle",
                self.admin.pk,
                regions=[
                    {"code": "GBR", "name": "United Kingdom", "abbrev": "GBR", "region_tier": "COUNTRY", "parent_region": ""},
                    {"code": "GBR-IW1", "name": "Isle of Wight", "abbrev": "IW", "region_tier": "ISLES", "parent_region": "GBR"},
                    {"code": "GBR-IS1", "name": "Isles of Scilly", "abbrev": "IS", "region_tier": "ISLES", "parent_region": "GBR"},
                    {"code": "CI", "name": "Channel Islands", "abbrev": "CI", "region_tier": "ISLES", "parent_region": ""},
                ],
                post_offices=[
                    {"name": "Isle Of Wight", "code": "GBR-IW1-1"},
                    {"name": "Scilly", "code": "GBR-IS1-1"},
                    {"name": "St Helier", "code": "CI-1"},
                ],
                post_office_regions=[
                    {"post_office": "GBR-IW1-1", "region": "GBR-IW1"},
                    {"post_office": "GBR-IS1-1", "region": "GBR-IS1"},
                    {"post_office": "CI-1", "region": "CI"},
                ],
                markings=[
                    {
                        "code": "BCCPH2-IW-M0001",
                        "type": "TOWNMARK",
                        "catalog_txt": "IW 1 | Ship Lre/ISLE OF WIGHT",
                        "inscription_txt": "Ship Lre/ISLE OF WIGHT",
                        "shape": "Double Oval",
                        "lettering": "Serif",
                        "color": "BLACK",
                        "width": "39",
                        "height": "29",
                        "post_office": "GBR-IW1-1",
                    },
                    {
                        "code": "BCCPH2-IS-M0001",
                        "type": "TOWNMARK",
                        "catalog_txt": "IS 1 | SCILLY",
                        "inscription_txt": "SCILLY",
                        "shape": "Straight Line",
                        "lettering": "Serif",
                        "color": "BLACK",
                        "width": "30",
                        "height": "5",
                        "post_office": "GBR-IS1-1",
                    },
                    {
                        "code": "BCCPH2-CI-M0001",
                        "type": "RATEMARK",
                        "catalog_txt": "CI 11 | Addl 1/2",
                        "inscription_txt": "Addl 1/2",
                        "color": "RED",
                        "width": "20",
                        "height": "6",
                        "rate_val": "0.50",
                        "post_office": "CI-1",
                    },
                ],
                dates_seen=[
                    {"subject_id": "BCCPH2-IW-M0001", "date": "1800-01-01", "date_year": "1800"},
                    {"subject_id": "BCCPH2-IS-M0001", "date": "1820-01-01", "date_year": "1820"},
                    {"subject_id": "BCCPH2-CI-M0001", "date": "1835-01-01", "date_year": "1835"},
                ],
                citations=[
                    {"reference_work": "BCCPH2", "subject_id": "BCCPH2-IW-M0001", "catalog_number": "IW 1", "citation_detail": ""},
                    {"reference_work": "BCCPH2", "subject_id": "BCCPH2-IS-M0001", "catalog_number": "IS 1", "citation_detail": ""},
                    {"reference_work": "BCCPH2", "subject_id": "BCCPH2-CI-M0001", "catalog_number": "CI 11", "citation_detail": ""},
                ],
                shapes=["Double Oval", "Straight Line"],
            )

            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("bccph", "import", str(bundle), "--actor", str(self.admin.pk), stdout=io.StringIO())

            self.assertFalse(Collection.objects.filter(region__code="GBR").exists())
            cols = {
                c.region.code: (c.name, c.is_active, c.region.region_tier, c.region.parent_region_id)
                for c in Collection.objects.select_related("region")
            }
            gbr_pk = Region.objects.get(code="GBR").pk
            self.assertEqual(
                cols,
                {
                    "GBR-IW1": ("Isle of Wight", True, "ISLES", gbr_pk),
                    "GBR-IS1": ("Isles of Scilly", True, "ISLES", gbr_pk),
                    "CI": ("Channel Islands", True, "ISLES", None),
                },
            )

    def test_protected_report_paths_and_option_guards(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _ = _build_rutland_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                with self.assertRaisesMessage(CommandError, "--refresh-pending requires --queue"):
                    call_command("bccph", "import", str(bundle), "--refresh-pending")

                with self.assertRaisesMessage(CommandError, "--truncate requires --direct"):
                    call_command("bccph", "import", str(bundle), "--truncate")

                for protected_name in ("run_manifest.json", "quarantined.csv"):
                    with self.assertRaisesMessage(CommandError, "outside the bundle input files"):
                        call_command(
                            "bccph", "import", str(bundle),
                            "--dry-run", "--actor", str(self.admin.pk),
                            "--review-report", str(bundle / protected_name),
                        )

    def test_extract_and_womble_forward_options_to_bodger(self):
        with patch.object(sys, "path", [str(REPO_ROOT / "tools"), *sys.path]):
            with patch("bodger_tools.installation", return_value=(Path("/bodger"), Path("/python"))):
                with patch("subprocess.run") as run:
                    call_command(
                        "bccph", "extract",
                        "--xlsx", "/tmp/BCCPH1.xlsx",
                        "--out", "/tmp/cache",
                        "--section", "RU",
                    )
                run.assert_called_once_with(
                    [
                        Path("/python"),
                        Path("/bodger/tools/bccph_extract.py"),
                        "--xlsx", "/tmp/BCCPH1.xlsx",
                        "--out", "/tmp/cache",
                        "--section", "RU",
                    ],
                    check=True,
                )

                with patch("subprocess.run") as run:
                    call_command(
                        "bccph", "womble",
                        "--cache", "/tmp/cache",
                        "--out", "/tmp/out",
                        "--media-out", "/tmp/media",
                        "--section", "RU",
                        "--overrides", "/tmp/overrides.csv",
                        "--no-images",
                        "--audit-ts", AUDIT_TS,
                    )
                run.assert_called_once_with(
                    [
                        Path("/python"),
                        Path("/bodger/tools/bccph_wombler.py"),
                        "--out", "/tmp/out",
                        "--cache", "/tmp/cache",
                        "--media-out", "/tmp/media",
                        "--section", "RU",
                        "--overrides", "/tmp/overrides.csv",
                        "--audit-ts", AUDIT_TS,
                        "--no-images",
                    ],
                    check=True,
                )
