"""
Apply an approved Submission to the catalog.

The approve view in backend/common/api/v2/views.py wraps a call to
apply_submission_to_catalog(contrib) in transaction.atomic(); this
module must therefore NOT open its own transaction. On any error it
raises -- SubmissionApplyError for malformed submission data (becomes
a 500 with a field-specific message).

Scope:
  * Marking submissions (type in TOWNMARK/RATEMARK/AUXMARK): create one
    Marking + Image rows unless no image was explicitly affirmed + zero-or-more Citation rows.
    apply_submission_to_catalog returns the created Marking.
  * Cover submissions (submission_kind == "cover" or type in FC/FL):
    create one Cover + one CoverMarking (linked to the parent marking,
    review_status=APPROVED) + zero-or-one DateSeen + Image
    rows + zero-or-more Citation rows + zero-or-one CoverValuation. The
    cover branch returns a dict, NOT a Marking -- see
    apply_cover_submission_to_catalog for the exact shape. The approve
    view (common/api/v2/views.py SubmissionViewSet.approve) branches on
    the return type.
  * Edit flow (update-in-place, no duplicate row):
      - Marking edit: payload carries edit_marking_id. The existing Marking
        is re-resolved and overwritten; its Images and Citations are
        reconciled against the FULL desired set in submitted_data.
        apply_submission_to_catalog returns that existing Marking.
      - Cover edit: payload carries edit_cover_id (and usually
        edit_cover_marking_id). The existing Cover is overwritten in place
        (its code is kept), the existing CoverMarking link's positional fields
        are updated, and the cover's DateSeen / Images / Citations / Valuation
        are reconciled. apply_cover_submission_to_catalog returns the same
        dict shape as the create path, with the existing entities.

Create vs edit share child reconcilers (_sync_images / _sync_citations /
_sync_cover_date_seen / _sync_cover_valuation): on a freshly created subject
the existing set is empty, so a _sync_* call behaves exactly like the old
create-only path.

The function reads contrib.submitted_data (a JSON blob written by the
v2 SubmissionSubmitView) under the caller's transaction.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import F
from django.db.models import Count
from django.utils import timezone
from django.utils.dateparse import parse_date

from common.catalog_codes import code_value_from_payload
from common.matching import town_match_key
from common.models import (
    Citation,
    Color,
    Cover,
    CoverMarking,
    CoverValuation,
    DateSeen,
    Image,
    Lettering,
    Marking,
    PostOffice,
    PostOfficeRegion,
    ReferenceWork,
    Region,
    Shape,
)


_BOOL_TRUE = {"true", "yes", "1"}
_BOOL_FALSE = {"false", "no", "0"}

_MARKING_TYPES = ("TOWNMARK", "RATEMARK", "AUXMARK")
_COVER_TYPES = Cover.COVER_TYPE_CODES

# Every spelling _resolve_lettering understands, so "did the payload mention
# lettering at all?" and "what does it resolve to?" stay in step.
_LETTERING_KEYS = (
    "lettering_style_id",
    "lettering",
    "lettering_id",
    "lettering_style",
    "letteringStyle",
)

# Multipart submissions arrive as "reference_work_ids[]" (the browser's array
# spelling); JSON ones as reference_work_ids / referenceWorkIds. All three are
# the same field -- catalog_codes._first_reference_work_id already reads all of
# them, and _sync_citations must agree or it deletes rows it cannot see.
_CITATION_ID_KEYS = (
    "reference_work_ids",
    "referenceWorkIds",
    "reference_work_ids[]",
)

# The keys _sync_cover_date_seen treats as a mention of the cover's date: the
# component spellings the form sends, the "unknown" flag, and the legacy
# single-date spellings (snake and camel).
_COVER_DATE_KEYS = (
    "cover_date_unknown",
    "cover_date_year",
    "cover_date_month",
    "cover_date_day",
    "cover_date",
    "coverDate",
    "cover_granularity",
    "coverGranularity",
)


class SubmissionApplyError(ValueError):
    """Raised when submission submitted_data is malformed.

    The approve view surfaces this as a 500 with the error message
    visible to the editor, so messages should name the specific field
    that is missing or invalid.
    """


def apply_submission_to_catalog(contrib):
    """
    Apply an approved Submission to the catalog by creating a Marking
    (+ Images + Citations) from contrib.submitted_data. Caller must wrap
    in a transaction; this function does not.
    """
    source = getattr(contrib, "catalog_source", None)
    if source is not None:
        from common.catalog_source_approval import approve_source_entry

        try:
            return approve_source_entry(source, contrib)
        except (DjangoValidationError, ValueError) as exc:
            raise SubmissionApplyError(str(exc)) from exc
    payload = contrib.submitted_data or {}
    actor = contrib.contributor

    submission_kind = payload.get("submission_kind") or payload.get("submissionKind")
    sub_type = payload.get("type")
    if submission_kind == "cover" or sub_type in _COVER_TYPES:
        return apply_cover_submission_to_catalog(contrib)
    if sub_type not in _MARKING_TYPES:
        raise SubmissionApplyError(
            "Marking type is required and must be one of "
            "TOWNMARK/RATEMARK/AUXMARK; got {!r}.".format(sub_type)
        )

    edit_marking_id = _parse_int(payload.get("edit_marking_id"))
    if edit_marking_id is not None:
        return _apply_marking_edit(contrib, payload, actor, edit_marking_id)

    state = _required_str(payload, "state")
    town = _required_str(payload, "town")
    inscription = _required_str(payload, "inscription_txt")

    is_manuscript = _coerce_required_bool(payload, "is_manuscript")

    post_office = _resolve_post_office(state, town, actor)
    _link_county(post_office, payload, state, actor)

    if is_manuscript:
        shape = None
        lettering = None
        is_irreg = None
    else:
        shape = _resolve_fk(Shape, payload, "shape_id", "shape")
        lettering = _resolve_lettering(payload)
        is_irreg = _coerce_required_bool(payload, "is_irreg")

    color = _resolve_fk(Color, payload, "color_id", "color")

    width = _parse_decimal(payload.get("width_mm") or payload.get("widthMm"))
    height = _parse_decimal(payload.get("height_mm") or payload.get("heightMm"))

    desc_raw = _desc_from_payload(payload)
    display_submitter_name = _coerce_optional_bool(payload, "display_submitter_name", False)

    date_fmt = payload.get("date_fmt") or payload.get("dateFmt") or None
    if isinstance(date_fmt, str):
        date_fmt = date_fmt.strip() or None

    impression = payload.get("impression") or None
    if isinstance(impression, str):
        impression = impression.strip() or None

    marking_kwargs = dict(
        code=code_value_from_payload(payload) or None,
        type=sub_type,
        inscription_txt=inscription,
        desc=desc_raw or None,
        is_manuscript=is_manuscript,
        shape=shape,
        lettering=lettering,
        is_irreg=is_irreg,
        width=width,
        height=height,
        date_fmt=date_fmt,
        impression=impression,
        rate_val=_parse_decimal(payload.get("rate_val")),
        post_office=post_office,
        display_submitter_name=bool(display_submitter_name),
        created_by=actor,
        modified_by=actor,
    )
    if color is not None:
        marking_kwargs["color"] = color

    marking = Marking(**marking_kwargs)
    # full_clean() is belt-and-braces; the explicit checks above produce
    # the friendly messages, but this catches anything we missed (e.g.
    # check constraints we did not enumerate).
    marking.full_clean()
    marking.save()

    _sync_images(
        Image.SUBJECT_MARKING,
        marking.pk,
        payload,
        actor,
        image_view="FULL",
        metas_keys=("marking_image_metas", "image_metas"),
        tags_key="marking_image_tags",
    )
    _sync_citations("MARKING", marking.pk, payload, actor)
    _sync_marking_dates_seen(marking.pk, payload, actor)

    return marking


def _apply_marking_edit(contrib, payload: dict, actor, marking_id: int) -> Marking:
    """
    Apply an approved marking-EDIT submission in place: merge the submitted
    scalars into the existing row (no new Marking), then reconcile its Images
    and Citations. Returns the updated Marking -- the same contract as the
    create path.

    Scalars follow RFC 7396 merge semantics, matching _apply_cover_edit: a key
    the payload never mentions leaves the stored value alone, and an explicitly
    empty value clears it. The submit form states emptiness explicitly (""),
    so "the contributor cleared this box" still reads as a clear.

    This is load-bearing, not stylistic. Rebuilding the row from the payload
    instead meant any producer that spoke to a subset of columns silently
    NULLed the rest -- and full_clean() passed, so the approval returned 200
    with a clean audit trail. The VPHC ingest speaks to none of impression,
    date_fmt, rate_val or desc; approving its 310 edits under the old behavior
    nulled impression on all 288 matched markings.

    Marking.all_objects is used so a pending edit still applies even if the
    entry was recycle-binned after the edit was submitted; the removal sidecar
    (MarkingRecycleBin) is left untouched, so the marking stays binned.

    Caller owns transaction.atomic(); this does not open one.
    """
    try:
        marking = Marking.all_objects.get(pk=marking_id)
    except Marking.DoesNotExist:
        raise SubmissionApplyError(
            "Unknown marking id for edit: {}".format(marking_id)
        )

    # Resolve with the SAME helpers the create path uses so create and edit
    # validate identically; the difference is only which fields get assigned.
    state = _required_str(payload, "state")
    town = _required_str(payload, "town")
    inscription = _required_str(payload, "inscription_txt")
    is_manuscript = _coerce_required_bool(payload, "is_manuscript")
    post_office = _resolve_post_office(state, town, actor)
    _link_county(post_office, payload, state, actor)

    # Required by the submission contract, so always restated.
    catalog_code = code_value_from_payload(payload)
    if catalog_code:
        marking.code = catalog_code
    marking.inscription_txt = inscription
    marking.is_manuscript = is_manuscript
    marking.post_office = post_office

    if is_manuscript:
        # Derived, not submitted: a manuscript marking has no shape, lettering
        # or irregularity, so these clear whether or not the payload said so.
        marking.shape = None
        marking.lettering = None
        marking.is_irreg = None
    else:
        if _payload_mentions_fk(payload, "shape_id", "shape"):
            marking.shape = _resolve_fk(Shape, payload, "shape_id", "shape")
        if _payload_mentions(payload, *_LETTERING_KEYS):
            marking.lettering = _resolve_lettering(payload)
        if "is_irreg" in payload:
            marking.is_irreg = _coerce_optional_bool(
                payload, "is_irreg", marking.is_irreg
            )

    # type was validated against _MARKING_TYPES by the dispatch before this ran.
    if "type" in payload:
        marking.type = payload.get("type")
    if _payload_mentions_fk(payload, "color_id", "color"):
        marking.color = _resolve_fk(Color, payload, "color_id", "color")
    if _payload_mentions(payload, "width_mm", "widthMm"):
        marking.width = _parse_decimal(
            payload.get("width_mm") or payload.get("widthMm")
        )
    if _payload_mentions(payload, "height_mm", "heightMm"):
        marking.height = _parse_decimal(
            payload.get("height_mm") or payload.get("heightMm")
        )
    if _payload_mentions(payload, "desc", "description"):
        desc_raw = _desc_from_payload(payload)
        # An edit merges rather than replaces, so an explicitly empty value
        # CLEARS the stored description (B1). Stripping is dangerous in exactly
        # one shape: a payload whose desc is nothing but a VPHC marker strips to
        # "" and would then silently null a good description the submission
        # never spoke to.
        #
        # The distinction is WHY the value is empty, not merely that it is:
        #   desc ""            -> a contributor cleared the box; still clears.
        #   desc "[VPHC: ...]" -> emptied by us; leave the stored value alone.
        # Keying on the vphc payload rather than on this would break the first
        # case, since VPHC payloads can legitimately carry an explicit "".
        #
        # The marker-only shape does not occur in the current queue -- all 310
        # queued edits keep their "Virginia Postal History Catalog <Town> #N
        # (T1:rNNNN)." lead after stripping -- but a re-emit or a hand-written
        # payload could produce it, and silently nulling a description is the
        # exact defect class B1 existed to fix.
        if desc_raw or not _normalized_desc(payload):
            marking.desc = desc_raw or None
    if _payload_mentions(payload, "date_fmt", "dateFmt"):
        date_fmt = payload.get("date_fmt") or payload.get("dateFmt") or None
        if isinstance(date_fmt, str):
            date_fmt = date_fmt.strip() or None
        marking.date_fmt = date_fmt
    if "impression" in payload:
        impression = payload.get("impression") or None
        if isinstance(impression, str):
            impression = impression.strip() or None
        marking.impression = impression
    if "rate_val" in payload:
        marking.rate_val = _parse_decimal(payload.get("rate_val"))
    # Public credit names the original Contributor, not the person editing.
    if marking.created_by_id == actor.pk and "display_submitter_name" in payload:
        marking.display_submitter_name = bool(
            _coerce_optional_bool(
                payload, "display_submitter_name", marking.display_submitter_name
            )
        )
    marking.modified_by = actor
    marking.full_clean()
    marking.save()

    _sync_images(
        Image.SUBJECT_MARKING,
        marking.pk,
        payload,
        actor,
        image_view="FULL",
        metas_keys=("marking_image_metas", "image_metas"),
        tags_key="marking_image_tags",
        additive_only=True,
    )
    _sync_citations("MARKING", marking.pk, payload, actor)
    _sync_marking_dates_seen(marking.pk, payload, actor)

    return marking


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

    # Parent marking: the form sends both parent_marking_id and marking_id.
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
    if parent_id is None:
        raise SubmissionApplyError(
            "parent_marking_id (or marking_id) is required for a cover submission."
        )
    # all_objects so a recycle-binned parent still resolves (mirrors
    # _resolve_parent_marking_post_office in common/api/v2/views.py).
    try:
        parent_marking = Marking.all_objects.get(pk=parent_id)
    except Marking.DoesNotExist:
        raise SubmissionApplyError("Unknown parent marking id: {}".format(parent_id))

    edit_cover_id = _parse_int(payload.get("edit_cover_id") or payload.get("editCoverId"))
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
    width = _parse_decimal(payload.get("width_mm") or payload.get("widthMm"))
    height = _parse_decimal(payload.get("height_mm") or payload.get("heightMm"))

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

    color = _resolve_fk(Color, payload, "color_id", "color")
    if color is not None:
        cover.color = color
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
    width = _parse_decimal(payload.get("width_mm") or payload.get("widthMm"))
    if width is not None:
        cover.width = width
    height = _parse_decimal(payload.get("height_mm") or payload.get("heightMm"))
    if height is not None:
        cover.height = height
    catalog_code = code_value_from_payload(payload)
    if catalog_code:
        cover.code = catalog_code

    cover.modified_by = actor
    # code is kept (already assigned on the existing row); exclude from validation.
    cover.full_clean(exclude=["code"])
    cover.save()

    # Resolve the existing link. Prefer the explicit cover_marking_id, fall back
    # to the (cover, parent_marking) pair. NOT get_or_create: a missing link is
    # a real error for an edit, and creating one risks a second link.
    cover_marking = None
    if cover_marking_id is not None:
        cover_marking = CoverMarking.objects.filter(pk=cover_marking_id).first()
    if cover_marking is None:
        cover_marking = CoverMarking.objects.filter(
            cover=cover, marking=parent_marking
        ).first()
    if cover_marking is None:
        raise SubmissionApplyError(
            "No CoverMarking link found for cover {} and marking {}.".format(
                cover.pk, parent_marking.pk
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
    _repoint_source_marking_image(payload, cover.pk, parent_marking.pk, actor)
    _sync_citations("COVER", cover.pk, payload, actor)
    _sync_cover_valuation(cover.pk, payload, actor)

    return {
        "kind": "cover",
        "cover": cover,
        "cover_marking": cover_marking,
        "parent_marking": parent_marking,
    }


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
    or the strings "true"/"false"/"yes"/"no" (case-insensitive). Any
    other value -- including missing key -- raises.
    """
    if key not in payload:
        raise SubmissionApplyError(
            "{} is required and must be true or false.".format(key)
        )
    raw = payload[key]
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, int):
        if raw == 1:
            return True
        if raw == 0:
            return False
    if isinstance(raw, str):
        s = raw.strip().lower()
        if s in _BOOL_TRUE:
            return True
        if s in _BOOL_FALSE:
            return False
    raise SubmissionApplyError(
        "{} is required and must be true or false.".format(key)
    )


