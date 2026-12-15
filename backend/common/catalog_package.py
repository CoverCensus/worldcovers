"""Shared package validation, media staging, and Region drop helpers for catalog bundles."""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Q
from import_export.exceptions import ImportExportError

from common.catalog_bundle import CatalogBundleCommand
from common.catalog_import import import_catalog
from common.collection_archive import collection_scope
from common.collection_removal import delete_contents
from common.date_range import suppress_date_range_recompute
from common.models import (
    Collection,
    CoverMarking,
    Marking,
    PostOffice,
    Region,
    Submission,
)

REQUIRED_CSVS = (
    "colors",
    "letterings",
    "shapes",
    "regions",
    "reference_works",
    "post_offices",
    "post_office_regions",
    "markings",
    "dates_seen",
    "citations",
    "images",
)

SECTION_SLUG_RE = re.compile(r"^[a-z][a-z0-9_-]*$")


def check_catalog_package(
    directory: Path,
    manifest: dict,
    media_dir: Path,
    *,
    catalog: str,
    media_prefix: str,
    media_label: str,
    dry_run: bool,
    allow_quarantined: bool,
) -> None:
    """Validate a natural-key catalog bundle and stage tracing media before DB writes."""
    if not isinstance(manifest, dict) or manifest.get("catalog") != catalog:
        raise ValueError(f"Expected a {catalog} bundle")
    with (directory / "reference_works.csv").open(encoding="utf-8", newline="") as stream:
        codes = [r["code"] for r in csv.DictReader(stream)]
    if codes != [catalog]:
        raise ValueError(f"Expected reference_works.csv to contain only {catalog}")

    quarantined = int(manifest.get("quarantined_count", 0))
    if quarantined > 0 and not allow_quarantined:
        raise ValueError(
            f"Bundle has {quarantined} quarantined row(s); resolve them or pass --allow-quarantined"
        )

    csv_hashes = manifest.get("csv_sha256")
    if not isinstance(csv_hashes, dict):
        raise ValueError("Manifest is missing csv_sha256")
    for stem in REQUIRED_CSVS:
        name = stem + ".csv"
        path = directory / name
        expected = csv_hashes.get(name)
        if not path.is_file() or not expected:
            raise ValueError("Missing required bundle file or checksum: " + name)
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError("Bundle checksum mismatch: " + name)

    with (directory / "images.csv").open(encoding="utf-8", newline="") as stream:
        images = list(csv.DictReader(stream))
    expected_images = manifest.get("counts", {}).get("images")
    if expected_images is not None and len(images) != expected_images:
        raise ValueError("Image inventory does not match manifest count")

    for row in images:
        raw_storage = row.get("storage_filename", "")
        original = row.get("original_filename", "")
        if not raw_storage or "\\" in raw_storage:
            raise ValueError(f"Invalid {media_label} media path: " + raw_storage)
        rel = Path(raw_storage)
        if (
            rel.is_absolute()
            or len(rel.parts) != 3
            or rel.parts[0] != media_prefix
            or any(part in ("", ".", "..") for part in rel.parts)
            or not SECTION_SLUG_RE.fullmatch(rel.parts[1])
            or rel.parts[2] != original
            or Path(original).name != original
        ):
            raise ValueError(f"Invalid {media_label} media path: " + raw_storage)

        checksum = row.get("file_checksum", "")
        if not checksum:
            raise ValueError("Missing image checksum: " + raw_storage)
        target = Path(settings.MEDIA_ROOT) / rel
        source = media_dir / rel
        for path in (source, target):
            if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
                raise ValueError("Image checksum mismatch: " + str(rel))
        if target.is_file():
            continue
        if not source.is_file():
            raise ValueError("Missing package image: " + str(rel))
        if not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=target.parent) as tmp:
                with source.open("rb") as image:
                    shutil.copyfileobj(image, tmp)
                tmp.flush()
                os.chmod(tmp.name, 0o644)
                try:
                    os.link(tmp.name, target)
                except FileExistsError:
                    if hashlib.sha256(target.read_bytes()).hexdigest() != checksum:
                        raise ValueError("Conflicting media file: " + str(rel))


def load_bodger() -> tuple[Path, Path, Path]:
    """Resolve repo root, bodger checkout root, and bodger Python interpreter."""
    repo = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo / "tools"))
    try:
        from bodger_tools import BodgerError, installation

        try:
            root, python = installation()
        except BodgerError as exc:
            raise CommandError(str(exc)) from exc
    finally:
        sys.path.pop(0)
    return repo, root, python


def delete_region_contents(
    region: Region,
    *,
    dry_run: bool,
    include_region_links: bool = True,
):
    """Remove imported contents for one Region, returning [(label, count), ...]."""
    collection = Collection.objects.filter(region=region).first()
    if collection:
        scope = collection_scope(collection)
    else:
        office_filter = Q(code__startswith=f"{region.code}-")
        if include_region_links:
            office_filter |= Q(post_office_regions__region=region)
        offices = set(PostOffice.objects.filter(office_filter).values_list("pk", flat=True))
        markings = set(
            Marking.all_objects.filter(post_office_id__in=offices).values_list("pk", flat=True)
        )
        scope = {
            "regions": {region.pk},
            "post_offices": offices,
            "markings": markings,
            "covers": set(
                CoverMarking.objects.filter(marking_id__in=markings).values_list(
                    "cover_id", flat=True
                )
            ),
            "submissions": set(
                Submission.objects.filter(marking_id__in=markings).values_list("pk", flat=True)
            ),
        }

    with transaction.atomic():
        with suppress_date_range_recompute():
            counts = delete_contents(scope)
        if dry_run:
            transaction.set_rollback(True)
    return counts


