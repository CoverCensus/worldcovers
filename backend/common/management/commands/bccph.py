"""Extract, womble, import, or drop British County Catalog (BCCPH2) data."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.core.management.base import BaseCommand, CommandError
from import_export.exceptions import ImportExportError

from common.catalog_bundle import CatalogBundleCommand
from common.catalog_import import import_catalog
from common.catalog_package import (
    REQUIRED_CSVS,
    SECTION_SLUG_RE,
    check_catalog_package,
    drop_region_contents,
    load_bodger,
)

__all__ = ["Command", "REQUIRED_CSVS", "SECTION_SLUG_RE", "check_bccph_package"]


def check_bccph_package(
    directory: Path,
    manifest: dict,
    media_dir: Path,
    dry_run: bool,
    allow_quarantined: bool,
) -> None:
    """Validate a BCCPH2 bundle and stage tracing PNGs before DB writes."""
    check_catalog_package(
        directory,
        manifest,
        media_dir,
        catalog="BCCPH2",
        media_prefix="bccph",
        media_label="BCCPH",
        dry_run=dry_run,
        allow_quarantined=allow_quarantined,
    )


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

        womble = commands.add_parser("womble", help="Build a BCCPH2 WorldCovers CSV bundle via bodger bccph_wombler.py.")
        womble.add_argument("--cache", type=Path, help="Stage 1 cache directory.")
        womble.add_argument("--out", type=Path, help="Fresh output bundle directory.")
        womble.add_argument("--media-out", type=Path, help="Optional media output root.")
        womble.add_argument(
            "--section",
            help="Comma-separated section abbreviations (e.g. RU or BM,BS,LL,M).",
        )
        womble.add_argument("--overrides", type=Path, help="Optional reviewed overrides CSV.")
        womble.add_argument(
            "--no-images",
            action="store_true",
            help="Skip tracing images and media copy.",
        )
        womble.add_argument(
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
            drop_region_contents(
                opts["region_code"],
                dry_run=bool(opts["dry_run"]),
                stdout=self.stdout,
            )
            return

        repo, root, python = load_bodger()
        tools = root / "tools"
        if stage == "extract":
            cmd = [python, tools / "bccph_extract.py"]
            for key, flag in (("xlsx", "--xlsx"), ("out", "--out"), ("section", "--section")):
                if opts[key]:
                    cmd.extend([flag, str(opts[key])])
            subprocess.run(cmd, check=True)
            return

        out = opts["out"] or repo / "tools/wip/out/bccph"
        cmd = [python, tools / "bccph_wombler.py", "--out", str(out)]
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
            code_prefix="BCCPH2-",
            publish=publish,
        )
        self.stdout.write(f"Review report: {report}")
