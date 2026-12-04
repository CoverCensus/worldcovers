"""Tests for ./woco pmos, PMOS2 wombler bundle import, shared offices, and drop."""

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

from common.management.commands.pmos import check_pmos_package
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
AUDIT_TS = "2026-12-03T00:00:00+00:00"
User = get_user_model()


def _image_bytes(
    fmt: str = "PNG",
    width: int = 24,
    height: int = 12,
    color: tuple[int, int, int] = (0, 0, 0),
) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", (width, height), color).save(buf, format=fmt)
    return buf.getvalue()


def _write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="ascii", newline="") as fh:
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
    catalog: str = "PMOS2",
    ref_codes: list[str] | None = None,
    quarantined_count: int = 0,
    images_enabled: bool = True,
) -> tuple[Path, dict]:
    """Write a complete PMOS2 wombler bundle and return (bundle_dir, manifest)."""
    root.mkdir(parents=True, exist_ok=True)
    stamp = _audit(actor_id)

    color_names = colors if colors is not None else ["BLACK", "BLUE-GREEN", "RED"]
    shape_names = shapes if shapes is not None else ["Circular", "Fancy", "Single Arc", "Straight Line"]
    lettering_names = letterings if letterings is not None else ["Italic", "Serif"]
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
                "title": "Postal Markings of Scotland to 1840",
                "authorship": "Auckland, Bruce; Stables, Ron (ed.)",
                "publisher": "Scottish Postal History Society",
                "publication_year": "1995",
                "edition": "2",
                "volume": "",
                "isbn": "",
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
        [
            "src", "pdf_page", "printed_page", "row_on_page", "county",
            "town_name", "reason_codes", "number", "type", "size",
            "inscription", "colour", "ekd", "lkd",
        ],
        [],
    )
    _write_csv(
        root / "skipped_xrefs.csv",
        [
            "src", "pdf_page", "printed_page", "row_on_page", "county",
            "town_name", "number", "inscription", "ekd", "note", "reason",
        ],
        [],
    )
    _write_csv(
        root / "source_marking_map.csv",
        [
            "src", "pdf_page", "printed_page", "row_on_page", "county",
            "town_name", "marking_code", "marking_type", "number", "color",
            "is_continuation", "catalog_txt",
        ],
        [],
    )

    if media_blobs:
        media_root = root / "media"
        for rel_name, blob in media_blobs.items():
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
        "selected_sections": "ALL",
        "images_enabled": images_enabled,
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
        "skipped_xref_count": 0,
        "skipped_note_count": 0,
        "skipped_office_only_count": 0,
        "media_count": len(media_blobs or {}),
    }
    (root / "run_manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n",
        encoding="ascii",
    )
    return root, manifest


