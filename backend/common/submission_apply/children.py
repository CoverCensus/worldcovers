"""Child reconcilers (Images, Citations, DatesSeen, CoverValuations) for submission apply."""
from __future__ import annotations

import json
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import F
from django.utils.dateparse import parse_date

from common.models import (
    Citation,
    CoverValuation,
    DateSeen,
    Image,
    ReferenceWork,
)
from common.submission_payload import (
    MARKING_DATE_BOUNDARY_KEYS,
    MARKING_DATE_SUBMIT_KEYS as _RAW_MARKING_DATE_SUBMIT_KEYS,
    normalize_storage_filename as _normalize_storage,
)
from common.submission_apply.parsers import (
    SubmissionApplyError,
    _BOOL_TRUE,
    _CITATION_ID_KEYS,
    _COVER_DATE_KEYS,
    _coerce_optional_bool,
    _parse_decimal,
    _parse_int,
    _parse_strict_decimal,
    _payload_affirms_no_images,
    _payload_mentions,
)

def _parse_tag_list(raw: Any) -> list[str]:
    """Positional tracing tags for newly uploaded files: a JSON string or a
    list of strings like ["tracing", "photograph"]. Returns [] otherwise."""
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except (ValueError, TypeError):
            return []
        return [str(t) for t in parsed] if isinstance(parsed, list) else []
    if isinstance(raw, list):
        return [str(t) for t in raw]
    return []


