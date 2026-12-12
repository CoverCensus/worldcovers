"""Extract, womble, import, or drop British County Catalog (BCCPH2) data."""

from __future__ import annotations

import subprocess
from pathlib import Path

from common.catalog_package import (
    REQUIRED_CSVS,
    SECTION_SLUG_RE,
    CatalogImportCommand,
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


class Command(CatalogImportCommand):
    help = __doc__

    def add_arguments(self, parser):
        commands = parser.add_subparsers(dest="stage", required=True)

        extract = commands.add_parser("extract", help="Extract BCCPH1.xlsx into bodger cache.")
        extract.add_argument("--xlsx", type=Path, help="Path to BCCPH1.xlsx.")
        extract.add_argument("--out", type=Path, help="Output cache directory.")
        extract.add_argument(
            "--section",
            help="Comma-separated section abbreviations (e.g. RU or BM,BS,LL,M).",
        )

        womble = commands.add_parser(
            "womble",
            help="Build a BCCPH2 WorldCovers CSV bundle via bodger bccph_wombler.py.",
        )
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

        self.add_package_import_parser(
            commands,
            help_text="Validate and import a BCCPH2 bundle.",
            media_prefix="bccph",
        )
        self.add_drop_parser(commands, example_code="GBR-RU1")

    def run_stage(self, opts):
        stage = opts["stage"]
        if stage == "import":
            self.run_package_import(
                opts,
                check_fn=check_bccph_package,
                edition="BCCPH2",
                code_prefix="BCCPH2-",
                slug="bccph",
            )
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
