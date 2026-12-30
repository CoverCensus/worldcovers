"""Tests for tools/build_color_mapping.py and sites/apmc/color_consolidation.csv."""
import csv
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

from build_color_mapping import build_mapping, load_rules  # noqa: E402


APMC_RULES = ROOT / "sites" / "apmc" / "color_consolidation.csv"


def _write_report(path: Path, rows: list[tuple[int, str]]) -> None:
    with path.open("w", encoding="ascii", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(["color_id", "name"])
        writer.writerows(rows)


def test_apmc_canonical_rules_file_is_valid_and_complete():
    rules = load_rules(APMC_RULES)
    kept = sorted(k for k, (action, _) in rules.items() if action == "keep")
    merged = [k for k, (action, _) in rules.items() if action == "merge"]
    assert len(rules) == 80
    assert len(kept) == 11
    assert len(merged) == 69
    assert kept == [
        "black",
        "blue",
        "brown",
        "gray",
        "green",
        "magenta",
        "orange",
        "pink",
        "red",
        "violet",
        "yellow",
    ]
    assert rules["deep orange"] == ("merge", "ORANGE")
    assert rules["maroon"] == ("merge", "MAGENTA")
    assert rules["purple"] == ("merge", "VIOLET")
    assert rules["blue green"] == ("merge", "BLUE")


def test_build_mapping_binds_site_ids_and_casing(tmp_path):
    report = tmp_path / "before.csv"
    output = tmp_path / "site.csv"
    _write_report(
        report,
        [
            (10, "BLACK"),
            (11, "RED"),
            (12, "ORANGE"),
            (13, "BLUE"),
            (42, "DEEP ORANGE"),
            (43, "RED BROWN"),
            (44, "RED-BROWN"),
            (45, "BLUE-GREEN"),
        ],
    )
    stats = build_mapping(APMC_RULES, report, output)
    assert stats == {"live_colors": 8, "changes": 4, "kept": 4}

    with output.open(encoding="ascii", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert rows == [
        {"color_id": "42", "name": "DEEP ORANGE", "action": "merge", "target": "ORANGE"},
        {"color_id": "43", "name": "RED BROWN", "action": "merge", "target": "RED"},
        {"color_id": "44", "name": "RED-BROWN", "action": "merge", "target": "RED"},
        {"color_id": "45", "name": "BLUE-GREEN", "action": "merge", "target": "BLUE"},
    ]


def test_build_mapping_fails_closed_on_unlisted_live_color(tmp_path):
    report = tmp_path / "before.csv"
    output = tmp_path / "site.csv"
    _write_report(report, [(1, "BLACK"), (2, "CHARTREUSE")])
    with pytest.raises(ValueError, match="CHARTREUSE"):
        build_mapping(APMC_RULES, report, output)
    assert not output.exists()


def test_build_mapping_fails_closed_on_missing_target_color(tmp_path):
    report = tmp_path / "before.csv"
    output = tmp_path / "site.csv"
    _write_report(report, [(1, "BLACK"), (2, "OLIVE GREEN")])
    with pytest.raises(ValueError, match="GREEN"):
        build_mapping(APMC_RULES, report, output)
    assert not output.exists()
