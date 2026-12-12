"""Apply approved Marking submissions (create and edit) to the catalog."""
from __future__ import annotations

from django.core.exceptions import ValidationError as DjangoValidationError

from common.catalog_codes import code_value_from_payload
from common.models import Color, Image, Marking, Shape
from common.submission_payload import is_cover_payload
from common.submission_apply.children import (
    _append_new_images,
    _sync_citations,
    _sync_images,
    _sync_marking_dates_seen,
)
from common.submission_apply.cover import apply_cover_submission_to_catalog
from common.submission_apply.geography import _link_county, _resolve_post_office
from common.submission_apply.parsers import (
    SubmissionApplyError,
    _COVER_TYPES,
    _LETTERING_KEYS,
    _MARKING_TYPES,
    _coerce_optional_bool,
    _coerce_required_bool,
    _desc_from_payload,
    _normalized_desc,
    _parse_decimal,
    _parse_int,
    _parse_strict_decimal,
    _payload_affirms_no_images,
    _payload_mentions,
    _payload_mentions_fk,
    _required_str,
    _resolve_fk,
    _resolve_lettering,
)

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

    if is_cover_payload(payload):
        return apply_cover_submission_to_catalog(contrib)
    sub_type = str(payload.get("type") or "").strip().upper()
    if sub_type not in _MARKING_TYPES:
        raise SubmissionApplyError(
            "Marking type is required and must be one of "
            "TOWNMARK/RATEMARK/AUXMARK; got {!r}.".format(payload.get("type"))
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

    width = _parse_strict_decimal(payload.get("width_mm") or payload.get("widthMm"), "width")
    height = _parse_strict_decimal(payload.get("height_mm") or payload.get("heightMm"), "height")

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
        rate_val=_parse_strict_decimal(payload.get("rate_val"), "rate_val"),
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
        marking.width = _parse_strict_decimal(
            payload.get("width_mm") if "width_mm" in payload else payload.get("widthMm"),
            "width",
        )
    if _payload_mentions(payload, "height_mm", "heightMm"):
        marking.height = _parse_strict_decimal(
            payload.get("height_mm") if "height_mm" in payload else payload.get("heightMm"),
            "height",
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
        marking.rate_val = _parse_strict_decimal(payload.get("rate_val"), "rate_val")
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

