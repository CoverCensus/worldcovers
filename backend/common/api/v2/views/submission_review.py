"""Submission review queue, approval/rejection helpers, and ViewSet for API v2."""

from __future__ import annotations

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, F, Q, TextField, Value
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import NullIf
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.audit import (
    build_cover_snapshot,
    build_marking_snapshot,
    create_cover_version,
    create_marking_version,
    log_submission_transaction,
)
from common.catalog_codes import (
    CatalogCodeError,
    final_code_for_submission,
    suggest_for_submission,
)
from common.filters import AliasedOrderingFilter, SubmissionListFilter
from common.models import (
    Cover,
    CoverMarking,
    Marking,
    PostOfficeRegion,
    Region,
    Submission,
    SubmissionLink,
    SubmissionRecycleBin,
    SubmissionTransaction,
)
from common.submission_apply import SubmissionApplyError
from common.submission_consolidation import (
    SubmissionTarget,
    consolidate_superseded_submissions,
)
from common.submission_payload import is_truthy, parse_int, parse_positive_int

from ..permissions import (
    CanReviewSubmission,
    IsOwnDeletableSubmission,
    user_assigned_collection_ids,
    user_can_review_submissions,
)
from ..serializers import (
    SubmissionApproveRejectSerializer,
    SubmissionDetailSerializer,
    SubmissionListSerializer,
    _submission_submitted_data_is_cover,
    _submission_target_marking_id,
)
from .submission_submit import _create_pending_cover_child, handle_submission_post


def _user_may_review_submission(user, submission) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if not user_can_review_submissions(user):
        return False
    return submission.collection_id in user_assigned_collection_ids(user)


class _SubmissionNotApplied(Exception):
    """apply_to_catalog returned nothing for a marking submission."""


class _SubmissionNotFound(Exception):
    """Submission vanished before row lock."""


class _SubmissionNotPending(Exception):
    """Submission left pending state before row lock."""


def _published_marking_for_submission(sub: Submission | None) -> Marking | None:
    if sub is None or sub.status != Submission.STATUS_APPROVED:
        return None
    if sub.marking_id is not None:
        return Marking.all_objects.filter(pk=sub.marking_id).first()
    sd = sub.submitted_data if isinstance(sub.submitted_data, dict) else {}
    mid = parse_positive_int(sd.get("edit_marking_id") or sd.get("marking_id"))
    if mid is not None:
        return Marking.all_objects.filter(pk=mid).first()
    return None


def _published_cover_for_submission(sub: Submission | None) -> Cover | None:
    if sub is None or sub.status != Submission.STATUS_APPROVED:
        return None
    if sub.cover_id is not None:
        return Cover.all_objects.filter(pk=sub.cover_id).first()
    sd = sub.submitted_data if isinstance(sub.submitted_data, dict) else {}
    cid = parse_positive_int(sd.get("cover_id") or sd.get("edit_cover_id"))
    if cid is not None:
        return Cover.all_objects.filter(pk=cid).first()
    return None


def _upsert_cover_marking_from_link(
    *,
    link: SubmissionLink,
    cover: Cover,
    marking: Marking,
    contributor,
    actor,
    review_notes: str,
) -> CoverMarking:
    now = timezone.now()
    cm, created = CoverMarking.objects.get_or_create(
        cover=cover,
        marking=marking,
        defaults=dict(
            is_backstamp=bool(link.is_backstamp),
            placement=link.placement or None,
            review_status=CoverMarking.REVIEW_APPROVED,
            reviewer=actor,
            review_notes=review_notes,
            reviewed_at=now,
            created_by=contributor,
            modified_by=actor,
        ),
    )
    if not created:
        cm.is_backstamp = bool(link.is_backstamp)
        if link.placement is not None:
            cm.placement = link.placement or None
        cm.review_status = CoverMarking.REVIEW_APPROVED
        cm.reviewer = actor
        cm.review_notes = review_notes
        cm.reviewed_at = now
        cm.modified_by = actor
        cm.save(
            update_fields=[
                "is_backstamp",
                "placement",
                "review_status",
                "reviewer",
                "review_notes",
                "reviewed_at",
                "modified_by",
                "modified_date",
            ]
        )
    if link.cover_marking_id != cm.pk:
        link.cover_marking = cm
        link.modified_by = actor
        link.save(update_fields=["cover_marking", "modified_by", "modified_date"])
    return cm


