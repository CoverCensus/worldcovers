"""Shared helpers for SubmissionBatch and SubmissionLink serialization and routing."""

from __future__ import annotations

from django.conf import settings

from common.models import Cover, DateSeen, Image, Marking, Region, Submission, SubmissionLink
from common.submission_payload import is_cover_payload, parse_positive_int


def _media_url_from_storage(storage_filename: str | None, request) -> str | None:
    storage = str(storage_filename or "").lstrip("/")
    if not storage:
        return None
    if storage.startswith("markings/"):
        storage = storage[len("markings/"):]
    media_url = settings.MEDIA_URL.rstrip("/")
    path = f"{media_url}/{storage}"
    if request is not None:
        return request.build_absolute_uri(path)
    return path


def _submission_thumbnail_url(submission: Submission, request) -> str | None:
    sd = submission.submitted_data if isinstance(submission.submitted_data, dict) else {}
    for key in ("cover_image_metas", "marking_image_metas", "image_metas"):
        metas = sd.get(key)
        if isinstance(metas, list) and metas:
            first = metas[0]
            if isinstance(first, dict) and first.get("storage_filename"):
                return _media_url_from_storage(first.get("storage_filename"), request)
    primary = sd.get("image_meta")
    if isinstance(primary, dict) and primary.get("storage_filename"):
        return _media_url_from_storage(primary.get("storage_filename"), request)
    source_img_id = parse_positive_int(sd.get("source_marking_image_id"))
    if source_img_id is not None:
        sfn = (
            Image.objects.filter(pk=source_img_id)
            .values_list("storage_filename", flat=True)
            .first()
        )
        if sfn:
            return _media_url_from_storage(sfn, request)
    return None


def _entry_thumbnail_url(subject_type: str, subject_id: int, request) -> str | None:
    sfn = (
        Image.objects.filter(subject_type=subject_type, subject_id=subject_id)
        .order_by("display_order", "image_id")
        .values_list("storage_filename", flat=True)
        .first()
    )
    return _media_url_from_storage(sfn, request) if sfn else None


def _cover_date_summary(cover: Cover) -> str:
    seen = (
        DateSeen.objects.filter(subject_type=DateSeen.SUBJECT_COVER, subject_id=cover.pk)
        .order_by("date", "date_year", "date_month", "date_day", "pk")
        .first()
    )
    if seen is None:
        return ""
    if seen.date_year and seen.date_month and seen.date_day:
        return f"{seen.date_month:02d}/{seen.date_day:02d}/{seen.date_year}"
    if seen.date_year and seen.date_month:
        return f"{seen.date_year}-{seen.date_month:02d}"
    if seen.date_year:
        return str(seen.date_year)
    if seen.date:
        return seen.date.isoformat()
    return ""


def _can_review_submission_obj(submission: Submission, viewer, assigned_collection_ids) -> bool:
    if viewer is None or not getattr(viewer, "is_authenticated", False):
        return False
    if viewer.is_superuser:
        return True
    if not assigned_collection_ids:
        return False
    return submission.collection_id in assigned_collection_ids


def _marking_location_tuple(marking: Marking) -> tuple[str, str]:
    po = marking.post_office if marking.post_office_id else None
    if po is None:
        return "", ""
    region = po.region
    state = (region.abbrev or region.name or "") if region is not None else ""
    return po.name or "", state


def _cover_submission_date_label(sd: dict) -> str:
    from .serializers import _submitted_cover_date_label

    return _submitted_cover_date_label(sd)


