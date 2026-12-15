"""Submission intake, image reconciliation, and pending-cover helpers for API v2."""

from __future__ import annotations

import json
import re

from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q
from rest_framework import serializers, status
from rest_framework.response import Response

from common.audit import log_submission_transaction
from common.catalog_codes import CATALOG_CODE_KEYS, strip_catalog_code_keys
from common.images import (
    MAX_IMAGE_DESCRIPTION_LENGTH,
    ImageUploadError,
    save_uploaded_image,
)
from common.models import (
    Collection,
    Cover,
    DateSeen,
    Image,
    Marking,
    Region,
    Submission,
    SubmissionBatch,
    SubmissionTransaction,
)
from common.submission_apply import (
    SubmissionApplyError,
    _source_marking_image_id,
    normalize_marking_dates_seen,
    strip_marking_date_keys,
)
from common.submission_consolidation import consolidate_superseded_submissions
from common.submission_payload import (
    CITATION_ID_KEYS,
    MARKING_DATE_BOUNDARY_KEYS,
    MARKING_DATE_SUBMIT_KEYS,
    MARKING_TYPES,
    is_cover_payload,
    is_truthy,
    normalize_storage_filename,
    parse_int,
    parse_positive_int,
    storage_key_matches,
)

from ..permissions import user_can_review_submissions
from ..serializers import SubmissionDetailSerializer


PENDING_COVER_FIELDS = (
    "type",
    "cover_date_unknown",
    "cover_date_year",
    "cover_date_month",
    "cover_date_day",
    "is_institutional",
    "is_backstamp",
    "description",
    "no_cover_image",
)
PENDING_COVER_MAX_TEXT = 4000
PENDING_COVER_MAX_IMAGES = 12
_PENDING_COVER_TRANSPORT_KEYS = (
    "pending_cover",
    "drop_pending_cover",
    "pending_cover_removed_image_keys",
    "pending_cover_image",
    "pending_cover_image_descriptions",
    "pending_cover_existing_image_descriptions",
)
COUNTY_PROPOSED_MAX_TEXT = 200

_NO_MARKING_IMAGE_KEYS = (
    "no_marking_image",
    "noMarkingImage",
    "marking_no_image",
    "markingNoImage",
    "no_image",
    "noImage",
)


def _region_routing_value_from_post_office(post_office) -> str:
    """Collection routing key: region abbrev when set, else full region name."""
    if post_office is None:
        return ""
    region = post_office.region
    if region is None:
        return ""
    abbrev = (region.abbrev or "").strip()
    name = (region.name or "").strip()
    return abbrev or name


def _resolve_submission_state_value(data) -> str:
    """Resolve the state/region string used to pick a Collection."""
    explicit = (data.get("state") or "").strip()
    if explicit:
        return explicit
    for key in ("parent_marking_id", "marking_id", "marking"):
        marking_id = parse_int(data.get(key))
        if marking_id is None:
            continue
        marking = (
            Marking.all_objects.filter(pk=marking_id)
            .select_related("post_office")
            .prefetch_related("post_office__post_office_regions__region")
            .first()
        )
        if not marking:
            continue
        routed = _region_routing_value_from_post_office(marking.post_office)
        if routed:
            return routed
    edit_cover_id = parse_positive_int(data.get("edit_cover_id") or data.get("editCoverId"))
    if edit_cover_id is not None:
        cover = (
            Cover.all_objects.filter(pk=edit_cover_id)
            .prefetch_related("cover_markings__marking__post_office__post_office_regions__region")
            .first()
        )
        if cover is not None:
            cms = list(cover.cover_markings.all())
            cms.sort(key=lambda cm: (0 if cm.marking and cm.marking.type == "TOWNMARK" else 1, cm.pk))
            for cm in cms:
                if cm.marking and cm.marking.post_office:
                    routed = _region_routing_value_from_post_office(cm.marking.post_office)
                    if routed:
                        return routed
    return ""


def _is_save_as_draft_submission(data) -> bool:
    save_as_draft_raw = str(
        data.get("save_as_draft") or data.get("saveAsDraft") or data.get("status") or ""
    ).strip().lower()
    return save_as_draft_raw in {"draft", "true", "1", "yes", "on"}


def _is_cover_submission_data(data) -> bool:
    """Detect cover drafts/submissions (submission_kind or cover-only payload shape)."""
    return is_cover_payload(data)


def _submitted_data_is_cover(sd) -> bool:
    return is_cover_payload(sd)


def _resolve_collection_for_submission(
    *,
    state_value: str,
    is_draft: bool,
    is_cover_submission: bool,
):
    """Return (region, collection, effective_state_value)."""
    region = None
    collection = None
    effective_state = state_value

    if state_value:
        region = Region.primary_for_state_term(state_value)
        if region:
            collection = Collection.objects.filter(region=region, is_active=True).first()

    return region, collection, effective_state


def _payload_has_value(data: dict, key: str) -> bool:
    return data.get(key) not in (None, "")


def _validate_marking_date_boundary_payload(data: dict):
    for label, keys in (
        ("Earliest date", MARKING_DATE_BOUNDARY_KEYS[0]),
        ("Latest date", MARKING_DATE_BOUNDARY_KEYS[1]),
    ):
        date_key, _gran_key, unknown_key, year_key, month_key, day_key = keys
        if not any(key in data for key in keys):
            continue
        if is_truthy(data.get(unknown_key)):
            continue
        has_component = any(
            _payload_has_value(data, key)
            for key in (year_key, month_key, day_key)
        )
        has_legacy_date = _payload_has_value(data, date_key)
        if not has_component and not has_legacy_date:
            return f"{label} must include a date component or set Date unknown."
        if not has_component:
            continue
        parsed_parts = {}
        for part_name, part_key in (
            ("year", year_key),
            ("month", month_key),
            ("day", day_key),
        ):
            raw_part = data.get(part_key)
            if raw_part in (None, ""):
                parsed_parts[part_name] = None
                continue
            parsed_val = parse_int(raw_part)
            if parsed_val is None:
                return f"Invalid {label.lower()} {part_name}: {raw_part!r}."
            parsed_parts[part_name] = parsed_val
        row = DateSeen(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=0,
            date_year=parsed_parts["year"],
            date_month=parsed_parts["month"],
            date_day=parsed_parts["day"],
        )
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            return f"Invalid {label.lower()} components: {exc}"
    return None