def _materialize_ready_submission_links(
    *,
    contrib: Submission,
    actor,
    review_notes: str,
    cover: Cover | None = None,
    marking: Marking | None = None,
) -> list[CoverMarking]:
    """Create CoverMarking rows for SubmissionLinks whose other side is published."""
    materialized: list[CoverMarking] = []
    if cover is not None:
        links = list(
            contrib.cover_links.select_related("marking", "marking_submission").order_by("id")
        )
        for link in links:
            target_marking = (
                link.marking
                if link.marking_id is not None
                else _published_marking_for_submission(link.marking_submission)
            )
            if target_marking is None:
                continue
            cm = _upsert_cover_marking_from_link(
                link=link,
                cover=cover,
                marking=target_marking,
                contributor=contrib.contributor,
                actor=actor,
                review_notes=review_notes,
            )
            materialized.append(cm)
        return materialized

    if marking is not None:
        links = list(
            contrib.marking_links.select_related("cover", "cover_submission").order_by("id")
        )
        for link in links:
            target_cover = (
                link.cover
                if link.cover_id is not None
                else _published_cover_for_submission(link.cover_submission)
            )
            if target_cover is None:
                continue
            before_cover = build_cover_snapshot(target_cover)
            cm = _upsert_cover_marking_from_link(
                link=link,
                cover=target_cover,
                marking=marking,
                contributor=contrib.contributor,
                actor=actor,
                review_notes=review_notes,
            )
            after_cover = build_cover_snapshot(target_cover)
            cover_txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_RECORD_UPDATE,
                actor=actor,
                submission=contrib,
                marking=marking,
                cover=target_cover,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before_cover,
                after_payload=after_cover,
                extra_payload={
                    "submission_link_id": link.pk,
                    "cover_marking_id": cm.pk,
                    "auto_linked_on_marking_approval": True,
                },
            )
            create_cover_version(target_cover, cover_txn, actor)
            materialized.append(cm)
    return materialized


