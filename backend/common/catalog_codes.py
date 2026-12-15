from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.db import transaction
from django.db.models import BigIntegerField, Max, Model, TextField, Value
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Cast, Coalesce, NullIf, Substr, Trim

from common.models import Citation, Submission, Cover, Marking, ReferenceWork, Region
from common.submission_payload import (
    is_cover_payload,
    parse_positive_int as _parse_positive_int,
)


DEFAULT_REFERENCE_CODE = "APMC"


def default_reference_code() -> str:
    """Default catalog code prefix from the active site pack (Trello T125)."""
    site_config = getattr(settings, "WOCO_SITE_CONFIG", None)
    if site_config is not None:
        return site_config.default_reference_code
    return DEFAULT_REFERENCE_CODE
# Every key a minted suggestion writes, so that stripping one strips all of them.
# The three sidecars used to be omitted here, which meant each strip site removed
# `catalog_code` and left `catalog_code_reference_code` behind -- so a viewer
# without catalog-code permission still saw the reference code the strip existed
# to hide, and a cleanup that removed the code left orphans. Found while tracing
# issue #118.
CATALOG_CODE_KEYS = {
    "code",
    "catalog_code",
    "catalogCode",
    "suggested_catalog_code",
    "suggestedCatalogCode",
    "catalog_code_source",
    "catalogCodeSource",
    "catalog_code_reference_code",
    "catalogCodeReferenceCode",
    "catalog_code_region_abbrev",
    "catalogCodeRegionAbbrev",
}
# A catalog serial is the whole suffix after the prefix: four or more digits and
# nothing else. Written as an explicit character class rather than `\d` because
# this is handed to the database's regex engine, where `\d` may also match
# non-ASCII digits.
_SERIAL_PATTERN = r"^[0-9]{4,}$"


class CatalogCodeError(ValueError):
    pass


@dataclass(frozen=True)
class CatalogCodeSuggestion:
    catalog_code: str
    prefix: str
    reference_code: str
    region_abbrev: str
    subject_type: str
    source: str


def normalize_catalog_code(value: Any) -> str:
    return str(value or "").strip()


def strip_catalog_code_keys(data: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in data.items() if k not in CATALOG_CODE_KEYS}


def code_value_from_payload(payload: dict[str, Any]) -> str:
    for key in ("catalog_code", "catalogCode", "code"):
        value = normalize_catalog_code(payload.get(key))
        if value:
            return value
    return ""


def validate_unique_catalog_code(
    *,
    subject_type: str,
    code: str,
    exclude_id: int | None = None,
) -> str:
    model = _model_for_subject(subject_type)
    label = f"Catalog {model.__name__} code"
    normalized = normalize_catalog_code(code)
    if not normalized:
        raise CatalogCodeError(f"{label} is required.")
    qs = model.all_objects.filter(code=normalized)
    if exclude_id is not None:
        qs = qs.exclude(pk=exclude_id)
    if qs.exists():
        raise CatalogCodeError(f"{label} already exists: {normalized}")
    return normalized


def _existing_entry_code(subject_type: str, subject_id: int | None) -> str:
    if subject_id is None:
        return ""
    model = _model_for_subject(subject_type)
    raw = model.all_objects.filter(pk=subject_id).values_list("code", flat=True).first()
    return normalize_catalog_code(raw)


def suggest_for_submission(
    contrib: Submission,
    *,
    force: bool = False,
) -> CatalogCodeSuggestion:
    payload = dict(contrib.submitted_data or {})
    existing = code_value_from_payload(payload)
    if existing and not force:
        return _suggestion_from_existing(contrib, existing)

    if not force:
        subject_type = "COVER" if _payload_is_cover(payload) else "MARKING"
        target_code = _existing_entry_code(
            subject_type,
            _existing_subject_id(contrib, subject_type, payload),
        )
        if target_code:
            return _suggestion_from_existing(contrib, target_code)

    suggestion = _build_submission_suggestion(contrib, payload)
    payload["catalog_code"] = suggestion.catalog_code
    payload["catalog_code_source"] = suggestion.source
    payload["catalog_code_reference_code"] = suggestion.reference_code
    payload["catalog_code_region_abbrev"] = suggestion.region_abbrev
    contrib.submitted_data = payload
    contrib.save(update_fields=["submitted_data", "modified_date"])
    return suggestion