def _parse_tag_map(raw: Any) -> dict[str, str]:
    """existing_image_tags is a {url: "tracing"|"photograph"} map for kept
    images. Tolerate a JSON string or a dict; returns {} otherwise."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if isinstance(raw, dict):
        return {str(k): str(v) for k, v in raw.items()}
    return {}


def _existing_tag_for(sf: str, existing_tags: dict[str, str]) -> str | None:
    """
    Return the tag for a kept image whose URL key in existing_tags matches the
    normalized storage_filename sf, or None when no key matches. URL keys are
    public image URLs; match the normalized URL tail against sf (mirrors
    _meta_was_removed in common/api/v2/views.py).
    """
    for url, tag in existing_tags.items():
        urln = _normalize_storage(url)
        if urln == sf or urln.endswith(sf):
            return tag
    return None


def _meta_is_tracing(meta: dict) -> bool:
    """Read a tracing flag baked into a meta record (B3 stores a 'tracing'
    boolean on kept-image records; tolerate a 'tag' string too)."""
    if not isinstance(meta, dict):
        return False
    val = meta.get("tracing")
    if isinstance(val, bool):
        return val
    if val is not None:
        return str(val).strip().lower() in _BOOL_TRUE
    tag = meta.get("tag")
    if isinstance(tag, str):
        return tag.strip().lower() == "tracing"
    return False


def _source_marking_image_id(payload) -> int | None:
    """The catalog Image a "Create cover from this image" submission carried over.

    issues.md 167. The marking screen sends the editor to the ordinary cover
    form with an existing image already shown. That image is NOT re-uploaded --
    the bytes are already on the server -- so the submission names it by id
    instead, and approval repoints it.
    """
    raw = payload.get("source_marking_image_id")
    if raw in (None, ""):
        return None
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    # Negative ids are the draft-preview sentinel used by the frontend; those
    # are not catalog rows and there is nothing to repoint.
    return value if value > 0 else None


def _source_marking_image_position(payload) -> int:
    """Where the contributor left the carried-over tile in the cover gallery.

    Trello T37 (workspace issues.md #181). The form and the review page show
    the carried image where the contributor arranged it, first by default; the
    submit view records that index as `source_marking_image_position` because
    `image_order` itself is consumed at submit and never stored. Absent or
    malformed means 0: the tile's default position, and the behaviour the form
    showed before the index existed.
    """
    raw = payload.get("source_marking_image_position")
    if raw in (None, ""):
        return 0
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return 0
    return value if value > 0 else 0


def _repoint_source_marking_image(payload, cover_pk: int, parent_marking_pk: int, actor) -> bool:
    """Move the carried-over image from its marking onto the new cover.

    Repoint, never copy and never delete:

      * copying would put a second file on disk and a second row on the cover
        for one picture;
      * deleting drops the row and leaves the file, and nothing sweeps it up
        (issues.md 113).

    Changing the subject is also what removes it from the marking's thumbnails,
    which is the visible half of what Ian asked for.

    Only an image still sitting on the cover's parent marking is moved. The
    submit view pinned the id to that marking, and re-checking here closes the
    window in which the image could be moved elsewhere between submission and
    approval and then dragged along to this cover.

    Returns True when a row was repointed. Never raises: if the image has since
    been moved, cropped away or deleted, the approval must still succeed -- the
    editor can attach an image afterwards, whereas a failed approval loses the
    whole submission.
    """
    image_id = _source_marking_image_id(payload)
    if image_id is None:
        return False

    row = Image.objects.filter(
        pk=image_id, subject_type=Image.SUBJECT_MARKING, subject_id=parent_marking_pk
    ).first()
    if row is None:
        # Already moved, or gone. Not an error.
        return False

    # Place the row where the contributor left the tile (workspace issues.md
    # #181). _sync_images has just numbered the cover's uploads 0..n-1, so
    # shifting everything at or after the slot by one and taking the slot is
    # exact; a position past the end appends. Still one repoint, never a copy
    # or a delete.
    siblings = Image.objects.filter(subject_type=Image.SUBJECT_COVER, subject_id=cover_pk)
    slot = min(_source_marking_image_position(payload), siblings.count())
    siblings.filter(display_order__gte=slot).update(display_order=F("display_order") + 1)

    # Cover subjects accept FRONT/BACK/INTERIOR/DETAIL only; a marking's "FULL"
    # is rejected by the DB check constraint.
    row.subject_type = Image.SUBJECT_COVER
    row.subject_id = cover_pk
    row.image_view = "FRONT"
    row.display_order = slot
    row.modified_by = actor
    row.save(
        update_fields=[
            "subject_type",
            "subject_id",
            "image_view",
            "display_order",
            "modified_by",
            "modified_date",
        ]
    )
    return True


def _has_image_metas(payload, metas_keys) -> bool:
    for k in metas_keys:
        candidate = payload.get(k)
        if isinstance(candidate, list) and len(candidate) > 0:
            return True
    return False



def _sync_images(
    subject_type,
    subject_id,
    payload: dict,
    actor,
    *,
    image_view: str,
    metas_keys: tuple[str, ...],
    tags_key: str,
    additive_only: bool = False,
) -> None:
    """
    Reconcile a subject's Image rows against the FULL desired set in
    submitted_data. On a freshly created subject the existing set is empty, so
    this behaves exactly like the old create-only path (every meta is a new
    upload). On an edit, kept images are retained + reordered + retagged, new
    uploads are created, and rows absent from the desired set are deleted.

    subject_type: Image.SUBJECT_MARKING or Image.SUBJECT_COVER.
    image_view:   "FULL" for markings, "FRONT" for covers (a marking's "FULL"
                  is rejected by the DB check constraint for COVER).
    metas_keys:   ordered keys to find the FULL desired meta list, first
                  non-empty wins, e.g. ("marking_image_metas", "image_metas").
    tags_key:     positional tracing tags for NEW uploads, e.g.
                  "marking_image_tags".

    Tag rule: kept rows take existing_image_tags keyed by URL-tail match (with a
    fallback to a 'tracing' flag baked into the meta); new uploads take the
    positional tags in tags_key, indexed over the new uploads only.

    At least one image is required unless the contributor explicitly affirmed
    that no image is available.

    additive_only (marking edits, Ian 2026-10-14): the subject's current rows
    are left exactly as they are -- never deleted, reordered or retagged, and
    "no image available" deletes nothing. Only metas that are not already on
    the subject are created, after the current rows. Existing images change on
    the marking page through ImageViewSet, where editor responsibility is
    checked, not through an approved edit whose review screen never showed the
    removal.
    """
    metas = None
    for k in metas_keys:
        candidate = payload.get(k)
        if isinstance(candidate, list) and len(candidate) > 0:
            metas = candidate
            break
    if additive_only:
        _append_new_images(
            subject_type, subject_id, metas or [], payload, actor,
            image_view=image_view, metas_key=metas_keys[0], tags_key=tags_key,
        )
        return
    if not metas:
        if _payload_affirms_no_images(payload, subject_type):
            Image.objects.filter(
                subject_type=subject_type,
                subject_id=subject_id,
            ).delete()
            return
        raise SubmissionApplyError(
            "Submission has no images; at least one image is required."
        )

    new_tags = _parse_tag_list(payload.get(tags_key))
    existing_tags = _parse_tag_map(payload.get("existing_image_tags"))

    current = {}
    for row in Image.objects.filter(subject_type=subject_type, subject_id=subject_id):
        current[_normalize_storage(row.storage_filename)] = row

    desired: list[str] = []
    new_index = 0
    for i, meta in enumerate(metas):
        if not isinstance(meta, dict):
            raise SubmissionApplyError(
                "{}[{}] is not an object.".format(metas_keys[0], i)
            )
        raw_sf = meta.get("storage_filename")
        if not raw_sf:
            raise SubmissionApplyError(
                "{}[{}].storage_filename is required.".format(metas_keys[0], i)
            )
        sf = _normalize_storage(raw_sf)
        desired.append(sf)
        row = current.get(sf)
        if row is not None:
            # Kept image: tag from existing_image_tags by URL-tail; fall back to
            # a flag baked into the meta record. Retain the row, update its
            # order and tag.
            tag = _existing_tag_for(sf, existing_tags)
            if tag is not None:
                is_tracing = tag == "tracing"
            else:
                is_tracing = _meta_is_tracing(meta)
            row.is_tracing = is_tracing
            row.display_order = i
            row.modified_by = actor
            row.save(
                update_fields=["is_tracing", "display_order", "modified_by"]
            )
        else:
            # New upload: positional tag over the new uploads only.
            is_tracing = (
                new_index < len(new_tags) and new_tags[new_index] == "tracing"
            )
            new_index += 1
            Image.objects.create(
                subject_type=subject_type,
                subject_id=subject_id,
                original_filename=str(meta.get("original_filename", "") or ""),
                storage_filename=str(raw_sf),
                file_checksum=str(meta.get("file_checksum", "") or ""),
                mime_type=str(meta.get("mime_type", "") or ""),
                image_width=int(meta.get("image_width") or 0),
                image_height=int(meta.get("image_height") or 0),
                file_size_bytes=int(meta.get("file_size_bytes") or 0),
                image_view=image_view,
                image_description=str(meta.get("image_description", "") or ""),
                is_tracing=is_tracing,
                display_order=i,
                uploaded_by=actor,
                created_by=actor,
                modified_by=actor,
            )

    # Removals: any current row not in the desired set is dropped.
    for sf, row in current.items():
        if sf not in desired:
            row.delete()


def _append_new_images(
    subject_type, subject_id, metas: list, payload: dict, actor,
    *, image_view: str, metas_key: str, tags_key: str,
) -> None:
    """The additive_only branch of _sync_images: create each meta that is not
    already one of the subject's rows, ordered after the current rows."""
    current = {
        _normalize_storage(sf): order
        for sf, order in Image.objects.filter(
            subject_type=subject_type, subject_id=subject_id
        ).values_list("storage_filename", "display_order")
    }
    next_order = max(current.values(), default=-1) + 1
    new_tags = _parse_tag_list(payload.get(tags_key))
    new_index = 0
    for i, meta in enumerate(metas):
        if not isinstance(meta, dict):
            raise SubmissionApplyError("{}[{}] is not an object.".format(metas_key, i))
        raw_sf = meta.get("storage_filename")
        if not raw_sf:
            raise SubmissionApplyError(
                "{}[{}].storage_filename is required.".format(metas_key, i)
            )
        if _normalize_storage(raw_sf) in current:
            continue
        is_tracing = new_index < len(new_tags) and new_tags[new_index] == "tracing"
        new_index += 1
        Image.objects.create(
            subject_type=subject_type,
            subject_id=subject_id,
            original_filename=str(meta.get("original_filename", "") or ""),
            storage_filename=str(raw_sf),
            file_checksum=str(meta.get("file_checksum", "") or ""),
            mime_type=str(meta.get("mime_type", "") or ""),
            image_width=int(meta.get("image_width") or 0),
            image_height=int(meta.get("image_height") or 0),
            file_size_bytes=int(meta.get("file_size_bytes") or 0),
            image_view=image_view,
            image_description=str(meta.get("image_description", "") or ""),
            is_tracing=is_tracing,
            display_order=next_order,
            uploaded_by=actor,
            created_by=actor,
            modified_by=actor,
        )
        next_order += 1


def _sync_citations(subject_type: str, subject_id, payload: dict, actor) -> None:
    """
    Replace all Citation rows for (subject_type, subject_id) with the set built
    from reference_work_ids + reference_work_details. Deletes the existing rows
    first, then recreates; an explicitly empty id list therefore clears
    citations. On a freshly created subject the delete is a no-op, so this
    matches the old create-only behavior. subject_type is the Citation subject
    string ("MARKING" | "COVER").

    A payload that never mentions the field is not a request to delete: an edit
    merges rather than replaces (RFC 7396), and an ingest that speaks only to
    the columns it knows about must not wipe a marking's existing bibliography.
    Clearing citations requires an explicitly empty list.
    """
    if not _payload_mentions(payload, *_CITATION_ID_KEYS):
        return

    ids_raw = None
    for key in _CITATION_ID_KEYS:
        if key in payload:
            ids_raw = payload.get(key)
            break

    # Older submissions can hold a bare id. New submissions store a list.
    if isinstance(ids_raw, (str, int)) and not isinstance(ids_raw, bool):
        ids_raw = [ids_raw] if str(ids_raw).strip() else []

    if ids_raw and not isinstance(ids_raw, (list, tuple)):
        raise SubmissionApplyError(
            "reference_work_ids must be a list of ids."
        )

    # Guard, extract and validate all happen above, so there is no path that
    # deletes without either repopulating or having been told to clear.
    Citation.objects.filter(
        subject_type=subject_type, subject_id=subject_id
    ).delete()

    if not ids_raw:
        return

    details_raw = payload.get("reference_work_details")
    if details_raw is None:
        details_raw = payload.get("referenceWorkDetails")
    details_list: list[dict] = []
    if isinstance(details_raw, str):
        try:
            parsed = json.loads(details_raw)
            if isinstance(parsed, list):
                details_list = [d for d in parsed if isinstance(d, dict)]
        except (ValueError, TypeError):
            details_list = []
    elif isinstance(details_raw, list):
        details_list = [d for d in details_raw if isinstance(d, dict)]

    details_by_id: dict[int, list[dict]] = {}
    for entry in details_list:
        try:
            rwid = int(entry.get("reference_work_id"))
        except (TypeError, ValueError):
            continue
        details_by_id.setdefault(rwid, []).append(entry)

    seen_citation_keys: set[tuple[int, str, str]] = set()
    for rid_raw in ids_raw:
        try:
            rwid = int(rid_raw)
        except (TypeError, ValueError):
            raise SubmissionApplyError(
                "Invalid reference work id: {!r}".format(rid_raw)
            )
        try:
            rw = ReferenceWork.objects.get(pk=rwid)
        except ReferenceWork.DoesNotExist:
            raise SubmissionApplyError(
                "Unknown reference work id: {}".format(rwid)
            )
        entries = details_by_id.get(rwid) or [{}]
        for detail in entries:
            catalog_number = str(
                detail.get("catalog_number") or detail.get("catalogNumber") or ""
            ).strip()
            if len(catalog_number) > 100:
                catalog_number = catalog_number[:100]
            page_number = str(detail.get("page_number") or "").strip()
            url = str(detail.get("url") or "").strip()
            if page_number and url:
                citation_detail = "p. {} - {}".format(page_number, url)
            elif page_number:
                citation_detail = "p. {}".format(page_number)
            elif url:
                citation_detail = url
            else:
                citation_detail = ""
            if len(citation_detail) > 500:
                citation_detail = citation_detail[:500]
            citation_key = (rw.pk, catalog_number, citation_detail)
            if citation_key in seen_citation_keys:
                continue
            seen_citation_keys.add(citation_key)
            Citation.objects.create(
                reference_work=rw,
                subject_type=subject_type,
                subject_id=subject_id,
                catalog_number=catalog_number,
                citation_detail=citation_detail,
                created_by=actor,
                modified_by=actor,
            )


def _parse_date_part(payload: dict, key: str, label: str) -> int | None:
    raw = payload.get(key)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    parsed = _parse_int(raw)
    if parsed is None:
        raise SubmissionApplyError(f"Invalid {label}: {raw!r}.")
    return parsed


def _sync_cover_date_seen(cover_id, payload: dict, actor) -> None:
    """
    Reconcile the cover's DateSeen to zero-or-one row.

    New submissions may send component keys:
    cover_date_year / cover_date_month / cover_date_day, or
    cover_date_unknown=true. Legacy cover_date + cover_granularity payloads
    continue to work.

    A payload that mentions none of _COVER_DATE_KEYS leaves the stored date
    alone, like every other field an edit omits (RFC 7396 merge; see
    _payload_mentions and _sync_citations; Trello T88). Any mention, even a
    blank key or cover_date_unknown=false, rebuilds the date from the payload
    alone, so a mention without a usable date clears it. On the create path
    the subject has no date yet, so the early return changes nothing.
    """
    if not _payload_mentions(payload, *_COVER_DATE_KEYS):
        return
    DateSeen.objects.filter(
        subject_type=DateSeen.SUBJECT_COVER, subject_id=cover_id
    ).delete()
    if _coerce_optional_bool(payload, "cover_date_unknown", False):
        return

    has_component = any(
        payload.get(key) not in (None, "")
        for key in ("cover_date_year", "cover_date_month", "cover_date_day")
    )
    if has_component:
        row = DateSeen(
            subject_type=DateSeen.SUBJECT_COVER,
            subject_id=cover_id,
            date_year=_parse_date_part(payload, "cover_date_year", "cover date year"),
            date_month=_parse_date_part(payload, "cover_date_month", "cover date month"),
            date_day=_parse_date_part(payload, "cover_date_day", "cover date day"),
            created_by=actor,
            modified_by=actor,
        )
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            raise SubmissionApplyError("Invalid cover date components: {}".format(exc))
        row.save()
        return

    raw = payload.get("cover_date") or payload.get("coverDate")
    if raw in (None, ""):
        return
    parsed = parse_date(str(raw)[:10])
    if parsed is None:
        raise SubmissionApplyError("Invalid cover_date: {!r}".format(raw))
    granularity = payload.get("cover_granularity") or payload.get("coverGranularity") or "DAY"
    if isinstance(granularity, str):
        granularity = granularity.strip().upper() or "DAY"
    if granularity not in ("DAY", "MONTH", "YEAR"):
        raise SubmissionApplyError("Invalid cover_granularity: {!r}".format(granularity))
    DateSeen.objects.create(
        subject_type=DateSeen.SUBJECT_COVER,
        subject_id=cover_id,
        date=parsed,
        granularity=granularity,
        created_by=actor,
        modified_by=actor,
    )


# Form keys carrying manual Marking dates and ERD/LRD (+ granularity), read
# by _sync_marking_dates_seen below. Setting a marking's date is editor-only
# (issue #27): the submission submit handler strips these from a non-editor's
# submission, exactly as it strips CATALOG_CODE_KEYS. Kept here, next to the
# code that consumes them, so the key list has one home.
MARKING_DATE_SUBMIT_KEYS = frozenset(_RAW_MARKING_DATE_SUBMIT_KEYS)


def strip_marking_date_keys(data: dict) -> dict:
    """Drop manually-entered marking date keys (editor-only; issue #27)."""
    return {k: v for k, v in data.items() if k not in MARKING_DATE_SUBMIT_KEYS}


def normalize_marking_dates_seen(value) -> list[dict]:
    """Validate submitted observations without creating catalog records."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError as exc:
            raise SubmissionApplyError("Dates seen must be a list of dates.") from exc
    if not isinstance(value, list):
        raise SubmissionApplyError("Dates seen must be a list of dates.")
    result = []
    for parts in value:
        if not isinstance(parts, dict):
            raise SubmissionApplyError("Each date must contain date components.")
        keys = ("date_year", "date_month", "date_day")
        if any(parts.get(key) is not None and type(parts[key]) is not int for key in keys):
            raise SubmissionApplyError("Date components must be whole numbers or null.")
        if all(parts.get(key) is None for key in keys):
            raise SubmissionApplyError("Enter at least one date component.")
        row = DateSeen(granularity="", **{key: parts.get(key) for key in keys})
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            raise SubmissionApplyError("Invalid date components: {}".format(exc)) from exc
        normalized = {
            **{key: getattr(row, key) for key in keys},
            "granularity": row.granularity,
            "date": row.date.isoformat() if row.date else None,
        }
        if normalized not in result:
            result.append(normalized)
    return result


def _sync_marking_dates_seen(marking_id, payload: dict, actor) -> None:
    """
    Record submitted observations and ERD/LRD as MARKING-subject DateSeen rows
    from marking_dates_seen and marking_erd / marking_lrd (+ *_granularity).
    Used when a marking is added
    or edited from another catalog and has no covers to derive dates from.

    No date fields means no-op, preserving imported history. Explicit
    *_unknown=true means the editor is replacing direct marking-level date
    evidence with unknown, so direct MARKING DateSeen rows are cleared first.
    Cover-derived dates live under subject_type=COVER and are out of scope here.

    Each non-blank concrete boundary is get_or_create'd at its (subject, date),
    so a same-date row is reused rather than duplicated. The marking date-range
    cache (common.date_range) takes min/max across all rows.
    """
    boundary_specs = MARKING_DATE_BOUNDARY_KEYS

    if any(_coerce_optional_bool(payload, spec[2], False) for spec in boundary_specs):
        DateSeen.objects.filter(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=marking_id,
        ).delete()

    for date_key, gran_key, unknown_key, year_key, month_key, day_key in boundary_specs:
        if _coerce_optional_bool(payload, unknown_key, False):
            continue
        has_component = any(
            payload.get(key) not in (None, "")
            for key in (year_key, month_key, day_key)
        )
        if has_component:
            row = DateSeen(
                subject_type=DateSeen.SUBJECT_MARKING,
                subject_id=marking_id,
                date_year=_parse_date_part(payload, year_key, year_key),
                date_month=_parse_date_part(payload, month_key, month_key),
                date_day=_parse_date_part(payload, day_key, day_key),
                created_by=actor,
                modified_by=actor,
            )
            try:
                row.normalize_date_parts()
            except DjangoValidationError as exc:
                raise SubmissionApplyError("Invalid {} components: {}".format(date_key, exc))
            DateSeen.objects.get_or_create(
                subject_type=DateSeen.SUBJECT_MARKING,
                subject_id=marking_id,
                granularity=row.granularity,
                date_year=row.date_year,
                date_month=row.date_month,
                date_day=row.date_day,
                defaults={
                    "date": row.date,
                    "created_by": actor,
                    "modified_by": actor,
                },
            )
            continue

        raw = payload.get(date_key)
        if raw in (None, ""):
            continue
        parsed = parse_date(str(raw)[:10])
        if parsed is None:
            raise SubmissionApplyError("Invalid {}: {!r}".format(date_key, raw))
        granularity = payload.get(gran_key) or "DAY"
        if isinstance(granularity, str):
            granularity = granularity.strip().upper() or "DAY"
        if granularity not in ("DAY", "MONTH", "YEAR"):
            raise SubmissionApplyError(
                "Invalid {}: {!r}".format(gran_key, granularity)
            )
        row = DateSeen(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=marking_id,
            date=parsed,
            granularity=granularity,
            created_by=actor,
            modified_by=actor,
        )
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            raise SubmissionApplyError("Invalid {}: {}".format(date_key, exc))
        DateSeen.objects.get_or_create(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=marking_id,
            granularity=row.granularity,
            date_year=row.date_year,
            date_month=row.date_month,
            date_day=row.date_day,
            defaults={
                "date": row.date,
                "created_by": actor,
                "modified_by": actor,
            },
        )
    # Add the submitted list after unknown boundaries clear older evidence.
    raw_dates = payload.get("marking_dates_seen")
    for parts in normalize_marking_dates_seen(raw_dates if raw_dates is not None else []):
        DateSeen.objects.get_or_create(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=marking_id,
            granularity=parts["granularity"],
            date_year=parts["date_year"],
            date_month=parts["date_month"],
            date_day=parts["date_day"],
            defaults={"date": parts["date"], "created_by": actor, "modified_by": actor},
        )


def _sync_cover_valuation(cover_id, payload: dict, actor) -> None:
    """
    Reconcile the cover's CoverValuation from valuation_amt /
    valuation_appraisal_date.

    Valuation is NOT part of the current draft/edit form payload, so when
    neither field is present this is a no-op that leaves any existing valuation
    untouched -- a missing field must never wipe an editor-entered valuation.
    When either field IS present, the existing valuations are replaced with the
    submitted one (delete-then-create). On a freshly created cover the delete is
    a no-op, so this matches the old create-only behavior.
    """
    amt_raw = payload.get("valuation_amt") or payload.get("valuationAmt")
    date_raw = payload.get("valuation_appraisal_date") or payload.get("valuationAppraisalDate")
    if amt_raw in (None, "") and date_raw in (None, ""):
        return
    CoverValuation.objects.filter(cover_id=cover_id).delete()
    amt = _parse_strict_decimal(amt_raw, "valuation_amt")
    appraisal_date = parse_date(str(date_raw)[:10]) if date_raw else None
    if amt is None and appraisal_date is None:
        return
    CoverValuation.objects.create(
        cover_id=cover_id,
        amt=amt,
        appraisal_date=appraisal_date,
        created_by=actor,
        modified_by=actor,
    )


__all__ = [
    "apply_submission_to_catalog",
    "apply_cover_submission_to_catalog",
    "SubmissionApplyError",
]