def serialize_cover_endpoint(link: SubmissionLink, viewer, request, assigned_collection_ids) -> dict:
    if link.cover_submission_id is not None and link.cover_submission is not None:
        sub = link.cover_submission
        sd = sub.submitted_data if isinstance(sub.submitted_data, dict) else {}
        type_code = str(sd.get("type") or "").strip().upper()
        type_label = Cover.COVER_TYPE_LABELS.get(type_code, type_code or "Cover")
        date_label = _cover_submission_date_label(sd)
        parts = [type_label]
        if date_label:
            parts.append(date_label)
        target_cover_id = sub.cover_id or parse_positive_int(sd.get("edit_cover_id")) or parse_positive_int(sd.get("cover_id"))
        return {
            "kind": "submission",
            "id": sub.pk,
            "status": sub.status,
            "collection_id": sub.collection_id,
            "type": type_code,
            "label": " - ".join(parts),
            "date_label": date_label,
            "is_edit": parse_positive_int(sd.get("edit_cover_id")) is not None,
            "target_cover_id": target_cover_id,
            "thumbnail_url": _submission_thumbnail_url(sub, request),
            "can_review": _can_review_submission_obj(sub, viewer, assigned_collection_ids),
        }
    cover = link.cover
    if cover is None:
        return {}
    type_code = (cover.type or "").strip().upper()
    type_label = Cover.COVER_TYPE_LABELS.get(type_code, type_code or "Cover")
    date_label = _cover_date_summary(cover)
    parts = [type_label]
    if date_label:
        parts.append(date_label)
    return {
        "kind": "cover",
        "id": cover.pk,
        "status": "published",
        "collection_id": None,
        "type": type_code,
        "label": " - ".join(parts),
        "date_label": date_label,
        "is_edit": False,
        "target_cover_id": cover.pk,
        "thumbnail_url": _entry_thumbnail_url(Image.SUBJECT_COVER, cover.pk, request),
        "can_review": False,
    }


def serialize_marking_endpoint(link: SubmissionLink, viewer, request, assigned_collection_ids) -> dict:
    if link.marking_submission_id is not None and link.marking_submission is not None:
        sub = link.marking_submission
        sd = sub.submitted_data if isinstance(sub.submitted_data, dict) else {}
        town = str(sd.get("town") or "").strip()
        state = str(sd.get("state") or "").strip()
        mtype = str(sd.get("type") or "").strip().upper()
        inscription = str(sd.get("inscription_txt") or "").strip()
        location = ", ".join(x for x in (town, state) if x)
        label_parts = [x for x in (location, inscription or mtype) if x]
        target_marking_id = (
            sub.marking_id
            or parse_positive_int(sd.get("edit_marking_id"))
            or parse_positive_int(sd.get("marking_id"))
        )
        return {
            "kind": "submission",
            "id": sub.pk,
            "status": sub.status,
            "collection_id": sub.collection_id,
            "type": mtype,
            "town": town,
            "state": state,
            "inscription_txt": inscription,
            "label": " - ".join(label_parts) or f"Submission #{sub.pk}",
            "is_edit": parse_positive_int(sd.get("edit_marking_id")) is not None,
            "target_marking_id": target_marking_id,
            "thumbnail_url": _submission_thumbnail_url(sub, request),
            "can_review": _can_review_submission_obj(sub, viewer, assigned_collection_ids),
        }
    marking = link.marking
    if marking is None:
        return {}
    town, state = _marking_location_tuple(marking)
    location = ", ".join(x for x in (town, state) if x)
    inscription = (marking.inscription_txt or "").strip()
    label_parts = [x for x in (location, inscription or marking.type) if x]
    return {
        "kind": "marking",
        "id": marking.pk,
        "status": "published",
        "collection_id": None,
        "type": marking.type,
        "town": town,
        "state": state,
        "inscription_txt": inscription,
        "label": " - ".join(label_parts) or f"Marking #{marking.pk}",
        "is_edit": False,
        "target_marking_id": marking.pk,
        "thumbnail_url": _entry_thumbnail_url(Image.SUBJECT_MARKING, marking.pk, request),
        "can_review": False,
    }