def _clear_replaced_marking_date_boundaries(existing_data: dict, submitted_data: dict) -> None:
    """Drop stale boundary keys when an edit replaces ERD or LRD."""
    for boundary_keys in MARKING_DATE_BOUNDARY_KEYS:
        if not any(key in submitted_data for key in boundary_keys):
            continue
        for key in boundary_keys:
            existing_data.pop(key, None)


def _submission_citations(data) -> dict:
    """Keep repeated form selections as one canonical Citation list."""
    result = {}
    for key in CITATION_ID_KEYS:
        if key not in data:
            continue
        raw = data.getlist(key) if hasattr(data, "getlist") else data.get(key)
        if isinstance(raw, (str, int)) and not isinstance(raw, bool):
            raw = [raw]
        if raw == [""]:
            raw = []
        if not isinstance(raw, list) or any(
            isinstance(value, bool) or re.fullmatch(r"[0-9]+", str(value)) is None or int(value) <= 0
            for value in raw
        ):
            raise serializers.ValidationError(
                {"reference_work_ids": "Use a list of positive Reference Work IDs."}
            )
        result["reference_work_ids"] = list(dict.fromkeys(int(value) for value in raw))
        break
    for key in ("reference_work_details", "referenceWorkDetails"):
        if key not in data:
            continue
        details = data.get(key)
        if isinstance(details, str):
            try:
                details = json.loads(details)
            except ValueError:
                raise serializers.ValidationError(
                    {"reference_work_details": "Use a list of Citation details."}
                )
        if not isinstance(details, list) or any(not isinstance(row, dict) for row in details):
            raise serializers.ValidationError(
                {"reference_work_details": "Use a list of Citation details."}
            )
        for row in details:
            raw_url = row.get("url")
            if raw_url not in (None, ""):
                url_text = str(raw_url).strip()
                if url_text and not re.match(r"^https?://", url_text, re.IGNORECASE):
                    raise serializers.ValidationError(
                        {"reference_work_details": "Citation URLs must start with http:// or https://."}
                    )
        result["reference_work_details"] = details
        break
    return result


def _county_request_error(data):
    county_id = data.get("county_id")
    matched_county = None
    if county_id not in (None, ""):
        if not Region.has_subregion_county():
            return "Subregion county selection is not enabled for this catalog."
        try:
            county_pk = int(str(county_id).strip())
        except (TypeError, ValueError):
            return "county_id must be a Region id."
        state_name = str(data.get("state") or "").strip()
        state_region = Region.primary_for_state_term(state_name) if state_name else None
        if state_region is not None:
            matched_county = Region.objects.filter(
                pk=county_pk, region_tier="COUNTY", parent_region=state_region
            ).first()
            if matched_county is None:
                return f"county_id is not a county in {state_region.name}."
    for key, label in (("county_proposed", "proposed county name"), ("county", "county name")):
        value = data.get(key)
        if value is None:
            continue
        if not isinstance(value, str):
            return f"{key} must be text."
        if len(value) > COUNTY_PROPOSED_MAX_TEXT:
            return f"The {label} is too long (at most {COUNTY_PROPOSED_MAX_TEXT} characters)."
    if matched_county is not None:
        raw_county_name = str(data.get("county") or "").strip()
        if raw_county_name and raw_county_name.lower() != (matched_county.name or "").strip().lower():
            return f"county name does not match county_id ({matched_county.name})."
    return None


def _parse_pending_cover_fields(raw):
    """The cover fields from the request: a JSON string or a dict; None when absent."""
    if raw in (None, ""):
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            return None
    if not isinstance(raw, dict):
        return None
    fields = {}
    for key in PENDING_COVER_FIELDS:
        if key not in raw:
            continue
        value = raw.get(key)
        if key in ("cover_date_unknown", "is_institutional", "is_backstamp", "no_cover_image"):
            fields[key] = is_truthy(value)
        elif value is None:
            fields[key] = ""
        else:
            fields[key] = str(value).strip()
    if "type" in fields:
        fields["type"] = fields["type"].upper()
    return fields


def _pending_cover_request_error(data, request):
    """Bounds that refuse the request outright rather than trimming it silently."""
    fields = _parse_pending_cover_fields(data.get("pending_cover")) or {}
    for key, value in fields.items():
        if isinstance(value, str) and len(value) > PENDING_COVER_MAX_TEXT:
            return f"The cover's {key} is too long (at most {PENDING_COVER_MAX_TEXT} characters)."
    try:
        count = len(request.FILES.getlist("pending_cover_image"))
    except AttributeError:
        count = 0
    if count > PENDING_COVER_MAX_IMAGES:
        return f"At most {PENDING_COVER_MAX_IMAGES} cover images can be added in one request."
    return None


def _pending_cover_caption_error(data):
    """Refuse an overlong pending-cover caption."""
    for number, text in enumerate(
        _parse_image_descriptions(data.get("pending_cover_image_descriptions")), start=1
    ):
        if len(text) > MAX_IMAGE_DESCRIPTION_LENGTH:
            return (
                f"Caption for cover image {number} is longer than "
                f"{MAX_IMAGE_DESCRIPTION_LENGTH} characters."
            )
    saved = _parse_saved_image_descriptions(data.get("pending_cover_existing_image_descriptions"))
    if any(len(text) > MAX_IMAGE_DESCRIPTION_LENGTH for text in saved.values()):
        return f"A cover image caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."
    return None


