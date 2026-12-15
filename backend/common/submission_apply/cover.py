"""Apply approved Cover submissions (create and edit) to the catalog."""
from __future__ import annotations

from django.utils import timezone

from common.catalog_codes import code_value_from_payload
from common.models import (
    Color,
    Cover,
    CoverMarking,
    Image,
    Marking,
)
from common.submission_apply.children import (
    _has_image_metas,
    _repoint_source_marking_image,
    _source_marking_image_id,
    _source_marking_image_position,
    _sync_citations,
    _sync_cover_date_seen,
    _sync_cover_valuation,
    _sync_images,
)
from common.submission_apply.parsers import (
    SubmissionApplyError,
    _COVER_TYPES,
    _coerce_optional_bool,
    _parse_decimal,
    _parse_int,
    _parse_strict_decimal,
    _payload_affirms_no_images,
    _payload_mentions,
    _payload_mentions_fk,
    _read_nested_id,
    _resolve_fk,
)

def apply_cover_submission_to_catalog(contrib) -> dict:
    """
    Materialize an approved cover Submission into the catalog: create one
    Cover, one CoverMarking (linked to the parent Marking, review_status
    APPROVED), zero-or-one DateSeen, one-or-more Image rows, zero-or-more
    Citation rows, and zero-or-one CoverValuation -- all from
    contrib.submitted_data. The caller (SubmissionViewSet.approve) owns the
    transaction.atomic(); this function MUST NOT open its own.

    Returns a dict so the approve view can tell covers from markings:
        {
            "kind": "cover",
            "cover": <Cover>,
            "cover_marking": <CoverMarking>,    # review_status == APPROVED
            "parent_marking": <Marking>,
        }
    The CoverMarking.reviewer is left null here (the approving editor is not
    available in this function); the approve view backfills reviewer /
    review_notes after this returns.
    """
    payload = contrib.submitted_data or {}
    actor = contrib.contributor

    # Parent marking: legacy submissions send parent_marking_id or marking_id.
    # Reverse-workflow submissions use SubmissionLink rows (and may be approved
    # before sibling Marking Submissions, leaving parent_marking=None here).
    parent_id = None
    for k in ("parent_marking_id", "marking_id", "marking"):
        raw = payload.get(k)
        if raw in (None, ""):
            continue
        try:
            parent_id = int(raw)
            break
        except (TypeError, ValueError):
            continue

    edit_cover_id = _parse_int(payload.get("edit_cover_id") or payload.get("editCoverId"))
    parent_marking = None
    if parent_id is not None:
        # all_objects so a recycle-binned parent still resolves (mirrors
        # _resolve_parent_marking_post_office in common/api/v2/views.py).
        try:
            parent_marking = Marking.all_objects.get(pk=parent_id)
        except Marking.DoesNotExist:
            raise SubmissionApplyError("Unknown parent marking id: {}".format(parent_id))
    elif edit_cover_id is None and contrib.batch_id is None and not contrib.cover_links.exists():
        raise SubmissionApplyError(
            "parent_marking_id (or marking_id) is required for a cover submission."
        )

    if edit_cover_id is not None:
        return _apply_cover_edit(
            contrib,
            payload,
            actor,
            parent_marking,
            edit_cover_id,
            _parse_int(
                payload.get("edit_cover_marking_id")
                or payload.get("editCoverMarkingId")
            ),
        )

    cover_type = payload.get("type")
    if isinstance(cover_type, str):
        cover_type = cover_type.strip().upper() or None
    if cover_type is not None and cover_type not in _COVER_TYPES:
        raise SubmissionApplyError(
            "Cover type must be one of {}; got {!r}.".format(
                ", ".join(sorted(_COVER_TYPES)), cover_type)
        )

    color = _resolve_fk(Color, payload, "color_id", "color")
    has_adhesive = _coerce_optional_bool(payload, "has_adhesive", False)
    is_institutional = _coerce_optional_bool(payload, "is_institutional", None)
    display_submitter_name = _coerce_optional_bool(payload, "display_submitter_name", False)
    raw_description = payload.get("description")
    description = raw_description.strip() if isinstance(raw_description, str) else ""
    width = _parse_strict_decimal(payload.get("width_mm") or payload.get("widthMm"), "width")
    height = _parse_strict_decimal(payload.get("height_mm") or payload.get("heightMm"), "height")

    cover = Cover(
        code=code_value_from_payload(payload) or None,
        type=cover_type,
        color=color,
        has_adhesive=bool(has_adhesive),
        is_institutional=is_institutional,
        display_submitter_name=bool(display_submitter_name),
        description=description,
        width=width,
        height=height,
        created_by=actor,
        modified_by=actor,
    )
    # Code is either supplied by the editor review path or assigned inside
    # Cover.save() as a legacy direct-create fallback.
    cover.full_clean(exclude=["code"])
    cover.save()

    cover_marking = None
    if parent_marking is not None:
        is_backstamp = _coerce_optional_bool(payload, "is_backstamp", False)
        placement = payload.get("placement")
        if isinstance(placement, str):
            placement = placement.strip() or None
        else:
            placement = None
        comment_raw = payload.get("contributor_comment") or payload.get("comment_for_editor") or ""
        comment = comment_raw.strip() if isinstance(comment_raw, str) else str(comment_raw).strip()

        cover_marking, _created = CoverMarking.objects.get_or_create(
            cover=cover,
            marking=parent_marking,
            defaults=dict(
                is_backstamp=bool(is_backstamp),
                placement=placement,
                contributor_comment=comment or None,
                review_status=CoverMarking.REVIEW_APPROVED,
                reviewed_at=timezone.now(),
                created_by=actor,
                modified_by=actor,
            ),
        )

    _sync_cover_date_seen(cover.pk, payload, actor)

    # issues.md 167. A carried-over image is not an upload, so such a
    # submission can legitimately arrive with no image metas at all -- and
    # _sync_images treats "no metas" as an error. Skip it in exactly that case;
    # the repoint below supplies the cover's image.
    cover_metas_keys = ("cover_image_metas", "image_metas")
    carried_over = _source_marking_image_id(payload) is not None
    if not (carried_over and not _has_image_metas(payload, cover_metas_keys)):
        _sync_images(
            Image.SUBJECT_COVER,
            cover.pk,
            payload,
            actor,
            image_view="FRONT",
            metas_keys=cover_metas_keys,
            tags_key="cover_image_tags",
        )

    # AFTER _sync_images on purpose: that function reconciles the cover's
    # images against the full desired set and deletes anything not in it, so a
    # row repointed beforehand would be removed again.
    if parent_marking is not None:
        _repoint_source_marking_image(payload, cover.pk, parent_marking.pk, actor)
    _sync_citations("COVER", cover.pk, payload, actor)
    _sync_cover_valuation(cover.pk, payload, actor)

    return {
        "kind": "cover",
        "cover": cover,
        "cover_marking": cover_marking,
        "parent_marking": parent_marking,
    }