def _build_scottish_bundle(
    root: Path,
    actor_id: int,
    *,
    quarantined_count: int = 0,
    catalog: str = "PMOS2",
    ref_codes: list[str] | None = None,
    include_images: bool = True,
) -> tuple[Path, dict, bytes, bytes]:
    """Build a multi-region PMOS2 bundle covering Scotland, Dublin, and shared Bristol."""
    png = _image_bytes("PNG", 32, 16, (10, 10, 10))
    jpg = _image_bytes("JPEG", 28, 18, (20, 20, 20))
    png_hash = hashlib.sha256(png).hexdigest()
    jpg_hash = hashlib.sha256(jpg).hexdigest()

    regions = [
        {"code": "GBR", "name": "United Kingdom", "abbrev": "GBR", "region_tier": "COUNTRY", "parent_region": ""},
        {"code": "IRL", "name": "Ireland", "abbrev": "IRL", "region_tier": "COUNTRY", "parent_region": ""},
        {"code": "GBR-AB1", "name": "Aberdeenshire", "abbrev": "AB", "region_tier": "COUNTY", "parent_region": "GBR"},
        {"code": "GBR-BS1", "name": "Bristol", "abbrev": "BS", "region_tier": "CITY", "parent_region": "GBR"},
        {"code": "GBR-ED1", "name": "Edinburgh & Leith", "abbrev": "ED", "region_tier": "CITY", "parent_region": "GBR"},
        {"code": "IRL-DU1", "name": "Dublin", "abbrev": "DU", "region_tier": "CITY", "parent_region": "IRL"},
    ]
    post_offices = [
        {"name": "Aberdeen", "code": "GBR-AB1-1"},
        {"name": "Bristol", "code": "GBR-BS1-PMOS-1"},
        {"name": "Edinburgh", "code": "GBR-ED1-1"},
        {"name": "Dublin", "code": "IRL-DU1-1"},
    ]
    post_office_regions = [
        {"post_office": "GBR-AB1-1", "region": "GBR-AB1"},
        {"post_office": "GBR-BS1-PMOS-1", "region": "GBR-BS1"},
        {"post_office": "GBR-ED1-1", "region": "GBR-ED1"},
        {"post_office": "IRL-DU1-1", "region": "IRL-DU1"},
    ]

    markings = [
        # Manuscript TOWNMARK with blank shape/lettering/is_irreg/width/height.
        {
            "code": "PMOS2-AB-M0001",
            "type": "TOWNMARK",
            "catalog_txt": "AB1 | Manuscript town name or initials | Black | 26 Feb 1677 - 29 Jun 1725",
            "inscription_txt": "Manuscript town name or initials",
            "desc": "Price: J-H",
            "is_manuscript": "True",
            "is_irreg": "",
            "color": "BLACK",
            "post_office": "GBR-AB1-1",
        },
        # Dated Single Arc TOWNMARK with YMDD and PNG tracing.
        {
            "code": "PMOS2-AB-M0002",
            "type": "TOWNMARK",
            "catalog_txt": "AB65a | Type S40a | ABERDEEN/ date | 25 1/2 | Black | 26 Feb 1828 - 6 Nov 1830",
            "inscription_txt": "ABERDEEN/ date",
            "desc": "Price: A",
            "shape": "Single Arc",
            "lettering": "Serif",
            "color": "BLACK",
            "width": "25.5",
            "height": "25.5",
            "date_fmt": "YMDD",
            "post_office": "GBR-AB1-1",
        },
        # Halfpenny RATEMARK.
        {
            "code": "PMOS2-AB-M0003",
            "type": "RATEMARK",
            "catalog_txt": "AB102a | Type S39 | 1/2 (Toll charge) | 14 x 19 1/2 | Black | 1832 - 29 Oct 1839",
            "inscription_txt": "1/2 (Toll charge)",
            "desc": "Proof: Feb 1832\nPrice: B",
            "shape": "Straight Line",
            "lettering": "Serif",
            "color": "BLACK",
            "width": "14",
            "height": "19.5",
            "rate_val": "0.50",
            "post_office": "GBR-AB1-1",
        },
        # Uniform Fourpenny Post RATEMARK with Italic lettering and blank shape.
        {
            "code": "PMOS2-AB-M0004",
            "type": "RATEMARK",
            "catalog_txt": "AB104a | Type S43 | 4 (Uniform Fourpenny Post) | Black | 6 Dec 1839 - 9 Jan 1840",
            "inscription_txt": "4 (Uniform Fourpenny Post)",
            "desc": "Proof: Nov 1839\nPrice: H",
            "lettering": "Italic",
            "color": "BLACK",
            "rate_val": "4.00",
            "post_office": "GBR-AB1-1",
        },
        # Scottish Fancy scroll Too Late AUXMARK in Edinburgh with JPEG tracing.
        {
            "code": "PMOS2-ED-M0001",
            "type": "AUXMARK",
            "catalog_txt": "ED120 | Type S30 | TOO LATE | 32 x 16 | Red | May 1835 - 1838",
            "inscription_txt": "TOO LATE",
            "desc": "Price: D",
            "shape": "Fancy",
            "lettering": "Serif",
            "color": "RED",
            "width": "32",
            "height": "16",
            "post_office": "GBR-ED1-1",
        },
        # Bishop mark with MDD date_fmt in Dublin (parent IRL).
        {
            "code": "PMOS2-DU-M0001",
            "type": "TOWNMARK",
            "catalog_txt": "IRE1 | Bishop mark | 14 | Red | 1780",
            "inscription_txt": "Bishop mark",
            "desc": "Price: F",
            "shape": "Circular",
            "color": "RED",
            "width": "14",
            "height": "14",
            "date_fmt": "MDD",
            "post_office": "IRL-DU1-1",
        },
        # Shared English city Bristol (namespaced PostOffice.code GBR-BS1-PMOS-1).
        {
            "code": "PMOS2-BS-M0001",
            "type": "TOWNMARK",
            "catalog_txt": "BS1 | Type S1 | BRISTOL | 36 x 5 | Blue grn | 1836",
            "inscription_txt": "BRISTOL",
            "desc": "Price: E",
            "shape": "Straight Line",
            "lettering": "Serif",
            "color": "BLUE-GREEN",
            "width": "36",
            "height": "5",
            "post_office": "GBR-BS1-PMOS-1",
        },
    ]

    dates_seen = [
        {"subject_id": "PMOS2-AB-M0001", "date": "1677-02-26", "granularity": "DAY", "date_year": "1677", "date_month": "2", "date_day": "26"},
        {"subject_id": "PMOS2-AB-M0001", "date": "1725-06-29", "granularity": "DAY", "date_year": "1725", "date_month": "6", "date_day": "29"},
        {"subject_id": "PMOS2-AB-M0002", "date": "1828-02-26", "granularity": "DAY", "date_year": "1828", "date_month": "2", "date_day": "26"},
        {"subject_id": "PMOS2-AB-M0002", "date": "1830-11-06", "granularity": "DAY", "date_year": "1830", "date_month": "11", "date_day": "6"},
        {"subject_id": "PMOS2-AB-M0003", "date": "1832-01-01", "granularity": "YEAR", "date_year": "1832"},
        {"subject_id": "PMOS2-AB-M0003", "date": "1839-10-29", "granularity": "DAY", "date_year": "1839", "date_month": "10", "date_day": "29"},
        {"subject_id": "PMOS2-AB-M0004", "date": "1839-12-06", "granularity": "DAY", "date_year": "1839", "date_month": "12", "date_day": "6"},
        {"subject_id": "PMOS2-AB-M0004", "date": "1840-01-09", "granularity": "DAY", "date_year": "1840", "date_month": "1", "date_day": "9"},
        {"subject_id": "PMOS2-ED-M0001", "date": "1835-05-01", "granularity": "MONTH", "date_year": "1835", "date_month": "5"},
        {"subject_id": "PMOS2-ED-M0001", "date": "1838-01-01", "granularity": "YEAR", "date_year": "1838"},
        {"subject_id": "PMOS2-DU-M0001", "date": "1780-01-01", "granularity": "YEAR", "date_year": "1780"},
        {"subject_id": "PMOS2-BS-M0001", "date": "1836-01-01", "granularity": "YEAR", "date_year": "1836"},
    ]

    citations = [
        {"reference_work": catalog, "subject_id": "PMOS2-AB-M0001", "catalog_number": "AB1", "citation_detail": "p. 3"},
        {"reference_work": catalog, "subject_id": "PMOS2-AB-M0002", "catalog_number": "AB65a", "citation_detail": "p. 3"},
        {"reference_work": catalog, "subject_id": "PMOS2-AB-M0003", "catalog_number": "AB102a", "citation_detail": "p. 3"},
        {"reference_work": catalog, "subject_id": "PMOS2-AB-M0004", "catalog_number": "AB104a", "citation_detail": "p. 3"},
        {"reference_work": catalog, "subject_id": "PMOS2-ED-M0001", "catalog_number": "ED120", "citation_detail": "p. 66"},
        {"reference_work": catalog, "subject_id": "PMOS2-DU-M0001", "catalog_number": "IRE1", "citation_detail": "p. 184"},
        {"reference_work": catalog, "subject_id": "PMOS2-BS-M0001", "catalog_number": "BS1", "citation_detail": "p. 183"},
    ]

    images: list[dict[str, str]] = []
    media_blobs: dict[str, bytes] = {}
    if include_images:
        images = [
            {
                "subject_id": "PMOS2-AB-M0002",
                "original_filename": "ab65.png",
                "storage_filename": "pmos/ab/ab65.png",
                "file_checksum": png_hash,
                "mime_type": "image/png",
                "image_width": "32",
                "image_height": "16",
                "file_size_bytes": str(len(png)),
                "image_description": "PMOS2 AB65a",
            },
            {
                "subject_id": "PMOS2-ED-M0001",
                "original_filename": "ed120.jpg",
                "storage_filename": "pmos/ed/ed120.jpg",
                "file_checksum": jpg_hash,
                "mime_type": "image/jpeg",
                "image_width": "28",
                "image_height": "18",
                "file_size_bytes": str(len(jpg)),
                "image_description": "PMOS2 ED120",
            },
        ]
        media_blobs = {
            "pmos/ab/ab65.png": png,
            "pmos/ed/ed120.jpg": jpg,
        }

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
        media_blobs=media_blobs,
        catalog=catalog,
        ref_codes=ref_codes,
        quarantined_count=quarantined_count,
        images_enabled=include_images,
    )
    return bundle_dir, manifest, png, jpg


