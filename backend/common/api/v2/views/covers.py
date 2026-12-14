"""Citation, Cover, DateSeen, CoverValuation, and CoverMarking ViewSets for API v2."""

from __future__ import annotations

from django.db import IntegrityError, transaction
from django.db.models import Prefetch, Q
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.audit import (
    build_cover_snapshot,
    build_marking_snapshot,
    create_cover_version,
    create_marking_version,
    log_cover_removed,
    log_cover_restored,
    log_submission_transaction,
)
from common.filters import CoverFilter, CoverMarkingFilter
from common.models import (
    Citation,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverValuation,
    CoverVersion,
    DateSeen,
    Image,
    Marking,
    PostOfficeRegion,
    Submission,
    SubmissionTransaction,
)
from common.submission_payload import parse_positive_int
from common.version_restore import plan_cover_restore

from ..permissions import (
    IsEditorOrAdminWrite,
    IsResponsibleForCover,
    IsResponsibleForCoverMarking,
    IsResponsibleForDateSeenSubject,
    IsResponsibleForSubject,
    _get_user_assigned_regions,
    _user_is_responsible_for_cover,
    _user_is_responsible_for_marking,
    user_assigned_collection_ids,
    user_can_review_submissions,
    user_is_responsible_for_subject,
)
from ..serializers import (
    CitationSerializer,
    CoverMarkingSerializer,
    CoverSerializer,
    CoverValuationSerializer,
    DateSeenSerializer,
    SubmissionApproveRejectSerializer,
)
from .mixins import AuditedEntryMixin, TimestampedWriteMixin


class CitationViewSet(TimestampedWriteMixin, viewsets.ModelViewSet):
    queryset = Citation.objects.all().select_related("reference_work")
    serializer_class = CitationSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForSubject]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ["reference_work", "subject_type", "subject_id"]
    search_fields = ["catalog_number", "citation_detail", "reference_work__title"]
    ordering_fields = ["reference_work", "subject_type", "subject_id", "created_date"]
    ordering = ["reference_work", "subject_type", "subject_id"]

    def _assert_subject_responsible(self, subject_type, subject_id):
        if user_is_responsible_for_subject(self.request.user, subject_type, subject_id):
            return
        raise PermissionDenied(
            "You are not assigned to the region this record belongs to."
        )

    def perform_create(self, serializer):
        self._assert_subject_responsible(
            serializer.validated_data["subject_type"],
            serializer.validated_data["subject_id"],
        )
        super().perform_create(serializer)

    def perform_update(self, serializer):
        instance = serializer.instance
        new_type = serializer.validated_data.get("subject_type", instance.subject_type)
        new_id = serializer.validated_data.get("subject_id", instance.subject_id)
        if new_type != instance.subject_type or new_id != instance.subject_id:
            self._assert_subject_responsible(new_type, new_id)
        super().perform_update(serializer)


def _cover_prefetch_queryset(qs):
    return qs.select_related("color", "created_by").prefetch_related(
        "cover_markings__marking__post_office",
        Prefetch(
            "cover_markings__marking__post_office__post_office_regions",
            queryset=PostOfficeRegion.primary_links(),
            to_attr="_primary_region_links",
        ),
        Prefetch(
            "cover_markings__marking__post_office__post_office_regions",
            queryset=PostOfficeRegion.county_links(),
            to_attr="_county_region_links",
        ),
    )


def _assigned_region_ids_for_context(user):
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if user.is_superuser:
        return "ALL"
    if not user_can_review_submissions(user):
        return set()
    return set(_get_user_assigned_regions(user).values_list("pk", flat=True))


def _assigned_collection_ids_for_context(user):
    if not user or not getattr(user, "is_authenticated", False):
        return set()
    if user.is_superuser:
        return "ALL"
    if not user_can_review_submissions(user):
        return set()
    return set(user_assigned_collection_ids(user))