def drop_region_contents(region_code: str, *, dry_run: bool, stdout) -> None:
    """Remove imported contents for one exact Region.code, retaining media and lookups."""
    try:
        region = Region.objects.get(code=region_code)
    except Region.DoesNotExist as exc:
        raise CommandError(f"No Region found with code={ascii(region_code)}.") from exc

    counts = delete_region_contents(region, dry_run=dry_run, include_region_links=True)
    for label, count in counts:
        stdout.write(f"  {label:<32s} count={count:>5d}")
    prefix = "[DRY RUN] " if dry_run else ""
    stdout.write(
        f"{prefix}Region {region.code} contents removed; media files retained."
    )


class CatalogImportCommand(BaseCommand):
    """Shared BaseCommand scaffolding for catalog extract/womble/import/drop commands."""

    requires_system_checks = ()

    def handle(self, *args, **opts):
        try:
            self.run_stage(opts)
        except (
            ValueError,
            OSError,
            KeyError,
            ObjectDoesNotExist,
            ValidationError,
            ImportExportError,
            subprocess.CalledProcessError,
        ) as exc:
            raise CommandError(ascii(str(exc))) from exc

    def run_stage(self, opts):
        raise NotImplementedError

    @staticmethod
    def add_package_import_parser(
        commands,
        *,
        help_text: str,
        media_prefix: str,
        dir_help: str = "Path to the prepared bundle directory.",
    ):
        load = commands.add_parser("import", help=help_text)
        load.add_argument("directory", type=Path, help=dir_help)
        load.add_argument("--dry-run", action="store_true", help="Validate and roll back DB writes.")
        mode = load.add_mutually_exclusive_group()
        mode.add_argument(
            "--main-catalog",
            action="store_true",
            help="Publish directly to the main catalog with source receipts (default).",
        )
        mode.add_argument(
            "--queue",
            action="store_true",
            help="Queue Entries for County Editor review.",
        )
        mode.add_argument(
            "--direct",
            action="store_true",
            help="Direct maintenance load via CatalogBundleCommand.",
        )
        load.add_argument("--actor", type=int, default=1, help="User ID for audit attribution.")
        load.add_argument(
            "--media-dir",
            type=Path,
            help=f"Bundle media root containing {media_prefix}/ (default: <bundle_dir>/media).",
        )
        load.add_argument(
            "--review-report",
            "--skip-report",
            dest="review_report",
            help="Path for the review or skip report CSV.",
        )
        load.add_argument(
            "--refresh-pending",
            action="store_true",
            help="Refresh pending review proposals (requires --queue).",
        )
        load.add_argument(
            "--allow-quarantined",
            action="store_true",
            help="Allow importing a bundle whose manifest reports quarantined rows.",
        )
        load.add_argument(
            "--truncate",
            action="store_true",
            help="Truncate catalog tables before loading (requires --direct).",
        )
        return load

    @staticmethod
    def add_drop_parser(commands, *, example_code: str):
        drop = commands.add_parser("drop", help="Remove imported contents for one Region code.")
        drop.add_argument("region_code", help=f"Exact Region.code, for example {example_code}.")
        drop.add_argument(
            "--dry-run",
            action="store_true",
            help="Report removal counts and roll back.",
        )
        return drop

    def run_package_import(
        self,
        opts,
        *,
        check_fn,
        edition: str,
        code_prefix: str,
        slug: str,
    ) -> None:
        directory = opts["directory"]
        if not directory.is_dir():
            raise CommandError(f"Not a directory: {directory}")
        if opts["refresh_pending"] and not opts["queue"]:
            raise CommandError("--refresh-pending requires --queue.")
        if opts["truncate"] and not opts["direct"]:
            raise CommandError("--truncate requires --direct.")

        manifest_path = directory / "run_manifest.json"
        if not manifest_path.is_file():
            raise CommandError(f"Missing bundle manifest: {manifest_path}")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        media_dir = opts["media_dir"] or directory / "media"
        check_fn(
            directory,
            manifest,
            media_dir,
            opts["dry_run"],
            opts["allow_quarantined"],
        )

        if opts["direct"]:
            loader = CatalogBundleCommand(stdout=self.stdout, stderr=self.stderr)
            loader.handle(
                directory=str(directory),
                truncate=opts["truncate"],
                only=None,
                dry_run=opts["dry_run"],
                allow_missing=False,
                skip_report=opts["review_report"] or str(directory / f"{slug}_direct_skips.csv"),
            )
            return

        actor = get_user_model().objects.filter(pk=opts["actor"]).first()
        if actor is None:
            raise CommandError("Unknown import user.")
        publish = not opts["queue"]
        report = opts["review_report"] or directory / f"{slug}_review.csv"
        import_catalog(
            directory,
            actor,
            opts["dry_run"],
            self.stdout,
            report,
            opts["refresh_pending"],
            edition=edition,
            code_prefix=code_prefix,
            publish=publish,
        )
        self.stdout.write(f"Review report: {report}")
