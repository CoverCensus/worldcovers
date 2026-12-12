"""Scalar, FK, and payload parsers shared across Marking and Cover submission apply."""
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Any

from common.models import Cover, Image, Lettering
from common.submission_payload import (
    BOOL_FALSE as _BOOL_FALSE,
    BOOL_TRUE as _BOOL_TRUE,
    CITATION_ID_KEYS as _CITATION_ID_KEYS,
    COVER_DATE_KEYS as _COVER_DATE_KEYS,
    MARKING_TYPES as _MARKING_TYPES,
    parse_bool,
    parse_int as _parse_int,
)

_COVER_TYPES = Cover.COVER_TYPE_CODES

_LETTERING_KEYS = (
    "lettering_style_id",
    "lettering",
    "lettering_id",
    "lettering_style",
    "letteringStyle",
)


class SubmissionApplyError(ValueError):
    """Raised when submission submitted_data is malformed."""


def _required_str(payload: dict, key: str) -> str:
    raw = payload.get(key)
    if raw is None:
        raise SubmissionApplyError("{} is required.".format(key))
    s = str(raw).strip()
    if not s:
        raise SubmissionApplyError("{} is required.".format(key))
    return s


def _coerce_required_bool(payload: dict, key: str) -> bool:
    """
    Parse a required boolean from payload[key]. Accepts True/False, 1/0,
    or true/false/yes/no/on/off (case-insensitive). Raises if missing or invalid.
    """
    if key not in payload:
        raise SubmissionApplyError(
            "{} is required and must be true or false.".format(key)
        )
    parsed = parse_bool(payload[key])
    if parsed is None:
        raise SubmissionApplyError(
            "{} is required and must be true or false.".format(key)
        )
    return parsed


def _coerce_optional_bool(payload: dict, key: str, default):
    """
    Parse an optional boolean from payload[key]. Returns `default` when the key
    is missing, empty, or unparseable.
    """
    if key not in payload:
        return default
    raw = payload[key]
    if raw is None or raw == "":
        return default
    parsed = parse_bool(raw)
    return default if parsed is None else parsed


def _payload_affirms_no_images(payload: dict, subject_type) -> bool:
    if subject_type == Image.SUBJECT_COVER:
        keys = ("no_cover_image", "noCoverImage", "cover_no_image", "coverNoImage")
    else:
        keys = (
            "no_marking_image",
            "noMarkingImage",
            "marking_no_image",
            "markingNoImage",
        )
    for key in (*keys, "no_image", "noImage"):
        if _coerce_optional_bool(payload, key, False):
            return True
    return False


_CENTS = Decimal("0.01")


def _parse_decimal(value: Any) -> Decimal | None:
    """Parse a submitted amount at the two decimal places every catalog
    DecimalField stores (rate_val, width, height, valuation amt).

    The database quantizes on save, but the approve path snapshots the
    in-memory row for the audit diff, which compares str() values. Without
    this, a form that sends "3" for a stored 3.00 records a fake
    "rate val: 3.00 -> 3" change in Record History.
    """
    if value is None:
        return None
    if isinstance(value, Decimal):
        d = value
    elif isinstance(value, (int, float)):
        try:
            d = Decimal(str(value))
        except (InvalidOperation, ValueError):
            return None
    elif isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        try:
            d = Decimal(s)
        except (InvalidOperation, ValueError):
            return None
    else:
        return None
    if not d.is_finite():
        return None
    try:
        return d.quantize(_CENTS)
    except InvalidOperation:
        return None




def _parse_strict_decimal(value: Any, field_name: str) -> Decimal | None:
    """Parse an optional decimal field; raise SubmissionApplyError on invalid non-blank input."""
    if value is None:
        return None
    if isinstance(value, str) and not value.strip():
        return None
    if isinstance(value, bool):
        raise SubmissionApplyError(f"{field_name} must be a valid number.")
    parsed = _parse_decimal(value)
    if parsed is None:
        raise SubmissionApplyError(f"Invalid {field_name}: {value!r}.")
    return parsed


def _resolve_fk(model, payload: dict, id_key: str, name_key: str, *fallback_id_keys: str):
    """
    Try id_key (and any fallback_id_keys) by primary key; on missing/invalid id,
    raise SubmissionApplyError. Then try name_key by case-insensitive name
    match; raise SubmissionApplyError if a non-blank name is unrecognized.
    Returns None only when all keys are absent or explicitly blank.
    """
    id_keys: tuple[str, ...] = (id_key,) + fallback_id_keys
    for k in id_keys:
        raw = payload.get(k)
        if raw is None or (isinstance(raw, str) and not raw.strip()):
            continue
        if isinstance(raw, bool):
            raise SubmissionApplyError(f"Invalid {model.__name__.lower()} id: {raw!r}")
        try:
            pk = int(raw)
        except (TypeError, ValueError):
            raise SubmissionApplyError(f"Invalid {model.__name__.lower()} id: {raw!r}")
        try:
            return model.objects.get(pk=pk)
        except model.DoesNotExist:
            raise SubmissionApplyError(
                "Unknown {} id: {}".format(model.__name__.lower(), pk)
            )
    raw_name = payload.get(name_key)
    if raw_name is None:
        return None
    name = str(raw_name).strip()
    if not name:
        return None
    resolved = model.objects.filter(name__iexact=name).first()
    if resolved is None:
        raise SubmissionApplyError(
            "Unknown {}: {!r}".format(model.__name__.lower(), name)
        )
    return resolved