def _cover_is_responsible_with_assigned(cover, assigned_ids, assigned_collection_ids=None) -> bool:
    if assigned_ids == "ALL":
        return True
    if not assigned_ids:
        return False
    cms = list(cover.cover_markings.all())
    if cms:
        region_ids = set()
        for cm in cms:
            post_office = cm.marking.post_office if cm.marking_id and cm.marking else None
            region = post_office.region if post_office else None
            if region is None:
                return False
            region_ids.add(region.pk)
        return bool(region_ids) and region_ids.issubset(assigned_ids)
    if not assigned_collection_ids:
        return False
    sub_col_ids = getattr(cover, "_approved_submission_collection_ids", None)
    if sub_col_ids is None:
        sub_col_ids = set(
            Submission.objects.filter(
                cover_id=cover.pk,
                status=Submission.STATUS_APPROVED,
                collection__isnull=False,
            ).values_list("collection_id", flat=True)
        )
    return bool(sub_col_ids) and sub_col_ids.issubset(assigned_collection_ids)


def _preload_cover_fields(covers, user):
    cover_list = [c for c in covers if c is not None]
    assigned_regions = _assigned_region_ids_for_context(user)
    assigned_collections = _assigned_collection_ids_for_context(user)
    if not cover_list:
        return {
            "assigned_region_ids": assigned_regions,
            "assigned_collection_ids": assigned_collections,
        }
    by_id = {c.pk: c for c in cover_list}
    all_marking_ids = set()
    for c in by_id.values():
        c._cover_dates_seen = []
        c._cover_is_removed = False
        c._cover_thumbnail_image = None
        c._approved_submission_collection_ids = set()
        for cm in c.cover_markings.all():
            if cm.marking_id:
                all_marking_ids.add(cm.marking_id)
    for ds in DateSeen.objects.filter(
        subject_type=DateSeen.SUBJECT_COVER,
        subject_id__in=by_id,
    ).order_by("date", "date_year", "date_month", "date_day", "pk"):
        by_id[ds.subject_id]._cover_dates_seen.append(ds)
    for cover_id in CoverRecycleBin.objects.filter(cover_id__in=by_id).values_list(
        "cover_id", flat=True
    ):
        by_id[cover_id]._cover_is_removed = True
    for img in Image.objects.filter(
        subject_type=Image.SUBJECT_COVER,
        subject_id__in=by_id,
    ).order_by("subject_id", "display_order", "image_id"):
        target = by_id[img.subject_id]
        if target._cover_thumbnail_image is None:
            target._cover_thumbnail_image = img
    active_marking_ids = (
        set(Marking.objects.filter(pk__in=all_marking_ids).values_list("pk", flat=True))
        if all_marking_ids
        else set()
    )
    for c in by_id.values():
        summary = []
        for cm in c.cover_markings.all():
            if cm.marking_id not in active_marking_ids:
                continue
            marking = cm.marking
            po = marking.post_office if marking and marking.post_office_id else None
            region = po.region if po is not None else None
            summary.append(
                {
                    "id": marking.pk,
                    "type": marking.type,
                    "inscription_txt": marking.inscription_txt or "",
                    "town": po.name if po is not None else "",
                    "state": (region.abbrev or region.name or "") if region is not None else "",
                    "is_backstamp": bool(cm.is_backstamp),
                    "placement": cm.placement or "",
                }
            )
        c._cover_markings_summary = summary
    unlinked_ids = [cid for cid, c in by_id.items() if not list(c.cover_markings.all())]
    if unlinked_ids:
        for cid, col_id in Submission.objects.filter(
            cover_id__in=unlinked_ids,
            status=Submission.STATUS_APPROVED,
            collection__isnull=False,
        ).values_list("cover_id", "collection_id"):
            by_id[cid]._approved_submission_collection_ids.add(col_id)
    return {
        "assigned_region_ids": assigned_regions,
        "assigned_collection_ids": assigned_collections,
    }