def _coerce_optional_bool(payload: dict, key: str, default):
    """
    Parse an optional boolean from payload[key]. Returns `default` when the key
    is missing, empty, or unparseable (lenient -- these cover fields are
    optional). Accepts True/False, 1/0, or the strings
    "true"/"false"/"yes"/"no" (case-insensitive).
    """
    if key not in payload:
        return default
    raw = payload[key]
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, int):
        if raw == 1:
            return True
        if raw == 0:
            return False
        return default
    if isinstance(raw, str):
        s = raw.strip().lower()
        if s in _BOOL_TRUE:
            return True
        if s in _BOOL_FALSE:
            return False
    return default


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


def _parse_int(value: Any) -> int | None:
    """Tolerant int parser. Returns None for None/""/unparseable values so a
    missing edit marker simply means "not an edit" rather than an error."""
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _resolve_fk(model, payload: dict, id_key: str, name_key: str, *fallback_id_keys: str):
    """
    Try id_key (and any fallback_id_keys) by primary key; on missing id
    that does not resolve, raise. Then try name_key by case-insensitive
    name match. Returns None if nothing resolves.
    """
    id_keys: tuple[str, ...] = (id_key,) + fallback_id_keys
    for k in id_keys:
        raw = payload.get(k)
        if raw is None or raw == "":
            continue
        try:
            pk = int(raw)
        except (TypeError, ValueError):
            continue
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
    return model.objects.filter(name__iexact=name).first()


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