def final_code_for_submission(
    contrib: Submission,
    *,
    requested_code: str | None,
) -> CatalogCodeSuggestion:
    payload = dict(contrib.submitted_data or {})
    subject_type = "COVER" if _payload_is_cover(payload) else "MARKING"
    exclude_id = _existing_subject_id(contrib, subject_type, payload)
    override = normalize_catalog_code(requested_code)
    if override:
        suggestion = _suggestion_from_existing(contrib, override)
    else:
        stored = code_value_from_payload(payload)
        if stored:
            suggestion = _suggestion_from_existing(contrib, stored)
        else:
            existing_entry_code = _existing_entry_code(subject_type, exclude_id)
            suggestion = (
                _suggestion_from_existing(contrib, existing_entry_code)
                if existing_entry_code
                else _build_submission_suggestion(contrib, payload)
            )
    final_code = validate_unique_catalog_code(
        subject_type=suggestion.subject_type,
        code=suggestion.catalog_code,
        exclude_id=exclude_id,
    )
    if final_code != suggestion.catalog_code:
        suggestion = CatalogCodeSuggestion(
            catalog_code=final_code,
            prefix=suggestion.prefix,
            reference_code=suggestion.reference_code,
            region_abbrev=suggestion.region_abbrev,
            subject_type=suggestion.subject_type,
            source=suggestion.source,
        )
    payload["catalog_code"] = suggestion.catalog_code
    payload["catalog_code_source"] = suggestion.source
    payload["catalog_code_reference_code"] = suggestion.reference_code
    payload["catalog_code_region_abbrev"] = suggestion.region_abbrev
    contrib.submitted_data = payload
    contrib.save(update_fields=["submitted_data", "modified_date"])
    return suggestion


def suggest_direct_catalog_code(payload: dict[str, Any]) -> CatalogCodeSuggestion:
    subject_type = _subject_type_from_payload(payload)
    if subject_type == "COVER":
        edit_cover_id = _parse_positive_int(
            payload.get("edit_cover_id") or payload.get("editCoverId")
        )
        existing_code = _existing_entry_code("COVER", edit_cover_id)
        if existing_code:
            return _suggestion_from_existing_code("COVER", existing_code)
        parent_marking = _optional_parent_marking_from_payload(payload)
        if parent_marking is not None:
            region = _region_for_marking(parent_marking, subject_type="COVER")
            reference_code = _reference_code_for_cover(parent_marking)
        else:
            try:
                region = _region_from_payload(payload)
            except CatalogCodeError as exc:
                raise CatalogCodeError(
                    "A parent Marking or Region is required to generate a Catalog Cover code."
                ) from exc
            reference_code = _reference_code_from_selected_payload(payload)
        exclude_id = _parse_positive_int(
            payload.get("exclude_id") or payload.get("cover_id") or edit_cover_id
        )
        return _build_suggestion(
            subject_type="COVER",
            prefix_letter="C",
            reference_code=reference_code,
            region=region,
            exclude_id=exclude_id,
            source="direct_cover",
        )

    edit_marking_id = _parse_positive_int(
        payload.get("edit_marking_id") or payload.get("editMarkingId")
    )
    existing_code = _existing_entry_code("MARKING", edit_marking_id)
    if existing_code:
        return _suggestion_from_existing_code("MARKING", existing_code)
    region = _region_from_payload(payload)
    reference_code = _reference_code_from_selected_payload(payload)
    exclude_id = _parse_positive_int(
        payload.get("exclude_id") or payload.get("marking_id") or edit_marking_id
    )
    return _build_suggestion(
        subject_type="MARKING",
        prefix_letter="M",
        reference_code=reference_code,
        region=region,
        exclude_id=exclude_id,
        source="direct_marking",
    )