def serialize_submission_link(
    link: SubmissionLink,
    viewer,
    request,
    *,
    assigned_collection_ids=None,
) -> dict:
    return {
        "id": link.pk,
        "batch_id": link.batch_id,
        "cover_submission_id": link.cover_submission_id,
        "cover_id": link.cover_id,
        "marking_submission_id": link.marking_submission_id,
        "marking_id": link.marking_id,
        "is_backstamp": bool(link.is_backstamp),
        "placement": link.placement or "",
        "cover_marking_id": link.cover_marking_id,
        "cover_summary": serialize_cover_endpoint(link, viewer, request, assigned_collection_ids),
        "marking_summary": serialize_marking_endpoint(link, viewer, request, assigned_collection_ids),
    }


def submission_links_for_submission(submission: Submission) -> list[SubmissionLink]:
    if is_cover_payload(submission.submitted_data or {}):
        qs = submission.cover_links.select_related(
            "cover_submission",
            "cover",
            "marking_submission",
            "marking__post_office",
        ).prefetch_related(
            "marking__post_office__post_office_regions__region",
        ).order_by("id")
    else:
        qs = submission.marking_links.select_related(
            "cover_submission",
            "cover",
            "marking_submission",
            "marking__post_office",
        ).prefetch_related(
            "marking__post_office__post_office_regions__region",
        ).order_by("id")
    return list(qs)


def cover_submission_candidate_regions(
    cover_sub: Submission,
    links: list[SubmissionLink],
    marking_sub_regions: dict[int, Region],
) -> list[Region]:
    """Ordered unique candidate primary Regions for a Cover Submission.

    Townmarks take priority over Ratemarks and Auxmarks. Published linked
    Markings and sibling Marking Submissions both contribute; for Cover edits,
    existing CoverMarkings also contribute as fallback.
    """
    townmark_regions: list[Region] = []
    other_regions: list[Region] = []

    def _add(region: Region | None, is_townmark: bool):
        if region is None:
            return
        bucket = townmark_regions if is_townmark else other_regions
        if all(r.pk != region.pk for r in bucket):
            bucket.append(region)

    for link in links:
        if link.marking_id is not None and link.marking is not None:
            po = link.marking.post_office
            region = po.region if po is not None else None
            _add(region, link.marking.type == "TOWNMARK")
        elif link.marking_submission_id is not None:
            msub = link.marking_submission
            msd = (msub.submitted_data or {}) if msub is not None else {}
            mtype = str(msd.get("type") or "").strip().upper()
            region = marking_sub_regions.get(link.marking_submission_id)
            if region is None:
                state_str = str(msd.get("state") or "").strip()
                if state_str:
                    region = Region.primary_for_state_term(state_str)
            _add(region, mtype == "TOWNMARK")

    sd = cover_sub.submitted_data if isinstance(cover_sub.submitted_data, dict) else {}
    parent_mid = parse_positive_int(sd.get("parent_marking_id") or sd.get("marking_id"))
    if parent_mid is not None:
        parent = (
            Marking.all_objects.filter(pk=parent_mid)
            .select_related("post_office")
            .prefetch_related("post_office__post_office_regions__region")
            .first()
        )
        if parent is not None and parent.post_office is not None:
            _add(parent.post_office.region, parent.type == "TOWNMARK")

    edit_cover_id = parse_positive_int(sd.get("edit_cover_id"))
    if edit_cover_id is not None:
        cover = (
            Cover.all_objects.filter(pk=edit_cover_id)
            .prefetch_related(
                "cover_markings__marking__post_office__post_office_regions__region",
            )
            .first()
        )
        if cover is not None:
            for cm in cover.cover_markings.all():
                if cm.marking and cm.marking.post_office:
                    _add(cm.marking.post_office.region, cm.marking.type == "TOWNMARK")

    ordered: list[Region] = []
    seen_ids: set[int] = set()
    for region in (*townmark_regions, *other_regions):
        if region.pk not in seen_ids:
            seen_ids.add(region.pk)
            ordered.append(region)
    return ordered