def _next_post_office_code(region) -> str | None:
    """Continue the region's code series, e.g. USA-VA1-1005.

    Same rule as import_vphc_reference: next serial = highest existing numeric
    suffix under the region prefix + 1. A region with no code of its own has no
    series to continue; return None rather than minting "None-1".
    """
    if not region.code:
        return None
    used = PostOffice.objects.filter(
        code__startswith=f"{region.code}-").values_list("code", flat=True)
    top = 0
    for code in used:
        tail = code.rsplit("-", 1)[-1]
        if tail.isdigit():
            top = max(top, int(tail))
    return f"{region.code}-{top + 1}"


def _normalize_town_name(town_name: str) -> str:
    normalized_name = " ".join(town_name.strip().split()).title()
    # .title() upcases the letter after EVERY apostrophe, so AYLETT'S became
    # "Aylett'S". A trailing 'S is a possessive, never a name continuation;
    # O'BRIEN -> "O'Brien" has no word-final 'S and is untouched.
    return re.sub(r"'S\b", "'s", normalized_name)


def _find_post_office(region: Region, town_name: str) -> PostOffice | None:
    """
    The existing PostOffice for a town within `region` (a state-tier Region),
    or None. Read-only: never creates. Shared by approval, which creates on
    None, and by the review verdict, which only reports.
    """
    normalized_name = _normalize_town_name(town_name)
    regions = Region.including_counties(Region.objects.filter(pk=region.pk))

    po = (
        PostOffice.objects
        .filter(name__iexact=normalized_name, post_office_regions__region__in=regions)
        .first()
    )
    if po is None:
        # Rehearsing the 2,383-row VPHC drain (2026-08-24) showed iexact alone
        # creating 74 duplicate towns: the book writes "Accomack C. H." where
        # the catalog holds "ACCOMACK C.H". Fall back to a punctuation-blind
        # match -- scoped to the region, because Martinsburg VA and
        # Martinsburg WV are different towns (#94) and must never cross-match.
        key = town_match_key(town_name)
        if key:
            candidates = PostOffice.objects.filter(
                post_office_regions__region__in=regions
            ).annotate(
                # distinct=True: the junction join fans out, and a plain Count
                # over a fanned-out join multiplies (ISSUE-2026-08-13-05).
                marking_count=Count("markings", distinct=True),
            )
            matches = [c for c in candidates if town_match_key(c.name) == key]
            if matches:
                # The catalog already holds spelling variants of one town
                # (69 fragmented VA/WV names, issue #129), so the pick must be
                # deterministic: a transferable town (has a code) beats an
                # uncoded one, then the busiest, then the oldest.
                matches.sort(key=lambda p: (p.code is None, -p.marking_count, p.pk))
                po = matches[0]
    return po


