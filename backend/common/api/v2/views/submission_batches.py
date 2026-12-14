"""SubmissionBatch ViewSet for the reverse workflow (T153)."""

from __future__ import annotations

from django.db import transaction
from django.db.models import Prefetch, Q
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.audit import log_submission_transaction
from common.models import (
    Collection,
    Cover,
    Marking,
    Region,
    Submission,
    SubmissionBatch,
    SubmissionLink,
    SubmissionTransaction,
)
from common.submission_consolidation import consolidate_superseded_submissions
from common.submission_payload import (
    MARKING_TYPES,
    is_cover_payload,
    is_truthy,
    parse_positive_int,
)

from ..batch_helpers import cover_submission_candidate_regions
from ..permissions import user_assigned_collection_ids, user_can_review_submissions
from ..serializers import (
    SubmissionBatchDetailSerializer,
    SubmissionBatchListSerializer,
)
from .submission_submit import (
    _county_request_error,
    _validate_final_submission_image_choice,
    _validate_marking_date_boundary_payload,
)


def _batch_prefetch_queryset(qs):
    return qs.select_related("contributor").prefetch_related(
        Prefetch(
            "submissions",
            queryset=Submission.objects.select_related(
                "contributor", "reviewer", "marking", "cover", "collection"
            ).order_by("id"),
        ),
        Prefetch(
            "links",
            queryset=SubmissionLink.objects.select_related(
                "cover_submission",
                "cover",
                "marking_submission",
                "marking__post_office",
            )
            .prefetch_related("marking__post_office__post_office_regions__region")
            .order_by("id"),
        ),
    )


def _has_cover_date(sd: dict) -> bool:
    if is_truthy(sd.get("cover_date_unknown") or sd.get("coverDateUnknown")):
        return True
    if str(sd.get("cover_date") or sd.get("coverDate") or "").strip():
        return True
    return any(
        str(sd.get(key) or "").strip()
        for key in ("cover_date_year", "cover_date_month", "cover_date_day")
    )


def _has_required_bool_value(sd: dict, key: str) -> bool:
    raw = sd.get(key)
    if isinstance(raw, bool):
        return True
    if raw is None:
        return False
    return str(raw).strip().lower() in {"true", "false", "1", "0", "yes", "no", "on", "off"}


def _validate_batch_links_payload(batch: SubmissionBatch, raw_links) -> tuple[list[dict], list[str]]:
    """Validate incoming links list for PATCH /submission-batches/{id}/."""
    if not isinstance(raw_links, list):
        return [], ["links must be a list."]

    subs_by_id = {s.pk: s for s in batch.submissions.all()}
    validated: list[dict] = []
    errors: list[str] = []
    seen_pairs: set[tuple[int | None, int | None, int | None, int | None]] = set()

    for idx, entry in enumerate(raw_links):
        if not isinstance(entry, dict):
            errors.append(f"Link #{idx + 1} must be an object.")
            continue

        csub_id = parse_positive_int(entry.get("cover_submission_id"))
        cover_id = parse_positive_int(entry.get("cover_id"))
        msub_id = parse_positive_int(entry.get("marking_submission_id"))
        marking_id = parse_positive_int(entry.get("marking_id"))

        if (csub_id is None) == (cover_id is None):
            errors.append(
                f"Link #{idx + 1} must specify exactly one of cover_submission_id or cover_id."
            )
            continue
        if (msub_id is None) == (marking_id is None):
            errors.append(
                f"Link #{idx + 1} must specify exactly one of marking_submission_id or marking_id."
            )
            continue
        if csub_id is None and msub_id is None:
            errors.append(
                f"Link #{idx + 1} must include at least one Submission in this batch."
            )
            continue

        if csub_id is not None:
            csub = subs_by_id.get(csub_id)
            if csub is None:
                errors.append(
                    f"Link #{idx + 1}: cover_submission_id {csub_id} does not belong to this batch."
                )
                continue
            if not is_cover_payload(csub.submitted_data or {}):
                errors.append(
                    f"Link #{idx + 1}: submission {csub_id} is not a Cover submission."
                )
                continue
        elif not Cover.objects.filter(pk=cover_id).exists():
            errors.append(f"Link #{idx + 1}: Cover #{cover_id} does not exist.")
            continue

        if msub_id is not None:
            msub = subs_by_id.get(msub_id)
            if msub is None:
                errors.append(
                    f"Link #{idx + 1}: marking_submission_id {msub_id} does not belong to this batch."
                )
                continue
            if is_cover_payload(msub.submitted_data or {}):
                errors.append(
                    f"Link #{idx + 1}: submission {msub_id} is not a Marking submission."
                )
                continue
        elif not Marking.objects.filter(pk=marking_id).exists():
            errors.append(f"Link #{idx + 1}: Marking #{marking_id} does not exist.")
            continue

        pair = (csub_id, cover_id, msub_id, marking_id)
        if pair in seen_pairs:
            errors.append(f"Link #{idx + 1} duplicates an earlier link in this batch.")
            continue
        seen_pairs.add(pair)

        placement_raw = entry.get("placement")
        placement = str(placement_raw).strip() if placement_raw is not None else ""
        if len(placement) > 64:
            errors.append(f"Link #{idx + 1}: placement must be 64 characters or fewer.")
            continue

        validated.append(
            {
                "cover_submission_id": csub_id,
                "cover_id": cover_id,
                "marking_submission_id": msub_id,
                "marking_id": marking_id,
                "is_backstamp": is_truthy(entry.get("is_backstamp")),
                "placement": placement or None,
            }
        )

    return validated, errors