def _resolve_pending_cover(data, existing):
    """Merge the request's pending-cover fields over what the row already holds."""
    if is_truthy(data.get("drop_pending_cover")):
        return None
    fields = _parse_pending_cover_fields(data.get("pending_cover"))
    existing = existing if isinstance(existing, dict) else None
    if fields is None and existing is None:
        return None
    merged = dict(existing or {})
    merged.update(fields or {})
    kept = [m for m in (merged.get("image_metas") or []) if isinstance(m, dict)]
    removed = {
        key.split("/media/", 1)[-1].lstrip("/")
        for key in (_parse_removed_image_keys(data.get("pending_cover_removed_image_keys")) or [])
        if isinstance(key, str) and key.strip()
    }
    if removed:
        kept = [m for m in kept if str(m.get("storage_filename", "")).lstrip("/") not in removed]
    recaptioned = {
        key.split("/media/", 1)[-1].lstrip("/"): text
        for key, text in _parse_saved_image_descriptions(
            data.get("pending_cover_existing_image_descriptions")
        ).items()
        if isinstance(key, str) and key.strip()
    }
    if recaptioned:
        updated = []
        for meta in kept:
            sfn = str(meta.get("storage_filename", "")).lstrip("/")
            if sfn in recaptioned:
                meta = dict(meta)
                if recaptioned[sfn]:
                    meta["image_description"] = recaptioned[sfn]
                else:
                    meta.pop("image_description", None)
            updated.append(meta)
        kept = updated
    merged["image_metas"] = kept
    return merged


def _pending_cover_uploads(request):
    try:
        return list(request.FILES.getlist("pending_cover_image"))
    except AttributeError:
        return []


def _save_pending_cover_uploads(
    pending_cover,
    uploads,
    region_abbrev,
    descriptions=(),
    *,
    written_files: list[Path] | None = None,
):
    """Write this request's cover uploads and append their metas."""
    if pending_cover is None or not uploads:
        return pending_cover
    kept = list(pending_cover.get("image_metas") or [])
    for index, uploaded in enumerate(uploads):
        meta = save_uploaded_image(uploaded, region_abbrev)
        if written_files is not None:
            written_files.append(Path(settings.MEDIA_ROOT) / meta["storage_filename"])
        if index < len(descriptions) and descriptions[index]:
            meta["image_description"] = descriptions[index]
        kept.append(meta)
    pending_cover["image_metas"] = kept[:PENDING_COVER_MAX_IMAGES]
    return pending_cover


def _validate_pending_cover(pending_cover, pending_upload_count=0):
    """The same three rules the Cover form enforces at final submit."""
    if not pending_cover:
        return None
    cover_type = (pending_cover.get("type") or "").strip().upper()
    if cover_type not in Cover.COVER_TYPE_CODES:
        return "Choose a type for the cover submitted with this marking."
    has_date = pending_cover.get("cover_date_unknown") or any(
        str(pending_cover.get(k) or "").strip()
        for k in ("cover_date_year", "cover_date_month", "cover_date_day")
    )
    if not has_date:
        return "Add a date for the cover submitted with this marking, or mark it unknown."
    if (
        not pending_cover.get("image_metas")
        and pending_upload_count <= 0
        and not pending_cover.get("no_cover_image")
    ):
        return "Add at least one cover image or confirm no image is available."
    return None


def _create_pending_cover_child(contrib, marking, actor):
    """On Marking approval, turn submitted_data['pending_cover'] into a pending cover submission."""
    sd = contrib.submitted_data or {}
    pending = sd.get("pending_cover")
    if not isinstance(pending, dict) or not pending:
        return None
    if parse_int(sd.get("edit_marking_id")) is not None:
        return None
    metas = [m for m in (pending.get("image_metas") or []) if isinstance(m, dict)]
    child_sd = {
        "submission_kind": "cover",
        "entity_type": "cover",
        "parent_marking_id": marking.pk,
        "marking_id": marking.pk,
        "created_from_submission_id": contrib.pk,
    }
    if sd.get("state"):
        child_sd["state"] = sd["state"]
    for key in PENDING_COVER_FIELDS:
        if key in pending:
            child_sd[key] = pending[key]
    if "display_submitter_name" in sd:
        child_sd["display_submitter_name"] = sd["display_submitter_name"]
    if metas:
        child_sd["cover_image_metas"] = metas
        child_sd["image_metas"] = metas
        child_sd["image_meta"] = metas[0]
    child = Submission.objects.create(
        contributor=contrib.contributor,
        collection=contrib.collection,
        submitted_data=child_sd,
        status=Submission.STATUS_PENDING,
        created_by=contrib.contributor,
        modified_by=actor,
    )
    log_submission_transaction(
        action=SubmissionTransaction.ACTION_SUBMIT,
        actor=actor,
        submission=child,
        marking=marking,
        source=SubmissionTransaction.SOURCE_SYSTEM,
        before_payload={},
        after_payload=child_sd,
        extra_payload={"created_from_submission_id": contrib.pk},
    )
    return child


def _cleanup_written_files(paths: list[Path]) -> None:
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass


def _save_request_uploads(uploaded_files, region_abbrev, descriptions, written_files: list[Path]):
    image_metas = []
    for index, uploaded in enumerate(uploaded_files):
        meta = save_uploaded_image(uploaded, region_abbrev)
        written_files.append(Path(settings.MEDIA_ROOT) / meta["storage_filename"])
        if index < len(descriptions) and descriptions[index]:
            meta["image_description"] = descriptions[index]
        image_metas.append(meta)
    return image_metas