def _approve_submission(
    contrib,
    *,
    actor,
    review_notes,
    requested_catalog_code=None,
    marking_code=None,
    marking_is_backstamp=False,
    office_code=None,
):
    """Approve one submission. Returns the response body dict."""
    with transaction.atomic():
        try:
            contrib = Submission.objects.select_for_update().get(pk=contrib.pk)
        except Submission.DoesNotExist as exc:
            raise _SubmissionNotFound("Submission not found.") from exc
        if contrib.status != Submission.STATUS_PENDING:
            raise _SubmissionNotPending(
                f"Submission is not pending (status: {contrib.status})."
            )
        sd = contrib.submitted_data or {}
        edit_marking_id = parse_int(sd.get("edit_marking_id"))
        edit_cover_id = parse_int(sd.get("edit_cover_id"))
        before_marking_snapshot = {}
        before_cover_snapshot = {}
        if edit_cover_id:
            try:
                before_cover_snapshot = build_cover_snapshot(
                    Cover.all_objects.get(pk=edit_cover_id)
                )
            except Cover.DoesNotExist:
                pass
        elif edit_marking_id:
            try:
                before_marking_snapshot = build_marking_snapshot(
                    Marking.all_objects.get(pk=edit_marking_id)
                )
            except Marking.DoesNotExist:
                pass

        final_code_for_submission(
            contrib,
            requested_code=requested_catalog_code,
        )
        source_item = getattr(contrib, "catalog_source", None)
        if source_item and source_item.decision.get("foreign_review"):
            from common.fphc_foreign_review import approve_foreign_cover

            result = approve_foreign_cover(
                source_item, contrib, actor, marking_code, marking_is_backstamp
            )
        elif source_item and source_item.decision.get("office_review"):
            from common.fphc_office_review import approve_office_review

            result = approve_office_review(source_item, contrib, actor, office_code)
        else:
            result = contrib.apply_to_catalog()

        if isinstance(result, dict) and result.get("kind") == "cover":
            cover = result["cover"]
            cover_marking = result.get("cover_marking")
            parent_marking = result.get("parent_marking")

            if cover_marking is not None:
                cover_marking.reviewer = actor
                cover_marking.review_notes = review_notes
                cover_marking.modified_by = actor
                cover_marking.reviewed_at = timezone.now()
                cover_marking.save(
                    update_fields=["reviewer", "review_notes", "modified_by", "reviewed_at"]
                )

            materialized_cms = _materialize_ready_submission_links(
                contrib=contrib,
                actor=actor,
                review_notes=review_notes,
                cover=cover,
            )
            all_cms: list[CoverMarking] = []
            seen_cm_ids: set[int] = set()
            for cm in ([cover_marking] if cover_marking is not None else []) + materialized_cms:
                if cm.pk not in seen_cm_ids:
                    seen_cm_ids.add(cm.pk)
                    all_cms.append(cm)
            primary_cm = cover_marking or (all_cms[0] if all_cms else None)
            primary_marking = parent_marking or (
                primary_cm.marking if primary_cm is not None else None
            )

            contrib.status = Submission.STATUS_APPROVED
            contrib.cover = cover
            contrib.reviewer = actor
            contrib.review_notes = review_notes
            contrib.modified_by = actor
            consolidate_superseded_submissions(
                current=contrib,
                target=SubmissionTarget("cover", cover.pk),
                actor=actor,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            )
            update_fields = [
                "status",
                "cover",
                "reviewer",
                "review_notes",
                "submitted_data",
                "modified_date",
                "modified_by",
            ]
            if (
                parent_marking is not None
                and not Submission.objects.filter(marking=parent_marking).exclude(pk=contrib.pk).exists()
            ):
                contrib.marking = parent_marking
                update_fields.append("marking")
            sd = dict(contrib.submitted_data or {})
            sd["cover_id"] = cover.pk
            if primary_cm is not None:
                sd["cover_marking_id"] = primary_cm.pk
                sd["materialized_cover_marking_id"] = primary_cm.pk
            if all_cms:
                sd["materialized_cover_marking_ids"] = [cm.pk for cm in all_cms]
            contrib.submitted_data = sd
            contrib.save(update_fields=update_fields)
            after_snapshot = build_cover_snapshot(cover)
            extra_payload = {"review_notes": review_notes}
            if primary_cm is not None:
                extra_payload["cover_marking_id"] = primary_cm.pk
            if all_cms:
                extra_payload["cover_marking_ids"] = [cm.pk for cm in all_cms]
            txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_APPROVE,
                actor=actor,
                submission=contrib,
                marking=primary_marking,
                cover=cover,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before_cover_snapshot,
                after_payload=after_snapshot,
                extra_payload=extra_payload,
            )
            create_cover_version(cover, txn, actor)
            body = {"detail": "Submission approved.", "coverId": cover.pk}
            if all_cms:
                body["materializedCoverMarkingIds"] = [cm.pk for cm in all_cms]
            return body

        marking = result
        if not marking:
            raise _SubmissionNotApplied(
                "Could not apply submission. Check submitted_data."
            )
        contrib.status = Submission.STATUS_APPROVED
        contrib.reviewer = actor
        contrib.review_notes = review_notes
        contrib.modified_by = actor
        consolidate_superseded_submissions(
            current=contrib,
            target=SubmissionTarget("marking", marking.pk),
            actor=actor,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
        )
        update_fields = ["status", "reviewer", "review_notes", "modified_date", "modified_by"]
        if not Submission.objects.filter(marking=marking).exclude(pk=contrib.pk).exists():
            contrib.marking = marking
            update_fields.append("marking")
        pending_cover_child = _create_pending_cover_child(contrib, marking, actor)
        if pending_cover_child is not None:
            sd = dict(contrib.submitted_data or {})
            sd["pending_cover_submission_id"] = pending_cover_child.pk
            contrib.submitted_data = sd
            update_fields.append("submitted_data")
        contrib.save(update_fields=update_fields)
        materialized_cms = _materialize_ready_submission_links(
            contrib=contrib,
            actor=actor,
            review_notes=review_notes,
            marking=marking,
        )
        if materialized_cms:
            marking.refresh_from_db()
        after_snapshot = build_marking_snapshot(marking)
        extra_payload = {"review_notes": review_notes}
        if materialized_cms:
            extra_payload["materialized_cover_marking_ids"] = [cm.pk for cm in materialized_cms]
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_APPROVE,
            actor=actor,
            submission=contrib,
            marking=marking,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before_marking_snapshot,
            after_payload=after_snapshot,
            extra_payload=extra_payload,
        )
        create_marking_version(marking, txn, actor)
        body = {"detail": "Submission approved.", "markingId": marking.pk}
        if pending_cover_child is not None:
            body["pendingCoverSubmissionId"] = pending_cover_child.pk
        if materialized_cms:
            body["materializedCoverMarkingIds"] = [cm.pk for cm in materialized_cms]
        return body