class SubmissionBatchViewSet(viewsets.ModelViewSet):
    """
    Reverse-workflow SubmissionBatch endpoints:
    - GET    /api/v2/submission-batches/
    - POST   /api/v2/submission-batches/
    - GET    /api/v2/submission-batches/{id}/
    - PATCH  /api/v2/submission-batches/{id}/
    - DELETE /api/v2/submission-batches/{id}/
    - POST   /api/v2/submission-batches/{id}/submit/
    """

    permission_classes = [IsAuthenticated]
    http_method_names = ["get", "post", "patch", "delete", "head", "options", "trace"]

    def get_serializer_class(self):
        if self.action == "list":
            return SubmissionBatchListSerializer
        return SubmissionBatchDetailSerializer

    def get_queryset(self):
        user = self.request.user
        base = _batch_prefetch_queryset(SubmissionBatch.objects.all())
        if self.action == "list":
            qs = base.filter(contributor=user)
            status_param = (self.request.query_params.get("status") or "").strip().lower()
            if status_param in (SubmissionBatch.STATUS_DRAFT, SubmissionBatch.STATUS_SUBMITTED):
                qs = qs.filter(status=status_param)
            return qs
        if self.action == "retrieve":
            if user.is_superuser:
                return base
            predicate = Q(contributor=user)
            if user_can_review_submissions(user):
                assigned_ids = user_assigned_collection_ids(user)
                if assigned_ids:
                    predicate |= Q(
                        status=SubmissionBatch.STATUS_SUBMITTED,
                        submissions__collection_id__in=assigned_ids,
                    )
            return base.filter(predicate).distinct()
        if user.is_superuser:
            return base
        return base.filter(contributor=user)

    def create(self, request, *args, **kwargs):
        notes = str((request.data or {}).get("notes") or "").strip()
        batch = SubmissionBatch.objects.create(
            contributor=request.user,
            status=SubmissionBatch.STATUS_DRAFT,
            notes=notes,
            created_by=request.user,
            modified_by=request.user,
        )
        batch = _batch_prefetch_queryset(SubmissionBatch.objects.filter(pk=batch.pk)).get()
        return Response(
            SubmissionBatchDetailSerializer(batch, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )

    def partial_update(self, request, *args, **kwargs):
        batch = self.get_object()
        if not (request.user.is_superuser or batch.contributor_id == request.user.pk):
            return Response(
                {"detail": "You can only edit your own submission batch."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if batch.status != SubmissionBatch.STATUS_DRAFT:
            return Response(
                {"detail": "Submitted batches cannot be modified."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = request.data if isinstance(request.data, dict) else dict(request.data)
        validated_links = None
        if "links" in data:
            validated_links, link_errors = _validate_batch_links_payload(batch, data["links"])
            if link_errors:
                return Response(
                    {"detail": link_errors[0], "errors": link_errors},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        with transaction.atomic():
            update_fields = ["modified_by", "modified_date"]
            batch.modified_by = request.user
            if "notes" in data:
                batch.notes = str(data.get("notes") or "").strip()
                update_fields.append("notes")
            batch.save(update_fields=update_fields)

            if validated_links is not None:
                batch.links.all().delete()
                for item in validated_links:
                    SubmissionLink.objects.create(
                        batch=batch,
                        cover_submission_id=item["cover_submission_id"],
                        cover_id=item["cover_id"],
                        marking_submission_id=item["marking_submission_id"],
                        marking_id=item["marking_id"],
                        is_backstamp=item["is_backstamp"],
                        placement=item["placement"],
                        created_by=request.user,
                        modified_by=request.user,
                    )

        batch = _batch_prefetch_queryset(SubmissionBatch.objects.filter(pk=batch.pk)).get()
        return Response(
            SubmissionBatchDetailSerializer(batch, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )

    def destroy(self, request, *args, **kwargs):
        batch = self.get_object()
        if not (request.user.is_superuser or batch.contributor_id == request.user.pk):
            return Response(
                {"detail": "You can only delete your own submission batch."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if batch.status != SubmissionBatch.STATUS_DRAFT:
            return Response(
                {"detail": "Submitted batches cannot be deleted."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            children = list(batch.submissions.select_for_update().all())
            for sub in children:
                log_submission_transaction(
                    action=SubmissionTransaction.ACTION_DRAFT_DELETED,
                    actor=request.user,
                    submission=None,
                    marking=None,
                    source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                    before_payload={
                        "submission_id": sub.pk,
                        "status": sub.status,
                        "collection_id": sub.collection_id,
                        "batch_id": batch.pk,
                        "submitted_data": sub.submitted_data,
                    },
                    after_payload={},
                    extra_payload={
                        "deleted_submission_id": sub.pk,
                        "deleted_batch_id": batch.pk,
                    },
                )
                sub.delete()
            batch.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="submit")
    def submit(self, request, pk=None):
        """Validate every Cover, Marking, and link in a draft batch and transition atomically."""
        batch = self.get_object()
        if not (request.user.is_superuser or batch.contributor_id == request.user.pk):
            return Response(
                {"detail": "You can only submit your own submission batch."},
                status=status.HTTP_403_FORBIDDEN,
            )

        with transaction.atomic():
            batch = SubmissionBatch.objects.select_for_update().get(pk=batch.pk)
            if batch.status != SubmissionBatch.STATUS_DRAFT:
                return Response(
                    {"detail": "This batch has already been submitted."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            children = list(batch.submissions.select_for_update().order_by("id"))
            if not children:
                return Response(
                    {"detail": "Add at least one Cover or Marking before submitting the batch."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            links = list(
                batch.links.select_related(
                    "cover_submission",
                    "cover",
                    "marking_submission",
                    "marking__post_office",
                )
                .prefetch_related("marking__post_office__post_office_regions__region")
                .order_by("id")
            )

            item_errors: dict[str, list[str]] = {}
            batch_errors: list[str] = []

            def _add_item_error(sub_id: int, message: str):
                item_errors.setdefault(str(sub_id), []).append(message)

            cover_subs: list[Submission] = []
            marking_subs: list[Submission] = []
            for sub in children:
                if sub.status != Submission.STATUS_DRAFT:
                    _add_item_error(sub.pk, "Submission is not in draft status.")
                    continue
                if is_cover_payload(sub.submitted_data or {}):
                    cover_subs.append(sub)
                else:
                    marking_subs.append(sub)

            links_by_cover_sub: dict[int, list[SubmissionLink]] = {s.pk: [] for s in cover_subs}
            child_ids = {s.pk for s in children}
            for link in links:
                if link.cover_submission_id is None and link.marking_submission_id is None:
                    batch_errors.append(
                        f"Link #{link.pk} must reference at least one Submission."
                    )
                if link.cover_submission_id is not None and link.cover_submission_id not in child_ids:
                    batch_errors.append(
                        f"Link #{link.pk} references a Cover submission outside this batch."
                    )
                if link.marking_submission_id is not None and link.marking_submission_id not in child_ids:
                    batch_errors.append(
                        f"Link #{link.pk} references a Marking submission outside this batch."
                    )
                if link.cover_id is not None and not Cover.objects.filter(pk=link.cover_id).exists():
                    batch_errors.append(f"Linked Cover #{link.cover_id} no longer exists.")
                if link.marking_id is not None and not Marking.objects.filter(pk=link.marking_id).exists():
                    batch_errors.append(f"Linked Marking #{link.marking_id} no longer exists.")
                if link.cover_submission_id in links_by_cover_sub:
                    links_by_cover_sub[link.cover_submission_id].append(link)

            resolved_collections: dict[int, Collection] = {}
            marking_sub_regions: dict[int, Region] = {}
            user_can_submit_marking_dates = user_can_review_submissions(request.user)

            # 1. Validate Marking Submissions first so their resolved Regions can route Covers.
            for msub in marking_subs:
                sd = msub.submitted_data if isinstance(msub.submitted_data, dict) else {}
                edit_marking_id = parse_positive_int(sd.get("edit_marking_id"))
                is_edit = edit_marking_id is not None
                if is_edit and not Marking.all_objects.filter(pk=edit_marking_id).exists():
                    _add_item_error(msub.pk, f"Marking #{edit_marking_id} does not exist.")

                mtype = str(sd.get("type") or "").strip().upper()
                if mtype not in MARKING_TYPES:
                    _add_item_error(msub.pk, "Marking type must be TOWNMARK, RATEMARK, or AUXMARK.")

                state_str = str(sd.get("state") or "").strip()
                if not state_str:
                    _add_item_error(msub.pk, "State or Region is required.")
                else:
                    region = Region.primary_for_state_term(state_str)
                    if region is None:
                        _add_item_error(msub.pk, f"No Region matches state={state_str!r}.")
                    else:
                        col = Collection.objects.filter(region=region, is_active=True).first()
                        if col is None:
                            _add_item_error(
                                msub.pk,
                                f"No active Collection covers region {region.name!r}.",
                            )
                        else:
                            resolved_collections[msub.pk] = col
                            marking_sub_regions[msub.pk] = region

                if not is_edit:
                    if not str(sd.get("town") or "").strip():
                        _add_item_error(msub.pk, "Town is required.")
                    if not str(sd.get("inscription_txt") or "").strip():
                        _add_item_error(msub.pk, "Inscription text is required.")
                    if not _has_required_bool_value(sd, "is_manuscript"):
                        _add_item_error(msub.pk, "Specify whether the marking is manuscript.")
                    elif not is_truthy(sd.get("is_manuscript")):
                        if not _has_required_bool_value(sd, "is_irreg"):
                            _add_item_error(
                                msub.pk,
                                "Specify whether the handstamped marking is irregular.",
                            )

                county_err = _county_request_error(sd)
                if county_err:
                    _add_item_error(msub.pk, county_err)

                if user_can_submit_marking_dates:
                    date_err = _validate_marking_date_boundary_payload(sd)
                    if date_err:
                        _add_item_error(msub.pk, date_err)

                img_err = _validate_final_submission_image_choice(sd, is_cover=False)
                if img_err:
                    _add_item_error(msub.pk, img_err)

            # 2. Validate Cover Submissions and resolve their routing Collection.
            cover_routed_state: dict[int, str] = {}
            for csub in cover_subs:
                sd = csub.submitted_data if isinstance(csub.submitted_data, dict) else {}
                edit_cover_id = parse_positive_int(sd.get("edit_cover_id"))
                is_edit = edit_cover_id is not None
                if is_edit and not Cover.all_objects.filter(pk=edit_cover_id).exists():
                    _add_item_error(csub.pk, f"Cover #{edit_cover_id} does not exist.")

                ctype = str(sd.get("type") or "").strip().upper()
                if ctype not in Cover.COVER_TYPE_CODES:
                    _add_item_error(csub.pk, "Choose a Cover type.")
                if not _has_cover_date(sd):
                    _add_item_error(csub.pk, "Add a Cover date or mark it unknown.")
                img_err = _validate_final_submission_image_choice(sd, is_cover=True)
                if img_err:
                    _add_item_error(csub.pk, img_err)

                csub_links = links_by_cover_sub.get(csub.pk, [])
                has_parent_marking = (
                    parse_positive_int(sd.get("parent_marking_id") or sd.get("marking_id"))
                    is not None
                )
                if not is_edit and not csub_links and not has_parent_marking:
                    _add_item_error(
                        csub.pk,
                        "Link this Cover to at least one existing or new Marking before submitting.",
                    )

                candidates = cover_submission_candidate_regions(
                    csub, csub_links, marking_sub_regions
                )
                explicit_state = str(sd.get("state") or "").strip()
                explicit_region = (
                    Region.primary_for_state_term(explicit_state) if explicit_state else None
                )

                chosen_region = None
                if explicit_region is not None:
                    if not candidates or any(r.pk == explicit_region.pk for r in candidates):
                        chosen_region = explicit_region
                if chosen_region is None and candidates:
                    chosen_region = candidates[0]
                if chosen_region is None and is_edit and edit_cover_id is not None:
                    # Fallback for editing an unlinked approved Cover: keep its prior Collection.
                    prior_sub = (
                        Submission.objects.filter(
                            cover_id=edit_cover_id,
                            status=Submission.STATUS_APPROVED,
                            collection__isnull=False,
                        )
                        .select_related("collection__region")
                        .order_by("id")
                        .first()
                    )
                    if prior_sub is not None and prior_sub.collection is not None:
                        chosen_region = prior_sub.collection.region

                if chosen_region is None:
                    _add_item_error(
                        csub.pk,
                        "Could not determine a Region to route this Cover submission.",
                    )
                else:
                    col = Collection.objects.filter(region=chosen_region, is_active=True).first()
                    if col is None:
                        _add_item_error(
                            csub.pk,
                            f"No active Collection covers region {chosen_region.name!r}.",
                        )
                    else:
                        resolved_collections[csub.pk] = col
                        cover_routed_state[csub.pk] = (
                            (chosen_region.abbrev or "").strip() or chosen_region.name
                        )

            if item_errors or batch_errors:
                return Response(
                    {
                        "detail": "Fix the highlighted items before submitting this batch.",
                        "item_errors": item_errors,
                        "batch_errors": batch_errors,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            batch.status = SubmissionBatch.STATUS_SUBMITTED
            batch.modified_by = request.user
            batch.save(update_fields=["status", "modified_by", "modified_date"])

            ordered_subs = [*marking_subs, *cover_subs]
            for sub in ordered_subs:
                sd = dict(sub.submitted_data or {})
                sd.pop("routing_deferred", None)
                if sub.pk in cover_routed_state:
                    sd["state"] = cover_routed_state[sub.pk]
                sub.submitted_data = sd
                sub.collection = resolved_collections[sub.pk]
                sub.status = Submission.STATUS_PENDING
                sub.reviewer = None
                sub.review_notes = ""
                sub.modified_by = request.user
                sub.save(
                    update_fields=[
                        "submitted_data",
                        "collection",
                        "status",
                        "reviewer",
                        "review_notes",
                        "modified_by",
                        "modified_date",
                    ]
                )
                consolidate_superseded_submissions(
                    current=sub,
                    actor=request.user,
                    source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                )
                log_submission_transaction(
                    action=SubmissionTransaction.ACTION_SUBMIT,
                    actor=request.user,
                    submission=sub,
                    marking=None,
                    source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                    before_payload={},
                    after_payload=sd,
                    extra_payload={"batch_id": batch.pk},
                )

        batch = _batch_prefetch_queryset(SubmissionBatch.objects.filter(pk=batch.pk)).get()
        return Response(
            {
                "batch_id": batch.pk,
                "status": batch.status,
                "submission_ids": [s.pk for s in ordered_subs],
                "marking_submission_ids": [s.pk for s in marking_subs],
                "cover_submission_ids": [s.pk for s in cover_subs],
                "batch": SubmissionBatchDetailSerializer(
                    batch, context={"request": request}
                ).data,
            },
            status=status.HTTP_200_OK,
        )