def _save_submission_image(uploaded_file, region_abbrev):
    """Save an uploaded submission image under MEDIA_ROOT/<region_abbrev>/
    and return a metadata dict suitable for Submission.submitted_data, or None
    if the file is missing, oversize, or not a recognized image format."""
    try:
        return save_uploaded_image(uploaded_file, region_abbrev)
    except ImageUploadError:
        return None


def _parse_removed_image_keys(raw):
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except (ValueError, TypeError):
            return []
        return [str(k) for k in parsed if k] if isinstance(parsed, list) else []
    if isinstance(raw, list):
        return [str(k) for k in raw if k]
    return []


def _submitted_payload_has_images(submitted_data, is_cover):
    keys = (
        ("cover_image_metas", "image_metas")
        if is_cover
        else ("marking_image_metas", "image_metas")
    )
    for key in keys:
        value = submitted_data.get(key)
        if isinstance(value, list) and len(value) > 0:
            return True
    if is_cover and _source_marking_image_id(submitted_data) is not None:
        return True
    return False


def _submitted_payload_affirms_no_images(submitted_data, is_cover):
    keys = (
        ("no_cover_image", "noCoverImage", "cover_no_image", "coverNoImage")
        if is_cover
        else (
            "no_marking_image",
            "noMarkingImage",
            "marking_no_image",
            "markingNoImage",
        )
    )
    return any(is_truthy(submitted_data.get(key)) for key in (*keys, "no_image", "noImage"))


def _validate_final_submission_image_choice(submitted_data, is_cover):
    if not is_cover and parse_int(submitted_data.get("edit_marking_id")) is not None:
        return None
    if _submitted_payload_has_images(submitted_data, is_cover):
        return None
    if _submitted_payload_affirms_no_images(submitted_data, is_cover):
        return None
    label = "cover image" if is_cover else "marking image"
    return f"Add at least one {label} or confirm no image is available."