def _resolve_post_office(state_name: str, town_name: str, actor) -> PostOffice:
    """
    Resolve a PostOffice for (state_name, town_name), auto-creating the
    town if it does not yet exist in that state. Regions are NOT
    auto-created; an unknown state is a hard error.
    """
    # Region.primary_for_state_term, not a bare abbrev lookup: the VPHC ingest
    # gave all 141 county rows their state's abbrev (#103), so "VA" matched 98
    # regions and Meta.ordering made this resolve to Accomack County every
    # time. It then found no Lynchburg linked to Accomack and CREATED a
    # duplicate post office with no state. Ten of those reached woco.dev on
    # 2026-08-19 before the queue was restored.
    region = Region.primary_for_state_term(state_name)
    if region is None:
        raise SubmissionApplyError("Unknown state: {}".format(state_name))

    po = _find_post_office(region, town_name)
    if po is None:
        po = PostOffice.objects.create(
            # An uncoded town cannot travel: export_state_bundle and
            # drop_ascc_state both key on the USA-XX1- code prefix. The
            # unique=True column turns a mint race into an IntegrityError,
            # which the approval path already retries.
            code=_next_post_office_code(region),
            name=_normalize_town_name(town_name),
            created_by=actor,
            modified_by=actor,
        )
    if po.region != region:
        PostOfficeRegion.objects.get_or_create(
            post_office=po,
            region=region,
            defaults={"created_by": actor, "modified_by": actor},
        )
    return po