class CoverV2ViewSet(AuditedEntryMixin, viewsets.ModelViewSet):
    serializer_class = CoverSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForCover]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_class = CoverFilter
    ordering_fields = ["id", "code", "created_date"]
    ordering = ["id"]
    # No raw DELETE: removing a cover goes through POST /covers/<pk>/remove/.
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    entry_model = Cover
    entry_label = "Cover"
    entry_id_field = "coverId"
    changelog_id_field = "cover_id"
    recycle_bin_model = CoverRecycleBin
    recycle_bin_fk_name = "cover"
    version_model = CoverVersion
    version_fk_name = "cover"

    def get_queryset(self):
        return _cover_prefetch_queryset(Cover.objects.all())

    def _entry_all_queryset(self):
        return _cover_prefetch_queryset(Cover.all_objects.all())

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        items = list(page) if page is not None else list(queryset)
        extra_context = _preload_cover_fields(items, request.user)
        context = {**self.get_serializer_context(), **extra_context}
        serializer = self.get_serializer(items, many=True, context=context)
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def _is_responsible_for_entry(self, user, entry) -> bool:
        return _user_is_responsible_for_cover(user, entry)

    def _build_entry_snapshot(self, entry) -> dict:
        return build_cover_snapshot(entry)

    def _create_entry_version(self, entry, txn, actor):
        return create_cover_version(entry, txn, actor)

    def _log_entry_removed(self, entry, actor, reason: str):
        log_cover_removed(entry, actor, reason)

    def _log_entry_restored(self, entry, actor):
        log_cover_restored(entry, actor)

    def _plan_entry_restore(self, entry, snapshot):
        return plan_cover_restore(entry, snapshot)

    def _entry_txn_kwargs(self, entry) -> dict:
        return {"cover": entry}

    def _changelog_txns(self, entry):
        return SubmissionTransaction.objects.filter(cover=entry)

    def _summarize_snapshot(self, snap: dict) -> dict:
        snap = snap if isinstance(snap, dict) else {}
        return {
            "code": snap.get("code") or "",
            "type": snap.get("type") or "",
            "has_adhesive": bool(snap.get("has_adhesive")),
            "is_institutional": snap.get("is_institutional"),
            "color_id": snap.get("color_id"),
            "width": snap.get("width"),
            "height": snap.get("height"),
        }

    @action(
        detail=False,
        methods=["get"],
        url_path="recycle-bin",
        permission_classes=[IsAuthenticated],
    )
    def recycle_bin(self, request):
        """List covers currently in the recycle bin, scoped to the editor's active regions."""
        user = request.user
        if not user_can_review_submissions(user):
            return Response(
                {"detail": "You are not allowed to view the recycle bin."},
                status=status.HTTP_403_FORBIDDEN,
            )
        qs = _cover_prefetch_queryset(
            Cover.all_objects.filter(recycle_bin_entry__isnull=False)
        ).order_by("-recycle_bin_entry__removed_at")
        if user.is_superuser:
            page = self.paginate_queryset(qs)
            items = list(page) if page is not None else list(qs)
        else:
            assigned_regions = _get_user_assigned_regions(user)
            assigned_ids = set(assigned_regions.values_list("pk", flat=True))
            assigned_col_ids = set(user_assigned_collection_ids(user))
            if not assigned_ids and not assigned_col_ids:
                items = []
                page = self.paginate_queryset(qs.none())
            else:
                candidates = list(
                    qs.filter(
                        Q(
                            cover_markings__marking__post_office__post_office_regions__region__in=assigned_regions
                        )
                        | Q(
                            cover_markings__isnull=True,
                            submissions__status=Submission.STATUS_APPROVED,
                            submissions__collection_id__in=assigned_col_ids,
                        )
                    ).distinct()
                )
                eligible = [
                    cover
                    for cover in candidates
                    if _cover_is_responsible_with_assigned(
                        cover, assigned_ids, assigned_col_ids
                    )
                ]
                page = self.paginate_queryset(eligible)
                items = list(page) if page is not None else eligible
        extra_context = _preload_cover_fields(items, user)
        context = {**self.get_serializer_context(), **extra_context}
        serializer = self.get_serializer(items, many=True, context=context)
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)