def _parse_saved_image_descriptions(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if not isinstance(raw, dict):
        return {}
    return {str(url): text.strip() for url, text in raw.items() if isinstance(text, str)}


def _apply_saved_image_descriptions(existing_sd, descriptions):
    if not descriptions:
        return
    metas = [
        meta
        for key in ("marking_image_metas", "cover_image_metas", "image_metas")
        for meta in (existing_sd.get(key) or [])
        if isinstance(meta, dict)
    ]
    if isinstance(existing_sd.get("image_meta"), dict):
        metas.append(existing_sd["image_meta"])
    for meta in metas:
        for url, caption in descriptions.items():
            if _storage_filename_removed(meta.get("storage_filename"), {url}):
                if caption:
                    meta["image_description"] = caption
                else:
                    meta.pop("image_description", None)
                break


def _storage_filename_removed(storage_filename, removed_set):
    return any(storage_key_matches(k, storage_filename) for k in removed_set)


def _parse_existing_image_tags(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if isinstance(raw, dict):
        return {str(k): str(v) for k, v in raw.items()}
    return {}


def _parse_image_descriptions(raw):
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return []
    if not isinstance(raw, list):
        return []
    return [item.strip() if isinstance(item, str) else "" for item in raw]


def _existing_image_tag_value(storage_filename, existing_tags):
    for url, tag in existing_tags.items():
        if storage_key_matches(url, storage_filename):
            return tag
    return None


def _normalize_order_key(value):
    return normalize_storage_filename(value)


def _carried_image_position(image_order, storage_filename):
    if not isinstance(image_order, list) or not image_order:
        return None
    sf = normalize_storage_filename(storage_filename)
    if not sf:
        return None
    for index, token in enumerate(image_order):
        tok = normalize_storage_filename(token)
        if tok == "__new__" or not tok:
            continue
        if tok == sf or tok.endswith(sf):
            return index
    return None


def _reorder_metas_by_image_order(combined, new_metas, image_order):
    if not isinstance(image_order, list) or not image_order:
        return combined
    new_ids = {id(m) for m in new_metas}
    kept = [m for m in combined if id(m) not in new_ids and isinstance(m, dict)]
    new_queue = [m for m in combined if id(m) in new_ids]

    used = set()
    result = []
    for token in image_order:
        tok = str(token)
        if tok == "__new__":
            if new_queue:
                m = new_queue.pop(0)
                result.append(m)
                used.add(id(m))
            continue
        tkey = normalize_storage_filename(tok)
        if not tkey:
            continue
        for m in kept:
            if id(m) in used:
                continue
            mkey = normalize_storage_filename(m.get("storage_filename"))
            if mkey and (mkey == tkey or tkey.endswith(mkey) or mkey.endswith(tkey)):
                result.append(m)
                used.add(id(m))
                break

    for m in combined:
        if id(m) not in used:
            result.append(m)
            used.add(id(m))
    return result


def _apply_existing_image_reconciliation(
    existing_sd, data, image_metas, is_cover, image_order=None
):
    removed_keys = _parse_removed_image_keys(data.get("removed_existing_image_keys"))
    if removed_keys:
        removed_set = set(removed_keys)
        existing_marking_images = existing_sd.get("marking_images")
        if isinstance(existing_marking_images, list):
            existing_sd["marking_images"] = [
                u for u in existing_marking_images if u not in removed_set
            ]
        for meta_key in ("marking_image_metas", "cover_image_metas", "image_metas"):
            metas_list = existing_sd.get(meta_key)
            if isinstance(metas_list, list):
                existing_sd[meta_key] = [
                    m
                    for m in metas_list
                    if not (
                        isinstance(m, dict)
                        and _storage_filename_removed(
                            m.get("storage_filename"), removed_set
                        )
                    )
                ]
        carried_id = _source_marking_image_id(existing_sd)
        if carried_id is not None:
            carried_storage = (
                Image.objects.filter(pk=carried_id)
                .values_list("storage_filename", flat=True)
                .first()
            )
            if _storage_filename_removed(carried_storage, removed_set):
                existing_sd.pop("source_marking_image_id", None)
                existing_sd.pop("source_marking_image_position", None)
        primary = existing_sd.get("image_meta")
        if isinstance(primary, dict) and _storage_filename_removed(
            primary.get("storage_filename"), removed_set
        ):
            replacement = None
            for fallback_key in ("marking_image_metas", "image_metas", "cover_image_metas"):
                fallback_list = existing_sd.get(fallback_key)
                if isinstance(fallback_list, list) and fallback_list:
                    replacement = fallback_list[0]
                    break
            existing_sd["image_meta"] = replacement

    carried_id = _source_marking_image_id(existing_sd)
    if carried_id is not None and isinstance(image_order, list) and image_order:
        carried_storage = (
            Image.objects.filter(pk=carried_id)
            .values_list("storage_filename", flat=True)
            .first()
        )
        position = _carried_image_position(image_order, carried_storage)
        if position is not None:
            existing_sd["source_marking_image_position"] = position

    updates = {}
    if image_metas or image_order:
        meta_key = "cover_image_metas" if is_cover else "marking_image_metas"
        prior = existing_sd.get(meta_key) or existing_sd.get("image_metas") or []
        if not isinstance(prior, list):
            prior = []
        new_metas = list(image_metas or [])
        merged_metas = list(prior) + new_metas
        merged_metas = _reorder_metas_by_image_order(
            merged_metas, new_metas, image_order
        )
        updates[meta_key] = merged_metas
        updates["image_metas"] = merged_metas
        updates["image_meta"] = (
            merged_metas[0] if merged_metas else existing_sd.get("image_meta")
        )
    return updates


def _keep_marking_images_on_edit(submitted_data, marking_id):
    """Marking edits add images only."""
    for key in (*_NO_MARKING_IMAGE_KEYS, "existing_image_tags"):
        submitted_data.pop(key, None)
    rows = list(
        Image.objects.filter(
            subject_type=Image.SUBJECT_MARKING, subject_id=marking_id
        ).order_by("display_order", "image_id")
    )
    current = {normalize_storage_filename(row.storage_filename) for row in rows}
    metas = submitted_data.get("marking_image_metas") or submitted_data.get("image_metas") or []
    uploads = [
        m
        for m in metas
        if isinstance(m, dict)
        and normalize_storage_filename(m.get("storage_filename")) not in current
    ]
    combined = [_image_row_meta(row, bool(row.is_tracing)) for row in rows] + uploads
    submitted_data["marking_image_metas"] = combined
    submitted_data["image_metas"] = combined
    submitted_data["image_meta"] = combined[0] if combined else None


def _image_row_meta(row, tracing):
    return {
        "storage_filename": row.storage_filename,
        "original_filename": row.original_filename or "",
        "file_checksum": row.file_checksum or "",
        "mime_type": row.mime_type or "",
        "image_width": row.image_width or 0,
        "image_height": row.image_height or 0,
        "file_size_bytes": row.file_size_bytes or 0,
        "image_description": row.image_description or "",
        "tracing": tracing,
    }


def _apply_fresh_edit_image_metas(
    submitted_data,
    data,
    image_metas,
    *,
    subject_type,
    subject_id,
    meta_key,
    image_order=None,
):
    removed_set = set(_parse_removed_image_keys(data.get("removed_existing_image_keys")))
    existing_tags = _parse_existing_image_tags(data.get("existing_image_tags"))

    kept_records = []
    rows = Image.objects.filter(
        subject_type=subject_type, subject_id=subject_id
    ).order_by("display_order", "image_id")
    for row in rows:
        if _storage_filename_removed(row.storage_filename, removed_set):
            continue
        tag = _existing_image_tag_value(row.storage_filename, existing_tags)
        tracing = (tag == "tracing") if tag is not None else bool(row.is_tracing)
        kept_records.append(_image_row_meta(row, tracing))

    new_metas = list(image_metas or [])
    combined = kept_records + new_metas
    combined = _reorder_metas_by_image_order(combined, new_metas, image_order)
    submitted_data[meta_key] = combined
    submitted_data["image_metas"] = combined
    submitted_data["image_meta"] = combined[0] if combined else None


def handle_submission_post(request):
    """Handle POST /api/v2/submissions/ (draft save, update, abandon, or final submit)."""
    data = request.data if isinstance(request.data, dict) else dict(request.data)
    citation_data = _submission_citations(data)
    is_cover_submission = _is_cover_submission_data(data)
    is_draft = _is_save_as_draft_submission(data)
    edit_pk = None
    edit_raw = data.get("edit_submission_id") or data.get("editSubmissionId")
    if edit_raw not in (None, ""):
        edit_pk = parse_int(edit_raw)
        if edit_pk is None:
            return Response(
                {"detail": "Invalid edit_submission_id."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    batch = None
    batch_raw = data.get("batch_id")
    if batch_raw in (None, ""):
        batch_raw = data.get("batchId")
    if batch_raw not in (None, ""):
        batch_pk = parse_positive_int(batch_raw)
        if batch_pk is None:
            return Response(
                {"detail": "Invalid batch_id."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        batch = SubmissionBatch.objects.filter(
            pk=batch_pk, contributor=request.user
        ).first()
        if batch is None:
            return Response(
                {"detail": "Submission batch not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if batch.status != SubmissionBatch.STATUS_DRAFT:
            return Response(
                {"detail": "Cannot modify submissions in a submitted batch."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    abandon_draft = is_truthy(data.get("abandon_draft") or data.get("abandonDraft"))
    if abandon_draft:
        if edit_pk is None:
            return Response(
                {"detail": "edit_submission_id is required to abandon a draft."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        contrib = Submission.objects.filter(
            pk=edit_pk,
            contributor=request.user,
            status=Submission.STATUS_DRAFT,
        ).first()
        if not contrib:
            return Response(
                {"detail": "Draft not found or not editable."},
                status=status.HTTP_404_NOT_FOUND,
            )
        sd = contrib.submitted_data or {}
        is_cover_draft = _submitted_data_is_cover(sd)
        is_marking_edit_draft = bool(sd.get("edit_marking_id"))
        if not (is_cover_draft or is_marking_edit_draft or contrib.batch_id is not None):
            return Response(
                {"detail": "This draft type cannot be abandoned via this endpoint."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_DRAFT_DELETED,
                actor=request.user,
                submission=None,
                marking=None,
                source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                before_payload={
                    "submission_id": contrib.pk,
                    "status": contrib.status,
                    "collection_id": contrib.collection_id,
                    "batch_id": contrib.batch_id,
                    "submitted_data": contrib.submitted_data,
                },
                after_payload={},
                extra_payload={"deleted_submission_id": contrib.pk},
            )
            contrib.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    if batch is not None and not is_draft:
        return Response(
            {
                "detail": (
                    "Batch submissions must be saved as drafts and submitted "
                    "through the batch submit endpoint."
                )
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    routing_state = _resolve_submission_state_value(data)
    region, collection, state_value = _resolve_collection_for_submission(
        state_value=routing_state,
        is_draft=is_draft,
        is_cover_submission=is_cover_submission,
    )
    routing_deferred = is_draft and collection is None and not routing_state

    if collection is None and not routing_deferred:
        if not routing_state:
            return Response(
                {"detail": "state is required to route the submission to a Collection."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if region is None:
            return Response(
                {"detail": f"No Region matches state={routing_state!r}."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(
            {"detail": f"No active Collection covers region {region.name!r}."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    type_value = (data.get("type") or "").strip().upper()
    if not is_cover_submission:
        if type_value and type_value not in MARKING_TYPES:
            return Response(
                {"detail": "type must be TOWNMARK, RATEMARK, or AUXMARK."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        county_error = _county_request_error(data)
        if county_error:
            return Response({"detail": county_error}, status=status.HTTP_400_BAD_REQUEST)
    elif type_value and type_value not in Cover.COVER_TYPE_CODES:
        return Response(
            {
                "detail": "For cover submissions, type must be one of {} when provided.".format(
                    ", ".join(code for code, _label in Cover.COVER_TYPE_CHOICES)
                )
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    if is_cover_submission and data.get("source_marking_image_id") not in (None, ""):
        source_image_id = _source_marking_image_id(data)
        parent_pk = parse_int(data.get("parent_marking_id") or data.get("marking_id"))
        if (
            source_image_id is None
            or parent_pk is None
            or not Image.objects.filter(
                pk=source_image_id,
                subject_type=Image.SUBJECT_MARKING,
                subject_id=parent_pk,
            ).exists()
        ):
            return Response(
                {"detail": "The image to carry over is not on this marking."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    image_descriptions = _parse_image_descriptions(
        data.get(
            "cover_image_descriptions"
            if is_cover_submission
            else "marking_image_descriptions"
        )
    )
    for number, text in enumerate(image_descriptions, start=1):
        if len(text) > MAX_IMAGE_DESCRIPTION_LENGTH:
            return Response(
                {
                    "detail": (
                        f"Caption for image {number} is longer than "
                        f"{MAX_IMAGE_DESCRIPTION_LENGTH} characters."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
    saved_image_descriptions = _parse_saved_image_descriptions(
        data.get("existing_image_descriptions")
    )
    if any(len(text) > MAX_IMAGE_DESCRIPTION_LENGTH for text in saved_image_descriptions.values()):
        return Response(
            {"detail": f"A caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    pending_cover_caption_error = _pending_cover_caption_error(data)
    if pending_cover_caption_error:
        return Response({"detail": pending_cover_caption_error}, status=status.HTTP_400_BAD_REQUEST)

    if region is not None:
        region_abbrev = (region.abbrev or "").strip().lower() or "unknown"
    elif collection is not None and collection.region_id:
        region_abbrev = (collection.region.abbrev or "").strip().lower() or "unknown"
    else:
        region_abbrev = "draft"

    uploaded_files = []
    try:
        if is_cover_submission:
            uploaded_files = request.FILES.getlist("cover_image")
        else:
            uploaded_files = request.FILES.getlist("marking_image")
    except AttributeError:
        uploaded_files = []

    image_order = _parse_removed_image_keys(data.get("image_order"))

    submitted_data = {}
    skip_keys = {
        *CITATION_ID_KEYS,
        "reference_work_details",
        "referenceWorkDetails",
        "marking_image",
        "cover_image",
        "marking_image_descriptions",
        "cover_image_descriptions",
        "existing_image_descriptions",
        "edit_submission_id",
        "editSubmissionId",
        "batch_id",
        "batchId",
        "removed_existing_image_keys",
        "image_order",
        "save_as_draft",
        "saveAsDraft",
        "status",
        *_PENDING_COVER_TRANSPORT_KEYS,
        "pending_cover_submission_id",
        "created_from_submission_id",
    }
    user_can_submit_catalog_code = user_can_review_submissions(request.user)
    if not user_can_submit_catalog_code:
        skip_keys.update(CATALOG_CODE_KEYS)
        skip_keys.update(MARKING_DATE_SUBMIT_KEYS)
    for key in data:
        if key in skip_keys:
            continue
        value = data.get(key)
        if hasattr(value, "read") and hasattr(value, "name"):
            continue
        submitted_data[key] = value

    submitted_data.update(citation_data)
    if "marking_dates_seen" in submitted_data:
        try:
            submitted_data["marking_dates_seen"] = normalize_marking_dates_seen(
                submitted_data["marking_dates_seen"]
            )
        except SubmissionApplyError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    if is_cover_submission:
        submitted_data["submission_kind"] = "cover"
        submitted_data["entity_type"] = "cover"
        carried_pk = _source_marking_image_id(submitted_data)
        if carried_pk is not None:
            carried_storage = (
                Image.objects.filter(pk=carried_pk)
                .values_list("storage_filename", flat=True)
                .first()
            )
            position = _carried_image_position(image_order, carried_storage)
            submitted_data["source_marking_image_position"] = (
                position if position is not None else 0
            )
    else:
        submitted_data["submission_kind"] = submitted_data.get("submission_kind") or "marking"
        submitted_data["entity_type"] = "marking"
    if state_value:
        submitted_data["state"] = state_value
    if routing_deferred:
        submitted_data["routing_deferred"] = True
    if not is_cover_submission and not is_draft and user_can_submit_catalog_code:
        date_boundary_error = _validate_marking_date_boundary_payload(submitted_data)
        if date_boundary_error:
            return Response(
                {"detail": date_boundary_error},
                status=status.HTTP_400_BAD_REQUEST,
            )

    if edit_pk is None and is_draft:
        edit_marking_id_raw = submitted_data.get("edit_marking_id")
        if edit_marking_id_raw not in (None, ""):
            epi_int = parse_int(edit_marking_id_raw)
            epi_str = str(edit_marking_id_raw)
            value_filter = Q(submitted_data__edit_marking_id=epi_str)
            if epi_int is not None:
                value_filter |= Q(submitted_data__edit_marking_id=epi_int)
            existing_draft_qs = Submission.objects.filter(
                contributor=request.user,
                status=Submission.STATUS_DRAFT,
            ).filter(value_filter)
            if batch is not None:
                existing_draft_qs = existing_draft_qs.filter(batch=batch)
            else:
                existing_draft_qs = existing_draft_qs.filter(batch__isnull=True)
            existing_draft = existing_draft_qs.order_by("-modified_date").first()
            if existing_draft is not None:
                edit_pk = existing_draft.pk

    written_files: list[Path] = []
    try:
        if edit_pk is not None:
            target_statuses = [
                Submission.STATUS_DRAFT,
                Submission.STATUS_PENDING,
                Submission.STATUS_NEEDS_REVISION,
                Submission.STATUS_REJECTED,
            ]
            transition_to_pending = not is_draft
            contrib = Submission.objects.filter(
                pk=edit_pk,
                contributor=request.user,
                status__in=target_statuses,
            ).first()
            if not contrib:
                detail = (
                    "Submission not found, not owned by you, or not in a submittable status (draft / pending / needs_revision / rejected)."
                    if transition_to_pending
                    else "Draft, pending, or returned submission not found or not editable."
                )
                return Response({"detail": detail}, status=status.HTTP_404_NOT_FOUND)
            if batch is not None and contrib.batch_id not in (None, batch.pk):
                return Response(
                    {"detail": "Submission belongs to a different batch."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if (
                transition_to_pending
                and contrib.batch_id is not None
                and contrib.batch is not None
                and contrib.batch.status == SubmissionBatch.STATUS_DRAFT
            ):
                return Response(
                    {"detail": "Submit this draft through its submission batch."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            existing_sd = dict(contrib.submitted_data or {})
            if "reference_work_ids" in citation_data:
                for key in CITATION_ID_KEYS:
                    existing_sd.pop(key, None)
            if "reference_work_details" in citation_data:
                existing_sd.pop("referenceWorkDetails", None)

            draft_edit_marking_id = parse_int(
                submitted_data.get("edit_marking_id")
                if "edit_marking_id" in submitted_data
                else existing_sd.get("edit_marking_id")
            )
            pending_cover = None
            cover_uploads = []
            if not is_cover_submission and draft_edit_marking_id is None:
                bound_error = _pending_cover_request_error(data, request)
                if bound_error:
                    return Response({"detail": bound_error}, status=status.HTTP_400_BAD_REQUEST)
                pending_cover = _resolve_pending_cover(data, existing_sd.get("pending_cover"))
                cover_uploads = _pending_cover_uploads(request)
                if transition_to_pending or contrib.status == Submission.STATUS_PENDING:
                    cover_error = _validate_pending_cover(pending_cover, len(cover_uploads))
                    if cover_error:
                        return Response({"detail": cover_error}, status=status.HTTP_400_BAD_REQUEST)

            try:
                image_metas = _save_request_uploads(
                    uploaded_files, region_abbrev, image_descriptions, written_files
                )
            except ImageUploadError as exc:
                _cleanup_written_files(written_files)
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

            _apply_saved_image_descriptions(existing_sd, saved_image_descriptions)
            had_carried_image = _source_marking_image_id(existing_sd) is not None
            image_updates = _apply_existing_image_reconciliation(
                existing_sd, data, image_metas, is_cover_submission, image_order
            )
            if had_carried_image and _source_marking_image_id(existing_sd) is None:
                # Contributor removed the carried-over image; do not let the
                # request's raw payload resurrect it on update().
                submitted_data.pop("source_marking_image_id", None)
                submitted_data.pop("source_marking_image_position", None)
            submitted_data.update(image_updates)
            if not user_can_submit_catalog_code:
                existing_sd = strip_catalog_code_keys(existing_sd)
                existing_sd = strip_marking_date_keys(existing_sd)
            else:
                _clear_replaced_marking_date_boundaries(existing_sd, submitted_data)
            existing_sd.update(submitted_data)
            if not routing_deferred and collection is not None:
                existing_sd.pop("routing_deferred", None)
            draft_edit_marking_id = parse_int(existing_sd.get("edit_marking_id"))
            if not is_cover_submission and draft_edit_marking_id is not None:
                _keep_marking_images_on_edit(existing_sd, draft_edit_marking_id)
                existing_sd.pop("pending_cover", None)
            elif not is_cover_submission:
                try:
                    pending_cover = _save_pending_cover_uploads(
                        pending_cover,
                        cover_uploads,
                        region_abbrev,
                        _parse_image_descriptions(data.get("pending_cover_image_descriptions")),
                        written_files=written_files,
                    )
                except ImageUploadError as exc:
                    _cleanup_written_files(written_files)
                    return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
                if pending_cover is None:
                    existing_sd.pop("pending_cover", None)
                else:
                    existing_sd["pending_cover"] = pending_cover
            if transition_to_pending:
                image_error = _validate_final_submission_image_choice(
                    existing_sd, is_cover_submission
                )
                if image_error:
                    _cleanup_written_files(written_files)
                    return Response(
                        {"detail": image_error},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            with transaction.atomic():
                contrib.submitted_data = existing_sd
                contrib.collection = collection
                contrib.modified_by = request.user
                update_fields = ["submitted_data", "collection", "modified_date", "modified_by"]
                if batch is not None and contrib.batch_id is None:
                    contrib.batch = batch
                    update_fields.append("batch")
                if transition_to_pending:
                    contrib.status = Submission.STATUS_PENDING
                    contrib.reviewer = None
                    contrib.review_notes = ""
                    update_fields += ["status", "reviewer", "review_notes"]
                contrib.save(update_fields=update_fields)
                if transition_to_pending:
                    consolidate_superseded_submissions(
                        current=contrib,
                        actor=request.user,
                        source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                    )
                log_submission_transaction(
                    action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
                    actor=request.user,
                    submission=contrib,
                    marking=None,
                    source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                    before_payload={},
                    after_payload=existing_sd,
                    extra_payload={"resubmitted": transition_to_pending},
                )
            return Response(
                SubmissionDetailSerializer(contrib, context={"request": request}).data,
                status=status.HTTP_200_OK,
            )

        edit_marking_marker = parse_int(submitted_data.get("edit_marking_id"))
        edit_cover_marker = parse_int(submitted_data.get("edit_cover_id"))
        pending_cover = None
        cover_uploads = []
        if not is_cover_submission and edit_marking_marker is None:
            bound_error = _pending_cover_request_error(data, request)
            if bound_error:
                return Response({"detail": bound_error}, status=status.HTTP_400_BAD_REQUEST)
            pending_cover = _resolve_pending_cover(data, None)
            cover_uploads = _pending_cover_uploads(request)
            if not is_draft:
                cover_error = _validate_pending_cover(pending_cover, len(cover_uploads))
                if cover_error:
                    return Response({"detail": cover_error}, status=status.HTTP_400_BAD_REQUEST)

        try:
            image_metas = _save_request_uploads(
                uploaded_files, region_abbrev, image_descriptions, written_files
            )
        except ImageUploadError as exc:
            _cleanup_written_files(written_files)
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        if is_cover_submission and edit_cover_marker is not None:
            _apply_fresh_edit_image_metas(
                submitted_data,
                data,
                image_metas,
                subject_type=Image.SUBJECT_COVER,
                subject_id=edit_cover_marker,
                meta_key="cover_image_metas",
                image_order=image_order,
            )
        elif (not is_cover_submission) and edit_marking_marker is not None:
            _apply_fresh_edit_image_metas(
                submitted_data,
                data,
                image_metas,
                subject_type=Image.SUBJECT_MARKING,
                subject_id=edit_marking_marker,
                meta_key="marking_image_metas",
                image_order=image_order,
            )
            _keep_marking_images_on_edit(submitted_data, edit_marking_marker)
        elif image_metas:
            submitted_data["marking_image_metas"] = image_metas
            if is_cover_submission:
                submitted_data["cover_image_metas"] = image_metas
            submitted_data["image_metas"] = image_metas
            submitted_data["image_meta"] = image_metas[0]

        if not is_cover_submission and edit_marking_marker is None:
            try:
                pending_cover = _save_pending_cover_uploads(
                    pending_cover,
                    cover_uploads,
                    region_abbrev,
                    _parse_image_descriptions(data.get("pending_cover_image_descriptions")),
                    written_files=written_files,
                )
            except ImageUploadError as exc:
                _cleanup_written_files(written_files)
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            if pending_cover is not None:
                submitted_data["pending_cover"] = pending_cover

        if not is_draft:
            image_error = _validate_final_submission_image_choice(
                submitted_data, is_cover_submission
            )
            if image_error:
                _cleanup_written_files(written_files)
                return Response(
                    {"detail": image_error},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        with transaction.atomic():
            contrib = Submission.objects.create(
                contributor=request.user,
                batch=batch,
                collection=collection,
                submitted_data=submitted_data,
                status=Submission.STATUS_DRAFT if is_draft else Submission.STATUS_PENDING,
                created_by=request.user,
                modified_by=request.user,
            )
            if not is_draft:
                consolidate_superseded_submissions(
                    current=contrib,
                    actor=request.user,
                    source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                )
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_SUBMIT,
                actor=request.user,
                submission=contrib,
                marking=None,
                source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                before_payload={},
                after_payload=submitted_data,
            )
        return Response(
            SubmissionDetailSerializer(contrib, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )
    except Exception:
        _cleanup_written_files(written_files)
        raise