COUNTY_NOTE_LINKS = "Approval links the town to this county"
COUNTY_NOTE_SAME = "The town is already linked to this county"
COUNTY_NOTE_TYPED = "Approval does not link a typed county"


def _county_note_differs(current_name: str) -> str:
    return "Differs from the catalog's {}; approval leaves the county link unchanged".format(current_name)


def _validate_county(payload: dict, state_name: str) -> Region | None:
    """
    The COUNTY Region a Marking submission names, or None when it names none.

    `county_id` is a Region pk the Marking form sends beside `state`/`town`;
    `county` is the display name the form sent with it. Absent or "" means
    the submission said nothing about the county (RFC 7396 silence). A value
    must be a COUNTY whose parent is the submitted state, and a non-empty
    `county` name must agree with that Region's name: an id whose
    client-supplied name disagrees is never linked. Every failure is a
    SubmissionApplyError, never a silent skip.
    """
    raw = payload.get("county_id")
    if raw in (None, ""):
        return None
    if not Region.has_subregion_county():
        raise SubmissionApplyError(
            "Subregion county selection is not enabled for this catalog."
        )
    county_id = _parse_int(raw)
    if county_id is None:
        raise SubmissionApplyError("county_id {!r} is not a Region id.".format(raw))
    county = Region.objects.filter(pk=county_id).select_related("parent_region").first()
    if county is None or county.region_tier != "COUNTY":
        raise SubmissionApplyError(
            "county_id {} is not a County region.".format(county_id)
        )
    state_region = Region.primary_for_state_term(state_name)
    if state_region is None:
        raise SubmissionApplyError("Unknown state: {}".format(state_name))
    if county.parent_region_id != state_region.pk:
        raise SubmissionApplyError(
            "County {!r} is not in {!r}.".format(county.name, state_name)
        )
    sent_name = str(payload.get("county") or "").strip()
    if sent_name and sent_name.lower() != county.name.lower():
        raise SubmissionApplyError(
            "County name {!r} does not match county #{} ({}).".format(
                sent_name, county.pk, county.name)
        )
    return county