def _build_submission_suggestion(
    contrib: Submission,
    payload: dict[str, Any],
) -> CatalogCodeSuggestion:
    if _payload_is_cover(payload):
        parent_marking = _optional_parent_marking_from_payload(payload)
        if parent_marking is None:
            parent_marking = _linked_published_marking_for_cover_submission(contrib)
        if parent_marking is not None:
            region = _region_for_marking(parent_marking, subject_type="COVER")
            reference_code = _reference_code_for_cover(parent_marking)
        else:
            region = _region_for_cover_submission(contrib, payload)
            reference_code = _reference_code_for_cover_submission(contrib, payload)
        return _build_suggestion(
            subject_type="COVER",
            prefix_letter="C",
            reference_code=reference_code,
            region=region,
            exclude_id=_existing_subject_id(contrib, "COVER", payload),
            source="submission_cover",
            exclude_submission_id=contrib.pk,
        )

    region = _region_from_payload(payload)
    return _build_suggestion(
        subject_type="MARKING",
        prefix_letter="M",
        reference_code=_reference_code_from_selected_payload(payload),
        region=region,
        exclude_id=_existing_subject_id(contrib, "MARKING", payload),
        source="submission_marking",
        exclude_submission_id=contrib.pk,
    )


def _build_suggestion(
    *,
    subject_type: str,
    prefix_letter: str,
    reference_code: str,
    region: Region,
    exclude_id: int | None,
    source: str,
    exclude_submission_id: int | None = None,
) -> CatalogCodeSuggestion:
    reference = normalize_catalog_code(reference_code) or default_reference_code()
    region_abbrev = normalize_catalog_code(region.abbrev).upper()
    if not region_abbrev:
        raise CatalogCodeError(
            f"Region {region.pk} needs an abbreviation to generate a "
            f"Catalog {_model_for_subject(subject_type).__name__} code."
        )
    prefix = "{}-{}-{}".format(reference, region_abbrev, prefix_letter)
    if transaction.get_connection().in_atomic_block:
        # Serialize serial minting for the same Region inside an active approval transaction.
        Region.objects.select_for_update().filter(pk=region.pk).exists()
    serial = _next_serial(
        subject_type=subject_type,
        prefix=prefix,
        exclude_id=exclude_id,
        exclude_submission_id=exclude_submission_id,
    )
    return CatalogCodeSuggestion(
        catalog_code="{}{:04d}".format(prefix, serial),
        prefix=prefix,
        reference_code=reference,
        region_abbrev=region_abbrev,
        subject_type=subject_type,
        source=source,
    )


def _next_serial(
    *,
    subject_type: str,
    prefix: str,
    exclude_id: int | None,
    exclude_submission_id: int | None = None,
) -> int:
    model = _model_for_subject(subject_type)
    qs = model.all_objects.filter(code__startswith=prefix)
    if exclude_id is not None:
        qs = qs.exclude(pk=exclude_id)
    max_seen = _max_serial(qs, code_expr="code", prefix=prefix)

    # Also check codes already suggested for other pending/draft submissions
    # that have not yet been approved into the Marking/Cover table.
    pending_qs = Submission.objects.filter(
        status__in=(
            Submission.STATUS_DRAFT,
            Submission.STATUS_PENDING,
            Submission.STATUS_NEEDS_REVISION,
        ),
    )
    if exclude_submission_id is not None:
        pending_qs = pending_qs.exclude(pk=exclude_submission_id)
    pending_qs = pending_qs.annotate(_payload_code=_payload_code_expr())
    pending_qs = pending_qs.filter(_payload_code__startswith=prefix)
    max_seen = max(max_seen, _max_serial(pending_qs, code_expr="_payload_code", prefix=prefix))

    return max_seen + 1


