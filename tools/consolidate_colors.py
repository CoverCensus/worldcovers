"""Run the full APMC color consolidation workflow in one command.

Usage (from repo root, as the instance user, with the web service stopped):
    .venv/bin/python tools/consolidate_colors.py             # dry run + checks
    .venv/bin/python tools/consolidate_colors.py --commit    # apply + checks
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from build_color_mapping import build_mapping  # noqa: E402


def _run(cmd: list[str], *, env: dict[str, str] | None = None, log_path: Path | None = None) -> str:
    proc = subprocess.run(
        cmd,
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
    )
    combined = proc.stdout + (f"\n{proc.stderr}" if proc.stderr else "")
    if log_path is not None:
        log_path.write_text(combined, encoding="ascii", errors="backslashreplace")
    if proc.returncode != 0:
        if proc.stdout:
            print(proc.stdout, end="")
        if proc.stderr:
            print(proc.stderr, end="", file=sys.stderr)
        raise SystemExit(proc.returncode)
    return proc.stdout


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run census, mapping, hash checks, dry run, and optional commit for color consolidation."
    )
    parser.add_argument(
        "--rules",
        type=Path,
        default=Path("sites/apmc/color_consolidation.csv"),
        help="Canonical rules CSV (default: sites/apmc/color_consolidation.csv).",
    )
    parser.add_argument("--actor", type=int, default=1, help="Admin user ID (default: 1).")
    parser.add_argument("--commit", action="store_true", help="Apply changes after dry run and checks pass.")
    parser.add_argument("--run-dir", type=Path, default=None, help="Output directory for logs and CSVs.")
    args = parser.parse_args(argv)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_dir = args.run_dir or (ROOT / "tools/wip/color-consolidation" / f"run-{stamp}")
    run_dir.mkdir(parents=True, exist_ok=True)
    rules_path = args.rules if args.rules.is_absolute() else (ROOT / args.rules)
    before_csv = run_dir / "before.csv"
    after_csv = run_dir / "after.csv"
    mapping_csv = run_dir / "mapping.csv"
    state_json = run_dir / "check.json"

    py = sys.executable
    manage = [py, str(ROOT / "backend/manage.py")]
    print(f"Run directory: {run_dir}")

    # 1. Verify actor is an active superuser.
    actor_check = (
        f"from django.contrib.auth import get_user_model; "
        f"u = get_user_model().objects.get(pk={args.actor}); "
        f"assert u.is_active and u.is_superuser; "
        f"print('Actor {args.actor} OK:', u.get_username())"
    )
    print(_run([*manage, "shell", "-c", actor_check]).strip())

    # 2. Live census and ID-bound site mapping.
    _run(
        [*manage, "repair_catalog_colors", "--report", str(before_csv), "--no-color"],
        log_path=run_dir / "report.log",
    )
    try:
        stats = build_mapping(rules_path, before_csv, mapping_csv)
    except (OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    expect = stats["changes"]
    print(
        f"Census: {stats['live_colors']} live Color(s); "
        f"{expect} to merge; {stats['kept']} kept."
    )
    if expect == 0:
        print("Nothing to change; done.")
        return 0

    check_env = dict(os.environ)
    check_env.update(
        {
            "T65_MAPPING": str(mapping_csv),
            "T65_STATE": str(state_json),
            "T65_NOTE_OLD_COLOR": "1",
        }
    )
    check_cmd = [
        *manage,
        "shell",
        "-c",
        "import runpy; runpy.run_path('tools/check_catalog_colors.py', run_name='__main__')",
    ]

    # 3. Record before hashes.
    check_env["T65_PHASE"] = "before"
    out = _run(check_cmd, env=check_env, log_path=run_dir / "check-before.log")
    print(out.strip().splitlines()[-1])

    # 4. Dry run and verify nothing changed.
    dry_out = _run(
        [
            *manage,
            "repair_catalog_colors",
            "--mapping",
            str(mapping_csv),
            "--expect",
            str(expect),
            "--actor",
            str(args.actor),
            "--note-old-color",
            "--no-color",
        ],
        log_path=run_dir / "dry-run.log",
    )
    print(dry_out.strip())
    check_env["T65_PHASE"] = "dry"
    out = _run(check_cmd, env=check_env, log_path=run_dir / "check-dry.log")
    print(out.strip().splitlines()[-1])

    if not args.commit:
        print(f"Dry run passed. Re-run with --commit to apply. Logs: {run_dir}")
        return 0

    # 5. Commit and verify exact post-state.
    commit_out = _run(
        [
            *manage,
            "repair_catalog_colors",
            "--mapping",
            str(mapping_csv),
            "--expect",
            str(expect),
            "--actor",
            str(args.actor),
            "--note-old-color",
            "--commit",
            "--no-color",
        ],
        log_path=run_dir / "commit.log",
    )
    print(commit_out.strip())
    check_env["T65_PHASE"] = "after"
    out = _run(check_cmd, env=check_env, log_path=run_dir / "check-after.log")
    print(out.strip())

    _run(
        [*manage, "repair_catalog_colors", "--report", str(after_csv), "--no-color"],
        log_path=run_dir / "after.log",
    )
    hex_out = _run([*manage, "set_color_display_hex", "--dry-run"])
    print(hex_out.strip())
    print(f"DONE. Logs saved in {run_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
