"""Womble, import, or drop Postal Markings of Scotland (PMOS2) data."""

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

__all__ = ["Command", "REQUIRED_CSVS", "SECTION_SLUG_RE", "check_pmos_package"]


def check_pmos_package(
    directory: Path,
    manifest: dict,
    media_dir: Path,
    dry_run: bool,
    allow_quarantined: bool,
) -> None:
    """Validate a PMOS2 wombler bundle and stage tracing media before DB writes."""
    check_catalog_package(
        directory,
        manifest,
        media_dir,
        catalog="PMOS2",
        media_prefix="pmos",
        media_label="PMOS",
        dry_run=dry_run,
        allow_quarantined=allow_quarantined,
    )


class Command(CatalogImportCommand):
    help = __doc__

    def add_arguments(self, parser):
        commands = parser.add_subparsers(dest="stage", required=True)

        womble = commands.add_parser(
            "womble",
            help="Build a PMOS2 WorldCovers CSV bundle via bodger pmos_wombler.py.",
        )
        womble.add_argument("--input", type=Path, help="Linked PMOS catalog CSV.")
        womble.add_argument("--images-dir", type=Path, help="Extracted PMOS Table 01 images directory.")
        womble.add_argument("--out", type=Path, help="Fresh output bundle directory.")
        womble.add_argument("--media-out", type=Path, help="Optional media output root.")
        womble.add_argument(
            "--section",
            help="Comma-separated PMOS section abbreviations (e.g. NA or AB,ED,GW,EI).",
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
            help_text="Validate and import a PMOS2 wombler bundle.",
            media_prefix="pmos",
            dir_help="Path to the prepared wombler bundle directory.",
        )
        self.add_drop_parser(commands, example_code="GBR-NA1")

    def run_stage(self, opts):
        stage = opts["stage"]
        if stage == "import":
            self.run_package_import(
                opts,
                check_fn=check_pmos_package,
                edition="PMOS2",
                code_prefix="PMOS2-",
                slug="pmos",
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
        out = opts["out"] or repo / "tools/wip/out/pmos"
        cmd = [python, tools / "pmos_wombler.py", "--out", str(out)]
        for key, flag in (
            ("input", "--input"),
            ("images_dir", "--images-dir"),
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