def _payload_code_expr():
    """SQL equivalent of code_value_from_payload: first non-blank of three keys.

    The key order and the blank handling both matter -- normalize_catalog_code
    strips whitespace before deciding a value is empty, so a key holding "   "
    must fall through to the next one exactly as it does in Python.
    """
    return Coalesce(
        *[
            NullIf(Trim(KeyTextTransform(key, "submitted_data")), Value(""))
            for key in ("catalog_code", "catalogCode", "code")
        ],
        Value(""),
        output_field=TextField(),
    )


def _max_serial(queryset, *, code_expr, prefix) -> int:
    """Largest numeric suffix in `queryset`, computed by the database.

    This used to be a Python loop over every prefixed row plus a json.loads of
    every pending submission -- so a single approval cost one JSON parse per
    queued row, and approving a queue of N rows was O(N^2). At the VPHC ingest's
    2,443 pending rows that is ~6M parses to drain the queue. Both halves are
    now one aggregate each.

    Two things worth not re-deriving:

    * **Cast to an integer; do not compare the text.** Serials are zero-padded
      to four digits ("{:04d}"), so lexical order matches numeric order only
      below 9,999 -- "10000" sorts before "9999" as text. Sorting lexically
      would silently start re-issuing serials once a prefix crossed 10k.
    * _SERIAL_PATTERN requires the suffix to be *entirely* digits, at least four
      of them. A code with a trailing letter is skipped here exactly as the
      Python version skipped it.

    `__startswith` is case-insensitive under MariaDB's default collation while
    Python's str.startswith is not, so this can match a lowercase-prefixed code
    the old loop ignored. That direction is safe: an extra match can only raise
    the maximum, which skips a serial rather than colliding on one.
    """
    row = (
        queryset.annotate(_serial_text=Substr(code_expr, len(prefix) + 1))
        .filter(_serial_text__regex=_SERIAL_PATTERN)
        .aggregate(_max=Max(Cast("_serial_text", BigIntegerField())))
    )
    return row["_max"] or 0


def _suggestion_from_existing_code(
    subject_type: str,
    code: str,
) -> CatalogCodeSuggestion:
    normalized = normalize_catalog_code(code)
    parts = normalized.split("-")
    reference_code = parts[0] if len(parts) >= 3 else default_reference_code()
    region_abbrev = parts[1] if len(parts) >= 3 else ""
    prefix = "-".join(parts[:3]) if len(parts) >= 3 else normalized
    return CatalogCodeSuggestion(
        catalog_code=normalized,
        prefix=prefix,
        reference_code=reference_code or default_reference_code(),
        region_abbrev=region_abbrev,
        subject_type=subject_type,
        source="existing",
    )


def _suggestion_from_existing(
    contrib: Submission,
    code: str,
) -> CatalogCodeSuggestion:
    payload = dict(contrib.submitted_data or {})
    subject_type = "COVER" if _payload_is_cover(payload) else "MARKING"
    return _suggestion_from_existing_code(subject_type, code)


def _model_for_subject(subject_type: str) -> type[Model]:
    normalized = str(subject_type or "").strip().upper()
    if normalized == "COVER":
        return Cover
    if normalized == "MARKING":
        return Marking
    raise CatalogCodeError("subject_type must be COVER or MARKING.")


def _subject_type_from_payload(payload: dict[str, Any]) -> str:
    raw = str(payload.get("subject_type") or payload.get("subjectType") or "").strip().upper()
    if raw in {"COVER", "MARKING"}:
        return raw
    raw = str(payload.get("kind") or payload.get("type") or "").strip().upper()
    if raw == "COVER":
        return "COVER"
    if raw == "MARKING":
        return "MARKING"
    raise CatalogCodeError("subject_type is required.")