def _current_county_name(post_office: PostOffice) -> str | None:
    """Name of the town's current subregion county link, or None."""
    if not Region.has_subregion_county():
        return None
    for region in post_office.regions:
        if region.region_tier == "COUNTY":
            return region.name
    return None


def describe_county_intent(submitted_data: dict) -> dict | None:
    """
    What approval would do with a Marking submission's county, for the
    review page (Trello T70). Pure read; the same validation approval runs.

    None when the submission names no county at all. Otherwise a dict:
    county_id, county_name (from the Region, the server's truth), valid,
    error (text when the county is refused), town_found, current_county
    (the town's existing county link, or None), will_link (approval would
    add the link), note (one Editor sentence), county_proposed.
    """
    payload = submitted_data or {}
    raw_id = payload.get("county_id")
    sent_name = str(payload.get("county") or "").strip()
    proposed = str(payload.get("county_proposed") or "").strip()
    if raw_id in (None, "") and not sent_name and not proposed:
        return None
    result = {
        "county_id": _parse_int(raw_id),
        "county_name": "",
        "valid": False,
        "error": None,
        "town_found": False,
        "current_county": None,
        "will_link": False,
        "note": COUNTY_NOTE_TYPED,
        "county_proposed": proposed,
    }
    state_name = str(payload.get("state") or "").strip()
    town_name = str(payload.get("town") or "").strip()
    state_region = Region.primary_for_state_term(state_name) if state_name else None
    post_office = _find_post_office(state_region, town_name) if state_region and town_name else None
    if post_office is not None:
        result["town_found"] = True
        result["current_county"] = _current_county_name(post_office)
    if raw_id in (None, ""):
        if sent_name:
            result["error"] = "County name {!r} was sent without a county id.".format(sent_name)
            result["note"] = result["error"]
        return result
    try:
        county = _validate_county(payload, state_name)
    except SubmissionApplyError as exc:
        result["error"] = str(exc)
        result["note"] = str(exc)
        return result
    result["county_name"] = county.name
    result["valid"] = True
    current = result["current_county"]
    if current is None:
        result["will_link"] = True
        result["note"] = COUNTY_NOTE_LINKS
    elif current.lower() == county.name.lower():
        result["note"] = COUNTY_NOTE_SAME
    else:
        result["note"] = _county_note_differs(current)
    return result