def _reject_submission(contrib, *, actor, review_notes):
    """Reject one submission."""
    with transaction.atomic():
        try:
            contrib = Submission.objects.select_for_update().get(pk=contrib.pk)
        except Submission.DoesNotExist as exc:
            raise _SubmissionNotFound("Submission not found.") from exc
        if contrib.status != Submission.STATUS_PENDING:
            raise _SubmissionNotPending(
                f"Submission is not pending (status: {contrib.status})."
            )
        before_submission = dict(contrib.submitted_data or {})
        contrib.status = Submission.STATUS_REJECTED
        contrib.reviewer = actor
        contrib.review_notes = review_notes
        contrib.modified_by = actor
        contrib.save(
            update_fields=["status", "reviewer", "review_notes", "modified_date", "modified_by"]
        )
        log_submission_transaction(
            action=SubmissionTransaction.ACTION_REJECT,
            actor=actor,
            submission=contrib,
            marking=contrib.marking,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before_submission,
            after_payload=before_submission,
            extra_payload={"review_notes": review_notes},
        )
        unlinked_cover_ids: list[int] = []
        if not _submission_submitted_data_is_cover(before_submission):
            active_statuses = (
                Submission.STATUS_DRAFT,
                Submission.STATUS_PENDING,
                Submission.STATUS_NEEDS_REVISION,
            )
            seen_cover_ids: set[int] = set()
            for link in contrib.marking_links.select_related("cover", "cover_submission").all():
                target_cover = (
                    link.cover
                    if link.cover_id is not None
                    else _published_cover_for_submission(link.cover_submission)
                )
                if target_cover is None or target_cover.pk in seen_cover_ids:
                    continue
                seen_cover_ids.add(target_cover.pk)
                if CoverMarking.objects.filter(cover_id=target_cover.pk).exists():
                    continue
                other_pending_exists = (
                    SubmissionLink.objects.filter(
                        Q(cover_id=target_cover.pk)
                        | Q(cover_submission__cover_id=target_cover.pk),
                        marking_submission__status__in=active_statuses,
                    )
                    .exclude(pk=link.pk)
                    .exists()
                )
                if not other_pending_exists:
                    unlinked_cover_ids.append(target_cover.pk)
    body = {"detail": "Submission rejected."}
    if unlinked_cover_ids:
        labels = ", ".join(f"#{cid}" for cid in sorted(unlinked_cover_ids))
        body["unlinkedCoverIds"] = sorted(unlinked_cover_ids)
        body["warning"] = (
            f"Approved Cover {labels} now has no linked Markings and no pending sibling Markings."
        )
    return body


def _get_editor_submission_queryset(user):
    """Editors see submissions for Collections they are assigned to."""
    assigned_ids = user_assigned_collection_ids(user)
    base = Submission.objects.select_related(
        "contributor", "reviewer", "marking", "collection", "collection__region"
    )
    if not assigned_ids:
        return base.none()
    return base.filter(collection_id__in=assigned_ids).distinct()


def _annotate_submission_sort_keys(queryset):
    """Lift JSON sort columns out of submitted_data (issue #109)."""

    def key(name):
        return NullIf(
            KeyTextTransform(name, "submitted_data"),
            Value("null"),
            output_field=TextField(),
        )

    return queryset.annotate(
        sd_town=key("town"),
        sd_state=key("state"),
        sd_shape=key("shape"),
        sd_color=key("color"),
    )


def _submission_parent_locations(instances):
    """{marking_id: (town, state)} for the cover drafts on one page (#135/#137)."""
    marking_ids = set()
    for obj in instances or ():
        if not _submission_submitted_data_is_cover(obj.submitted_data or {}):
            continue
        marking_id = _submission_target_marking_id(obj)
        if marking_id is not None:
            marking_ids.add(marking_id)
    if not marking_ids:
        return {}

    markings = Marking.objects.filter(id__in=marking_ids).select_related("post_office")
    post_office_by_marking = {m.id: m.post_office for m in markings}

    states_by_post_office = {}
    post_office_ids = {po.id for po in post_office_by_marking.values() if po is not None}
    if post_office_ids:
        links = PostOfficeRegion.primary_links().filter(post_office_id__in=post_office_ids)
        for link in links:
            states_by_post_office.setdefault(
                link.post_office_id, link.region.abbrev or link.region.name or ""
            )
        missing_ids = post_office_ids - set(states_by_post_office)
        if missing_ids and Region.has_subregion_county():
            for link in PostOfficeRegion.county_links().filter(post_office_id__in=missing_ids):
                parent = link.region.parent_region
                if parent is not None:
                    states_by_post_office.setdefault(
                        link.post_office_id, parent.abbrev or parent.name or ""
                    )

    locations = {}
    for marking_id, post_office in post_office_by_marking.items():
        if post_office is None:
            continue
        locations[marking_id] = (
            post_office.name or "",
            states_by_post_office.get(post_office.id, ""),
        )
    return locations