def _payload_is_cover(payload: dict[str, Any]) -> bool:
    return is_cover_payload(payload)


def _existing_subject_id(
    contrib: Submission,
    subject_type: str,
    payload: dict[str, Any],
) -> int | None:
    if subject_type == "MARKING":
        return _parse_positive_int(
            payload.get("edit_marking_id")
            or payload.get("editMarkingId")
            or payload.get("marking_id")
            or contrib.marking_id
        )
    return _parse_positive_int(
        payload.get("edit_cover_id")
        or payload.get("editCoverId")
        or payload.get("cover_id")
        or payload.get("coverId")
        or contrib.cover_id
    )


def _optional_parent_marking_from_payload(payload: dict[str, Any]) -> Marking | None:
    marking_id = _parse_positive_int(
        payload.get("parent_marking_id")
        or payload.get("parentMarkingId")
        or payload.get("marking_id")
        or payload.get("markingId")
        or payload.get("marking")
    )
    if marking_id is None:
        return None
    try:
        return (
            Marking.all_objects
            .select_related("post_office")
            .prefetch_related("post_office__post_office_regions__region")
            .get(pk=marking_id)
        )
    except Marking.DoesNotExist:
        raise CatalogCodeError(
            f"Cannot generate a Catalog Cover code: parent Marking {marking_id} was not found."
        )


def _linked_published_marking_for_cover_submission(contrib: Submission) -> Marking | None:
    links = list(
        contrib.cover_links.select_related(
            "marking__post_office",
            "marking_submission__marking__post_office",
        )
        .prefetch_related(
            "marking__post_office__post_office_regions__region",
            "marking_submission__marking__post_office__post_office_regions__region",
        )
        .order_by("id")
    )
    resolved: list[Marking] = []
    for link in links:
        if link.marking_id is not None and link.marking is not None:
            resolved.append(link.marking)
        elif (
            link.marking_submission_id is not None
            and link.marking_submission is not None
            and link.marking_submission.status == Submission.STATUS_APPROVED
        ):
            msub = link.marking_submission
            if msub.marking_id is not None and msub.marking is not None:
                resolved.append(msub.marking)
            else:
                msd = msub.submitted_data if isinstance(msub.submitted_data, dict) else {}
                mid = _parse_positive_int(msd.get("edit_marking_id") or msd.get("marking_id"))
                if mid is not None:
                    found = (
                        Marking.all_objects.filter(pk=mid)
                        .select_related("post_office")
                        .prefetch_related("post_office__post_office_regions__region")
                        .first()
                    )
                    if found is not None:
                        resolved.append(found)
    if not resolved:
        return None
    resolved.sort(key=lambda m: 0 if m.type == "TOWNMARK" else 1)
    return resolved[0]


def _region_for_cover_submission(contrib: Submission, payload: dict[str, Any]) -> Region:
    if contrib.collection_id is not None and contrib.collection is not None:
        if contrib.collection.region_id is not None:
            return contrib.collection.region
    try:
        return _region_from_payload(payload)
    except CatalogCodeError as exc:
        raise CatalogCodeError(
            "A parent Marking or Region is required to generate a Catalog Cover code."
        ) from exc


def _reference_code_for_cover_submission(contrib: Submission, payload: dict[str, Any]) -> str:
    if _first_reference_work_id(payload) is not None:
        return _reference_code_from_selected_payload(payload)
    links = list(
        contrib.cover_links.select_related("marking_submission").order_by("id")
    )
    for link in links:
        msub = link.marking_submission
        if msub is not None and isinstance(msub.submitted_data, dict):
            if _first_reference_work_id(msub.submitted_data) is not None:
                return _reference_code_from_selected_payload(msub.submitted_data)
    return default_reference_code()