def _payload_mentions(payload: dict, *keys: str) -> bool:
    """
    Did the submission speak to this field at all? An edit merges rather than
    replaces (RFC 7396): a key the payload never mentions leaves the stored
    value alone; only an explicitly empty value clears it.
    """
    return any(key in payload for key in keys)


def _payload_mentions_fk(payload: dict, id_key: str, name_key: str, *fallback_id_keys: str) -> bool:
    return _payload_mentions(payload, id_key, name_key, *fallback_id_keys)


# Issue #110. apply_vphc_ledger._description builds a description that carries
# two kinds of ingest-internal notation into `desc`:
#
#   Virginia Postal History Catalog Wytheville #2 (T1:r6495). [VPHC: ambiguous]
#                                                 ^^^^^^^^^^  ^^^^^^^^^^^^^^^^^
#                                                 sheet cell  flag marker
#
# `desc` is served by the AllowAny markings API and rendered on the public
# record page, so approving published both as public catalog text on ~1,500
# entries. Ian's call, 2026-08-19: keep the doubt, make it editor-only. Both
# are named in #110's problem statement, and neither means anything to a
# philatelist reading the catalog -- same objection #111 raises about rule
# codes leaking into editor-facing prose.
#
# Stripped here, at the point of approval, rather than by re-emitting the
# queue: this text is baked into submitted_data on ~2,084 submissions and
# apply_vphc_ledger is not idempotent, so a re-emit means a delete-and-rebuild
# with eight human submissions to protect. The submission keeps the original
# text either way, and MarkingDetailSerializer.vphc_provenance is what shows it
# to editors afterwards -- including the sheet cell, which the provenance blob
# carries as `src`.
#
# MARKER: non-greedy, and every occurrence rather than the last. 118 of the
# 2,062 submissions measured carry TWO markers -- the crossexam one plus the
# type_defaulted one apply_vphc_ledger appends separately (:452 and :454), so a
# trailing-only strip leaves one behind. Verified across 1,730 crosswalk and
# 1,576 emitted markers that none contains an inner "]", so .*? cannot truncate
# one mid-marker.
#
# SHEET CELL: spelled out rather than a loose \(.*?\), which would eat any
# parenthetical an editor later writes. Every one of the 2,317 crosswalk rows
# matches T<digits>:r<digits>, joined by ";" for markings assembled from several
# sheet rows -- up to 13 of them (e.g. "(T1:r6305;T1:r6306)").
_VPHC_DESC_MARKER_RE = re.compile(r"\s*\[VPHC:.*?\]")
_VPHC_SHEET_CELL_RE = re.compile(r"\s*\(T\d+:r\d+(?:;T\d+:r\d+)*\)")

_VPHC_NOTATION_PATTERNS = (_VPHC_DESC_MARKER_RE, _VPHC_SHEET_CELL_RE)


def _strip_vphc_notation(text: str, payload: dict) -> str:
    """Remove the ingest's internal notation from a public description.

    Gated on the `vphc` key rather than on status or on the text itself, which
    is the standing rule for anything touching this queue (LEFT_OFF section B1):
    the queue is live and carries real human submissions. Measured on the 2,062
    ingested rows -- every one carries the key, and no marker-bearing row lacks
    it -- so a contributor who happens to type "[VPHC: ...]" or cite a sheet
    cell in a description keeps their text.
    """
    if "vphc" not in payload:
        return text
    for pattern in _VPHC_NOTATION_PATTERNS:
        text = pattern.sub("", text)
    return text.strip()


def _normalized_desc(payload: dict) -> str:
    """The submitted description as sent, before any marker removal."""
    raw = payload.get("desc") or payload.get("description") or ""
    return raw.strip() if isinstance(raw, str) else str(raw).strip()


def _desc_from_payload(payload: dict) -> str:
    """The submitted description, normalised and with ingest notation removed.

    Shared by the create and edit paths so the two cannot drift; they already
    normalised identically before this existed.
    """
    return _strip_vphc_notation(_normalized_desc(payload), payload)


def _resolve_lettering(payload: dict) -> Lettering | None:
    """
    Lettering accepts nested-object shapes from older form payloads
    (lettering_style.lettering_style_id, letteringStyle.letteringStyleId)
    in addition to the flat id_key / name_key path used by _resolve_fk.
    """
    nested_id = _read_nested_id(
        payload.get("lettering_style"), "lettering_style_id", "letteringStyleId"
    )
    if nested_id is None:
        nested_id = _read_nested_id(
            payload.get("letteringStyle"), "lettering_style_id", "letteringStyleId"
        )
    if nested_id is not None:
        try:
            return Lettering.objects.get(pk=nested_id)
        except Lettering.DoesNotExist:
            raise SubmissionApplyError(
                "Unknown lettering id: {}".format(nested_id)
            )
    return _resolve_fk(
        Lettering,
        payload,
        "lettering_style_id",
        "lettering",
        "lettering_id",
    )


def _read_nested_id(value: Any, snake: str, camel: str) -> int | None:
    if not isinstance(value, dict):
        return None
    v = value.get(snake)
    if v is None:
        v = value.get(camel)
    if v is None or v == "":
        return None
    try:
        return int(v)
    except (TypeError, ValueError):
        return None