class DateSeenViewSet(viewsets.ModelViewSet):
    """Date observations for a Cover or a Marking (issue #128)."""

    queryset = DateSeen.objects.all()
    serializer_class = DateSeenSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForDateSeenSubject]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["subject_type", "subject_id", "granularity"]
    ordering_fields = ["date", "date_year", "date_month", "date_day", "created_date"]
    ordering = ["subject_type", "subject_id", "date", "date_year", "date_month", "date_day"]

    def _resolve_subject(self, subject_type, subject_id):
        if subject_type == DateSeen.SUBJECT_MARKING:
            return Marking.all_objects.filter(pk=subject_id).first()
        if subject_type == DateSeen.SUBJECT_COVER:
            return Cover.all_objects.filter(pk=subject_id).first()
        return None

    def _assert_responsible(self, subject_type, subject_id):
        if user_is_responsible_for_subject(self.request.user, subject_type, subject_id):
            return
        if subject_type == DateSeen.SUBJECT_COVER:
            cover = Cover.all_objects.filter(pk=subject_id).first()
            if cover is not None and not cover.cover_markings.exists():
                raise PermissionDenied(
                    "This cover has no linked markings yet, so it has no region. "
                    "Link a marking before adding dates."
                )
        raise PermissionDenied(
            "You are not assigned to the region this record belongs to."
        )

    def _log(self, *, action_name, subject, subject_type, before, after, extra):
        is_marking = subject_type == DateSeen.SUBJECT_MARKING
        txn = log_submission_transaction(
            action=action_name,
            actor=self.request.user,
            marking=subject if is_marking else None,
            cover=None if is_marking else subject,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before,
            after_payload=after,
            extra_payload=extra,
        )
        if subject is None:
            return
        if is_marking:
            create_marking_version(subject, txn, self.request.user)
        else:
            create_cover_version(subject, txn, self.request.user)

    def _snapshot(self, subject, subject_type):
        if subject is None:
            return {}
        if subject_type == DateSeen.SUBJECT_MARKING:
            return build_marking_snapshot(subject)
        return build_cover_snapshot(subject)

    def _duplicate_date_response(self, exc):
        if "dates_seen_subject_parts_unique" not in str(exc):
            raise exc
        return Response(
            {"detail": "This date is already recorded for this record."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def create(self, request, *args, **kwargs):
        try:
            return super().create(request, *args, **kwargs)
        except IntegrityError as exc:
            return self._duplicate_date_response(exc)

    def update(self, request, *args, **kwargs):
        try:
            return super().update(request, *args, **kwargs)
        except IntegrityError as exc:
            return self._duplicate_date_response(exc)

    def perform_create(self, serializer):
        subject_type = serializer.validated_data["subject_type"]
        subject_id = serializer.validated_data["subject_id"]
        self._assert_responsible(subject_type, subject_id)
        with transaction.atomic():
            row = serializer.save(
                created_by=self.request.user, modified_by=self.request.user
            )
            subject = self._resolve_subject(subject_type, subject_id)
            self._log(
                action_name=SubmissionTransaction.ACTION_DATE_SEEN_ADDED,
                subject=subject,
                subject_type=subject_type,
                before={},
                after=self._snapshot(subject, subject_type),
                extra={
                    "date_seen_id": row.pk,
                    "subject_type": subject_type,
                    "subject_id": subject_id,
                },
            )

    def perform_update(self, serializer):
        instance = serializer.instance
        new_type = serializer.validated_data.get("subject_type", instance.subject_type)
        new_id = serializer.validated_data.get("subject_id", instance.subject_id)
        if new_type != instance.subject_type or new_id != instance.subject_id:
            self._assert_responsible(new_type, new_id)
        subject_type = new_type
        subject_id = new_id
        with transaction.atomic():
            subject = self._resolve_subject(subject_type, subject_id)
            before = self._snapshot(subject, subject_type)
            row = serializer.save(modified_by=self.request.user)
            self._log(
                action_name=SubmissionTransaction.ACTION_DATE_SEEN_CHANGED,
                subject=subject,
                subject_type=subject_type,
                before=before,
                after=self._snapshot(subject, subject_type),
                extra={"date_seen_id": row.pk},
            )

    def perform_destroy(self, instance):
        subject_type = instance.subject_type
        subject_id = instance.subject_id
        deleted_id = instance.pk
        with transaction.atomic():
            subject = self._resolve_subject(subject_type, subject_id)
            before = self._snapshot(subject, subject_type)
            instance.delete()
            self._log(
                action_name=SubmissionTransaction.ACTION_DATE_SEEN_REMOVED,
                subject=subject,
                subject_type=subject_type,
                before=before,
                after=self._snapshot(subject, subject_type),
                extra={
                    "deleted_date_seen_id": deleted_id,
                    "subject_type": subject_type,
                    "subject_id": subject_id,
                },
            )


class CoverValuationViewSet(TimestampedWriteMixin, viewsets.ModelViewSet):
    queryset = CoverValuation.objects.all().select_related("cover")
    serializer_class = CoverValuationSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForCover]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["cover"]
    ordering_fields = ["appraisal_date", "amt"]
    ordering = ["-appraisal_date"]
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    def _assert_cover_responsible(self, cover):
        if _user_is_responsible_for_cover(self.request.user, cover):
            return
        raise PermissionDenied(
            "You are not assigned to the region this cover belongs to."
        )

    def perform_create(self, serializer):
        self._assert_cover_responsible(serializer.validated_data["cover"])
        super().perform_create(serializer)

    def perform_update(self, serializer):
        new_cover = serializer.validated_data.get("cover")
        if new_cover is not None and new_cover.pk != serializer.instance.cover_id:
            self._assert_cover_responsible(new_cover)
        super().perform_update(serializer)


class CoverMarkingViewSet(viewsets.ModelViewSet):
    queryset = (
        CoverMarking.objects.all()
        .select_related("cover", "cover__color", "marking", "reviewer")
    )
    serializer_class = CoverMarkingSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForCoverMarking]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_class = CoverMarkingFilter
    ordering_fields = ["id", "created_date", "reviewed_at"]
    ordering = ["id"]
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    def get_queryset(self):
        qs = (
            CoverMarking.objects.all()
            .select_related("cover", "cover__color", "cover__created_by", "marking", "reviewer")
            .prefetch_related(
                "marking__post_office__post_office_regions__region",
                "cover__cover_markings__marking__post_office",
                Prefetch(
                    "cover__cover_markings__marking__post_office__post_office_regions",
                    queryset=PostOfficeRegion.primary_links(),
                    to_attr="_primary_region_links",
                ),
                Prefetch(
                    "cover__cover_markings__marking__post_office__post_office_regions",
                    queryset=PostOfficeRegion.county_links(),
                    to_attr="_county_region_links",
                ),
            )
        )
        if not self.request.query_params.get("cover"):
            qs = qs.filter(cover__recycle_bin_entry__isnull=True)
        user = self.request.user
        marking_param = self.request.query_params.get("marking")

        if user.is_authenticated and user.is_superuser:
            if marking_param:
                try:
                    return qs.filter(marking_id=int(marking_param))
                except (TypeError, ValueError):
                    return qs.none()
            return qs

        if marking_param:
            try:
                mid = int(marking_param)
            except (TypeError, ValueError):
                return qs.none()
            marking = (
                Marking.all_objects.filter(pk=mid)
                .select_related("post_office")
                .prefetch_related("post_office__post_office_regions__region")
                .first()
            )
            if not marking:
                return qs.none()
            qs = qs.filter(marking_id=mid)
            if not user.is_authenticated:
                return qs.filter(
                    marking__recycle_bin_entry__isnull=True,
                    review_status=CoverMarking.REVIEW_APPROVED,
                )
            if _user_is_responsible_for_marking(user, marking):
                return qs
            return qs.filter(marking__recycle_bin_entry__isnull=True).filter(
                Q(review_status=CoverMarking.REVIEW_APPROVED) | Q(created_by_id=user.id)
            )

        cover_param = self.request.query_params.get("cover")
        if cover_param:
            try:
                cid = int(cover_param)
            except (TypeError, ValueError):
                return qs.none()
            cover = Cover.all_objects.filter(pk=cid).first()
            if not cover:
                return qs.none()
            qs = qs.filter(cover_id=cid)
            if _user_is_responsible_for_cover(user, cover):
                return qs
            qs = qs.filter(cover__recycle_bin_entry__isnull=True)
            if not user.is_authenticated:
                return qs.filter(review_status=CoverMarking.REVIEW_APPROVED)
            return qs.filter(
                Q(review_status=CoverMarking.REVIEW_APPROVED) | Q(created_by_id=user.id)
            )

        if not user.is_authenticated:
            return qs.none()
        if user_can_review_submissions(user):
            assigned_regions = _get_user_assigned_regions(user)
            if not assigned_regions.exists():
                return qs.filter(created_by=user)
            return qs.filter(
                Q(created_by=user)
                | Q(marking__post_office__post_office_regions__region__in=assigned_regions)
            ).distinct()
        return qs.filter(created_by=user)

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        items = list(page) if page is not None else list(queryset)
        extra_context = _preload_cover_fields(
            [cm.cover for cm in items if cm.cover_id],
            request.user,
        )
        context = {**self.get_serializer_context(), **extra_context}
        serializer = self.get_serializer(items, many=True, context=context)
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def _assert_link_responsible(self, marking, cover):
        if not _user_is_responsible_for_marking(self.request.user, marking):
            raise PermissionDenied(
                "You are not assigned to the region this marking belongs to."
            )
        if (
            cover is not None
            and cover.cover_markings.exists()
            and not _user_is_responsible_for_cover(self.request.user, cover)
        ):
            raise PermissionDenied(
                "You are not assigned to the regions this cover belongs to."
            )

    def perform_create(self, serializer):
        self._assert_link_responsible(
            serializer.validated_data["marking"],
            serializer.validated_data["cover"],
        )
        serializer.save(
            created_by=self.request.user,
            modified_by=self.request.user,
            review_status=CoverMarking.REVIEW_PENDING,
        )

    def create(self, request, *args, **kwargs):
        try:
            return super().create(request, *args, **kwargs)
        except IntegrityError:
            return Response(
                {"detail": "This cover is already linked to this marking."},
                status=status.HTTP_400_BAD_REQUEST,
            )

    def perform_update(self, serializer):
        instance = serializer.instance
        new_marking = serializer.validated_data.get("marking", instance.marking)
        new_cover = serializer.validated_data.get("cover", instance.cover)
        if new_marking.pk != instance.marking_id:
            if not _user_is_responsible_for_marking(self.request.user, new_marking):
                raise PermissionDenied(
                    "You are not assigned to the region this marking belongs to."
                )
        if new_cover.pk != instance.cover_id:
            if (
                new_cover.cover_markings.exists()
                and not _user_is_responsible_for_cover(self.request.user, new_cover)
            ):
                raise PermissionDenied(
                    "You are not assigned to the regions this cover belongs to."
                )
        serializer.save(modified_by=self.request.user)

    @action(detail=True, methods=["post"], url_path="remove", permission_classes=[IsAuthenticated])
    def remove(self, request, pk=None):
        """Sanctioned unlink of a cover-marking association."""
        cm_pk = parse_positive_int(pk)
        cm = (
            CoverMarking.objects.filter(pk=cm_pk)
            .select_related("cover", "marking__post_office")
            .first()
            if cm_pk is not None
            else None
        )
        if not cm:
            return Response({"detail": "Cover-marking not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_marking(request.user, cm.marking):
            return Response(
                {"detail": "You are not allowed to unlink this cover-marking."},
                status=status.HTTP_403_FORBIDDEN,
            )
        with transaction.atomic():
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_RECORD_DELETE,
                actor=request.user,
                cover=cm.cover,
                marking=cm.marking,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload={
                    "cover_id": cm.cover_id,
                    "marking_id": cm.marking_id,
                    "is_backstamp": cm.is_backstamp,
                    "placement": cm.placement,
                    "review_status": cm.review_status,
                },
                after_payload={},
                extra_payload={"deleted_cover_marking_id": cm.pk},
            )
            cm.delete()
        return Response(
            {"detail": "Cover-marking unlinked.", "coverMarkingId": cm_pk},
            status=status.HTTP_200_OK,
        )

    def _editor_may_review(self, user, cover_marking):
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        return _user_is_responsible_for_marking(user, cover_marking.marking)

    def _transition_review(
        self,
        cover_marking,
        *,
        new_status,
        actor,
        review_notes,
        log_action,
    ):
        with transaction.atomic():
            before = {
                "review_status": cover_marking.review_status,
                "review_notes": cover_marking.review_notes,
            }
            cover_marking.review_status = new_status
            cover_marking.reviewer = actor
            cover_marking.review_notes = review_notes or ""
            cover_marking.reviewed_at = timezone.now()
            cover_marking.modified_by = actor
            cover_marking.save(
                update_fields=[
                    "review_status",
                    "reviewer",
                    "review_notes",
                    "reviewed_at",
                    "modified_by",
                    "modified_date",
                ]
            )
            after = {
                "review_status": cover_marking.review_status,
                "review_notes": cover_marking.review_notes,
            }
            log_submission_transaction(
                action=log_action,
                actor=actor,
                submission=None,
                marking=cover_marking.marking,
                cover=cover_marking.cover,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before,
                after_payload=after,
                extra_payload={
                    "cover_marking_id": cover_marking.pk,
                    "cover_id": cover_marking.cover_id,
                    "review_notes": review_notes or "",
                },
            )

    @action(detail=True, methods=["post"], url_path="approve")
    def approve(self, request, pk=None):
        cm = self.get_object()
        if not self._editor_may_review(request.user, cm):
            return Response(
                {"detail": "You do not have permission to approve this cover link."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if cm.review_status != CoverMarking.REVIEW_PENDING:
            return Response(
                {"detail": f"Only pending cover links can be approved (status: {cm.review_status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")
        self._transition_review(
            cm,
            new_status=CoverMarking.REVIEW_APPROVED,
            actor=request.user,
            review_notes=review_notes,
            log_action=SubmissionTransaction.ACTION_APPROVE,
        )
        return Response({"detail": "Cover link approved.", "review_status": cm.review_status})

    @action(detail=True, methods=["post"], url_path="reject")
    def reject(self, request, pk=None):
        cm = self.get_object()
        if not self._editor_may_review(request.user, cm):
            return Response(
                {"detail": "You do not have permission to reject this cover link."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if cm.review_status != CoverMarking.REVIEW_PENDING:
            return Response(
                {"detail": f"Only pending cover links can be rejected (status: {cm.review_status})."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")
        self._transition_review(
            cm,
            new_status=CoverMarking.REVIEW_REJECTED,
            actor=request.user,
            review_notes=review_notes,
            log_action=SubmissionTransaction.ACTION_REJECT,
        )
        return Response({"detail": "Cover link rejected.", "review_status": cm.review_status})

    @action(detail=True, methods=["post"], url_path="request-revision")
    def request_revision(self, request, pk=None):
        cm = self.get_object()
        if not self._editor_may_review(request.user, cm):
            return Response(
                {"detail": "You do not have permission to return this cover for revision."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if cm.review_status != CoverMarking.REVIEW_PENDING:
            return Response(
                {"detail": f"Only pending cover links can be returned for revision (status: {cm.review_status})."},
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
        self._transition_review(
            cm,
            new_status=CoverMarking.REVIEW_NEEDS_REVISION,
            actor=request.user,
            review_notes=review_notes,
            log_action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
        )
        return Response({"detail": "Revision requested.", "review_status": cm.review_status})

    @action(detail=True, methods=["post"], url_path="resubmit", permission_classes=[IsAuthenticated])
    def resubmit(self, request, pk=None):
        cm = self.get_object()
        if not request.user.is_authenticated:
            return Response(status=status.HTTP_401_UNAUTHORIZED)
        if cm.created_by_id != request.user.id:
            return Response(
                {"detail": "Only the contributor who added this cover may resubmit it for review."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if cm.review_status != CoverMarking.REVIEW_NEEDS_REVISION:
            return Response(
                {"detail": "Resubmit is only available when the editor has requested changes."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            before = {"review_status": cm.review_status}
            cm.review_status = CoverMarking.REVIEW_PENDING
            cm.reviewer = None
            cm.review_notes = ""
            cm.reviewed_at = None
            cm.modified_by = request.user
            cm.save(
                update_fields=[
                    "review_status",
                    "reviewer",
                    "review_notes",
                    "reviewed_at",
                    "modified_by",
                    "modified_date",
                ]
            )
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
                actor=request.user,
                submission=None,
                marking=cm.marking,
                cover=cm.cover,
                source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
                before_payload=before,
                after_payload={"review_status": cm.review_status},
                extra_payload={"cover_marking_id": cm.pk, "cover_id": cm.cover_id},
            )
        return Response({"detail": "Cover link resubmitted for review.", "review_status": cm.review_status})