def _link_county(post_office: PostOffice, payload: dict, state_name: str, actor) -> None:
    """
    Link the submitted county to the Post Office, add-only (Trello T70).

    The link is written only when the Post Office has no county link yet. A
    town is shared by every Marking at it, so a differing county is NOT
    replaced or added beside the existing one: the Editor sees the difference
    in the review verdict and an Administrator settles it. Existing links
    are never deleted here. County never takes part in resolving the Post
    Office itself; that stays state + town (_resolve_post_office).
    """
    county = _validate_county(payload, state_name)
    if county is None:
        return
    # Serialise concurrent approvals for the same town: lock the Post Office
    # row, then read its junction rows under the same lock so the "has a
    # county" decision below and the insert happen as one unit for the rest
    # of the approval transaction. The junction's own uniqueness cannot do
    # this (it ignores NULL valid_from). No join under FOR UPDATE: MariaDB
    # locks every joined table, so the tier check is a second query on
    # Region by the locked ids.
    post_office = PostOffice.objects.select_for_update().get(pk=post_office.pk)
    linked_ids = list(
        PostOfficeRegion.objects.select_for_update()
        .filter(post_office=post_office)
        .values_list("region_id", flat=True)
    )
    if Region.objects.filter(pk__in=linked_ids, region_tier="COUNTY").exists():
        return
    PostOfficeRegion.objects.get_or_create(
        post_office=post_office,
        region=county,
        defaults={"created_by": actor, "modified_by": actor},
    )


def _normalize_storage(value: Any) -> str:
    """
    Normalize a storage_filename or an image URL to a comparable tail. Strips a
    leading slash and a legacy 'markings/' prefix so that a public image URL
    (MEDIA_URL + storage_filename, built by ImageSerializer.get_image_url) and a
    raw storage_filename reduce to forms that can be tail-matched.
    """
    s = str(value or "").lstrip("/")
    if s.startswith("markings/"):
        s = s[len("markings/"):]
    return s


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

    detail_by_id: dict[int, dict] = {}
    for entry in details_list:
        try:
            rwid = int(entry.get("reference_work_id"))
        except (TypeError, ValueError):
            continue
        detail_by_id[rwid] = entry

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
        detail = detail_by_id.get(rwid, {})
        catalog_number = str(detail.get("catalog_number") or detail.get("catalogNumber") or "").strip()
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
        Citation.objects.create(
            reference_work=rw,
            subject_type=subject_type,
            subject_id=subject_id,
            catalog_number=catalog_number,
            citation_detail=citation_detail,
            created_by=actor,
            modified_by=actor,
        )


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
            date_year=_parse_int(payload.get("cover_date_year")),
            date_month=_parse_int(payload.get("cover_date_month")),
            date_day=_parse_int(payload.get("cover_date_day")),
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
MARKING_DATE_SUBMIT_KEYS = frozenset({
    "marking_dates_seen",
    "marking_erd",
    "marking_erd_granularity",
    "marking_erd_unknown",
    "marking_erd_date_year",
    "marking_erd_date_month",
    "marking_erd_date_day",
    "marking_lrd",
    "marking_lrd_granularity",
    "marking_lrd_unknown",
    "marking_lrd_date_year",
    "marking_lrd_date_month",
    "marking_lrd_date_day",
})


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
    boundary_specs = (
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
                date_year=_parse_int(payload.get(year_key)),
                date_month=_parse_int(payload.get(month_key)),
                date_day=_parse_int(payload.get(day_key)),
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
    for parts in normalize_marking_dates_seen(payload.get("marking_dates_seen", [])):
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
    amt = _parse_decimal(amt_raw)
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
