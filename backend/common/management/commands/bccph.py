"""Extract, munge, import, or drop British County Catalog (BCCPH2) data."""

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


def check_bccph_package(
    directory: Path,
    manifest: dict,
    media_dir: Path,
    dry_run: bool,
    allow_quarantined: bool,
) -> None:
    """Validate a BCCPH2 bundle and stage tracing PNGs before DB writes."""
    if not isinstance(manifest, dict) or manifest.get("catalog") != "BCCPH2":
        raise ValueError("Expected a BCCPH2 bundle")
    with (directory / "reference_works.csv").open(encoding="utf-8", newline="") as stream:
        codes = [r["code"] for r in csv.DictReader(stream)]
    if codes != ["BCCPH2"]:
        raise ValueError("Expected reference_works.csv to contain only BCCPH2")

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
            raise ValueError("Invalid BCCPH media path: " + raw_storage)
        rel = Path(raw_storage)
        if (
            rel.is_absolute()
            or len(rel.parts) != 3
            or rel.parts[0] != "bccph"
            or any(part in ("", ".", "..") for part in rel.parts)
            or not SECTION_SLUG_RE.fullmatch(rel.parts[1])
            or rel.parts[2] != original
            or Path(original).name != original
        ):
            raise ValueError("Invalid BCCPH media path: " + raw_storage)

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


def _load_bodger() -> tuple[Path, Path, Path]:
    repo = Path(__file__).resolve().parents[4]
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


class Command(BaseCommand):
    help = __doc__
    requires_system_checks = ()

    def add_arguments(self, parser):
        commands = parser.add_subparsers(dest="stage", required=True)

        extract = commands.add_parser("extract", help="Extract BCCPH1.xlsx into bodger cache.")
        extract.add_argument("--xlsx", type=Path, help="Path to BCCPH1.xlsx.")
        extract.add_argument("--out", type=Path, help="Output cache directory.")
        extract.add_argument(
            "--section",
            help="Comma-separated section abbreviations (e.g. RU or BM,BS,LL,M).",
        )

        munge = commands.add_parser("munge", help="Build a BCCPH2 WorldCovers CSV bundle.")
        munge.add_argument("--cache", type=Path, help="Stage 1 cache directory.")
        munge.add_argument("--out", type=Path, help="Fresh output bundle directory.")
        munge.add_argument("--media-out", type=Path, help="Optional media output root.")
        munge.add_argument(
            "--section",
            help="Comma-separated section abbreviations (e.g. RU or BM,BS,LL,M).",
        )
        munge.add_argument("--overrides", type=Path, help="Optional reviewed overrides CSV.")
        munge.add_argument(
            "--no-images",
            action="store_true",
            help="Skip tracing images and media copy.",
        )
        munge.add_argument(
            "--audit-ts",
            help="Optional fixed ISO timestamp for reproducible builds.",
        )

        load = commands.add_parser("import", help="Validate and import a BCCPH2 bundle.")
        load.add_argument("directory", type=Path, help="Path to the prepared bundle directory.")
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
            help="Bundle media root containing bccph/ (default: <bundle_dir>/media).",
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

        drop = commands.add_parser("drop", help="Remove imported contents for one Region code.")
        drop.add_argument("region_code", help="Exact Region.code, for example GBR-RU1.")
        drop.add_argument(
            "--dry-run",
            action="store_true",
            help="Report removal counts and roll back.",
        )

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
        stage = opts["stage"]
        if stage == "import":
            self._run_import(opts)
            return
        if stage == "drop":
            self._run_drop(opts)
            return

        repo, root, python = _load_bodger()
        tools = root / "tools"
        if stage == "extract":
            cmd = [python, tools / "bccph_extract.py"]
            for key, flag in (("xlsx", "--xlsx"), ("out", "--out"), ("section", "--section")):
                if opts[key]:
                    cmd.extend([flag, str(opts[key])])
            subprocess.run(cmd, check=True)
            return

        out = opts["out"] or repo / "tools/wip/out/bccph"
        cmd = [python, tools / "bccph_data_munger.py", "--out", str(out)]
        for key, flag in (
            ("cache", "--cache"),
            ("media_out", "--media-out"),
            ("section", "--section"),
            ("overrides", "--overrides"),
            ("audit_ts", "--audit-ts"),
        ):
            if opts[key]:
                cmd.extend([flag, str(opts[key])])
        if opts["no_images"]:
            cmd.append("--no-images")
        subprocess.run(cmd, check=True)

    def _run_import(self, opts):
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
        check_bccph_package(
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
                skip_report=opts["review_report"] or str(directory / "bccph_direct_skips.csv"),
            )
            return

        actor = get_user_model().objects.filter(pk=opts["actor"]).first()
        if actor is None:
            raise CommandError("Unknown import user.")
        publish = not opts["queue"]
        report = opts["review_report"] or directory / "bccph_review.csv"
        import_catalog(
            directory,
            actor,
            opts["dry_run"],
            self.stdout,
            report,
            opts["refresh_pending"],
            edition="BCCPH2",
            code_prefix="BPMC-",
            publish=publish,
        )
        self.stdout.write(f"Review report: {report}")

    def _run_drop(self, opts):
        region_code = opts["region_code"]
        try:
            region = Region.objects.get(code=region_code)
        except Region.DoesNotExist as exc:
            raise CommandError(f"No Region found with code={ascii(region_code)}.") from exc

        dry_run = bool(opts["dry_run"])
        collection = Collection.objects.filter(region=region).first()
        if collection:
            scope = collection_scope(collection)
        else:
            offices = set(
                PostOffice.objects.filter(
                    Q(code__startswith=f"{region.code}-") | Q(post_office_regions__region=region)
                ).values_list("pk", flat=True)
            )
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
            counts = delete_contents(scope)
            if dry_run:
                transaction.set_rollback(True)

        for label, count in counts:
            self.stdout.write(f"  {label:<32s} count={count:>5d}")
        prefix = "[DRY RUN] " if dry_run else ""
        self.stdout.write(
            f"{prefix}Region {region.code} contents removed; media files retained."
        )