def _apply_cover_edit(
    contrib,
    payload: dict,
    actor,
    parent_marking,
    cover_id: int,
    cover_marking_id,
) -> dict:
    """
    Apply an approved cover-EDIT submission in place: overwrite the existing
    Cover's scalar fields (keeping its assigned code), update the existing
    CoverMarking link's positional fields, and reconcile the cover's DateSeen /
    Images / Citations / Valuation. Returns the SAME dict shape as the cover
    create path, with the existing entities.

    Cover.all_objects is used so a pending edit still applies even if the cover
    was recycle-binned after submission; the removal sidecar (CoverRecycleBin)
    is left untouched.

    The CoverMarking review_status / reviewer / reviewed_at are deliberately
    left alone here -- the approve view backfills reviewer / review_notes /
    reviewed_at (B2c). Caller owns transaction.atomic(); this does not open one.

    Scalar fields are updated only when the submission actually carries them, so
    a partial cover-edit form (which today omits color / has_adhesive / width /
    height / placement) does not wipe editor-entered values. Absent == keep
    existing.
    """
    try:
        cover = Cover.all_objects.get(pk=cover_id)
    except Cover.DoesNotExist:
        raise SubmissionApplyError(
            "Unknown cover id for edit: {}".format(cover_id)
        )

    raw_type = payload.get("type")
    if isinstance(raw_type, str):
        raw_type = raw_type.strip().upper() or None
    if raw_type is not None:
        if raw_type not in _COVER_TYPES:
            raise SubmissionApplyError(
                "Cover type must be one of {}; got {!r}.".format(
                    ", ".join(sorted(_COVER_TYPES)), raw_type)
            )
        cover.type = raw_type

    if _payload_mentions_fk(payload, "color_id", "color"):
        cover.color = _resolve_fk(Color, payload, "color_id", "color")
    if "has_adhesive" in payload:
        cover.has_adhesive = bool(
            _coerce_optional_bool(payload, "has_adhesive", cover.has_adhesive)
        )
    if "is_institutional" in payload:
        cover.is_institutional = _coerce_optional_bool(
            payload, "is_institutional", cover.is_institutional
        )
    # Review authority does not grant consent to change another person's choice.
    if cover.created_by_id == actor.pk and "display_submitter_name" in payload:
        cover.display_submitter_name = bool(
            _coerce_optional_bool(
                payload, "display_submitter_name", cover.display_submitter_name
            )
        )
    if "description" in payload:
        raw_description = payload.get("description")
        cover.description = (
            raw_description.strip() if isinstance(raw_description, str) else ""
        )
    if _payload_mentions(payload, "width_mm", "widthMm"):
        cover.width = _parse_strict_decimal(
            payload.get("width_mm") if "width_mm" in payload else payload.get("widthMm"),
            "width",
        )
    if _payload_mentions(payload, "height_mm", "heightMm"):
        cover.height = _parse_strict_decimal(
            payload.get("height_mm") if "height_mm" in payload else payload.get("heightMm"),
            "height",
        )
    catalog_code = code_value_from_payload(payload)
    if catalog_code:
        cover.code = catalog_code

    cover.modified_by = actor
    # code is kept (already assigned on the existing row); exclude from validation.
    cover.full_clean(exclude=["code"])
    cover.save()

    # Resolve the existing link when the legacy single-parent edit flow sent
    # edit_cover_marking_id or parent_marking. Reverse-workflow Cover edits
    # manage links via SubmissionLink rows instead, so both may be None.
    cover_marking = None
    if cover_marking_id is not None or parent_marking is not None:
        if cover_marking_id is not None:
            cover_marking = CoverMarking.objects.filter(pk=cover_marking_id).first()
        if cover_marking is None and parent_marking is not None:
            cover_marking = CoverMarking.objects.filter(
                cover=cover, marking=parent_marking
            ).first()
        if cover_marking is None:
            raise SubmissionApplyError(
                "No CoverMarking link found for cover {} and marking {}.".format(
                    cover.pk, parent_marking.pk if parent_marking is not None else "unknown"
                )
            )

        cover_marking.is_backstamp = bool(
            _coerce_optional_bool(payload, "is_backstamp", cover_marking.is_backstamp)
        )
        if "placement" in payload:
            raw_placement = payload.get("placement")
            cover_marking.placement = (
                (raw_placement.strip() or None)
                if isinstance(raw_placement, str)
                else None
            )
        if "contributor_comment" in payload or "comment_for_editor" in payload:
            comment_raw = (
                payload.get("contributor_comment")
                or payload.get("comment_for_editor")
                or ""
            )
            comment = (
                comment_raw.strip()
                if isinstance(comment_raw, str)
                else str(comment_raw).strip()
            )
            cover_marking.contributor_comment = comment or None
        cover_marking.modified_by = actor
        # Do NOT touch review_status / reviewer / reviewed_at / created_by here; the
        # approve view backfills reviewer / review_notes / reviewed_at.
        cover_marking.save(
            update_fields=[
                "is_backstamp",
                "placement",
                "contributor_comment",
                "modified_by",
            ]
        )

    _sync_cover_date_seen(cover.pk, payload, actor)
    # Same carried-image rule as the create path (workspace issues.md #181):
    # a cover edit may name a parent-marking image to carry over, and such a
    # payload can legitimately arrive with no metas at all. The repoint runs
    # AFTER _sync_images for the same reason as on create.
    cover_metas_keys = ("cover_image_metas", "image_metas")
    carried_over = _source_marking_image_id(payload) is not None
    if not (carried_over and not _has_image_metas(payload, cover_metas_keys)):
        _sync_images(
            Image.SUBJECT_COVER,
            cover.pk,
            payload,
            actor,
            image_view="FRONT",
            metas_keys=cover_metas_keys,
            tags_key="cover_image_tags",
        )
    if parent_marking is not None:
        _repoint_source_marking_image(payload, cover.pk, parent_marking.pk, actor)
    _sync_citations("COVER", cover.pk, payload, actor)
    _sync_cover_valuation(cover.pk, payload, actor)

    return {
        "kind": "cover",
        "cover": cover,
        "cover_marking": cover_marking,
        "parent_marking": parent_marking,
    }