def _cover_submission_link_locations(instances):
    """{cover_submission_id: (town, state)} from SubmissionLink rows on one page."""
    cover_subs = [
        obj
        for obj in (instances or ())
        if _submission_submitted_data_is_cover(obj.submitted_data or {})
        and _submission_target_marking_id(obj) is None
    ]
    if not cover_subs:
        return {}
    cover_sub_ids = [s.pk for s in cover_subs]
    links = list(
        SubmissionLink.objects.filter(cover_submission_id__in=cover_sub_ids)
        .select_related("marking__post_office", "marking_submission")
        .prefetch_related("marking__post_office__post_office_regions__region")
        .order_by("id")
    )
    by_csub: dict[int, list[SubmissionLink]] = {}
    for link in links:
        by_csub.setdefault(link.cover_submission_id, []).append(link)
    locations: dict[int, tuple[str, str]] = {}
    for csub in cover_subs:
        csub_links = by_csub.get(csub.pk, [])
        # Prefer TOWNMARK links over RATEMARK/AUXMARK links.
        def _rank(lnk):
            if lnk.marking_id is not None and lnk.marking is not None:
                return 0 if lnk.marking.type == "TOWNMARK" else 1
            if lnk.marking_submission_id is not None and lnk.marking_submission is not None:
                mtype = str((lnk.marking_submission.submitted_data or {}).get("type") or "").upper()
                return 0 if mtype == "TOWNMARK" else 1
            return 2

        for lnk in sorted(csub_links, key=_rank):
            if lnk.marking_id is not None and lnk.marking is not None:
                po = lnk.marking.post_office
                if po is not None:
                    region = po.region
                    locations[csub.pk] = (
                        po.name or "",
                        (region.abbrev or region.name or "") if region is not None else "",
                    )
                    break
            elif lnk.marking_submission_id is not None and lnk.marking_submission is not None:
                msd = lnk.marking_submission.submitted_data or {}
                town = str(msd.get("town") or "").strip()
                state = str(msd.get("state") or "").strip()
                if town or state:
                    locations[csub.pk] = (town, state)
                    break
    return locations


def _batch_item_counts(instances) -> dict[int, int]:
    batch_ids = {obj.batch_id for obj in (instances or ()) if getattr(obj, "batch_id", None) is not None}
    if not batch_ids:
        return {}
    return dict(
        Submission.objects.filter(batch_id__in=batch_ids)
        .values("batch_id")
        .annotate(n=Count("id"))
        .values_list("batch_id", "n")
    )


