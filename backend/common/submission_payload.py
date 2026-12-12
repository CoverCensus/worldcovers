"""Shared Submission payload parsing, classification, and storage-key helpers."""
from __future__ import annotations

from typing import Any

from common.models import Cover, MarkingType

BOOL_TRUE = frozenset({"true", "yes", "1", "on"})
BOOL_FALSE = frozenset({"false", "no", "0", "off"})

MARKING_TYPES = tuple(choice for choice, _label in MarkingType.choices)

CITATION_ID_KEYS = (
    "reference_work_ids",
    "referenceWorkIds",
    "reference_work_ids[]",
)

COVER_DATE_KEYS = (
    "cover_date_unknown",
    "cover_date_year",
    "cover_date_month",
    "cover_date_day",
    "cover_date",
    "coverDate",
    "cover_granularity",
    "coverGranularity",
)

MARKING_DATE_BOUNDARY_KEYS = (
    (
        "marking_erd",
        "marking_erd_granularity",
        "marking_erd_unknown",
        "marking_erd_date_year",
        "marking_erd_date_month",
        "marking_erd_date_day",
    ),
    (
        "marking_lrd",
        "marking_lrd_granularity",
        "marking_lrd_unknown",
        "marking_lrd_date_year",
        "marking_lrd_date_month",
        "marking_lrd_date_day",
    ),
)

MARKING_DATE_SUBMIT_KEYS = (
    "marking_dates_seen",
    *MARKING_DATE_BOUNDARY_KEYS[0],
    *MARKING_DATE_BOUNDARY_KEYS[1],
)


def parse_bool(raw: Any) -> bool | None:
    """Parse a boolean scalar into True/False, or None if unrecognized."""
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, int):
        if raw == 1:
            return True
        if raw == 0:
            return False
        return None
    if isinstance(raw, str):
        text = raw.strip().lower()
        if text in BOOL_TRUE:
            return True
        if text in BOOL_FALSE:
            return False
    return None


def is_truthy(raw: Any) -> bool:
    """True only when raw parses as a true boolean value."""
    return parse_bool(raw) is True


def parse_int(value: Any) -> int | None:
    """Tolerant integer parser. Rejects booleans and returns None on blank/invalid input."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def parse_positive_int(value: Any) -> int | None:
    """Return a positive integer, or None when absent, non-positive, or invalid."""
    parsed = parse_int(value)
    return parsed if parsed is not None and parsed > 0 else None


def is_cover_payload(payload: Any) -> bool:
    """Return True when a Submission payload represents a Cover (create or edit)."""
    if not isinstance(payload, dict):
        return False
    kind = str(
        payload.get("submission_kind") or payload.get("submissionKind") or ""
    ).strip().lower()
    if kind == "cover":
        return True
    if kind in {"marking", "townmark", "ratemark", "auxmark"}:
        return False

    type_value = str(payload.get("type") or "").strip().upper()
    if type_value in MARKING_TYPES:
        return False
    if type_value in Cover.COVER_TYPE_CODES:
        return True

    if parse_positive_int(
        payload.get("edit_cover_id") or payload.get("editCoverId")
    ) is not None:
        return True

    has_parent = (
        parse_positive_int(
            payload.get("parent_marking_id")
            or payload.get("parentMarkingId")
            or payload.get("marking_id")
            or payload.get("markingId")
        )
        is not None
    )
    if not has_parent:
        return False
    has_town = bool(str(payload.get("town") or "").strip())
    if has_town:
        return False

    has_cover_date = bool(
        str(payload.get("cover_date") or payload.get("coverDate") or "").strip()
    ) or any(
        payload.get(key) not in (None, "")
        for key in ("cover_date_year", "cover_date_month", "cover_date_day")
    ) or is_truthy(payload.get("cover_date_unknown"))
    has_cover_media = bool(
        payload.get("cover_image_metas")
        or payload.get("source_marking_image_id")
        or payload.get("sourceMarkingImageId")
    )
    return has_cover_date or has_cover_media or parse_positive_int(
        payload.get("parent_marking_id") or payload.get("parentMarkingId")
    ) is not None


def normalize_storage_filename(value: Any) -> str:
    """Normalize a storage_filename or media URL for tail matching."""
    text = str(value or "").strip().lstrip("/")
    if text.startswith("markings/"):
        text = text[len("markings/"):]
    return text


def storage_key_matches(candidate: Any, target_storage_filename: Any) -> bool:
    """True when a URL or storage key matches target_storage_filename."""
    target = normalize_storage_filename(target_storage_filename)
    if not target:
        return False
    cand = normalize_storage_filename(candidate)
    if not cand:
        return False
    return cand == target or cand.endswith("/" + target)
