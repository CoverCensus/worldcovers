"""Build a site-specific ID-bound mapping CSV from a live --report census.

Usage:
    .venv/bin/python tools/build_color_mapping.py \\
        --rules sites/apmc/color_consolidation.csv \\
        --report /path/to/before.csv \\
        --output /path/to/site-mapping.csv

Fails closed if the live host contains any Color not listed in the rule table,
or if any required merge target does not exist on the host.
"""
from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

VALID_ACTIONS = ("keep", "merge", "null")


def load_rules(rules_path: Path) -> dict[str, tuple[str, str]]:
    with rules_path.open(encoding="ascii", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or not {"name", "action", "target"} <= set(reader.fieldnames):
            raise ValueError(f"{rules_path}: needs columns name, action, target")
        rules: dict[str, tuple[str, str]] = {}
        for line, row in enumerate(reader, start=2):
            name = (row.get("name") or "").strip()
            action = (row.get("action") or "").strip().lower()
            target = (row.get("target") or "").strip()
            if not name:
                raise ValueError(f"{rules_path}:{line}: empty color name")
            if action not in VALID_ACTIONS:
                raise ValueError(f"{rules_path}:{line}: invalid action {action!r}")
            key = name.casefold()
            if key in rules:
                raise ValueError(f"{rules_path}:{line}: duplicate rule for {name!r}")
            if action == "merge" and not target:
                raise ValueError(f"{rules_path}:{line}: merge rule for {name!r} needs a target")
            if action != "merge" and target:
                raise ValueError(f"{rules_path}:{line}: non-merge rule for {name!r} must not set target")
            rules[key] = (action, target)

    for key, (action, target) in rules.items():
        if action != "merge":
            continue
        target_key = target.casefold()
        if target_key == key:
            raise ValueError(f"{rules_path}: {key!r} cannot merge into itself")
        target_rule = rules.get(target_key)
        if target_rule is None or target_rule[0] != "keep":
            raise ValueError(
                f"{rules_path}: target {target!r} must be listed with action 'keep'"
            )
    return rules


def build_mapping(rules_path: Path, report_path: Path, output_path: Path) -> dict[str, int]:
    rules = load_rules(rules_path)

    with report_path.open(encoding="ascii", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames or not {"color_id", "name"} <= set(reader.fieldnames):
            raise ValueError(f"{report_path}: needs columns color_id, name")
        live_rows = list(reader)

    live_by_key: dict[str, tuple[str, str]] = {}
    for line, row in enumerate(live_rows, start=2):
        color_id = (row.get("color_id") or "").strip()
        name = (row.get("name") or "").strip()
        if not color_id.isdigit() or not name:
            raise ValueError(f"{report_path}:{line}: invalid color_id or name")
        key = name.casefold()
        if key in live_by_key:
            raise ValueError(f"{report_path}:{line}: duplicate live color {name!r}")
        live_by_key[key] = (color_id, name)

    unlisted = [name for key, (_, name) in live_by_key.items() if key not in rules]
    if unlisted:
        joined = ", ".join(sorted(unlisted))
        raise ValueError(
            f"Unlisted live Color(s) absent from {rules_path}: {joined}"
        )

    out_rows: list[dict[str, str]] = []
    kept = 0
    for key, (color_id, live_name) in live_by_key.items():
        action, target = rules[key]
        if action == "keep":
            kept += 1
            continue
        live_target_name = ""
        if action == "merge":
            live_target = live_by_key.get(target.casefold())
            if live_target is None:
                raise ValueError(
                    f"Merge target {target!r} for live Color {live_name!r} does not exist in {report_path}"
                )
            live_target_name = live_target[1]
        out_rows.append(
            {
                "color_id": color_id,
                "name": live_name,
                "action": action,
                "target": live_target_name,
            }
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="ascii", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=["color_id", "name", "action", "target"])
        writer.writeheader()
        writer.writerows(out_rows)

    return {
        "live_colors": len(live_by_key),
        "changes": len(out_rows),
        "kept": kept,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build an ID-bound site mapping CSV from a live color report."
    )
    parser.add_argument("--rules", required=True, type=Path, help="Canonical rules CSV (name,action,target).")
    parser.add_argument("--report", required=True, type=Path, help="Site census CSV from repair_catalog_colors --report.")
    parser.add_argument("--output", required=True, type=Path, help="Output site mapping CSV path.")
    args = parser.parse_args(argv)
    try:
        stats = build_mapping(args.rules, args.report, args.output)
    except (OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(
        f"Wrote {args.output}: {stats['changes']} change(s) out of "
        f"{stats['live_colors']} live Color(s); {stats['kept']} kept. "
        f"Use --expect {stats['changes']}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