class SubmissionViewSet(
    mixins.CreateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.ReadOnlyModelViewSet,
):
    """
    GET list / detail at /submissions/ and /submissions/<pk>/.
    POST /submissions/ delegates to handle_submission_post.
    DELETE /submissions/<pk>/ withdraws an unapproved submission owned by the requester.
    """

    permission_classes = [IsAuthenticated, CanReviewSubmission]
    serializer_class = SubmissionDetailSerializer
    filter_backends = [DjangoFilterBackend, AliasedOrderingFilter]
    filterset_class = SubmissionListFilter
    ordering_aliases = {
        "created_at": "created_date",
        "updated_at": "modified_date",
        "submitted": "created_date",
        "town": "sd_town",
        "state": "sd_state",
        "shape": "sd_shape",
        "color": "sd_color",
        "contributor_username": "contributor__username",
    }
    ordering_fields = [
        "status",
        "created_date",
        "modified_date",
        "sd_town",
        "sd_state",
        "sd_shape",
        "sd_color",
        "contributor__username",
        "id",
    ]
    ordering = ["-created_date", "id"]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    BULK_ACTION_MAX = 50
    ARCHIVABLE_STATUSES = frozenset({
        Submission.STATUS_APPROVED,
        Submission.STATUS_REJECTED,
        Submission.STATUS_NEEDS_REVISION,
    })

    def get_permissions(self):
        if self.action == "create":
            return [IsAuthenticated()]
        if self.action == "destroy":
            return [IsAuthenticated(), IsOwnDeletableSubmission()]
        return super().get_permissions()

    def perform_destroy(self, instance):
        with transaction.atomic():
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_DRAFT_DELETED,
                actor=self.request.user,
                submission=None,
                marking=None,
                source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                before_payload={
                    "submission_id": instance.pk,
                    "status": instance.status,
                    "collection_id": instance.collection_id,
                    "submitted_data": instance.submitted_data,
                },
                after_payload={},
                extra_payload={"deleted_submission_id": instance.pk},
            )
            instance.delete()

    @extend_schema(
        request=inline_serializer(
            name="SubmissionSubmitRequest",
            fields={
                "state": serializers.CharField(
                    help_text="State name or abbreviation; routes to a Collection"
                ),
                "type": serializers.ChoiceField(
                    choices=["TOWNMARK", "RATEMARK", "AUXMARK"],
                    required=False,
                ),
                "desc": serializers.CharField(required=False, allow_blank=True),
            },
        ),
        responses={
            201: inline_serializer(
                name="SubmissionSubmitResponse",
                fields={
                    "submission_id": serializers.IntegerField(),
                    "status": serializers.CharField(),
                },
            ),
            400: OpenApiResponse(description="Validation error"),
        },
    )
    def create(self, request, *args, **kwargs):
        return handle_submission_post(request)

    def get_queryset(self):
        user = self.request.user
        base_qs = Submission.objects.select_related(
            "contributor",
            "reviewer",
            "marking",
            "cover",
            "batch",
            "recycle_bin_entry",
            "recycle_bin_entry__archived_by",
        )
        if self.action not in ("list", "ids"):
            if user.is_superuser:
                return base_qs
            mine = Q(contributor=user)
            if user_can_review_submissions(user):
                assigned_ids = user_assigned_collection_ids(user)
                if assigned_ids:
                    return base_qs.filter(mine | Q(collection_id__in=assigned_ids)).distinct()
            return base_qs.filter(mine).distinct()
        mode = (self.request.query_params.get("mode") or "").strip().lower()
        if mode in ("editor", "archived"):
            if user.is_superuser:
                qs = base_qs
            elif user_can_review_submissions(user):
                qs = _get_editor_submission_queryset(user)
            else:
                return base_qs.none()
            qs = qs.filter(recycle_bin_entry__isnull=(mode == "editor"))
            qs = qs.select_related("recycle_bin_entry", "recycle_bin_entry__archived_by")
            qs = qs.exclude(status=Submission.STATUS_DRAFT)
            state = (self.request.query_params.get("state") or "").strip()
            if state:
                qs = qs.filter(
                    Q(collection__region__name__iexact=state)
                    | Q(collection__region__abbrev__iexact=state)
                    | Q(submitted_data__state__iexact=state)
                )
            return _annotate_submission_sort_keys(qs)
        return _annotate_submission_sort_keys(base_qs.filter(contributor=user).distinct())

    def get_serializer_class(self):
        if self.action == "list":
            return SubmissionListSerializer
        return SubmissionDetailSerializer

    def get_serializer(self, *args, **kwargs):
        if self.action == "list" and args:
            context = kwargs.get("context") or self.get_serializer_context()
            context["parent_marking_locations"] = _submission_parent_locations(args[0])
            context["cover_submission_locations"] = _cover_submission_link_locations(args[0])
            context["batch_item_counts"] = _batch_item_counts(args[0])
            kwargs["context"] = context
        return super().get_serializer(*args, **kwargs)

    @action(detail=True, methods=["post"], url_path="approve")
    def approve(self, request, pk=None):
        contrib = self.get_object()
        if not _user_may_review_submission(request.user, contrib):
            return Response(
                {"detail": "You do not have permission to review this submission."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if contrib.status != Submission.STATUS_PENDING:
            return Response(
                {"detail": f"Submission is not pending (status: {contrib.status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")
        requested_catalog_code = serializer.validated_data.get("catalog_code", None)
        attempts = 1 if requested_catalog_code else 3
        approved_response = None
        try:
            for attempt in range(attempts):
                try:
                    approved_response = _approve_submission(
                        contrib,
                        actor=request.user,
                        review_notes=review_notes,
                        requested_catalog_code=requested_catalog_code,
                        office_code=serializer.validated_data.get("office_code"),
                        marking_code=serializer.validated_data.get("marking_code"),
                        marking_is_backstamp=serializer.validated_data["marking_is_backstamp"],
                    )
                    break
                except IntegrityError:
                    if attempt == attempts - 1:
                        return Response(
                            {"detail": "Could not approve submission due to a concurrent update; please retry."},
                            status=status.HTTP_409_CONFLICT,
                        )
                    contrib.refresh_from_db()
                    payload = dict(contrib.submitted_data or {})
                    for key in ("catalog_code", "catalogCode", "code"):
                        payload.pop(key, None)
                    Submission.objects.filter(pk=contrib.pk).update(submitted_data=payload)
        except _SubmissionNotFound as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except (
            CatalogCodeError,
            SubmissionApplyError,
            _SubmissionNotPending,
            DjangoValidationError,
        ) as exc:
            detail = (
                "; ".join(exc.messages)
                if isinstance(exc, DjangoValidationError) and hasattr(exc, "messages")
                else str(exc)
            )
            return Response(
                {"detail": detail},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except _SubmissionNotApplied as exc:
            return Response(
                {"detail": str(exc)},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(approved_response, status=status.HTTP_200_OK)

    def _bulk_review(self, request, *, apply_row, verb, order_markings_first=False):
        """Shared body for bulk-approve and bulk-reject.

        SECURITY: detail=False write action; enforce per-row
        _user_may_review_submission explicitly because DRF never runs
        get_object() / has_object_permission() here.
        """
        raw_ids = request.data.get("ids") if isinstance(request.data, dict) else None
        if not isinstance(raw_ids, (list, tuple)) or not raw_ids:
            return Response(
                {"detail": "ids must be a non-empty list of submission ids."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(raw_ids) > self.BULK_ACTION_MAX:
            return Response(
                {
                    "detail": (
                        f"Too many ids: {len(raw_ids)} sent, "
                        f"limit is {self.BULK_ACTION_MAX} per request."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        ids = []
        for raw in raw_ids:
            parsed = parse_int(raw)
            if parsed is None:
                return Response(
                    {"detail": f"ids must all be integers; got {raw!r}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            ids.append(parsed)

        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")

        found = {c.pk: c for c in Submission.objects.filter(pk__in=ids)}
        ordered_ids = ids
        if order_markings_first:
            ordered_ids = sorted(
                ids,
                key=lambda pk: (
                    1
                    if pk in found
                    and _submission_submitted_data_is_cover(found[pk].submitted_data or {})
                    else 0
                ),
            )
        succeeded, failed = [], []
        for pk in ordered_ids:
            contrib = found.get(pk)
            if contrib is None:
                failed.append({"id": pk, "reason": "Submission not found."})
                continue
            if not _user_may_review_submission(request.user, contrib):
                failed.append({
                    "id": pk,
                    "reason": "You do not have permission to review this submission.",
                })
                continue
            contrib.refresh_from_db()
            if contrib.status != Submission.STATUS_PENDING:
                failed.append({
                    "id": pk,
                    "reason": f"Submission is not pending (status: {contrib.status}).",
                })
                continue
            try:
                apply_row(contrib, request.user, review_notes)
            except (
                CatalogCodeError,
                SubmissionApplyError,
                _SubmissionNotApplied,
                _SubmissionNotFound,
                _SubmissionNotPending,
                DjangoValidationError,
                IntegrityError,
            ) as exc:
                reason = (
                    "; ".join(exc.messages)
                    if isinstance(exc, DjangoValidationError) and hasattr(exc, "messages")
                    else str(exc)
                )
                failed.append({"id": pk, "reason": reason})
                continue
            succeeded.append(pk)

        return Response(
            {
                verb: succeeded,
                "failed": failed,
                "requested": len(ids),
                "succeeded": len(succeeded),
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="bulk-approve")
    def bulk_approve(self, request):
        def apply_row(contrib, actor, review_notes):
            attempts = 3
            for attempt in range(attempts):
                try:
                    return _approve_submission(
                        contrib, actor=actor, review_notes=review_notes
                    )
                except IntegrityError:
                    if attempt == attempts - 1:
                        raise
                    contrib.refresh_from_db()
                    payload = dict(contrib.submitted_data or {})
                    for key in ("catalog_code", "catalogCode", "code"):
                        payload.pop(key, None)
                    contrib.submitted_data = payload

        return self._bulk_review(
            request,
            apply_row=apply_row,
            verb="approved",
            order_markings_first=True,
        )

    @action(detail=False, methods=["post"], url_path="bulk-reject")
    def bulk_reject(self, request):
        def apply_row(contrib, actor, review_notes):
            return _reject_submission(
                contrib, actor=actor, review_notes=review_notes
            )

        return self._bulk_review(request, apply_row=apply_row, verb="rejected")

    @action(detail=False, methods=["get"], url_path="ids")
    def ids(self, request):
        """Every id matching the current queue filters (#101 AC-2)."""
        queryset = self.filter_queryset(self.get_queryset())
        ids = list(queryset.values_list("pk", flat=True))
        return Response({"ids": ids, "count": len(ids)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="catalog-code-suggestion")
    def catalog_code_suggestion(self, request, pk=None):
        contrib = self.get_object()
        if not _user_may_review_submission(request.user, contrib):
            return Response(
                {"detail": "You do not have permission to review this submission."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if contrib.status != Submission.STATUS_PENDING:
            return Response(
                {"detail": f"Submission is not pending (status: {contrib.status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        force = is_truthy(request.data.get("force"))
        try:
            suggestion = suggest_for_submission(contrib, force=force)
        except CatalogCodeError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {
                "catalog_code": suggestion.catalog_code,
                "prefix": suggestion.prefix,
                "reference_code": suggestion.reference_code,
                "region_abbrev": suggestion.region_abbrev,
                "subject_type": suggestion.subject_type,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="archive")
    def archive(self, request, pk=None):
        """Archive this submission off the editor review dashboard."""
        contrib = self.get_object()
        if not _user_may_review_submission(request.user, contrib):
            return Response(
                {"detail": "You do not have permission to archive this submission."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if contrib.status not in self.ARCHIVABLE_STATUSES:
            return Response(
                {
                    "detail": (
                        "Only a reviewed submission can be archived. "
                        f"Decide this one first (status: {contrib.status})."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        if SubmissionRecycleBin.objects.filter(submission=contrib).exists():
            return Response(
                {"detail": "Submission is already archived."},
                status=status.HTTP_409_CONFLICT,
            )
        reason = ""
        if isinstance(request.data, dict):
            reason = (request.data.get("reason") or "").strip()
        try:
            with transaction.atomic():
                SubmissionRecycleBin.objects.create(
                    submission=contrib, archived_by=request.user, reason=reason
                )
                log_submission_transaction(
                    action=SubmissionTransaction.ACTION_SUBMISSION_ARCHIVED,
                    actor=request.user,
                    submission=contrib,
                    marking=contrib.marking,
                    source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                    before_payload={"status": contrib.status},
                    after_payload={"status": contrib.status},
                    extra_payload={"reason": reason, "archived_submission_id": contrib.pk},
                )
        except IntegrityError:
            return Response(
                {"detail": "Submission is already archived."},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(
            {"detail": "Submission archived.", "submissionId": contrib.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore")
    def restore(self, request, pk=None):
        """Return an archived submission to the editor review dashboard."""
        contrib = self.get_object()
        if not _user_may_review_submission(request.user, contrib):
            return Response(
                {"detail": "You do not have permission to restore this submission."},
                status=status.HTTP_403_FORBIDDEN,
            )
        entry = SubmissionRecycleBin.objects.filter(submission=contrib).first()
        if not entry:
            return Response(
                {"detail": "Submission is not archived."},
                status=status.HTTP_404_NOT_FOUND,
            )
        with transaction.atomic():
            entry.delete()
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_SUBMISSION_RESTORED,
                actor=request.user,
                submission=contrib,
                marking=contrib.marking,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload={"status": contrib.status},
                after_payload={"status": contrib.status},
                extra_payload={"restored_submission_id": contrib.pk},
            )
        return Response(
            {"detail": "Submission restored.", "submissionId": contrib.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        contrib = self.get_object()
        if contrib.status != Submission.STATUS_PENDING:
            return Response(
                {"detail": f"Submission is not pending (status: {contrib.status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")
        try:
            body = _reject_submission(
                contrib, actor=request.user, review_notes=review_notes
            )
        except _SubmissionNotFound as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except _SubmissionNotPending as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(body, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="request-revision")
    def request_revision(self, request, pk=None):
        contrib = self.get_object()
        if contrib.status != Submission.STATUS_PENDING:
            return Response(
                {"detail": f"Submission is not pending (status: {contrib.status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = (serializer.validated_data.get("review_notes") or "").strip()
        if not review_notes:
            return Response(
                {"detail": "review_notes is required when requesting revision."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            before_submission = dict(contrib.submitted_data or {})
            contrib.status = Submission.STATUS_NEEDS_REVISION
            contrib.reviewer = request.user
            contrib.review_notes = review_notes
            contrib.modified_by = request.user
            contrib.save(
                update_fields=[
                    "status",
                    "reviewer",
                    "review_notes",
                    "modified_date",
                    "modified_by",
                ]
            )
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
                actor=request.user,
                submission=contrib,
                marking=contrib.marking,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before_submission,
                after_payload=before_submission,
                extra_payload={"review_notes": review_notes},
            )
        return Response(
            {"detail": "Submission returned for revision.", "status": contrib.status},
            status=status.HTTP_200_OK,
        )