def _parent_marking_from_payload(payload: dict[str, Any]) -> Marking:
    marking_id = _parse_positive_int(
        payload.get("parent_marking_id")
        or payload.get("parentMarkingId")
        or payload.get("marking_id")
        or payload.get("markingId")
        or payload.get("marking")
    )
    if marking_id is None:
        raise CatalogCodeError("A parent Marking is required to generate a Catalog Cover code.")
    try:
        return (
            Marking.all_objects
            .select_related("post_office")
            .prefetch_related("post_office__post_office_regions__region")
            .get(pk=marking_id)
        )
    except Marking.DoesNotExist:
        raise CatalogCodeError(
            f"Cannot generate a Catalog Cover code: parent Marking {marking_id} was not found."
        )


def _region_for_marking(marking: Marking, *, subject_type: str) -> Region:
    post_office = marking.post_office if marking and marking.post_office_id else None
    region = post_office.region if post_office else None
    if region is None:
        raise CatalogCodeError(
            f"Generating a Catalog {_model_for_subject(subject_type).__name__} code "
            "requires a Region on the Marking's Post Office."
        )
    return region


def _region_from_payload(payload: dict[str, Any]) -> Region:
    region_id = _parse_positive_int(payload.get("region_id") or payload.get("regionId"))
    if region_id is not None:
        region = Region.objects.filter(pk=region_id).first()
        if region is not None:
            return region
    state = normalize_catalog_code(payload.get("state") or payload.get("region"))
    if state:
        # Same trap as _resolve_post_office: a bare abbrev matched counties too.
        # Benign here only by accident -- counties carry their state's abbrev,
        # so the minted prefix came out identical -- which is exactly the kind
        # of luck that stops holding the moment #103's county rows are cleaned
        # up. Resolve it correctly rather than rely on the coincidence.
        region = Region.primary_for_state_term(state)
        if region is not None:
            return region
    marking_id = _parse_positive_int(payload.get("edit_marking_id") or payload.get("marking_id"))
    if marking_id is not None:
        marking = (
            Marking.all_objects
            .select_related("post_office")
            .prefetch_related("post_office__post_office_regions__region")
            .filter(pk=marking_id)
            .first()
        )
        if marking is not None:
            return _region_for_marking(marking, subject_type="MARKING")
    raise CatalogCodeError("A Region or state is required to generate a Catalog Marking code.")


def _reference_code_for_cover(parent_marking: Marking) -> str:
    citation = (
        Citation.objects
        .filter(subject_type="MARKING", subject_id=parent_marking.pk)
        .select_related("reference_work")
        .order_by("-created_date", "-id")
        .first()
    )
    if citation is None:
        return default_reference_code()
    return _reference_code_from_work(citation.reference_work)


def _reference_code_from_selected_payload(payload: dict[str, Any]) -> str:
    ref_id = _first_reference_work_id(payload)
    if ref_id is None:
        return default_reference_code()
    work = ReferenceWork.objects.filter(pk=ref_id).first()
    if work is None:
        return default_reference_code()
    return _reference_code_from_work(work)


def _reference_code_from_work(work: ReferenceWork | None) -> str:
    if work is None:
        return default_reference_code()
    return normalize_catalog_code(work.code) or default_reference_code()


def _first_reference_work_id(payload: dict[str, Any]) -> int | None:
    raw = (
        payload.get("reference_work_ids")
        or payload.get("referenceWorkIds")
        or payload.get("reference_work_ids[]")
        or payload.get("reference_work_id")
        or payload.get("referenceWorkId")
    )
    if isinstance(raw, (list, tuple)):
        for item in raw:
            parsed = _parse_positive_int(item)
            if parsed is not None:
                return parsed
        return None
    if isinstance(raw, str) and raw.strip().startswith("["):
        import json

        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            parsed = None
        if isinstance(parsed, list):
            for item in parsed:
                value = _parse_positive_int(item)
                if value is not None:
                    return value
    return _parse_positive_int(raw)

