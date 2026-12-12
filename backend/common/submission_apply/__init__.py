"""Apply approved Submissions (Markings and Covers) to the catalog."""
from common.submission_apply.children import (
    MARKING_DATE_SUBMIT_KEYS,
    _append_new_images,
    _existing_tag_for,
    _has_image_metas,
    _meta_is_tracing,
    _normalize_storage,
    _parse_tag_list,
    _parse_tag_map,
    _repoint_source_marking_image,
    _source_marking_image_id,
    _source_marking_image_position,
    _sync_citations,
    _sync_cover_date_seen,
    _sync_cover_valuation,
    _sync_images,
    _sync_marking_dates_seen,
    normalize_marking_dates_seen,
    strip_marking_date_keys,
)
from common.submission_apply.cover import (
    _apply_cover_edit,
    apply_cover_submission_to_catalog,
)
from common.submission_apply.geography import (
    _county_note_differs,
    _current_county_name,
    _find_post_office,
    _link_county,
    _next_post_office_code,
    _normalize_town_name,
    _resolve_post_office,
    _validate_county,
    describe_county_intent,
)
from common.submission_apply.marking import (
    _apply_marking_edit,
    apply_submission_to_catalog,
)
from common.submission_apply.parsers import (
    SubmissionApplyError,
    _BOOL_FALSE,
    _BOOL_TRUE,
    _CITATION_ID_KEYS,
    _COVER_DATE_KEYS,
    _COVER_TYPES,
    _LETTERING_KEYS,
    _MARKING_TYPES,
    _coerce_optional_bool,
    _coerce_required_bool,
    _desc_from_payload,
    _normalized_desc,
    _parse_decimal,
    _parse_int,
    _payload_affirms_no_images,
    _payload_mentions,
    _payload_mentions_fk,
    _read_nested_id,
    _required_str,
    _resolve_fk,
    _resolve_lettering,
    _strip_vphc_notation,
)

__all__ = [
    "MARKING_DATE_SUBMIT_KEYS",
    "SubmissionApplyError",
    "apply_cover_submission_to_catalog",
    "apply_submission_to_catalog",
    "describe_county_intent",
    "normalize_marking_dates_seen",
    "strip_marking_date_keys",
]