@override_settings(WOCO_SITE_CONFIG=BPMC_SITE_CONFIG)
class PmosCommandTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("pmos_admin", "admin@example.com", "pw")

    def test_check_pmos_package_validation_and_media_staging(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, manifest, png, jpg = _build_scottish_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                # Dry run validates without writing to MEDIA_ROOT.
                check_pmos_package(bundle, manifest, bundle / "media", dry_run=True, allow_quarantined=False)
                self.assertFalse((media_root / "pmos" / "ab" / "ab65.png").exists())
                self.assertFalse((media_root / "pmos" / "ed" / "ed120.jpg").exists())

                # Live run stages PNG and JPEG atomically with 0644 permissions.
                check_pmos_package(bundle, manifest, bundle / "media", dry_run=False, allow_quarantined=False)
                staged_png = media_root / "pmos" / "ab" / "ab65.png"
                staged_jpg = media_root / "pmos" / "ed" / "ed120.jpg"
                self.assertTrue(staged_png.is_file())
                self.assertTrue(staged_jpg.is_file())
                self.assertEqual(staged_png.read_bytes(), png)
                self.assertEqual(staged_jpg.read_bytes(), jpg)
                self.assertEqual(staged_png.stat().st_mode & 0o777, 0o644)
                self.assertEqual(staged_jpg.stat().st_mode & 0o777, 0o644)

                # Wrong catalog rejected.
                bad_manifest = dict(manifest, catalog="BCCPH2")
                with self.assertRaisesRegex(ValueError, "Expected a PMOS2 bundle"):
                    check_pmos_package(bundle, bad_manifest, bundle / "media", dry_run=True, allow_quarantined=False)

                # Quarantined rows rejected unless --allow-quarantined.
                q_manifest = dict(manifest, quarantined_count=32)
                with self.assertRaisesRegex(ValueError, "quarantined"):
                    check_pmos_package(bundle, q_manifest, bundle / "media", dry_run=True, allow_quarantined=False)
                check_pmos_package(bundle, q_manifest, bundle / "media", dry_run=True, allow_quarantined=True)

            # Text-only bundle (--no-images) validates cleanly without a media directory.
            no_img_bundle, no_img_manifest, _, _ = _build_scottish_bundle(
                root / "no_images", self.admin.pk, include_images=False
            )
            self.assertFalse((no_img_bundle / "media").exists())
            with override_settings(MEDIA_ROOT=str(media_root)):
                check_pmos_package(
                    no_img_bundle, no_img_manifest, no_img_bundle / "media",
                    dry_run=False, allow_quarantined=False,
                )

            # CSV checksum mismatch rejected.
            tampered, t_manifest, _, _ = _build_scottish_bundle(root / "tampered", self.admin.pk)
            (tampered / "markings.csv").write_text("tampered\n", encoding="ascii")
            with override_settings(MEDIA_ROOT=str(media_root)):
                with self.assertRaisesRegex(ValueError, "Bundle checksum mismatch: markings.csv"):
                    check_pmos_package(tampered, t_manifest, tampered / "media", dry_run=True, allow_quarantined=False)

            # Bad or traversal storage_filename rejected.
            for bad_storage in (
                "../ab/ab65.png",
                "pmos/../ab65.png",
                "bccph/ab/ab65.png",
                "pmos/ab/other.png",
                "pmos/ab/sub/ab65.png",
            ):
                with self.subTest(bad_storage=bad_storage):
                    bad_dir = root / f"bad_path_{abs(hash(bad_storage))}"
                    b_dir, b_manifest, _, _ = _build_scottish_bundle(bad_dir, self.admin.pk)
                    img_text = (b_dir / "images.csv").read_text(encoding="ascii").replace(
                        "pmos/ab/ab65.png", bad_storage
                    )
                    (b_dir / "images.csv").write_text(img_text, encoding="ascii")
                    b_manifest["csv_sha256"]["images.csv"] = hashlib.sha256(
                        (b_dir / "images.csv").read_bytes()
                    ).hexdigest()
                    with override_settings(MEDIA_ROOT=str(media_root)):
                        with self.assertRaisesRegex(ValueError, "Invalid PMOS media path"):
                            check_pmos_package(b_dir, b_manifest, b_dir / "media", dry_run=True, allow_quarantined=False)

            # Missing or mismatched image file rejected.
            miss_dir, miss_manifest, _, _ = _build_scottish_bundle(root / "missing_img", self.admin.pk)
            (miss_dir / "media" / "pmos" / "ab" / "ab65.png").unlink()
            empty_media = root / "empty_served_media"
            empty_media.mkdir()
            with override_settings(MEDIA_ROOT=str(empty_media)):
                with self.assertRaisesRegex(ValueError, "Missing package image"):
                    check_pmos_package(miss_dir, miss_manifest, miss_dir / "media", dry_run=True, allow_quarantined=False)

                (miss_dir / "media" / "pmos" / "ab" / "ab65.png").write_bytes(b"corrupt")
                with self.assertRaisesRegex(ValueError, "Image checksum mismatch"):
                    check_pmos_package(miss_dir, miss_manifest, miss_dir / "media", dry_run=True, allow_quarantined=False)

    def test_import_dry_run_rolls_back_db_and_leaves_media_untouched(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _, _ = _build_scottish_bundle(root / "bundle", self.admin.pk)

            out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command(
                    "pmos", "import", str(bundle),
                    "--dry-run", "--actor", str(self.admin.pk),
                    stdout=out,
                )

            self.assertIn("Dry run rolled back.", out.getvalue())
            self.assertEqual(Region.objects.count(), 0)
            self.assertEqual(Collection.objects.count(), 0)
            self.assertEqual(PostOffice.objects.count(), 0)
            self.assertEqual(Marking.objects.count(), 0)
            self.assertEqual(CatalogSourceItem.objects.count(), 0)
            self.assertFalse((media_root / "pmos" / "ab" / "ab65.png").exists())

    def test_import_main_catalog_creates_full_graph_and_is_idempotent(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, png, jpg = _build_scottish_bundle(root / "bundle", self.admin.pk)

            out1 = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("pmos", "import", str(bundle), "--actor", str(self.admin.pk), stdout=out1)

            self.assertIn("Main catalog import complete.", out1.getvalue())
            self.assertEqual((media_root / "pmos" / "ab" / "ab65.png").read_bytes(), png)
            self.assertEqual((media_root / "pmos" / "ed" / "ed120.jpg").read_bytes(), jpg)

            # GBR and IRL exist as COUNTRY with no Collections.
            gbr = Region.objects.get(code="GBR")
            irl = Region.objects.get(code="IRL")
            self.assertEqual(gbr.region_tier, "COUNTRY")
            self.assertEqual(irl.region_tier, "COUNTRY")
            self.assertFalse(Collection.objects.filter(region__in=(gbr, irl)).exists())

            # Active Collections created for Scottish county/city, Dublin, and Bristol.
            cols = {
                c.region.code: (c.name, c.is_active, c.region.region_tier, c.region.parent_region_id)
                for c in Collection.objects.select_related("region")
            }
            self.assertEqual(
                cols,
                {
                    "GBR-AB1": ("Aberdeenshire", True, "COUNTY", gbr.pk),
                    "GBR-BS1": ("Bristol", True, "CITY", gbr.pk),
                    "GBR-ED1": ("Edinburgh & Leith", True, "CITY", gbr.pk),
                    "IRL-DU1": ("Dublin", True, "CITY", irl.pk),
                },
            )

            # All 7 Markings created with expected attributes.
            self.assertEqual(Marking.objects.count(), 7)

            ms = Marking.objects.get(code="PMOS2-AB-M0001")
            self.assertTrue(ms.is_manuscript)
            self.assertIsNone(ms.shape)
            self.assertIsNone(ms.lettering)
            self.assertIsNone(ms.is_irreg)
            self.assertEqual(ms.color.name, "BLACK")
            self.assertEqual(ms.earliest_seen, date(1677, 2, 26))
            self.assertEqual(ms.earliest_seen_granularity, "DAY")
            self.assertEqual(ms.latest_seen, date(1725, 6, 29))

            dated = Marking.objects.get(code="PMOS2-AB-M0002")
            self.assertEqual(dated.date_fmt, "YMDD")
            self.assertEqual(dated.shape.name, "Single Arc")
            self.assertIsNone(dated.shape.code)
            self.assertEqual(dated.width, Decimal("25.50"))

            halfpenny = Marking.objects.get(code="PMOS2-AB-M0003")
            self.assertEqual(halfpenny.type, "RATEMARK")
            self.assertEqual(halfpenny.rate_val, Decimal("0.50"))

            fourpenny = Marking.objects.get(code="PMOS2-AB-M0004")
            self.assertEqual(fourpenny.type, "RATEMARK")
            self.assertEqual(fourpenny.rate_val, Decimal("4.00"))
            self.assertEqual(fourpenny.lettering.name, "Italic")
            self.assertIsNone(fourpenny.shape)

            fancy = Marking.objects.get(code="PMOS2-ED-M0001")
            self.assertEqual(fancy.type, "AUXMARK")
            self.assertEqual(fancy.shape.name, "Fancy")
            self.assertEqual(fancy.earliest_seen, date(1835, 5, 1))
            self.assertEqual(fancy.earliest_seen_granularity, "MONTH")

            bishop = Marking.objects.get(code="PMOS2-DU-M0001")
            self.assertEqual(bishop.date_fmt, "MDD")

            # Citations, Images, and CatalogSourceItem receipts.
            self.assertEqual(Citation.objects.filter(reference_work__code="PMOS2").count(), 7)
            cite_ab65 = Citation.objects.get(
                reference_work__code="PMOS2",
                subject_type="MARKING",
                subject_id=dated.pk,
            )
            self.assertEqual(cite_ab65.catalog_number, "AB65a")
            self.assertEqual(cite_ab65.citation_detail, "p. 3")
            self.assertEqual(DateSeen.objects.count(), 12)
            png_row = Image.objects.get(storage_filename="pmos/ab/ab65.png")
            jpg_row = Image.objects.get(storage_filename="pmos/ed/ed120.jpg")
            self.assertTrue(png_row.is_tracing)
            self.assertEqual(jpg_row.mime_type, "image/jpeg")
            self.assertEqual(jpg_row.subject_id, fancy.pk)
            self.assertEqual(
                CatalogSourceItem.objects.filter(reference_work__code="PMOS2", applied=True).count(),
                11,  # 4 offices + 7 markings
            )
            self.assertEqual(Submission.objects.count(), 0)

            # Re-running is idempotent (all items skipped).
            out2 = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("pmos", "import", str(bundle), "--actor", str(self.admin.pk), stdout=out2)
            self.assertIn("MARKING skip: 7", out2.getvalue())
            self.assertIn("OFFICE skip: 4", out2.getvalue())
            self.assertEqual(Marking.objects.count(), 7)

    def test_shared_english_post_office_is_reused_without_code_collision(self):
        gbr = Region.objects.create(
            code="GBR", name="United Kingdom", abbrev="GBR", region_tier="COUNTRY",
            created_by=self.admin, modified_by=self.admin,
        )
        bristol_reg = Region.objects.create(
            code="GBR-BS1", name="Bristol", abbrev="BS", region_tier="CITY",
            parent_region=gbr, created_by=self.admin, modified_by=self.admin,
        )
        existing_bristol = PostOffice.objects.create(
            name="Bristol", code="GBR-BS1-1", created_by=self.admin, modified_by=self.admin,
        )
        PostOfficeRegion.objects.create(
            post_office=existing_bristol, region=bristol_reg,
            created_by=self.admin, modified_by=self.admin,
        )

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _, _ = _build_scottish_bundle(root / "bundle", self.admin.pk)

            out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("pmos", "import", str(bundle), "--actor", str(self.admin.pk), stdout=out)

            self.assertIn("OFFICE reuse: 1", out.getvalue())
            self.assertEqual(PostOffice.objects.filter(name="Bristol").count(), 1)
            bs_marking = Marking.objects.get(code="PMOS2-BS-M0001")
            self.assertEqual(bs_marking.post_office_id, existing_bristol.pk)
            receipt = CatalogSourceItem.objects.get(
                reference_work__code="PMOS2", kind="OFFICE", source_key="GBR-BS1-PMOS-1"
            )
            self.assertEqual(receipt.post_office_id, existing_bristol.pk)

    def test_import_queue_creates_pending_submissions_and_direct_loads_bundle(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _, _ = _build_scottish_bundle(root / "bundle", self.admin.pk)

            out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command(
                    "pmos", "import", str(bundle),
                    "--queue", "--actor", str(self.admin.pk),
                    stdout=out,
                )

            self.assertIn("Import review complete.", out.getvalue())
            self.assertEqual(Marking.objects.count(), 0)
            ab_col = Collection.objects.get(region__code="GBR-AB1")
            ed_col = Collection.objects.get(region__code="GBR-ED1")
            du_col = Collection.objects.get(region__code="IRL-DU1")
            self.assertEqual(
                Submission.objects.filter(collection=ab_col, status=Submission.STATUS_PENDING).count(),
                4,
            )
            self.assertEqual(
                Submission.objects.filter(collection=ed_col, status=Submission.STATUS_PENDING).count(),
                1,
            )
            self.assertEqual(
                Submission.objects.filter(collection=du_col, status=Submission.STATUS_PENDING).count(),
                1,
            )

            # Direct maintenance load with --truncate works cleanly too.
            direct_out = io.StringIO()
            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command(
                    "pmos", "import", str(bundle),
                    "--direct", "--truncate", "--dry-run",
                    stdout=direct_out,
                )
            self.assertIn("[DRY RUN] Done.", direct_out.getvalue())

    def test_drop_dry_run_and_live_keeps_countries_and_lookups_and_allows_reload(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _, _ = _build_scottish_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                call_command("pmos", "import", str(bundle), "--actor", str(self.admin.pk), stdout=io.StringIO())

                dry_out = io.StringIO()
                call_command("pmos", "drop", "GBR-AB1", "--dry-run", stdout=dry_out)
                self.assertIn("[DRY RUN]", dry_out.getvalue())
                self.assertEqual(Marking.objects.filter(code__startswith="PMOS2-AB-").count(), 4)

                live_out = io.StringIO()
                call_command("pmos", "drop", "GBR-AB1", stdout=live_out)
                self.assertIn("Region GBR-AB1 contents removed", live_out.getvalue())

                # Aberdeenshire removed; other regions, GBR/IRL, lookups, and staged media retained.
                self.assertEqual(Marking.objects.filter(code__startswith="PMOS2-AB-").count(), 0)
                self.assertEqual(Marking.objects.count(), 3)
                self.assertTrue(Region.objects.filter(code="GBR").exists())
                self.assertTrue(Region.objects.filter(code="IRL").exists())
                self.assertTrue(ReferenceWork.objects.filter(code="PMOS2").exists())
                self.assertEqual(Color.objects.count(), 3)
                self.assertEqual(Shape.objects.count(), 4)
                self.assertEqual(Lettering.objects.count(), 2)
                self.assertTrue((media_root / "pmos" / "ab" / "ab65.png").is_file())

                # Reloading the full bundle recreates only the dropped region's items.
                reload_out = io.StringIO()
                call_command("pmos", "import", str(bundle), "--actor", str(self.admin.pk), stdout=reload_out)
                self.assertIn("MARKING create: 4", reload_out.getvalue())
                self.assertIn("MARKING skip: 3", reload_out.getvalue())
                self.assertEqual(Marking.objects.count(), 7)

    def test_protected_report_paths_and_option_guards(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            media_root = root / "served_media"
            media_root.mkdir()
            bundle, _, _, _ = _build_scottish_bundle(root / "bundle", self.admin.pk)

            with override_settings(MEDIA_ROOT=str(media_root)):
                with self.assertRaisesMessage(CommandError, "--refresh-pending requires --queue"):
                    call_command("pmos", "import", str(bundle), "--refresh-pending")

                with self.assertRaisesMessage(CommandError, "--truncate requires --direct"):
                    call_command("pmos", "import", str(bundle), "--truncate")

                for protected_name in ("run_manifest.json", "quarantined.csv", "skipped_xrefs.csv"):
                    with self.assertRaisesMessage(CommandError, "outside the bundle input files"):
                        call_command(
                            "pmos", "import", str(bundle),
                            "--dry-run", "--actor", str(self.admin.pk),
                            "--review-report", str(bundle / protected_name),
                        )

    def test_womble_forwards_options_to_bodger(self):
        with patch.object(sys, "path", [str(REPO_ROOT / "tools"), *sys.path]):
            with patch("bodger_tools.installation", return_value=(Path("/bodger"), Path("/python"))):
                with patch("subprocess.run") as run:
                    call_command(
                        "pmos", "womble",
                        "--input", "/tmp/pmos_catalog.csv",
                        "--images-dir", "/tmp/images",
                        "--out", "/tmp/out",
                        "--media-out", "/tmp/media",
                        "--section", "NA,AB",
                        "--overrides", "/tmp/overrides.csv",
                        "--no-images",
                        "--audit-ts", AUDIT_TS,
                    )
                run.assert_called_once_with(
                    [
                        Path("/python"),
                        Path("/bodger/tools/pmos_wombler.py"),
                        "--out", "/tmp/out",
                        "--input", "/tmp/pmos_catalog.csv",
                        "--images-dir", "/tmp/images",
                        "--media-out", "/tmp/media",
                        "--section", "NA,AB",
                        "--overrides", "/tmp/overrides.csv",
                        "--audit-ts", AUDIT_TS,
                        "--no-images",
                    ],
                    check=True,
                )
