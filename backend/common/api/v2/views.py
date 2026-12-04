###################################################################################################
## WoCo Commons - API v2 Views (Phase 2 rewrite)
##
## Unified Marking model with type discriminator (TOWNMARK | RATEMARK | AUXMARK).
## CoverMarking carries placement; CoverValuation belongs to Cover.
## DateSeen, Image, and Citation are polymorphic over (subject_type, subject_id),
## each referencing COVER | MARKING.
###################################################################################################
from __future__ import annotations

import json
import math
import os
import re
import uuid
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DatabaseError, IntegrityError, ProgrammingError, transaction
from django.db.models import (
    Exists, F, Min, Max, OuterRef, Prefetch, ProtectedError, Q, TextField, Value,
)
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import ExtractYear, NullIf
from django.http import Http404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt

from rest_framework import filters, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import (
    AllowAny,
    BasePermission,
    IsAdminUser,
    IsAuthenticated,
)
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer

from common.images import (
    MAX_IMAGE_DESCRIPTION_LENGTH,
    CropError,
    RotateError,
    crop_image_bytes,
    extract_image_metadata,
    normalize_angle,
    rotate_image_bytes,
)
from common.catalog_codes import (
    CATALOG_CODE_KEYS,
    CatalogCodeError,
    final_code_for_submission,
    strip_catalog_code_keys,
    suggest_direct_catalog_code,
    suggest_for_submission,
)
from common.submission_apply import (
    _source_marking_image_position,
    SubmissionApplyError,
    MARKING_DATE_SUBMIT_KEYS,
    _CITATION_ID_KEYS,
    _parse_decimal,
    _parse_int,
    _source_marking_image_id,
    strip_marking_date_keys,
    normalize_marking_dates_seen,
)
from common.matching import (
    SCAN_FIELDS,
    inscription_key,
    near_key,
    primary_region_subquery as _primary_region_subquery,
    related_key,
    sizes_compatible,
    town_match_key,
)
from common.submission_consolidation import (
    SubmissionTarget,
    consolidate_superseded_submissions,
)
from common.audit import (
    build_cover_snapshot,
    build_marking_snapshot,
    build_postmaster_snapshot,
    build_postmaster_tenure_snapshot,
    create_cover_version,
    create_marking_version,
    log_cover_removed,
    log_cover_restored,
    log_marking_removed,
    log_marking_restored,
    log_submission_transaction,
)
from common.version_restore import (
    RestorePlanError,
    apply_restore_plan,
    plan_cover_restore,
    plan_marking_restore,
    preview_payload,
)
from common.filters import (
    AliasedOrderingFilter,
    CitationAwareMarkingSearchFilter,
    SubmissionListFilter,
    CoverMarkingFilter,
    MarkingListFilter,
    pre_statehood_wv_marking_ids,
)
from common.models import (
    Citation,
    Collection,
    CollectionAssignment,
    Color,
    Submission,
    SubmissionRecycleBin,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverValuation,
    CoverVersion,
    DateSeen,
    FAQEntry,
    Image,
    Lettering,
    Marking,
    MarkingType,
    MarkingRecycleBin,
    MarkingVersion,
    PostOffice,
    PostOfficeRegion,
    Postmaster,
    PostmasterTenure,
    ReferenceWork,
    Region,
    Shape,
    SubmissionTransaction,
)
from woco.pagination import MarkingListPagination

from .permissions import (
    IsEditor,
    CanManageReferenceWorks,
    CanReviewSubmission,
    IsOwnDeletableSubmission,
    IsEditorOrAdminWrite,
    IsResponsibleForDateSeenSubject,
    IsResponsibleForImageSubject,
    IsResponsibleForTenureOffice,
    _get_user_assigned_regions,
    _user_is_responsible_for_cover,
    _user_is_responsible_for_marking,
    user_assigned_collection_ids,
    user_can_review_submissions,
    user_is_responsible_for_post_office,
    user_is_responsible_for_subject,
)
from .serializers import (
    # Private by name, shared by intent: the queue's parent-marking prefetch
    # (issue #135) has to pick the same marking the serializer will render, and
    # a second copy of the parent_marking_id/marking_id fallback here would be a
    # silent way for the two to disagree.
    _submission_submitted_data_is_cover,
    _submission_target_marking_id,
    _format_decimal,
    image_public_url,
    CitationSerializer,
    CollectionSerializer,
    ColorSerializer,
    SubmissionApproveRejectSerializer,
    SubmissionDetailSerializer,
    SubmissionListSerializer,
    CoverMarkingSerializer,
    CoverSerializer,
    CoverValuationSerializer,
    DateSeenSerializer,
    FAQEntrySerializer,
    ImageSerializer,
    LetteringSerializer,
    MarkingListSerializer,
    MarkingSerializer,
    PostOfficeSerializer,
    PostmasterSerializer,
    PostmasterTenureSerializer,
    RecycleBinMarkingSerializer,
    ReferenceWorkSerializer,
    RegionSerializer,
    ShapeSerializer,
)


User = get_user_model()


###################################################################################################
## Helpers
###################################################################################################
# _get_user_assigned_regions and _user_is_responsible_for_marking now live in
# .permissions (imported above) so serializers.py can reuse them without a
# circular import back into views.py.


def _user_may_review_submission(user, submission) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if not user_can_review_submissions(user):
        return False
    return submission.collection_id in user_assigned_collection_ids(user)


class _SubmissionNotApplied(Exception):
    """apply_to_catalog returned nothing for a marking submission.

    Distinct from SubmissionApplyError, which names a specific bad field and
    is a 400. This is "the payload produced no marking and we do not know why",
    which stays a 500 for a single approval and a per-row failure in a batch.
    """


# Issue #101. Extracted from SubmissionViewSet.approve so bulk approve runs
# the SAME path rather than a reimplementation of it. What a second copy would
# quietly drop, in the order it matters:
#
#   * the BEFORE snapshots, which must be read before apply mutates in place
#   * the cover-vs-marking branch on apply_to_catalog's return TYPE
#   * consolidate_superseded_submissions, which deletes superseded rows
#   * the Submission.marking one-to-one, only claimed if unowned
#   * log_submission_transaction + create_*_version, the audit trail
#
# Callers own the permission and status checks, and own the transaction only in
# the sense that this opens its own atomic block per submission -- which is
# what lets a bulk batch commit the rows that worked and report the ones that
# did not (#101 AC-4).
def _approve_submission(contrib, *, actor, review_notes, requested_catalog_code=None, marking_code=None, marking_is_backstamp=False, office_code=None):
    """Approve one submission. Returns the response body dict.

    Raises CatalogCodeError / SubmissionApplyError for a bad payload, and
    _SubmissionNotApplied when a marking submission yields no marking.
    """
    with transaction.atomic():
        # Capture the BEFORE snapshot for edits (the entity already
        # exists and apply mutates it in place). build_*_snapshot read
        # live DB state, so this must run BEFORE apply. CREATE leaves
        # these empty, so the audit diff for a create stays before={}.
        sd = contrib.submitted_data or {}
        edit_marking_id = _parse_int(sd.get("edit_marking_id"))
        edit_cover_id = _parse_int(sd.get("edit_cover_id"))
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
            result = approve_foreign_cover(source_item, contrib, actor, marking_code, marking_is_backstamp)
        elif source_item and source_item.decision.get("office_review"):
            from common.fphc_office_review import approve_office_review
            result = approve_office_review(source_item, contrib, actor, office_code)
        else:
            result = contrib.apply_to_catalog()

        # apply_to_catalog returns a Marking for marking submissions and
        # a dict {"kind": "cover", ...} for cover submissions. Branch on
        # the return type so each path does its own post-processing.
        if isinstance(result, dict) and result.get("kind") == "cover":
            cover = result["cover"]
            cover_marking = result["cover_marking"]
            parent_marking = result["parent_marking"]

            # apply set review_status=APPROVED and reviewed_at; backfill
            # the approving editor's identity and notes on the link here
            # (apply has no access to the actor).
            cover_marking.reviewer = actor
            cover_marking.review_notes = review_notes
            cover_marking.modified_by = actor
            # Stamp reviewed_at here for BOTH create and edit: the edit
            # apply path deliberately leaves the link's review fields
            # alone, so the approve path owns reviewed_at in both cases.
            cover_marking.reviewed_at = timezone.now()
            cover_marking.save(
                update_fields=["reviewer", "review_notes", "modified_by", "reviewed_at"]
            )

            contrib.status = Submission.STATUS_APPROVED
            contrib.reviewer = actor
            contrib.review_notes = review_notes
            contrib.modified_by = actor
            # Delete older cover submissions before checking the
            # optional parent marking link. An older approved cover
            # submission may own that one-to-one link.
            consolidate_superseded_submissions(
                current=contrib,
                target=SubmissionTarget("cover", cover.pk),
                actor=actor,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            )
            update_fields = [
                "status",
                "reviewer",
                "review_notes",
                "submitted_data",
                "modified_date",
                "modified_by",
            ]
            if not Submission.objects.filter(marking=parent_marking).exclude(pk=contrib.pk).exists():
                contrib.marking = parent_marking
                update_fields.append("marking")
            # Stamp traceability so the frontend mapper treats this
            # submission as materialized (no longer a pending draft).
            sd = dict(contrib.submitted_data or {})
            sd["cover_id"] = cover.pk
            sd["cover_marking_id"] = cover_marking.pk
            sd["materialized_cover_marking_id"] = cover_marking.pk
            contrib.submitted_data = sd
            contrib.save(update_fields=update_fields)
            after_snapshot = build_cover_snapshot(cover)
            txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_APPROVE,
                actor=actor,
                submission=contrib,
                marking=parent_marking,
                cover=cover,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before_cover_snapshot,
                after_payload=after_snapshot,
                extra_payload={
                    "review_notes": review_notes,
                    "cover_marking_id": cover_marking.pk,
                },
            )
            create_cover_version(cover, txn, actor)
            return {"detail": "Submission approved.", "coverId": cover.pk}

        marking = result
        if not marking:
            raise _SubmissionNotApplied(
                "Could not apply submission. Check submitted_data."
            )
        contrib.status = Submission.STATUS_APPROVED
        contrib.reviewer = actor
        contrib.review_notes = review_notes
        contrib.modified_by = actor
        # Delete older marking submissions before assigning the
        # one-to-one Submission.marking link to the latest row.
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
        # Trello T37: a Cover submitted together with this Marking becomes its
        # own pending cover submission now that the Marking exists.
        pending_cover_child = _create_pending_cover_child(contrib, marking, actor)
        if pending_cover_child is not None:
            sd = dict(contrib.submitted_data or {})
            sd["pending_cover_submission_id"] = pending_cover_child.pk
            contrib.submitted_data = sd
            update_fields.append("submitted_data")
        contrib.save(update_fields=update_fields)
        after_snapshot = build_marking_snapshot(marking)
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_APPROVE,
            actor=actor,
            submission=contrib,
            marking=marking,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before_marking_snapshot,
            after_payload=after_snapshot,
            extra_payload={"review_notes": review_notes},
        )
        create_marking_version(marking, txn, actor)
        body = {"detail": "Submission approved.", "markingId": marking.pk}
        if pending_cover_child is not None:
            body["pendingCoverSubmissionId"] = pending_cover_child.pk
        return body


def _reject_submission(contrib, *, actor, review_notes):
    """Reject one submission. Extracted alongside _approve_submission so
    bulk reject shares the audit-trail write rather than repeating it."""
    with transaction.atomic():
        before_submission = dict(contrib.submitted_data or {})
        contrib.status = Submission.STATUS_REJECTED
        contrib.reviewer = actor
        contrib.review_notes = review_notes
        contrib.modified_by = actor
        contrib.save(update_fields=[
            "status", "reviewer", "review_notes", "modified_date", "modified_by"])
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
    return {"detail": "Submission rejected."}


class IsResponsibleForRegion(BasePermission):
    """
    Object-level write check for Marking-bound resources.
    Reads pass; writes require the user to be assigned to the marking's
    region (or be a superuser).
    """

    def has_permission(self, request, view):
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return True
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (user.is_superuser or user_can_review_submissions(user))
        )

    def has_object_permission(self, request, view, obj):
        if request.method in {"GET", "HEAD", "OPTIONS"}:
            return True
        marking = obj if isinstance(obj, Marking) else getattr(obj, "marking", None)
        return _user_is_responsible_for_marking(request.user, marking)


def _marking_list_queryset():
    """Optimized queryset for Marking list-style endpoints.

    earliest_seen / latest_seen are real columns maintained by
    common.date_range (issue #59), so no annotation is needed here.

    primary_region_name / primary_region_abbrev exist to be ordered by -- see
    _primary_region_subquery for why they are not a join.
    """
    return Marking.objects.select_related(
        "post_office", "shape", "lettering", "color"
    ).prefetch_related(
        "post_office__post_office_regions__region"
    ).annotate(
        primary_region_name=_primary_region_subquery("name"),
        primary_region_abbrev=_primary_region_subquery("abbrev"),
        # Issue #123. A CORRELATED Exists -- one boolean per marking, so it
        # cannot fan out. Do NOT rewrite this as a join across
        # post_office_regions: that puts a multi-valued column in the SELECT
        # list and .distinct() silently stops collapsing (see the docstring on
        # _primary_region_subquery and the 502 unreachable markings it
        # records). Annotating here is also what stops the serializer field
        # costing one query per row.
        cross_listed_pre_statehood=Exists(
            pre_statehood_wv_marking_ids().filter(pk=OuterRef("pk"))
        ),
    )


class CatalogCodeSuggestionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        if not user_can_review_submissions(user):
            return Response(
                {"detail": "You do not have permission to generate Catalog Marking or Catalog Cover codes."},
                status=status.HTTP_403_FORBIDDEN,
            )
        payload = request.data if isinstance(request.data, dict) else dict(request.data)
        try:
            suggestion = suggest_direct_catalog_code(payload)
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


###################################################################################################
## Lookup viewsets (read-only or simple CRUD)
###################################################################################################
class ColorViewSet(viewsets.ModelViewSet):
    queryset = Color.objects.all()
    serializer_class = ColorSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name"]
    ordering = ["name"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class RegionViewSet(viewsets.ModelViewSet):
    """Regions; supports ?assigned_only=true to scope to the user's Collections."""
    queryset = Region.objects.all().select_related("parent_region")
    serializer_class = RegionSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    # `in` as well as exact so a caller can ask for the set of tiers that are
    # real answers to "which state?" in one request. The Search and Contribute
    # State/Territory dropdowns do exactly that: without it they page every
    # Region and offer all 141 VPHC counties as states (issue #103).
    filterset_fields = {"region_tier": ["exact", "in"], "parent_region": ["exact"]}
    search_fields = ["name", "abbrev"]
    ordering_fields = ["name", "abbrev", "established_date", "defunct_date", "created_date"]
    ordering = ["name"]

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.query_params.get("assigned_only", "").lower() != "true":
            return qs
        user = self.request.user
        if not user or not user.is_authenticated:
            return qs.none()
        if user.is_superuser:
            return qs
        return qs.filter(collection__editor_assignments__user=user).distinct()

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        if request.query_params.get("assigned_only", "").lower() == "true":
            response["Cache-Control"] = "no-store, private, max-age=0"
        return response

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class PostOfficeViewSet(viewsets.ModelViewSet):
    queryset = PostOffice.objects.all().prefetch_related(
        "post_office_regions__region"
    )
    serializer_class = PostOfficeSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {"post_office_regions__region": ["exact"]}
    search_fields = [
        "name",
        "post_office_regions__region__name",
        "post_office_regions__region__abbrev",
    ]
    ordering_fields = ["name", "created_date"]
    ordering = ["name"]

    @extend_schema(responses=inline_serializer(
        name="PostOfficeCount", fields={"count": serializers.IntegerField(min_value=0)},
    ))
    @action(detail=False, methods=["get"])
    def count(self, request):
        return Response({"count": PostOffice.objects.count()})

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)

    @action(detail=False, methods=["get"], url_path="town-options")
    def town_options(self, request):
        """Lightweight {town, state} payload for autocomplete controls.

        A row is a (town, state) *pair*, so a town linked to its county as
        well as its state emitted one pair per link and the county one read as
        a state: 1,553 of 7,305 rows offered a county as the state across 140
        counties, and ABINGDON came back as Illinois, Maryland, Virginia *and*
        Washington. .distinct() cannot help -- the pairs genuinely differ.
        (issue #103)

        Iterate the junction rather than PostOffice. `PostOffice.exclude(
        post_office_regions__region__region_tier__in=...)` looks like the
        obvious fix and is a trap: excluding across a to-many relation compiles
        to NOT EXISTS, so it drops every town that has *any* county link --
        measured at 593 of 2,162 post offices surviving, i.e. it would have
        deleted 1,569 towns from the autocomplete. On the junction the same
        predicate is a forward FK and means what it reads like.
        """
        pairs = (
            PostOfficeRegion.objects
            .exclude(region__region_tier__in=Region.configured_subregion_tiers())
            .exclude(post_office__name__isnull=True)
            .exclude(post_office__name__exact="")
            .values_list("post_office__name", "region__name")
            .order_by("post_office__name", "region__name")
            .distinct()
        )
        out = [
            {"town": (town or "").strip(), "state": (state or "").strip()}
            for town, state in pairs
        ]

        # A town whose only links are subregion links would otherwise vanish from
        # the autocomplete entirely. Offer it with a blank state, which the
        # form already handles, rather than naming its subregion as its state.
        # Left unevaluated on purpose: Django inlines it as a subquery, so
        # this stays one round trip instead of pulling ~5,700 ids into Python.
        towns_with_a_state = (
            PostOfficeRegion.objects
            .exclude(region__region_tier__in=Region.configured_subregion_tiers())
            .values("post_office_id")
        )
        stateless = (
            PostOffice.objects
            .exclude(pk__in=towns_with_a_state)
            .exclude(name__isnull=True)
            .exclude(name__exact="")
            .order_by("name")
            .values_list("name", flat=True)
            .distinct()
        )
        out.extend({"town": name.strip(), "state": ""} for name in stateless)
        out.sort(key=lambda row: (row["town"], row["state"]))
        return Response(out, status=status.HTTP_200_OK)


class LetteringViewSet(viewsets.ModelViewSet):
    queryset = Lettering.objects.all()
    serializer_class = LetteringSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name"]
    ordering_fields = ["name", "created_date"]
    ordering = ["name"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class ShapeViewSet(viewsets.ModelViewSet):
    queryset = Shape.objects.all()
    serializer_class = ShapeSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name", "code"]
    ordering_fields = ["name", "code", "created_date"]
    ordering = ["name"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class ReferenceWorkViewSet(viewsets.ModelViewSet):
    """Reads: anyone, signed in or not. Writes: Editors / Administrators."""
    queryset = ReferenceWork.objects.all()
    serializer_class = ReferenceWorkSerializer
    permission_classes = [CanManageReferenceWorks]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ["publication_year"]
    search_fields = ["code", "title", "authorship", "publisher", "edition", "volume", "isbn"]
    ordering_fields = ["title", "publication_year", "created_date"]
    ordering = ["title"]

    def perform_create(self, serializer):
        self._save_or_400(serializer, created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        self._save_or_400(serializer, modified_by=self.request.user)

    @staticmethod
    def _save_or_400(serializer, **stamps):
        # Two Editors saving the same code at once pass validation and race on
        # the unique index; report it as a field error, not a server error.
        try:
            with transaction.atomic():
                serializer.save(**stamps)
        except IntegrityError as exc:
            raise serializers.ValidationError(
                {"code": "A Reference Work with this code already exists."}
            ) from exc

    def destroy(self, request, *args, **kwargs):
        # Only a superuser reaches this; a cited work is protected at the database.
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {"detail": "This Reference Work is cited by existing Entries and cannot be deleted."},
                status=status.HTTP_409_CONFLICT,
            )

    @staticmethod
    def _ordinal_suffix(raw):
        text = str(raw or "").strip()
        if not text.isdigit():
            return text
        n = int(text)
        mod100 = n % 100
        if 11 <= mod100 <= 13:
            return f"{n}th"
        mod10 = n % 10
        if mod10 == 1:
            return f"{n}st"
        if mod10 == 2:
            return f"{n}nd"
        if mod10 == 3:
            return f"{n}rd"
        return f"{n}th"

    @classmethod
    def _option_label(cls, work):
        code = (work.code or "").strip()
        title = (work.title or "").strip()
        edition = (work.edition or "").strip()
        head = f"{code} - {title}" if code and title else code or title
        label = head or f"Reference work {work.pk}"
        if edition:
            label = f"{label} ({cls._ordinal_suffix(edition)} Ed.)"
        return label

    @action(detail=False, methods=["get"], url_path="options", permission_classes=[AllowAny])
    def options(self, request):
        """Lightweight coded reference-work payload for catalog citation filters."""
        rows = (
            ReferenceWork.objects.exclude(code__isnull=True)
            .exclude(code__exact="")
            .order_by("title", "code")
        )
        out = [
            {
                "code": (work.code or "").strip(),
                "title": (work.title or "").strip(),
                "label": self._option_label(work),
            }
            for work in rows
        ]
        return Response(out, status=status.HTTP_200_OK)


class PostmasterViewSet(viewsets.ModelViewSet):
    """People. Public reads; Editors add and rename (Trello T71).

    A person has no region of their own (the same name serves in several
    states), so the write rule is the plain Editor rule and every write is
    logged with its before/after. No PUT, no DELETE: a person referenced by
    tenures is PROTECTed anyway, and renames are the only correction needed.
    """
    queryset = Postmaster.objects.all()
    serializer_class = PostmasterSerializer
    permission_classes = [IsEditorOrAdminWrite]
    http_method_names = ["get", "head", "options", "post", "patch"]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name", "sort_name"]
    ordering_fields = ["sort_name", "name"]
    ordering = ["sort_name"]

    def perform_create(self, serializer):
        with transaction.atomic():
            person = serializer.save(created_by=self.request.user, modified_by=self.request.user)
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_POSTMASTER_ADDED,
                actor=self.request.user,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload={},
                after_payload=build_postmaster_snapshot(person),
                extra_payload={"postmaster_id": person.pk},
            )

    def perform_update(self, serializer):
        with transaction.atomic():
            before = build_postmaster_snapshot(serializer.instance)
            person = serializer.save(modified_by=self.request.user)
            log_submission_transaction(
                action=SubmissionTransaction.ACTION_POSTMASTER_CHANGED,
                actor=self.request.user,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before,
                after_payload=build_postmaster_snapshot(person),
                extra_payload={"postmaster_id": person.pk},
            )


class PostmasterTenureViewSet(viewsets.ModelViewSet):
    """Appointment events, filterable by office or by person.

    Ordered by date with undated events last, so a town's list reads as a
    succession rather than starting with the rows nobody could date.

    Writes (Trello T71) follow the DateSeen shape: public reads, Editor role
    plus responsibility for the office's region, one audited transaction per
    write, no DELETE. A row created here is a MANUAL row; editing an IMPORT
    row keeps its origin and is logged rather than re-keyed.
    """
    queryset = PostmasterTenure.objects.select_related(
        "postmaster", "post_office"
    ).order_by(F("date_appointed").asc(nulls_last=True), "tenure_id")
    serializer_class = PostmasterTenureSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForTenureOffice]
    http_method_names = ["get", "head", "options", "post", "patch"]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = {"post_office": ["exact"], "postmaster": ["exact"],
                        "event": ["exact"]}
    ordering_fields = ["date_appointed", "tenure_id"]

    def _assert_responsible(self, post_office):
        """Region check for CREATE and for a PATCH that moves the row.

        Two guards, two offices: IsResponsibleForTenureOffice.has_object_permission
        checks the row's EXISTING office on every PATCH (an editor outside that
        region is refused before this method runs); this method checks the
        office a request POINTS AT, which DRF never sees on create and never
        re-checks when a PATCH changes post_office (the hole #128 closed for
        dates). test_postmaster_api covers both.
        """
        if user_is_responsible_for_post_office(self.request.user, post_office):
            return
        raise PermissionDenied("You are not assigned to the region this post office belongs to.")

    def _log(self, *, action_name, before, after, tenure):
        log_submission_transaction(
            action=action_name,
            actor=self.request.user,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before,
            after_payload=after,
            extra_payload={
                "tenure_id": tenure.pk,
                "post_office_id": tenure.post_office_id,
                "postmaster_id": tenure.postmaster_id,
            },
        )

    # Race backstop for the window between the serializer's duplicate check
    # and the INSERT, matched on the constraint name as DateSeenViewSet does.
    def _duplicate_response(self, exc):
        if "tenure_office_person_date_event_unique" not in str(exc):
            raise exc
        return Response(
            {"non_field_errors": ["This event is already recorded for this office."]},
            status=status.HTTP_400_BAD_REQUEST,
        )

    def create(self, request, *args, **kwargs):
        try:
            return super().create(request, *args, **kwargs)
        except IntegrityError as exc:
            return self._duplicate_response(exc)

    def update(self, request, *args, **kwargs):
        try:
            return super().update(request, *args, **kwargs)
        except IntegrityError as exc:
            return self._duplicate_response(exc)

    def perform_create(self, serializer):
        self._assert_responsible(serializer.validated_data["post_office"])
        with transaction.atomic():
            tenure = serializer.save(
                origin=PostmasterTenure.ORIGIN_MANUAL,
                created_by=self.request.user,
                modified_by=self.request.user,
            )
            self._log(
                action_name=SubmissionTransaction.ACTION_POSTMASTER_EVENT_ADDED,
                before={},
                after=build_postmaster_tenure_snapshot(tenure),
                tenure=tenure,
            )

    def perform_update(self, serializer):
        new_office = serializer.validated_data.get("post_office")
        if new_office is not None and new_office.pk != serializer.instance.post_office_id:
            self._assert_responsible(new_office)
        with transaction.atomic():
            before = build_postmaster_tenure_snapshot(serializer.instance)
            tenure = serializer.save(modified_by=self.request.user)
            self._log(
                action_name=SubmissionTransaction.ACTION_POSTMASTER_EVENT_CHANGED,
                before=before,
                after=build_postmaster_tenure_snapshot(tenure),
                tenure=tenure,
            )


class FAQEntryViewSet(viewsets.ReadOnlyModelViewSet):
    """Read-only FAQ for the public SPA homepage."""
    queryset = FAQEntry.objects.filter(is_active=True).order_by("display_order", "faq_entry_id")
    serializer_class = FAQEntrySerializer
    permission_classes = [AllowAny]

    def list(self, request, *args, **kwargs):
        try:
            return super().list(request, *args, **kwargs)
        except ProgrammingError:
            return Response({"count": 0, "next": None, "previous": None, "results": []})


###################################################################################################
## Image (polymorphic over COVER | MARKING)
###################################################################################################
def _caption_change(txn):
    """The old and new caption of an "Image caption changed" changelog entry
    (Trello T87), or None. Only these two strings leave extra_payload, which
    for other actions holds storage details the history panel does not need."""
    if txn.action != SubmissionTransaction.ACTION_IMAGE_CAPTION_CHANGED:
        return None
    extra = txn.extra_payload or {}
    return {
        "previous": str(extra.get("previous_caption") or ""),
        "caption": str(extra.get("caption") or ""),
    }


RESTORE_FAILED_DETAIL = "Restore could not be completed; nothing was changed."
MAX_VERSION_NO = 2**31 - 1  # version_no is an IntegerField
RESTORE_OUTSIDE_REGION_DETAIL = "This version links markings in a region you are not responsible for."


def _version_for_restore(version_model, entry_filter, raw_version_no):
    """Parse a requested version number and find that version row (Trello T74).

    Returns (version, None) or (None, Response) so the four restore actions
    share one 400/404 path."""
    try:
        version_no = int(raw_version_no)
    except (TypeError, ValueError):
        return None, Response(
            {"detail": "version_no must be an integer."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not 1 <= version_no <= MAX_VERSION_NO:
        return None, Response(
            {"detail": "version_no is out of range."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    version = version_model.objects.filter(version_no=version_no, **entry_filter).first()
    if version is None:
        return None, Response(
            {"detail": f"Version {version_no} not found for this record."},
            status=status.HTTP_404_NOT_FOUND,
        )
    return version, None


def _version_action_label(version) -> str | None:
    txn = version.transaction
    if txn is None:
        return None
    return dict(SubmissionTransaction.ACTION_CHOICES).get(txn.action, txn.action.replace("_", " ").title())


def _restore_links_outside_scope(user, plan) -> bool:
    """True when a cover restore would link markings in regions the editor is
    not assigned to; _user_is_responsible_for_cover forbids acting on such a
    cover, so the restore must not create one. Denies unless every added
    marking is found and proven in scope."""
    marking_ids = plan.added_marking_ids()
    if not marking_ids or user.is_superuser:
        return False
    assigned = set(_get_user_assigned_regions(user).values_list("pk", flat=True))
    rows = list(Marking.all_objects.filter(pk__in=marking_ids).select_related("post_office"))
    if len(rows) != len(set(marking_ids)):
        return True
    for marking in rows:
        region = marking.post_office.region if marking.post_office_id else None
        if region is None or region.pk not in assigned:
            return True
    return False


def _restore_office_outside_scope(user, entry, plan) -> bool:
    """True when a marking restore would move the marking to a post office in a
    region the editor is not assigned to (or to one with no region)."""
    if plan.entry_type != "marking" or user.is_superuser:
        return False
    target_id = plan.scalars.get("post_office_id")
    if target_id is None or target_id == entry.post_office_id:
        return False
    office = PostOffice.objects.filter(pk=target_id).first()
    region = office.region if office else None
    if region is None:
        return True
    return not _get_user_assigned_regions(user).filter(pk=region.pk).exists()


def _restore_plan_response(plan_fn, entry, version, user):
    """Compute a restore plan, mapping its failures to responses (Trello T74)."""
    try:
        plan = plan_fn(entry, version.snapshot or {})
    except RestorePlanError as exc:
        return None, Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    if _restore_links_outside_scope(user, plan) or _restore_office_outside_scope(user, entry, plan):
        return None, Response({"detail": RESTORE_OUTSIDE_REGION_DETAIL}, status=status.HTTP_403_FORBIDDEN)
    return plan, None


def _parse_angle(raw):
    """A rotation in clockwise degrees, normalised to (-180, 180], or None.

    Any finite number is accepted (the rotate handle can go round many times);
    a boolean, an empty value or anything non-numeric is a client bug.
    """
    if isinstance(raw, bool) or raw is None or raw == "":
        return None
    try:
        angle = float(raw)
    except (TypeError, ValueError):
        return None
    return normalize_angle(angle) if math.isfinite(angle) else None


def _image_entry(image):
    """The Marking or Cover an image belongs to, with its snapshot/version writers.

    Default managers on purpose: a recycle-binned Entry is read-only, so its
    image actions get no subject (None) and the caller refuses them.
    """
    if image.subject_type == Image.SUBJECT_COVER:
        subject = Cover.objects.filter(pk=image.subject_id).first()
        return subject, build_cover_snapshot, create_cover_version
    subject = Marking.objects.filter(pk=image.subject_id).first()
    return subject, build_marking_snapshot, create_marking_version


class ImageViewSet(viewsets.ModelViewSet):
    """
    Polymorphic image API. Filter by `?subject_type=MARKING&subject_id=<id>`
    or `?subject_type=COVER&subject_id=<id>`.
    """
    queryset = Image.objects.all().select_related("uploaded_by")
    serializer_class = ImageSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForImageSubject]
    parser_classes = [MultiPartParser, FormParser, JSONParser]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["subject_type", "subject_id", "image_view", "is_tracing"]
    ordering_fields = ["display_order", "created_date"]
    ordering = ["subject_type", "subject_id", "display_order"]

    def perform_create(self, serializer):
        if not user_is_responsible_for_subject(
            self.request.user,
            serializer.validated_data["subject_type"],
            serializer.validated_data["subject_id"],
        ):
            raise PermissionDenied("You are not responsible for this image's Entry.")
        # Image.uploaded_by is required (PROTECT FK); TimestampedModel also needs
        # created_by / modified_by. All three must be set on create.
        serializer.save(
            created_by=self.request.user,
            modified_by=self.request.user,
            uploaded_by=self.request.user,
        )

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[IsEditorOrAdminWrite, IsResponsibleForImageSubject],
    )
    def crop(self, request, pk=None):
        """Save a rectangle of this image as a new image.

        Built for the repair in issue #78: much of the catalog has a scan of a
        whole cover sitting in a marking's image slot. The full scan belongs on
        a Cover, but moving it there would leave the marking with no image at
        all -- 112 markings on prod hold nothing else. Cropping the marking out
        first gives the marking a real closeup, and the original can then be
        moved with the existing PATCH (issue #48).

        By default the crop lands on the source's own subject. Trello T37
        (workspace issues.md #182) adds the one destination that scan-first
        catalogs need: from a Cover, the crop may be sent to an associated
        Marking that has no image yet (`subject_type` + `subject_id`). The
        server owns the rule -- an approved CoverMarking link, zero images on
        the Marking, and an editor responsible for BOTH subjects -- so the
        operation stays one request and one audited row with `cropped_from`.
        Ordinary Image writes also check Collection responsibility (T73).
        The source is never moved or modified, so a bad crop costs one delete.

        Body: {"x": int, "y": int, "width": int, "height": int,
               "image_view": optional, "image_description": optional,
               "subject_type": optional "MARKING", "subject_id": optional int,
               "angle": optional clockwise degrees, applied before the box}
        """
        source = self.get_object()
        self.check_object_permissions(request, source)

        # Optional destination (workspace issues.md #182 / Trello T37).
        destination = None
        dest_type_raw = str(request.data.get("subject_type") or "").strip().upper()
        dest_id_raw = request.data.get("subject_id")
        if dest_type_raw or dest_id_raw not in (None, ""):
            dest_id = _parse_int(dest_id_raw)
            if (
                source.subject_type != Image.SUBJECT_COVER
                or dest_type_raw != Image.SUBJECT_MARKING
                or dest_id is None
            ):
                return Response(
                    {"detail": "A crop can only be sent to a Marking associated with this Cover."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            # Default manager on purpose: a recycle-binned marking takes no crops.
            if not Marking.objects.filter(pk=dest_id).exists():
                return Response(
                    {"detail": "Unknown marking id: {}.".format(dest_id)},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not CoverMarking.objects.filter(
                cover_id=source.subject_id,
                marking_id=dest_id,
                review_status=CoverMarking.REVIEW_APPROVED,
            ).exists():
                return Response(
                    {"detail": "Marking {} is not an approved association of this Cover.".format(dest_id)},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if Image.objects.filter(
                subject_type=Image.SUBJECT_MARKING, subject_id=dest_id
            ).exists():
                return Response(
                    {
                        "detail": (
                            "Marking {} already has an image; cropping into it is "
                            "offered only when it has none.".format(dest_id)
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            # Responsibility for the destination as well as the source. The
            # object permission above covered the Cover only.
            if not user_is_responsible_for_subject(request.user, Image.SUBJECT_MARKING, dest_id):
                return Response(
                    {"detail": "You are not responsible for Marking {}.".format(dest_id)},
                    status=status.HTTP_403_FORBIDDEN,
                )
            destination = (Image.SUBJECT_MARKING, dest_id)
        target_type, target_id = destination or (source.subject_type, source.subject_id)

        try:
            box = tuple(
                int(request.data[field]) for field in ("x", "y", "width", "height")
            )
        except (KeyError, TypeError, ValueError):
            return Response(
                {"detail": "x, y, width and height are required whole numbers."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Optional turn applied before the box (workspace issue #193); the box
        # is in the turned image's pixels.
        angle = 0.0
        raw_angle = request.data.get("angle")
        if raw_angle is not None:
            angle = _parse_angle(raw_angle)
            if angle is None:
                return Response(
                    {"detail": "angle must be a number of degrees."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        source_path = Path(settings.MEDIA_ROOT) / source.storage_filename.lstrip("/")
        # storage_filename is editable in the admin, so confirm the resolved
        # path is still inside MEDIA_ROOT before reading it.
        media_root = Path(settings.MEDIA_ROOT).resolve()
        try:
            resolved = source_path.resolve(strict=True)
            resolved.relative_to(media_root)
        except (OSError, ValueError):
            return Response(
                {"detail": "Source image file is missing."},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            content = crop_image_bytes(resolved.read_bytes(), source.mime_type, box, angle)
        except CropError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        metadata = extract_image_metadata(content, "image/png")
        if metadata is None:
            return Response(
                {"detail": "Cropped image could not be encoded."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Validate the view against the TARGET subject before anything is
        # written, so no orphan file is left behind by a bad request.
        default_view = (
            Image.MARKING_VIEW_CHOICES[0]
            if target_type == Image.SUBJECT_MARKING
            else Image.COVER_VIEW_CHOICES[-1]
        )
        image_view = (request.data.get("image_view") or default_view).strip().upper()
        allowed_views = (
            Image.MARKING_VIEW_CHOICES
            if target_type == Image.SUBJECT_MARKING
            else Image.COVER_VIEW_CHOICES
        )
        if image_view not in allowed_views:
            return Response(
                {"image_view": [f"Must be one of {allowed_views} for this subject."]},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Keep the crop beside its source so media stays sorted by state.
        subdir = str(Path(source.storage_filename).parent).strip("/.")
        storage_name = f"{uuid.uuid4().hex}.png"
        if subdir:
            storage_name = f"{subdir}/{storage_name}"
        destination_path = Path(settings.MEDIA_ROOT) / storage_name
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        destination_path.write_bytes(content)

        with transaction.atomic():
            if destination is not None:
                # Re-checked inside the transaction: the Marking must still be
                # imageless, and the crop becomes its first (default) image.
                if Image.objects.select_for_update().filter(
                    subject_type=target_type, subject_id=target_id
                ).exists():
                    destination_path.unlink(missing_ok=True)
                    return Response(
                        {"detail": "Marking {} already has an image.".format(target_id)},
                        status=status.HTTP_409_CONFLICT,
                    )
                display_order = 0
            else:
                # Appended, never promoted to default: an editor decides which
                # image represents the record using the existing reorder controls.
                max_order = Image.objects.filter(
                    subject_type=target_type,
                    subject_id=target_id,
                ).aggregate(max_order=Max("display_order"))["max_order"]
                display_order = (max_order or 0) + 1
            cropped = Image.objects.create(
                subject_type=target_type,
                subject_id=target_id,
                original_filename=source.original_filename[:255],
                storage_filename=storage_name,
                image_view=image_view,
                image_description=(request.data.get("image_description") or "").strip(),
                is_tracing=source.is_tracing,
                display_order=display_order,
                cropped_from=source,
                uploaded_by=request.user,
                created_by=request.user,
                modified_by=request.user,
                **metadata,
            )

        serializer = self.get_serializer(cropped)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[IsEditorOrAdminWrite, IsResponsibleForImageSubject],
    )
    def rotate(self, request, pk=None):
        """Turn a Marking or Cover image clockwise by any angle, in place.

        Trello T66: Editors asked for an easy way to fix a marking scanned on
        its side; Ian extended it to Cover images on 2026-10-19. Unlike a crop,
        the rotated image takes the original's place (same row, position, view
        and caption), so a sideways default image is fixed rather than joined
        by a second copy. The pixels go to a new file so the new URL defeats
        the 30-day /media/ cache; the previous file is never deleted and is
        named in the audit row on the image's Marking or Cover.

        Workspace issue #193 (Reese, 2026-10-19) replaced quarter turns with a
        free angle set by dragging a rotate handle. Right angles stay exact
        pixel moves; any other angle grows the canvas with white corners.

        Body: {"angle": number} -- clockwise degrees, any finite value; only
        where it ends up (normalised to -180..180) matters.
        """
        image = self.get_object()
        self.check_object_permissions(request, image)

        angle = _parse_angle(request.data.get("angle"))
        if angle is None:
            return Response(
                {"detail": "angle must be a number of degrees."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if angle == 0:
            return Response(
                {"detail": "Turn the image before saving."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        subject, snapshot, create_version = _image_entry(image)
        if subject is None:
            return Response(
                {"detail": "This image's Entry is not in the catalog."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        previous_subject = (image.subject_type, image.subject_id)
        previous_storage_filename = image.storage_filename
        source_path = Path(settings.MEDIA_ROOT) / previous_storage_filename.lstrip("/")
        # storage_filename is editable in the admin, so confirm the resolved
        # path is still inside MEDIA_ROOT before reading it.
        media_root = Path(settings.MEDIA_ROOT).resolve()
        try:
            resolved = source_path.resolve(strict=True)
            resolved.relative_to(media_root)
        except (OSError, ValueError):
            return Response(
                {"detail": "Source image file is missing."},
                status=status.HTTP_404_NOT_FOUND,
            )

        try:
            content = rotate_image_bytes(resolved.read_bytes(), image.mime_type, angle)
        except RotateError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        metadata = extract_image_metadata(content, "image/png")
        if metadata is None:
            return Response(
                {"detail": "Rotated image could not be encoded."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Keep the rotated file beside its source so media stays sorted by state.
        # Built from the resolved source, already confirmed inside MEDIA_ROOT,
        # so an admin-edited storage_filename cannot place it elsewhere.
        destination_path = resolved.parent / f"{uuid.uuid4().hex}.png"
        storage_name = destination_path.relative_to(media_root).as_posix()
        destination_path.write_bytes(content)

        with transaction.atomic():
            image = Image.objects.select_for_update().get(pk=image.pk)
            if (
                image.storage_filename != previous_storage_filename
                or (image.subject_type, image.subject_id) != previous_subject
            ):
                # Another editor changed or moved this image while it was being
                # turned. A move would log the turn on the wrong Entry, and the
                # permission check above was made against the old one.
                destination_path.unlink(missing_ok=True)
                return Response(
                    {"detail": "This image changed while it was being rotated. Reload and try again."},
                    status=status.HTTP_409_CONFLICT,
                )
            before = snapshot(subject)
            image.storage_filename = storage_name
            for field, value in metadata.items():
                setattr(image, field, value)
            image.modified_by = request.user
            image.save()
            txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_IMAGE_ROTATED,
                actor=request.user,
                marking=subject if isinstance(subject, Marking) else None,
                cover=subject if isinstance(subject, Cover) else None,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before,
                after_payload=snapshot(subject),
                extra_payload={
                    "image_id": image.pk,
                    "angle": angle,
                    "previous_storage_filename": previous_storage_filename,
                },
            )
            create_version(subject, txn, request.user)

        serializer = self.get_serializer(image)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[IsEditorOrAdminWrite, IsResponsibleForImageSubject],
    )
    def caption(self, request, pk=None):
        """Change a saved image's caption (Trello T87).

        Its own action rather than a PATCH so the change is logged: PATCH also
        carries reorder and set-default, and writes no history. The Marking or
        Cover the image belongs to gets an "Image caption changed" entry with
        the previous and new caption, plus a version snapshot.

        Body: {"image_description": "<caption>"}; an empty value clears it.
        """
        image = self.get_object()
        self.check_object_permissions(request, image)

        raw = request.data.get("image_description", "")
        if not isinstance(raw, str):
            return Response(
                {"detail": "image_description must be text."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        caption = raw.strip()
        if len(caption) > MAX_IMAGE_DESCRIPTION_LENGTH:
            return Response(
                {"detail": f"Caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            # Lock first, then check and resolve against the locked row, so a
            # concurrent move cannot log this change on the wrong Entry.
            image = Image.objects.select_for_update().get(pk=image.pk)
            self.check_object_permissions(request, image)
            subject, snapshot, create_version = _image_entry(image)
            if subject is None:
                return Response(
                    {"detail": "This image's Entry is not in the catalog."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            previous = image.image_description or ""
            if previous != caption:
                before = snapshot(subject)
                image.image_description = caption
                image.modified_by = request.user
                image.save(update_fields=["image_description", "modified_by", "modified_date"])
                txn = log_submission_transaction(
                    action=SubmissionTransaction.ACTION_IMAGE_CAPTION_CHANGED,
                    actor=request.user,
                    marking=subject if isinstance(subject, Marking) else None,
                    cover=subject if isinstance(subject, Cover) else None,
                    source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                    before_payload=before,
                    after_payload=snapshot(subject),
                    extra_payload={
                        "image_id": image.pk,
                        "previous_caption": previous,
                        "caption": caption,
                    },
                )
                create_version(subject, txn, request.user)

        serializer = self.get_serializer(image)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def perform_update(self, serializer):
        # Moving an image to another subject (issue #48) has the same
        # default-image bookkeeping needs as deletion: the source subject may
        # lose its display_order=0 row, and the moved image must not collide
        # with the target's existing default. Ordinary metadata updates skip
        # all of this.
        old_subject = (
            serializer.instance.subject_type,
            serializer.instance.subject_id,
        )
        target_type = serializer.validated_data.get("subject_type", old_subject[0])
        target_id = serializer.validated_data.get("subject_id", old_subject[1])
        if not user_is_responsible_for_subject(self.request.user, target_type, target_id):
            raise PermissionDenied("You are not responsible for the destination Entry.")
        with transaction.atomic():
            instance = serializer.save(modified_by=self.request.user)
            new_subject = (instance.subject_type, instance.subject_id)
            if new_subject == old_subject:
                return
            target_siblings = Image.objects.filter(
                subject_type=new_subject[0],
                subject_id=new_subject[1],
            ).exclude(pk=instance.pk)
            if target_siblings.exists():
                max_order = target_siblings.aggregate(
                    max_order=Max("display_order")
                )["max_order"]
                instance.display_order = (max_order or 0) + 1
            else:
                instance.display_order = 0
            instance.save(update_fields=["display_order", "modified_date"])

            source_siblings = Image.objects.filter(
                subject_type=old_subject[0],
                subject_id=old_subject[1],
            ).order_by("display_order", "image_id")
            if not source_siblings.filter(display_order=0).exists():
                next_default = source_siblings.first()
                if next_default is not None:
                    next_default.display_order = 0
                    next_default.modified_by = self.request.user
                    next_default.save(
                        update_fields=["display_order", "modified_by", "modified_date"]
                    )

    def perform_destroy(self, instance):
        # "Default image" is implicit: for a given (subject_type, subject_id),
        # the main image is whichever row has the lowest (display_order,
        # image_id) -- see MarkingSerializer.get_main_image. Tracings live in
        # the same set, they are not a separate subject. After deleting an
        # image, if no row in that subject still has display_order=0, promote
        # the next-lowest row so a stable default exists.
        subject_type = instance.subject_type
        subject_id = instance.subject_id
        with transaction.atomic():
            super().perform_destroy(instance)
            siblings = Image.objects.filter(
                subject_type=subject_type,
                subject_id=subject_id,
            ).order_by("display_order", "image_id")
            if not siblings.filter(display_order=0).exists():
                next_default = siblings.first()
                if next_default is not None:
                    next_default.display_order = 0
                    next_default.modified_by = self.request.user
                    next_default.save(update_fields=["display_order", "modified_by", "modified_date"])


###################################################################################################
## Citation (subject_type COVER | MARKING)
###################################################################################################
class CitationViewSet(viewsets.ModelViewSet):
    queryset = Citation.objects.all().select_related("reference_work")
    serializer_class = CitationSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ["reference_work", "subject_type", "subject_id"]
    search_fields = ["catalog_number", "citation_detail", "reference_work__title"]
    ordering_fields = ["reference_work", "subject_type", "subject_id", "created_date"]
    ordering = ["reference_work", "subject_type", "subject_id"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


###################################################################################################
## Cover, DateSeen, CoverValuation, CoverMarking
###################################################################################################
class CoverV2ViewSet(viewsets.ModelViewSet):
    queryset = Cover.objects.all().select_related("color")
    serializer_class = CoverSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["color", "type", "has_adhesive", "is_institutional"]
    ordering_fields = ["id", "code", "created_date"]
    ordering = ["id"]
    # No raw DELETE: removing a cover goes through the audited, reversible
    # POST /covers/<pk>/remove/ (recycle bin) action instead. Custom POST
    # actions (remove, restore, restore-version) are unaffected by this.
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    def get_object(self):
        try:
            return super().get_object()
        except Http404:
            # The default manager hides removed covers. Allow ONLY the editor
            # responsible for this cover (or a superuser) to load a removed
            # cover on the detail page so they can restore it. Detail (retrieve)
            # reads only; every other caller keeps getting 404.
            if self.action != "retrieve":
                raise
            cover = (
                Cover.all_objects
                .select_related("color")
                .filter(pk=self.kwargs[self.lookup_field])
                .first()
            )
            if cover and _user_is_responsible_for_cover(self.request.user, cover):
                self.check_object_permissions(self.request, cover)
                return cover
            raise

    def perform_create(self, serializer):
        cover = serializer.save(created_by=self.request.user, modified_by=self.request.user)
        after_snapshot = build_cover_snapshot(cover)
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_RECORD_CREATE,
            actor=self.request.user,
            cover=cover,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload={},
            after_payload=after_snapshot,
        )
        create_cover_version(cover, txn, self.request.user)

    def perform_update(self, serializer):
        before_snapshot = build_cover_snapshot(serializer.instance)
        cover = serializer.save(modified_by=self.request.user)
        after_snapshot = build_cover_snapshot(cover)
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_RECORD_UPDATE,
            actor=self.request.user,
            cover=cover,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before_snapshot,
            after_payload=after_snapshot,
        )
        create_cover_version(cover, txn, self.request.user)

    @action(detail=True, methods=["post"], url_path="remove", permission_classes=[IsAuthenticated])
    def remove(self, request, pk=None):
        """
        Soft-REMOVE this cover into the recycle bin. The Cover row is not
        mutated or deleted; a CoverRecycleBin sidecar row is created, which
        causes the default manager to hide it. Reversible via restore.
        Permitted for the editor responsible for the cover (via its linked
        markings' regions), or a superuser. Optional JSON body: {"reason": "..."}.
        """
        cover = Cover.all_objects.filter(pk=pk).select_related("color").first()
        if not cover:
            return Response({"detail": "Cover not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_cover(request.user, cover):
            return Response(
                {"detail": "You are not allowed to remove this cover."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if CoverRecycleBin.objects.filter(cover=cover).exists():
            return Response(
                {"detail": "Cover is already in the recycle bin."},
                status=status.HTTP_409_CONFLICT,
            )
        reason = ""
        if isinstance(request.data, dict):
            reason = (request.data.get("reason") or "").strip()
        with transaction.atomic():
            log_cover_removed(cover, request.user, reason)
            CoverRecycleBin.objects.create(
                cover=cover, removed_by=request.user, reason=reason
            )
        return Response(
            {"detail": "Cover removed.", "coverId": cover.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore", permission_classes=[IsAuthenticated])
    def restore(self, request, pk=None):
        """
        Restore this cover from the recycle bin by deleting its CoverRecycleBin
        sidecar row. Permitted for the editor responsible for the cover (via its
        linked markings' regions), or a superuser.
        """
        cover = Cover.all_objects.filter(pk=pk).select_related("color").first()
        if not cover:
            return Response({"detail": "Cover not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_cover(request.user, cover):
            return Response(
                {"detail": "You are not allowed to restore this cover."},
                status=status.HTTP_403_FORBIDDEN,
            )
        entry = CoverRecycleBin.objects.filter(cover=cover).first()
        if not entry:
            return Response(
                {"detail": "Cover is not in the recycle bin."},
                status=status.HTTP_404_NOT_FOUND,
            )
        with transaction.atomic():
            entry.delete()
            log_cover_restored(cover, request.user)
        return Response(
            {"detail": "Cover restored.", "coverId": cover.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="recycle-bin", permission_classes=[IsAuthenticated])
    def recycle_bin(self, request):
        """
        List covers currently in the recycle bin (removed), scoped to the
        regions the editor is responsible for (derived from each cover's linked
        markings); superusers see all. Uses Cover.all_objects since the default
        manager hides removed rows.
        """
        user = request.user
        if not user_can_review_submissions(user):
            return Response(
                {"detail": "You are not allowed to view the recycle bin."},
                status=status.HTTP_403_FORBIDDEN,
            )
        qs = (
            Cover.all_objects.filter(recycle_bin_entry__isnull=False)
            .select_related("color")
            .order_by("-recycle_bin_entry__removed_at")
        )
        if not user.is_superuser:
            assigned_regions = _get_user_assigned_regions(user)
            if assigned_regions.exists():
                qs = qs.filter(
                    cover_markings__marking__post_office__post_office_regions__region__in=assigned_regions
                ).distinct()
            else:
                qs = qs.none()
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = self.get_serializer(qs, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=["get"], url_path="changelog", permission_classes=[IsAuthenticated])
    def changelog(self, request, pk=None):
        # Use all_objects so a removed (recycle-binned) cover's history stays
        # viewable; the default manager would 404 it. Responsibility is checked
        # explicitly below.
        cover = Cover.all_objects.filter(pk=pk).first()
        if not cover:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_cover(request.user, cover):
            return Response(
                {"detail": "You are not allowed to view changelog for this record."},
                status=status.HTTP_403_FORBIDDEN,
            )

        def _summary(snap):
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

        # Covers have no submission FK link, so filter on the cover FK only.
        txns = list(
            SubmissionTransaction.objects.filter(cover=cover)
            .select_related("actor", "submission")
            .order_by("-created_at", "-id")
            .distinct()
        )
        versions = list(
            CoverVersion.objects.filter(cover=cover)
            .select_related("created_by", "transaction")
            .order_by("-version_no")
        )
        version_no_by_txn_id = {
            v.transaction_id: v.version_no for v in versions if v.transaction_id is not None
        }
        txn_by_id = {txn.id: txn for txn in txns}
        action_labels = dict(SubmissionTransaction.ACTION_CHOICES)

        events = []
        for txn in txns:
            actor_name = None
            actor_email = None
            if txn.actor:
                actor_email = (getattr(txn.actor, "email", "") or "").strip() or None
                actor_name = (
                    txn.actor.get_username()
                    or actor_email
                    or str(txn.actor.pk)
                )
            events.append(
                {
                    "event_id": txn.id,
                    "transaction_uuid": str(txn.transaction_uuid),
                    "timestamp": txn.created_at,
                    "action": txn.action,
                    "action_label": action_labels.get(txn.action, txn.action.replace("_", " ").title()),
                    "actor": actor_name,
                    "actor_email": actor_email,
                    "source": txn.source,
                    "submission_id": txn.submission_id,
                    "version_no": version_no_by_txn_id.get(txn.id),
                    "diff": txn.diff_payload or [],
                    "caption_change": _caption_change(txn),
                    "summary": f"{action_labels.get(txn.action, txn.action)} by {actor_email or actor_name or 'system'}",
                }
            )

        approved_actions = {
            SubmissionTransaction.ACTION_APPROVE,
            SubmissionTransaction.ACTION_CATALOG_DIRECT_EDIT,
            SubmissionTransaction.ACTION_RESTORE_VERSION,
        }
        version_rows = []
        approved_version_rows = []
        for version in versions:
            created_by_name = None
            if version.created_by:
                created_by_name = (
                    version.created_by.get_username()
                    or getattr(version.created_by, "email", "")
                    or str(version.created_by.pk)
                )
            txn = txn_by_id.get(version.transaction_id) if version.transaction_id is not None else None
            txn_action = txn.action if txn else None
            row = {
                "version_no": version.version_no,
                "created_at": version.created_at,
                "created_by": created_by_name,
                "transaction_id": version.transaction_id,
                "action": txn_action,
                "action_label": (
                    action_labels.get(txn_action, str(txn_action).replace("_", " ").title())
                    if txn_action
                    else None
                ),
                "snapshot": _summary(version.snapshot),
            }
            version_rows.append(row)
            if txn_action in approved_actions:
                approved_version_rows.append(row)

        return Response(
            {
                "cover_id": cover.pk,
                "events": events,
                "versions": version_rows,
                "approved_versions": approved_version_rows,
            }
        )

    @action(detail=True, methods=["get"], url_path="restore-preview", permission_classes=[IsAuthenticated])
    def restore_preview(self, request, pk=None):
        """What restoring a version would change, without writing (Trello T74)."""
        cover = self.get_object()
        if not _user_is_responsible_for_cover(request.user, cover):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        version, error = _version_for_restore(
            CoverVersion, {"cover": cover}, request.query_params.get("version_no")
        )
        if error:
            return error
        plan, error = _restore_plan_response(plan_cover_restore, cover, version, request.user)
        if error:
            return error
        return Response(preview_payload(plan, version, _version_action_label(version)))

    @action(detail=True, methods=["post"], url_path="restore-version", permission_classes=[IsAuthenticated])
    def restore_version(self, request, pk=None):
        cover = self.get_object()
        if not _user_is_responsible_for_cover(request.user, cover):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        restore_from, error = _version_for_restore(
            CoverVersion, {"cover": cover}, (request.data or {}).get("version_no")
        )
        if error:
            return error
        # One transaction holds the row lock, the plan, the before-snapshot, the
        # apply and the history rows, so they all describe one consistent state;
        # a concurrent request waits for the lock and then plans against the
        # restored row. A constraint refusing the restored rows rolls everything
        # back and answers 409.
        try:
            with transaction.atomic():
                cover = Cover.objects.select_for_update().get(pk=cover.pk)
                plan, error = _restore_plan_response(plan_cover_restore, cover, restore_from, request.user)
                if error:
                    return error
                before_snapshot = build_cover_snapshot(cover)
                apply_restore_plan(plan, request.user)
                cover.refresh_from_db()
                after_snapshot = build_cover_snapshot(cover)
                txn = log_submission_transaction(
                    action=SubmissionTransaction.ACTION_RESTORE_VERSION,
                    actor=request.user,
                    cover=cover,
                    source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                    before_payload=before_snapshot,
                    after_payload=after_snapshot,
                    extra_payload={
                        "restored_from_version_no": restore_from.version_no,
                        "limitations": plan.limitations,
                        "relationships": plan.relationship_counts(),
                    },
                )
                new_version = create_cover_version(cover, txn, request.user)
        except (DatabaseError, DjangoValidationError):
            return Response({"detail": RESTORE_FAILED_DETAIL}, status=status.HTTP_409_CONFLICT)
        return Response(
            {
                "detail": f"Record restored from version {restore_from.version_no}.",
                "restored_from_version_no": restore_from.version_no,
                "new_version_no": new_version.version_no,
                "limitations": plan.limitations,
                "relationships": plan.relationship_counts(),
            },
            status=status.HTTP_200_OK,
        )


class DateSeenViewSet(viewsets.ModelViewSet):
    """Date observations for a Cover or a Marking.

    DateSeen is polymorphic. Clients filter by `subject_type=COVER|MARKING`
    plus `subject_id=<pk>` to retrieve the date observations for a given
    cover or marking.

    Writes are region-scoped to the subject and fully audited (issue #128).
    Reads stay open: `dates_seen` is already public through
    CoverSerializer.get_dates_seen and the marking serializers, so narrowing
    the queryset here would be a user-visible change unrelated to the fix.

    Three things a future caller should know:

    * A COVER-subject date change is logged against the cover only.
      SubmissionTransaction.marking is a single FK, so with N linked markings
      there is no non-arbitrary one to pick. The linked markings' cached date
      ranges still move (signals.py); the event just shows up in the cover's
      changelog rather than each marking's.
    * Each write emits one transaction and one version row, matching
      MarkingViewSet. Issue #107 shipped as one row per editor click (the
      Dates seen card on the marking page), so N versions for N clicks is by
      design. If a bulk date editor ever ships, the answer is a batch endpoint
      writing one transaction and one version per submit, not per-row
      suppression here. Date events are logged as date_seen_added/changed/
      removed so the changelog never reads "Record deleted" for a date.
    * Version snapshots capture dates_seen (audit.py:69-78) and, since
      Trello T74, restoring a version reconciles the date rows to the
      snapshot (common.version_restore), alongside images and citations.
      Each such restore is one transaction and one version row of its own.
    """

    queryset = DateSeen.objects.all()
    serializer_class = DateSeenSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForDateSeenSubject]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["subject_type", "subject_id", "granularity"]
    ordering_fields = ["date", "date_year", "date_month", "date_day", "created_date"]
    ordering = ["subject_type", "subject_id", "date", "date_year", "date_month", "date_day"]

    def _resolve_subject(self, subject_type, subject_id):
        """The parent Marking or Cover, or None if the row is orphaned.

        There is no cascade from Marking/Cover down to DateSeen, so a row can
        outlive its subject. `all_objects` keeps recycle-binned parents visible.
        """
        if subject_type == DateSeen.SUBJECT_MARKING:
            return Marking.all_objects.filter(pk=subject_id).first()
        if subject_type == DateSeen.SUBJECT_COVER:
            return Cover.all_objects.filter(pk=subject_id).first()
        return None

    def _assert_responsible(self, subject_type, subject_id):
        """Region check for CREATE, which has no object for DRF to check.

        IsResponsibleForDateSeenSubject covers PUT/PATCH/DELETE via
        has_object_permission; DRF never calls it on create, so the same
        predicate is applied here against validated_data.
        """
        if user_is_responsible_for_subject(self.request.user, subject_type, subject_id):
            return
        # A cover with no linked markings has no region at all, so
        # _user_is_responsible_for_cover denies everyone but a superuser. That
        # reads as an inexplicable 403 unless we say so. Issue #107 should
        # order its UI so the marking link comes first.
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
        """Write the transaction and version row for one date mutation.

        An orphaned subject gets a transaction with no parent FK -- the row
        identity lives in extra_payload -- and no version row, since
        MarkingVersion.marking / CoverVersion.cover are both required.
        """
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

    # The duplicate check lives in DateSeenSerializer.validate() and returns a
    # 400 with a message. These two are the race backstop for the window
    # between that check and the INSERT -- without them a concurrent duplicate
    # is a 500. The catch has to sit outside perform_*'s atomic block: a
    # broken transaction cannot be recovered from inside one.
    #
    # Matched on the constraint name, NOT bare `except IntegrityError`. The
    # atomic block also writes a MarkingVersion/CoverVersion, and
    # create_*_version reads max(version_no) then inserts against a
    # unique_together -- so two concurrent edits to the same subject raise
    # IntegrityError from the *version* row. Swallowing that as "duplicate
    # date" would report a failure that did not happen and hide one that did.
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
        # The serializer refuses subject changes, so before and after hang off
        # the same parent and one snapshot pair tells the whole story.
        subject_type = serializer.instance.subject_type
        subject_id = serializer.instance.subject_id
        with transaction.atomic():
            # Resolved once: the subject row itself is untouched by a date
            # edit, and the snapshot builders re-query the child collections.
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


class CoverValuationViewSet(viewsets.ModelViewSet):
    queryset = CoverValuation.objects.all().select_related("cover")
    serializer_class = CoverValuationSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = ["cover"]
    ordering_fields = ["appraisal_date", "amt"]
    ordering = ["-appraisal_date"]
    # DELETE is intentionally not exposed; closing the unaudited hard-delete
    # path. No sanctioned valuation-removal flow is in scope; valuations are
    # edited rather than deleted.
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class CoverMarkingViewSet(viewsets.ModelViewSet):
    # DateSeen is polymorphic and has no FK back to Cover, so we can no longer
    # prefetch it as a reverse relation. CoverSerializer.get_dates_seen issues
    # its own query per cover; if that becomes a hotspot, swap in a
    # Prefetch('dates_seen', queryset=DateSeen.objects.filter(subject_type='COVER'))
    # gated through a custom helper or override get_queryset to attach the rows.
    queryset = (
        CoverMarking.objects.all()
        .select_related("cover", "cover__color", "marking", "reviewer")
    )
    serializer_class = CoverMarkingSerializer
    permission_classes = [IsEditorOrAdminWrite]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_class = CoverMarkingFilter
    ordering_fields = ["id", "created_date", "reviewed_at"]
    ordering = ["id"]
    # DELETE is intentionally not exposed. Unlinking a cover from a marking has
    # no sanctioned flow yet; deferred to the same later PR as cover deletion.
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]

    def get_queryset(self):
        qs = (
            CoverMarking.objects.all()
            .select_related("cover", "cover__color", "marking", "reviewer")
            .prefetch_related("marking__post_office__post_office_regions__region")
        )
        # Hide links whose cover is in the recycle bin. select_related("cover")
        # joins the Cover table directly, bypassing Cover's default manager (which
        # hides removed rows), so a soft-removed cover would otherwise still show
        # as associated on the marking detail / submission review pages.
        # EXCEPTION: when the caller asks for one specific cover's links
        # (?cover=...), do not apply this filter -- the cover detail page must
        # still show what a removed cover was associated with so an editor can
        # restore it in context.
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
                Marking.objects.filter(pk=mid)
                .select_related("post_office")
                .prefetch_related("post_office__post_office_regions__region")
                .first()
            )
            if not marking:
                return qs.none()
            qs = qs.filter(marking_id=mid)
            if not user.is_authenticated:
                return qs.filter(review_status=CoverMarking.REVIEW_APPROVED)
            if _user_is_responsible_for_marking(user, marking):
                return qs
            return qs.filter(
                Q(review_status=CoverMarking.REVIEW_APPROVED) | Q(created_by_id=user.id)
            )

        # ?cover=<id>: the public cover detail page lists the markings linked
        # to one cover. Same visibility as the ?marking= branch above:
        #   - anonymous: approved links only
        #   - editor responsible for the cover: every link
        #   - anyone else signed in: approved links plus their own
        # Only the responsible editor keeps the recycle-bin exception from the
        # top of this method; everyone else sees nothing for a removed cover,
        # matching the 404 its detail endpoint gives them.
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
            region_ids = list(
                Region.objects.filter(collection__id__in=user_assigned_collection_ids(user)).values_list(
                    "pk", flat=True
                )
            )
            if not region_ids:
                return qs.filter(created_by=user)
            return qs.filter(
                Q(created_by=user)
                | Q(marking__post_office__post_office_regions__region_id__in=region_ids)
            ).distinct()
        return qs.filter(created_by=user)

    def perform_create(self, serializer):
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
        serializer.save(modified_by=self.request.user)

    @action(detail=True, methods=["post"], url_path="remove", permission_classes=[IsAuthenticated])
    def remove(self, request, pk=None):
        """
        Sanctioned unlink of a cover-marking association. A CoverMarking is a
        pure junction with no standalone history table, so unlink is an audited
        hard delete with a tombstone SubmissionTransaction (same shape as draft
        deletion), not a soft sidecar. Permitted for the editor responsible for
        the junction's marking region, or a superuser.
        """
        cm = (
            CoverMarking.objects.filter(pk=pk)
            .select_related("cover", "marking__post_office")
            .first()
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
            {"detail": "Cover-marking unlinked.", "coverMarkingId": int(pk)},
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

    @action(detail=True, methods=["post"], url_path="resubmit")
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
        before = {"review_status": cm.review_status}
        cm.review_status = CoverMarking.REVIEW_PENDING
        cm.reviewer = None
        cm.review_notes = ""
        cm.reviewed_at = None
        cm.modified_by = request.user
        cm.save(
            update_fields=["review_status", "reviewer", "review_notes", "reviewed_at", "modified_by", "modified_date"]
        )
        log_submission_transaction(
            action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
            actor=request.user,
            submission=None,
            marking=cm.marking,
            source=SubmissionTransaction.SOURCE_CONTRIBUTOR_PORTAL,
            before_payload=before,
            after_payload={"review_status": cm.review_status},
            extra_payload={"cover_marking_id": cm.pk, "cover_id": cm.cover_id},
        )
        return Response({"detail": "Cover link resubmitted for review.", "review_status": cm.review_status})


###################################################################################################
## Marking (unified TOWNMARK | RATEMARK | AUXMARK)
###################################################################################################
class MarkingViewSet(viewsets.ModelViewSet):
    """
    Unified marking ViewSet. Handles Townmark / Ratemark /
    AuxmarkViewSet. List supports `?type=TOWNMARK|RATEMARK|AUXMARK`
    and the legacy filters preserved on MarkingListFilter.
    """
    pagination_class = MarkingListPagination
    queryset = Marking.objects.all()
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForRegion]
    filter_backends = [DjangoFilterBackend, CitationAwareMarkingSearchFilter, AliasedOrderingFilter]
    filterset_class = MarkingListFilter
    # No raw DELETE: removing a marking goes through the audited, reversible
    # POST /markings/<pk>/remove/ (recycle bin) action instead. Custom POST
    # actions (remove, restore) are unaffected by this restriction.
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]
    search_fields = [
        "code",
        # Search intentionally skips source catalog text. Public searches use
        # display fields plus CitationAwareMarkingSearchFilter's citation union.
        "inscription_txt",
        "desc",
        # `type` holds the stored enum value (TOWNMARK/RATEMARK/AUXMARK), so a
        # search for "ratemark"/"auxmark"/"townmark" finds all markings of that
        # class. icontains on the enum value, not the human label. (#40)
        "type",
        "post_office__post_office_regions__region__name",
        "post_office__name",
        "shape__name",
        "lettering__name",
        "color__name",
    ]
    # Retired `?ordering=` spellings, kept working for bookmarked search URLs.
    # They must be rewritten rather than merely allowed: DRF matches
    # ordering_fields verbatim, so leaving the junction path in the list would
    # order across post_office_regions again and restore the fan-out. (#103)
    ordering_aliases = {
        "post_office__post_office_regions__region__name": "primary_region_name",
        "post_office__post_office_regions__region__abbrev": "primary_region_abbrev",
    }
    ordering_fields = [
        # Location / identity. Annotations, not junction paths -- see
        # _primary_region_subquery.
        "primary_region_name",
        "primary_region_abbrev",
        "post_office__name",
        "code",
        "type",
        "is_manuscript",
        # Physical/editorial fields
        "shape__name",
        "lettering__name",
        "color__name",
        "width",
        "height",
        # Date range annotations
        "earliest_seen",
        "latest_seen",
        # Stable fallback
        "id",
    ]
    default_ordering = [
        "primary_region_name",
        "is_manuscript",
        "post_office__name",
        "earliest_seen",
        # A unique final key is not optional under LIMIT/OFFSET. Without it,
        # rows that tie on everything above can swap places between one page
        # request and the next, so a marking is served twice and another never
        # at all -- independent of the fan-out, and the failure reported in
        # DRF issue #6886. The frontend already appends `id`; every other
        # client was relying on luck.
        "id",
    ]

    @property
    def ordering(self):
        """Issue #123 -- interleave cross-listed markings when a state is filtered.

        This is a PROPERTY, not a method, because DRF resolves the default sort
        with `getattr(view, "ordering")` and never calls a method.

        The default leads with `primary_region_name`, which is the marking's
        OWN state. Under `?state=Virginia` that buries every cross-listed West
        Virginia marking after all 4,066 Virginia ones -- around page 41 of 51
        at live counts, which is indistinguishable from not showing them.

        With a state filter active, drop that key so `post_office__name` leads
        and Berkeley Springs sits beside Berryville. This SWAPS the leading
        key; it does not add a path across post_office_regions, which would
        reintroduce the #113 fan-out. `id` stays the unique final key
        (DRF #6886, force-appended in AliasedOrderingFilter.get_ordering).
        """
        default = list(self.default_ordering)
        request = getattr(self, "request", None)
        if request is None:
            return default
        params = request.query_params
        if not str(params.get("state") or "").strip():
            return default
        # An explicit ?ordering= is the user's choice; never override it.
        if params.get("ordering"):
            return default
        return [key for key in default if key != "primary_region_name"]

    def get_queryset(self):
        return _marking_list_queryset()

    @extend_schema(responses=inline_serializer(
        name="MarkingCount", fields={"count": serializers.IntegerField(min_value=0)},
    ))
    @action(detail=False, methods=["get"])
    def count(self, request):
        return Response({"count": Marking.objects.count()})

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        # Sort only IDs and required sort keys. Display annotations and wide
        # catalog text must not be computed for every match before LIMIT.
        page_ids = self.paginate_queryset(queryset.values_list("pk", flat=True))
        rows = self.get_queryset().filter(pk__in=page_ids).order_by().prefetch_related(None)
        rows = rows.prefetch_related(
            Prefetch(
                "post_office__post_office_regions",
                queryset=PostOfficeRegion.primary_links(),
                to_attr="_primary_region_links",
            ),
            Prefetch(
                "post_office__post_office_regions",
                queryset=PostOfficeRegion.county_links(),
                to_attr="_county_region_links",
            ),
        )
        by_id = {row.pk: row for row in rows}
        for row in by_id.values():
            row._marking_images = []
        for image in Image.objects.filter(
            subject_type=Image.SUBJECT_MARKING, subject_id__in=by_id,
        ).order_by("display_order", "image_id"):
            by_id[image.subject_id]._marking_images.append(image)
        # Preserve the selected page's order. A concurrent removal may hide
        # a selected row before the second query; do not bring it back.
        page = [by_id[pk] for pk in page_ids if pk in by_id]
        return self.get_paginated_response(self.get_serializer(page, many=True).data)

    def get_object(self):
        try:
            return super().get_object()
        except Http404:
            # The default manager hides removed markings. Allow ONLY the editor
            # responsible for this marking's region (or a superuser) to load a
            # removed marking on the detail page so they can restore it. Detail
            # (retrieve) reads only; every other caller keeps getting 404.
            if self.action != "retrieve":
                raise
            marking = (
                Marking.all_objects
                .select_related("post_office", "shape", "lettering", "color")
                .prefetch_related("post_office__post_office_regions__region")
                .filter(pk=self.kwargs[self.lookup_field])
                .first()
            )
            if marking and _user_is_responsible_for_marking(self.request.user, marking):
                self.check_object_permissions(self.request, marking)
                return marking
            raise

    def get_serializer_class(self):
        if self.action == "list":
            return MarkingListSerializer
        return MarkingSerializer

    def perform_create(self, serializer):
        marking = serializer.save(created_by=self.request.user, modified_by=self.request.user)
        after_snapshot = build_marking_snapshot(marking)
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_RECORD_CREATE,
            actor=self.request.user,
            submission=getattr(marking, "submission", None),
            marking=marking,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload={},
            after_payload=after_snapshot,
        )
        create_marking_version(marking, txn, self.request.user)

    def perform_update(self, serializer):
        before_snapshot = build_marking_snapshot(serializer.instance)
        marking = serializer.save(modified_by=self.request.user)
        after_snapshot = build_marking_snapshot(marking)
        txn = log_submission_transaction(
            action=SubmissionTransaction.ACTION_RECORD_UPDATE,
            actor=self.request.user,
            submission=getattr(marking, "submission", None),
            marking=marking,
            source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
            before_payload=before_snapshot,
            after_payload=after_snapshot,
        )
        create_marking_version(marking, txn, self.request.user)

    @action(detail=True, methods=["post"], url_path="remove", permission_classes=[IsAuthenticated])
    def remove(self, request, pk=None):
        """
        Soft-REMOVE this marking into the recycle bin. The Marking row is not
        mutated or deleted; a MarkingRecycleBin sidecar row is created, which
        causes the default manager to hide it. Reversible via restore.
        Permitted for the editor responsible for the marking's region, or a
        superuser. Optional JSON body: {"reason": "..."}.
        """
        marking = (
            Marking.all_objects.filter(pk=pk).select_related("post_office").first()
        )
        if not marking:
            return Response({"detail": "Marking not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_marking(request.user, marking):
            return Response(
                {"detail": "You are not allowed to remove this marking."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if MarkingRecycleBin.objects.filter(marking=marking).exists():
            return Response(
                {"detail": "Marking is already in the recycle bin."},
                status=status.HTTP_409_CONFLICT,
            )
        reason = ""
        if isinstance(request.data, dict):
            reason = (request.data.get("reason") or "").strip()
        with transaction.atomic():
            log_marking_removed(marking, request.user, reason)
            MarkingRecycleBin.objects.create(
                marking=marking, removed_by=request.user, reason=reason
            )
        return Response(
            {"detail": "Marking removed.", "markingId": marking.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore", permission_classes=[IsAuthenticated])
    def restore(self, request, pk=None):
        """
        Restore this marking from the recycle bin by deleting its
        MarkingRecycleBin sidecar row. Permitted for the editor responsible for
        the marking's region, or a superuser.
        """
        marking = (
            Marking.all_objects.filter(pk=pk).select_related("post_office").first()
        )
        if not marking:
            return Response({"detail": "Marking not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_marking(request.user, marking):
            return Response(
                {"detail": "You are not allowed to restore this marking."},
                status=status.HTTP_403_FORBIDDEN,
            )
        entry = MarkingRecycleBin.objects.filter(marking=marking).first()
        if not entry:
            return Response(
                {"detail": "Marking is not in the recycle bin."},
                status=status.HTTP_404_NOT_FOUND,
            )
        with transaction.atomic():
            entry.delete()
            log_marking_restored(marking, request.user)
        return Response(
            {"detail": "Marking restored.", "markingId": marking.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="recycle-bin", permission_classes=[IsAuthenticated])
    def recycle_bin(self, request):
        """
        List markings currently in the recycle bin (removed), scoped to the
        regions the editor is responsible for; superusers see all. Uses
        Marking.all_objects since the default manager hides removed rows.
        Returns the same list shape as the main marking list so the dashboard
        can render the rows with its existing card. Per-row removal metadata
        (who/when/why) lives in the marking changelog.
        """
        user = request.user
        if not user_can_review_submissions(user):
            return Response(
                {"detail": "You are not allowed to view the recycle bin."},
                status=status.HTTP_403_FORBIDDEN,
            )
        qs = (
            Marking.all_objects.filter(recycle_bin_entry__isnull=False)
            .select_related(
                "post_office",
                "shape",
                "lettering",
                "color",
                # Issue #89: every row renders who removed it and why.
                "recycle_bin_entry",
                "recycle_bin_entry__removed_by",
            )
            .prefetch_related("post_office__post_office_regions__region")
            .order_by("-recycle_bin_entry__removed_at")
        )
        if not user.is_superuser:
            assigned_regions = _get_user_assigned_regions(user)
            if assigned_regions.exists():
                qs = qs.filter(
                    post_office__post_office_regions__region__in=assigned_regions
                ).distinct()
            else:
                qs = qs.none()
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = RecycleBinMarkingSerializer(page, many=True, context=self.get_serializer_context())
            return self.get_paginated_response(serializer.data)
        serializer = RecycleBinMarkingSerializer(qs, many=True, context=self.get_serializer_context())
        return Response(serializer.data)

    @action(detail=False, methods=["get"], url_path="my-assigned", permission_classes=[IsAuthenticated])
    def my_assigned(self, request):
        user = request.user
        assigned_regions = _get_user_assigned_regions(user)
        if not assigned_regions.exists():
            empty = self.get_queryset().none()
            page = self.paginate_queryset(empty)
            if page is not None:
                serializer = self.get_serializer(page, many=True)
                return self.get_paginated_response(serializer.data)
            return Response(self.get_serializer(empty, many=True).data)
        qs = self.get_queryset().filter(
            post_office__post_office_regions__region__in=assigned_regions
        ).distinct().order_by("-created_date")
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=False, methods=["get"], url_path="my-submissions", permission_classes=[IsAuthenticated])
    def my_submissions(self, request):
        user = request.user
        qs = self.get_queryset().filter(submission__contributor=user).order_by("-created_date")
        if not user.is_superuser:
            assigned_regions = _get_user_assigned_regions(user)
            if assigned_regions.exists():
                qs = qs.filter(
                    post_office__post_office_regions__region__in=assigned_regions
                ).distinct()
            else:
                qs = qs.none()
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = self.get_serializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=False, methods=["get"], url_path="similar")
    def similar(self, request):
        """Existing Markings that look like the one a Contributor is typing (T48).

        Advisory input for the submission forms, so it never answers 4xx on
        content: an incomplete or unrecognised form is an empty 200. Read-only
        and public like the list; `/contribute` itself sits behind sign-in.

        Two tiers, from common.matching, the same key as T47's report:
          match    the full NEAR key (state, town key, type, inscription key,
                   shape, colour family) with width/height within 0.5 mm,
                   and the same manuscript flag when the form sent one
          related  same state, town key, type and inscription key only
        `?exclude=<id>` drops the Marking being edited; it is not checked
        against the caller because Marking ids are public already (the list
        endpoint) and excluding one changes nothing but this advisory answer.

        Cost is bounded by resolving the typed town first: the region's post
        offices whose town key matches (the #129 spelling variants meet here,
        exactly as approval's _resolve_post_office does), then only Markings on
        those offices. Richmond, the worst case, is ~150 rows. The primary-
        region annotation then drops a town only historically linked to the
        state ("Account For Historical Regions"); pre-statehood WV listings are
        deliberately not surfaced under VA (#94), as in T47. Marking.objects
        hides recycle-binned rows. No throttle classes are configured; the
        town bound is what keeps this cheap.
        """
        empty = {"results": [], "match_count": 0, "related_count": 0}
        params = request.query_params
        type_ = (params.get("type") or "").strip().upper()
        town = (params.get("town") or "").strip()
        typed_inscription = inscription_key(params.get("inscription"))
        typed_town_key = town_match_key(town)
        if (type_ not in MarkingType.values or not typed_town_key
                or not typed_inscription):
            return Response(empty)
        region = Region.primary_for_state_term(params.get("state"))
        if region is None:
            return Response(empty)

        # The town key is punctuation-blind, which SQL cannot express, so the
        # region's offices (id, name only; ~2,000 rows for VA) are keyed here.
        # Approval's _resolve_post_office pays the same cost per submission.
        office_ids = [
            office_id for office_id, name in
            PostOffice.objects.filter(post_office_regions__region=region)
            .values_list("id", "name")
            if town_match_key(name or "") == typed_town_key
        ]
        if not office_ids:
            return Response(empty)

        rows = Marking.objects.filter(post_office_id__in=office_ids, type=type_)
        exclude_id = _parse_int(params.get("exclude"))
        if exclude_id is not None:
            rows = rows.exclude(pk=exclude_id)
        # Every row of the town is read on purpose: the counts in the response
        # are the whole picture, only the rows are capped.
        rows = rows.annotate(
            primary_region_id=_primary_region_subquery("id"),
            state_abbrev=_primary_region_subquery("abbrev"),
            state_code=_primary_region_subquery("code"),
        ).filter(
            primary_region_id=region.pk,
        ).values(
            *SCAN_FIELDS, "color__hex_val",
        ).order_by("id")

        typed = {
            "state_code": region.code,
            "post_office__name": town,
            "type": type_,
            "inscription_txt": params.get("inscription"),
            "shape_id": _parse_int(params.get("shape")),
            "color__name": (params.get("color") or "").strip() or None,
            "width": _parse_decimal(params.get("width")),
            "height": _parse_decimal(params.get("height")),
        }
        typed_near = near_key(typed)
        typed_related = related_key(typed)
        manuscript_sent = (params.get("is_manuscript") or "").strip().lower()
        typed_manuscript = {"true": True, "false": False}.get(manuscript_sent)

        matches, related = [], []
        for row in rows:
            if related_key(row) != typed_related:
                continue
            is_match = (
                near_key(row) == typed_near
                and sizes_compatible(row, typed)
                and (typed_manuscript is None or row["is_manuscript"] == typed_manuscript)
            )
            (matches if is_match else related).append(row)

        chosen = (matches + related)[:10]
        thumbnails = {}
        if chosen:
            for image in Image.objects.filter(
                subject_type=Image.SUBJECT_MARKING,
                subject_id__in=[row["id"] for row in chosen],
            ).order_by("subject_id", "display_order", "image_id"):
                thumbnails.setdefault(image.subject_id, image_public_url(image, request))

        def _row(row, tier):
            return {
                "id": row["id"],
                "tier": tier,
                "town": row["post_office__name"],
                "state_abbrev": row["state_abbrev"],
                "type": row["type"],
                "inscription": row["inscription_txt"],
                "is_manuscript": row["is_manuscript"],
                "shape_name": row["shape__name"],
                "color_name": row["color__name"],
                "color_hex": row["color__hex_val"],
                "width": _format_decimal(row["width"]),
                "height": _format_decimal(row["height"]),
                "earliest_seen": row["earliest_seen"],
                "latest_seen": row["latest_seen"],
                "main_image_url": thumbnails.get(row["id"]),
            }

        match_ids = {row["id"] for row in matches}
        results = [
            _row(row, "match" if row["id"] in match_ids else "related")
            for row in chosen
        ]
        return Response({
            "results": results,
            "match_count": len(matches),
            "related_count": len(related),
        })

    @action(detail=True, methods=["get"], url_path="changelog", permission_classes=[IsAuthenticated])
    def changelog(self, request, pk=None):
        # Use all_objects so a removed (recycle-binned) marking's history stays
        # viewable; the default manager would 404 it. Responsibility is checked
        # explicitly below.
        marking = Marking.all_objects.filter(pk=pk).first()
        if not marking:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if not _user_is_responsible_for_marking(request.user, marking):
            return Response(
                {"detail": "You are not allowed to view changelog for this record."},
                status=status.HTTP_403_FORBIDDEN,
            )

        def _summary(snap):
            snap = snap if isinstance(snap, dict) else {}
            return {
                "catalog_txt": snap.get("catalog_txt") or "",
                "code": snap.get("code") or "",
                "town": snap.get("town") or "",
                "state": snap.get("state") or "",
                "type": snap.get("type") or "",
                "inscription_txt": snap.get("inscription_txt") or "",
                "desc": snap.get("desc") or "",
                "is_manuscript": bool(snap.get("is_manuscript")),
                "impression": snap.get("impression") or "",
                "is_irreg": snap.get("is_irreg"),
                "shape_id": snap.get("shape_id"),
                "lettering_id": snap.get("lettering_id"),
                "color_id": snap.get("color_id"),
                "date_fmt": snap.get("date_fmt") or "",
                "rate_val": snap.get("rate_val"),
                "width": snap.get("width"),
                "height": snap.get("height"),
            }

        txns = list(
            SubmissionTransaction.objects.filter(
                Q(marking=marking) | Q(submission__marking=marking)
            )
            .select_related("actor", "submission")
            .order_by("-created_at", "-id")
            .distinct()
        )
        versions = list(
            MarkingVersion.objects.filter(marking=marking)
            .select_related("created_by", "transaction")
            .order_by("-version_no")
        )
        version_no_by_txn_id = {
            v.transaction_id: v.version_no for v in versions if v.transaction_id is not None
        }
        txn_by_id = {txn.id: txn for txn in txns}
        action_labels = dict(SubmissionTransaction.ACTION_CHOICES)

        events = []
        for txn in txns:
            actor_name = None
            actor_email = None
            if txn.actor:
                actor_email = (getattr(txn.actor, "email", "") or "").strip() or None
                actor_name = (
                    txn.actor.get_username()
                    or actor_email
                    or str(txn.actor.pk)
                )
            events.append(
                {
                    "event_id": txn.id,
                    "transaction_uuid": str(txn.transaction_uuid),
                    "timestamp": txn.created_at,
                    "action": txn.action,
                    "action_label": action_labels.get(txn.action, txn.action.replace("_", " ").title()),
                    "actor": actor_name,
                    # actor_email is what the editor-facing Record History panel
                    # displays per row. We expose it explicitly (in addition to
                    # the username-fallback "actor" string) because the audit
                    # trail is contractually email-based on the UI side.
                    "actor_email": actor_email,
                    "source": txn.source,
                    "submission_id": txn.submission_id,
                    "version_no": version_no_by_txn_id.get(txn.id),
                    "diff": txn.diff_payload or [],
                    "caption_change": _caption_change(txn),
                    "summary": f"{action_labels.get(txn.action, txn.action)} by {actor_email or actor_name or 'system'}",
                }
            )

        approved_actions = {
            SubmissionTransaction.ACTION_APPROVE,
            SubmissionTransaction.ACTION_CATALOG_DIRECT_EDIT,
            SubmissionTransaction.ACTION_RESTORE_VERSION,
        }
        version_rows = []
        approved_version_rows = []
        for version in versions:
            created_by_name = None
            if version.created_by:
                created_by_name = (
                    version.created_by.get_username()
                    or getattr(version.created_by, "email", "")
                    or str(version.created_by.pk)
                )
            txn = txn_by_id.get(version.transaction_id) if version.transaction_id is not None else None
            txn_action = txn.action if txn else None
            row = {
                "version_no": version.version_no,
                "created_at": version.created_at,
                "created_by": created_by_name,
                "transaction_id": version.transaction_id,
                "action": txn_action,
                "action_label": (
                    action_labels.get(txn_action, str(txn_action).replace("_", " ").title())
                    if txn_action
                    else None
                ),
                "snapshot": _summary(version.snapshot),
            }
            version_rows.append(row)
            if txn_action in approved_actions:
                approved_version_rows.append(row)

        return Response(
            {
                "marking_id": marking.pk,
                "events": events,
                "versions": version_rows,
                "approved_versions": approved_version_rows,
            }
        )

    @action(detail=True, methods=["get"], url_path="restore-preview", permission_classes=[IsAuthenticated])
    def restore_preview(self, request, pk=None):
        """What restoring a version would change, without writing (Trello T74)."""
        marking = self.get_object()
        if not _user_is_responsible_for_marking(request.user, marking):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        version, error = _version_for_restore(
            MarkingVersion, {"marking": marking}, request.query_params.get("version_no")
        )
        if error:
            return error
        plan, error = _restore_plan_response(plan_marking_restore, marking, version, request.user)
        if error:
            return error
        return Response(preview_payload(plan, version, _version_action_label(version)))

    @action(detail=True, methods=["post"], url_path="restore-version", permission_classes=[IsAuthenticated])
    def restore_version(self, request, pk=None):
        marking = self.get_object()
        if not _user_is_responsible_for_marking(request.user, marking):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        restore_from, error = _version_for_restore(
            MarkingVersion, {"marking": marking}, (request.data or {}).get("version_no")
        )
        if error:
            return error
        # One transaction holds the row lock, the plan, the before-snapshot, the
        # apply and the history rows, so they all describe one consistent state;
        # a concurrent request waits for the lock and then plans against the
        # restored row. A constraint refusing the restored rows rolls everything
        # back and answers 409.
        try:
            with transaction.atomic():
                marking = Marking.objects.select_for_update().get(pk=marking.pk)
                plan, error = _restore_plan_response(plan_marking_restore, marking, restore_from, request.user)
                if error:
                    return error
                before_snapshot = build_marking_snapshot(marking)
                apply_restore_plan(plan, request.user)
                marking.refresh_from_db()
                after_snapshot = build_marking_snapshot(marking)
                txn = log_submission_transaction(
                    action=SubmissionTransaction.ACTION_RESTORE_VERSION,
                    actor=request.user,
                    submission=getattr(marking, "submission", None),
                    marking=marking,
                    source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                    before_payload=before_snapshot,
                    after_payload=after_snapshot,
                    extra_payload={
                        "restored_from_version_no": restore_from.version_no,
                        "limitations": plan.limitations,
                        "relationships": plan.relationship_counts(),
                    },
                )
                new_version = create_marking_version(marking, txn, request.user)
        except (DatabaseError, DjangoValidationError):
            return Response({"detail": RESTORE_FAILED_DETAIL}, status=status.HTTP_409_CONFLICT)
        return Response(
            {
                "detail": f"Record restored from version {restore_from.version_no}.",
                "restored_from_version_no": restore_from.version_no,
                "new_version_no": new_version.version_no,
                "limitations": plan.limitations,
                "relationships": plan.relationship_counts(),
            },
            status=status.HTTP_200_OK,
        )


###################################################################################################
## Custom non-router endpoints
###################################################################################################
@extend_schema(
    responses=inline_serializer(
        name="MarkingDateRangeResponse",
        fields={
            "earliest_year": serializers.IntegerField(allow_null=True),
            "latest_year": serializers.IntegerField(allow_null=True),
        },
    )
)
class MarkingDateRangeView(APIView):
    """Earliest and latest observed years across the searchable catalog."""
    permission_classes = [AllowAny]

    def get(self, request):
        agg = Marking.objects.aggregate(
            earliest_year=Min(ExtractYear("earliest_seen")),
            latest_year=Max(ExtractYear("latest_seen")),
        )
        earliest = int(agg["earliest_year"]) if agg["earliest_year"] is not None else None
        latest = int(agg["latest_year"]) if agg["latest_year"] is not None else None
        return Response({"earliest_year": earliest, "latest_year": latest})


###################################################################################################
## Submission viewset
###################################################################################################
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
    """Lift the JSON sort columns out of submitted_data (issue #109).

    Town, state, shape and colour have no columns of their own -- they live in
    the submitted_data blob -- so `?ordering=town` needs them as real SELECT
    expressions. Django emits `submitted_data ->> '$.town'` on MySQL and
    `JSON_UNQUOTE(JSON_EXTRACT(...))` on MariaDB (it branches on
    mysql_is_mariadb; MDEV-13594), so this is valid on both deploy targets.
    Either way it is a full scan, which is fine at queue size -- see
    SubmissionListFilter for the measurements.

    NULLIF is not decoration. An ABSENT key gives SQL NULL, but a key that is
    present and set to JSON null gives the four-character string 'null', which
    then sorts in among the words beginning with N. NULLIF folds the two cases
    together so "no value" is one group however the row was written.

    The sd_ prefix keeps these clear of Submission's own field names, which
    also keeps ordering_aliases unambiguous.
    """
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
    """{marking_id: (town, state)} for the cover drafts on one page (#135/#137).

    A cover submission has no town in its submitted_data -- the town belongs
    to the marking the cover was filed against -- so the dashboard could not
    name the record an editor was looking at. Resolving that per row is an N+1
    on the busiest editor screen, and the queue is 2,440+ rows, so every parent
    on the page is fetched together and handed to the serializer via context.

    Two queries, whatever the page size, and none at all when the page holds no
    cover drafts.

    The second query is not a convenience. It reproduces PostOffice.region --
    same SUBREGION_TIERS exclusion, same ordering -- rather than reading the
    property, because the property issues its own query per post office, which
    is the N+1 this exists to avoid. The exclusion is the load-bearing part:
    since the VPHC ingest a VA/WV town is linked to its county as well as its
    state (issue #103), and the county link is the one that reads as a state if
    you take the first row you are given. That mistake is measured elsewhere in
    this file -- 1,553 of 7,305 rows offered a county as the state.
    """
    marking_ids = set()
    for obj in instances or ():
        # Only cover drafts need this; _submission_target_marking_id returns
        # the parent for those and the edited marking for everything else, and
        # a marking submission already carries its own town.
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
        links = (
            PostOfficeRegion.objects.filter(post_office_id__in=post_office_ids)
            .exclude(region__region_tier__in=Region.configured_subregion_tiers())
            .select_related("region")
            .order_by(
                F("region__defunct_date").desc(nulls_first=True),
                F("region__established_date").desc(nulls_last=True),
            )
        )
        for link in links:
            # Ordered active-first, so the first link seen for a post office is
            # the one PostOffice.region would have picked.
            states_by_post_office.setdefault(
                link.post_office_id, link.region.abbrev or link.region.name or ""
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


@method_decorator(csrf_exempt, name="dispatch")
class SubmissionViewSet(
    mixins.CreateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.ReadOnlyModelViewSet,
):
    """
    GET list / detail at /submissions/ and /submissions/<pk>/.
    POST /submissions/ delegates to SubmissionSubmitView so authenticated
    contributors can submit new entries here. Approve / reject actions live on
    detail routes.
    DELETE /submissions/<pk>/ hard-deletes (withdraws) an UNAPPROVED
    submission owned by the requester -- draft, pending, needs_revision or
    rejected -- see IsOwnDeletableSubmission. Approved submissions cannot be
    hard-deleted -- removing a promoted marking goes through the recycle bin.
    """
    permission_classes = [IsAuthenticated, CanReviewSubmission]
    serializer_class = SubmissionDetailSerializer
    # Issue #109: the queue's search, filters and sort all have to run here.
    # They used to run in the browser over the page it had already fetched,
    # which at 2,440 rows meant an editor could not find a submission at all.
    filter_backends = [DjangoFilterBackend, AliasedOrderingFilter]
    filterset_class = SubmissionListFilter
    # The wire vocabulary -> real columns. `created_at` is what the serializer
    # emits for created_date, and the dashboard's sort keys are the display
    # names, so both spellings have to land somewhere real. The sd_* keys are
    # the annotations from _annotate_submission_sort_keys and stay private.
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
    ordering = [
        "-created_date",
        # A unique final key is not optional under LIMIT/OFFSET -- the same
        # requirement documented on MarkingViewSet (DRF #6886). It matters more
        # here than there: 2,062 of these rows were written by a single batch
        # import, so ties on created_date are the normal case, not the corner
        # case, and page boundaries have been unstable ever since that import.
        "id",
    ]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_permissions(self):
        # POST /submissions/ is the public submission endpoint and only
        # requires authentication; the editor review permission is enforced on
        # GET (list/detail) and on the approve/reject detail actions.
        if self.action == "create":
            return [IsAuthenticated()]
        # DELETE is the contributor withdraw path: an owner may remove their own
        # unapproved submission (draft/pending/needs_revision/rejected). Gated
        # by IsOwnDeletableSubmission, not the editor-review permission.
        if self.action == "destroy":
            return [IsAuthenticated(), IsOwnDeletableSubmission()]
        return super().get_permissions()

    def perform_destroy(self, instance):
        # Reachable only for an UNAPPROVED submission owned by the requester
        # (IsOwnDeletableSubmission): draft, pending, needs_revision or
        # rejected. None of these has a published Marking of its own yet, so this
        # hard-delete (withdrawal) has no downstream catalog impact. Record a
        # tombstone transaction before deleting -- before_payload.status carries
        # the real status so a withdrawn pending submission is auditable -- the
        # submission FK is left null because the row is about to vanish
        # (SubmissionTransaction.submission is SET_NULL anyway).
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

    def create(self, request, *args, **kwargs):
        # Delegate to SubmissionSubmitView.post so the submission logic stays
        # in one place. The DRF Request from this viewset already exposes data,
        # FILES, and user as SubmissionSubmitView expects.
        submit_view = SubmissionSubmitView()
        submit_view.request = request
        submit_view.kwargs = getattr(self, "kwargs", {})
        submit_view.format_kwarg = getattr(self, "format_kwarg", None)
        return submit_view.post(request)

    def get_queryset(self):
        # Visibility rules:
        #   list (default)          -> "My Submissions": only rows where the
        #                              logged-in user is the contributor. This
        #                              applies to everyone including editors
        #                              and superusers, so the dashboard's
        #                              My Submissions tab never leaks other
        #                              users' work.
        #   list ?mode=editor       -> editor review queue: submissions on
        #                              collections the user is assigned to.
        #                              Requires the review permission;
        #                              superusers see everything.
        #   retrieve (detail) and
        #   action endpoints        -> union of "mine" and "editor view" so
        #                              opening a single submission from
        #                              either tab works without the caller
        #                              having to know which lens it came
        #                              from. Approve/reject/request-revision
        #                              additionally enforce the review
        #                              permission via the decorator on each
        #                              action.
        user = self.request.user
        # The serializers use collection_id, not the Collection or its Region.
        # Inner joins to those rows hide saved Submissions with stale links,
        # while pagination still counts them.
        base_qs = Submission.objects.select_related(
            "contributor", "reviewer", "marking"
        )
        if self.action != "list":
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
            # Issue #89: archiving is editor-side housekeeping. An archived
            # submission leaves the review queue and is only reachable through
            # ?mode=archived -- but the "My Submissions" branch below is
            # deliberately NOT filtered, so its author keeps seeing it along with
            # whatever feedback the editor left.
            qs = qs.filter(recycle_bin_entry__isnull=(mode == "editor"))
            # Every row renders whether it was archived, and by whom; without
            # this the serializer's reverse-OneToOne lookup is one query per
            # row. It used to be applied only to ?mode=archived, which left the
            # review queue paying it 100 times on a full page.
            qs = qs.select_related("recycle_bin_entry", "recycle_bin_entry__archived_by")
            # Issue #109: drafts belong to the contributor's own My Submissions
            # tab. The dashboard used to drop them AFTER the fetch, so `count`
            # and the pager described a different set of rows than the ones on
            # screen. Excluding them here makes the banner honest. The "mine"
            # branch below is deliberately untouched -- an author keeps seeing
            # their own drafts.
            qs = qs.exclude(status=Submission.STATUS_DRAFT)
            # `state` stays here rather than moving into SubmissionListFilter:
            # it also matches across the collection's Region relation, and it is
            # scoped to these two lenses on purpose. DjangoFilterBackend runs
            # after get_queryset, so it composes with the filterset.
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
        # Issue #135/#137: hand the list serializer the town and state of every
        # cover draft's parent marking, resolved for the whole page in one go.
        #
        # This hook rather than list(): it sees the page DRF actually serializes
        # whether or not pagination is in play, and it is the one place both
        # branches of ListModelMixin.list pass through. Only the list action
        # needs it -- SubmissionDetailSerializer does not render a display
        # name -- so nothing else pays for the lookup.
        if self.action == "list" and args:
            context = kwargs.get("context") or self.get_serializer_context()
            context["parent_marking_locations"] = _submission_parent_locations(args[0])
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
        except (CatalogCodeError, SubmissionApplyError) as exc:
            return Response(
                {"detail": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except _SubmissionNotApplied as exc:
            return Response(
                {"detail": str(exc)},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        return Response(approved_response, status=status.HTTP_200_OK)

    # Issue #101. The queue holds 2,443 pending rows; one-at-a-time review is
    # not a tedious option, it is not an option. Measured cost of one approval
    # against a full queue is ~174 ms mean / 274 ms worst, so a 25-row batch is
    # ~4.4 s and the whole queue is ~7 minutes -- chunked from the browser,
    # because there is no task queue in this project and a single request
    # cannot span that.
    #
    # BULK_ACTION_MAX is a server-side backstop, not the client's batch size.
    # The dashboard sends 25; this stops a hand-rolled request from re-creating
    # the timeout the chunking exists to avoid. At the measured worst case, 109
    # rows would fill a 30 s request, so 50 keeps better than 2x headroom.
    BULK_ACTION_MAX = 50

    def _bulk_review(self, request, *, apply_row, verb):
        """Shared body for bulk-approve and bulk-reject.

        ⛔ SECURITY: this is the first detail=False WRITE action in the API, and
        that changes the permission story. Every other write is detail=True, so
        get_object() runs check_object_permissions and
        CanReviewSubmission.has_object_permission enforces
        `obj.collection_id in user_assigned_collection_ids(user)`. A
        detail=False action never calls get_object(), so NONE of that fires.
        Without the explicit per-row _user_may_review_submission below, an
        editor assigned to Virginia could approve West Virginia submissions 50
        at a time. Do not remove it, and do not assume the class-level
        permission covers it -- has_permission() returns True for any
        authenticated user by design, because contributors list their own rows.

        Each row commits in its own transaction (the helpers open one), so a
        failure reports that row and leaves the successes standing (#101 AC-4).
        """
        raw_ids = request.data.get("ids") if isinstance(request.data, dict) else None
        if not isinstance(raw_ids, (list, tuple)) or not raw_ids:
            return Response(
                {"detail": "ids must be a non-empty list of submission ids."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(raw_ids) > self.BULK_ACTION_MAX:
            return Response(
                {"detail": "Too many ids: {} sent, limit is {} per request.".format(
                    len(raw_ids), self.BULK_ACTION_MAX)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        ids = []
        for raw in raw_ids:
            parsed = _parse_int(raw)
            if parsed is None:
                return Response(
                    {"detail": "ids must all be integers; got {!r}.".format(raw)},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            ids.append(parsed)

        serializer = SubmissionApproveRejectSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        review_notes = serializer.validated_data.get("review_notes", "")

        found = {c.pk: c for c in Submission.objects.filter(pk__in=ids)}
        succeeded, failed = [], []
        # Iterate the caller's order, not the queryset's, so the client can pair
        # results with what it sent. Duplicate ids are processed once; the
        # second occurrence fails the status check and is reported.
        for pk in ids:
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
                    "reason": "Submission is not pending (status: {}).".format(
                        contrib.status),
                })
                continue
            try:
                apply_row(contrib, request.user, review_notes)
            except (CatalogCodeError, SubmissionApplyError,
                    _SubmissionNotApplied, IntegrityError) as exc:
                failed.append({"id": pk, "reason": str(exc)})
                continue
            succeeded.append(pk)

        return Response(
            {verb: succeeded, "failed": failed,
             "requested": len(ids), "succeeded": len(succeeded)},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["post"], url_path="bulk-approve")
    def bulk_approve(self, request):
        def apply_row(contrib, actor, review_notes):
            # Retry the catalog-code race here rather than in catalog_codes
            # (#116 deferred it deliberately). _next_serial reads the max, then
            # the save writes it -- two approvals racing on one prefix compute
            # the same serial. Marking.code is unique=True so the loser gets an
            # IntegrityError rather than a duplicate: a failure, not corruption.
            # Sequential same-prefix approvals make it far likelier than the
            # one-at-a-time flow ever did.
            #
            # The retry must wrap the WHOLE atomic block. Django marks a
            # transaction broken after an IntegrityError, so retrying inside it
            # raises TransactionManagementError instead of working -- which is
            # why this could not live in _next_serial.
            attempts = 3
            for attempt in range(attempts):
                try:
                    return _approve_submission(
                        contrib, actor=actor, review_notes=review_notes)
                except IntegrityError:
                    if attempt == attempts - 1:
                        raise
                    # Drop the payload's stale code so the next attempt mints a
                    # fresh serial instead of re-proposing the taken one.
                    contrib.refresh_from_db()
                    payload = dict(contrib.submitted_data or {})
                    for key in ("catalog_code", "catalogCode", "code"):
                        payload.pop(key, None)
                    contrib.submitted_data = payload

        return self._bulk_review(request, apply_row=apply_row, verb="approved")

    @action(detail=False, methods=["post"], url_path="bulk-reject")
    def bulk_reject(self, request):
        def apply_row(contrib, actor, review_notes):
            return _reject_submission(
                contrib, actor=actor, review_notes=review_notes)

        return self._bulk_review(request, apply_row=apply_row, verb="rejected")

    @action(detail=False, methods=["get"], url_path="ids")
    def ids(self, request):
        """Every id matching the current queue filters (#101 AC-2).

        "Select all matching" has to mean the same set the count banner reports,
        so this runs filter_queryset(get_queryset()) -- the exact path the list
        endpoint uses, including SubmissionListFilter and the mode=editor
        visibility rules, and #109's server-side draft exclusion. Deriving the
        set any other way is how "select all" and "the number on screen" drift
        apart.

        This criterion was unimplementable before #115: filtering ran in the
        browser over one fetched page, so there was no server-side notion of a
        match set for "matching" to refer to.

        Values-only and unpaginated on purpose -- 2,443 integers is ~30 KB,
        where 2,443 serialized submissions is megabytes.
        """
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
        force = str(request.data.get("force") or "").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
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

    # Statuses an editor may clear off the review queue (Issue #89). PENDING is
    # excluded on purpose: an undecided submission must be approved, rejected or
    # returned first, so nothing leaves the queue by being hidden.
    ARCHIVABLE_STATUSES = frozenset({
        Submission.STATUS_APPROVED,
        Submission.STATUS_REJECTED,
        Submission.STATUS_NEEDS_REVISION,
    })

    @action(detail=True, methods=["post"], url_path="archive")
    def archive(self, request, pk=None):
        """
        Archive this submission off the editor review dashboard by creating a
        SubmissionRecycleBin sidecar row. The Submission itself is untouched,
        so its status, review notes and audit trail survive and it stays visible
        to its contributor. Reversible via restore. Optional JSON body:
        {"reason": "..."}.
        """
        contrib = self.get_object()
        if not _user_may_review_submission(request.user, contrib):
            return Response(
                {"detail": "You do not have permission to archive this submission."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if contrib.status not in self.ARCHIVABLE_STATUSES:
            return Response(
                {
                    "detail": "Only a reviewed submission can be archived. "
                              f"Decide this one first (status: {contrib.status})."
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
        return Response(
            {"detail": "Submission archived.", "submissionId": contrib.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore")
    def restore(self, request, pk=None):
        """
        Return an archived submission to the editor review dashboard by
        deleting its SubmissionRecycleBin sidecar row.
        """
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
        return Response(
            _reject_submission(contrib, actor=request.user, review_notes=review_notes),
            status=status.HTTP_200_OK,
        )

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
        before_submission = dict(contrib.submitted_data or {})
        contrib.status = Submission.STATUS_NEEDS_REVISION
        contrib.reviewer = request.user
        contrib.review_notes = review_notes
        contrib.modified_by = request.user
        contrib.save(update_fields=["status", "reviewer", "review_notes", "modified_date", "modified_by"])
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


@extend_schema(
    request=inline_serializer(
        name="SubmissionSubmitRequest",
        fields={
            "state": serializers.CharField(help_text="State name or abbreviation; routes to a Collection"),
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
    """
    Resolve the state/region string used to pick a Collection.

    Cover drafts may omit `state` in the form; derive it from the parent
    marking's post office when parent_marking_id / marking_id is present.
    """
    explicit = (data.get("state") or "").strip()
    if explicit:
        return explicit
    for key in ("parent_marking_id", "marking_id", "marking"):
        raw = data.get(key)
        if raw in (None, ""):
            continue
        try:
            marking_id = int(raw)
        except (TypeError, ValueError):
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
    return ""


def _is_save_as_draft_submission(data) -> bool:
    save_as_draft_raw = str(
        data.get("save_as_draft") or data.get("saveAsDraft") or data.get("status") or ""
    ).strip().lower()
    return save_as_draft_raw in {"draft", "true", "1", "yes", "on"}


def _is_cover_submission_data(data) -> bool:
    """Detect cover drafts/submissions (submission_kind or cover-only payload shape)."""
    kind = str(data.get("submission_kind") or data.get("submissionKind") or "").strip().lower()
    if kind == "cover":
        return True
    if kind in {"marking", "townmark", "ratemark", "auxmark"}:
        return False
    type_value = str(data.get("type") or "").strip().upper()
    has_cover_type = type_value in Cover.COVER_TYPE_CODES
    has_marking_type = type_value in {"TOWNMARK", "RATEMARK", "AUXMARK"}
    has_town = bool(str(data.get("town") or "").strip())
    parent_raw = data.get("parent_marking_id") or data.get("marking_id")
    has_parent = parent_raw not in (None, "")
    has_cover_date = bool(str(data.get("cover_date") or data.get("coverDate") or "").strip())
    has_cover_date = has_cover_date or any(
        data.get(key) not in (None, "")
        for key in ("cover_date_year", "cover_date_month", "cover_date_day")
    )
    has_cover_date = has_cover_date or str(
        data.get("cover_date_unknown") or ""
    ).strip().lower() in {"true", "1", "yes", "on"}
    if has_parent and (has_cover_type or has_cover_date) and not has_town and not has_marking_type:
        return True
    return False


def _submitted_data_is_cover(sd) -> bool:
    if not isinstance(sd, dict):
        return False
    return _is_cover_submission_data(sd)


def _resolve_collection_for_submission(
    *,
    state_value: str,
    is_draft: bool,
    is_cover_submission: bool,
):
    """
    Return (region, collection, effective_state_value).

    Cover *drafts* may be stored even when the parent marking has no routable
    region: we attach them to any active Collection to satisfy the NOT NULL FK.
    Editors re-route on final submit when the contributor completes the form.
    """
    region = None
    collection = None
    effective_state = state_value

    if state_value:
        # The third site with the unscoped-abbrev trap (#103). This one routes a
        # submission to a Collection, and NO collection sits on a COUNTY-tier
        # region -- so "VA" resolving to Accomack meant `collection` stayed None
        # and the submission fell through to the draft fallback instead of
        # landing in the Virginia editors' queue.
        region = Region.primary_for_state_term(state_value)
        if region:
            collection = Collection.objects.filter(region=region, is_active=True).first()

    if collection is None and is_draft and is_cover_submission:
        collection = (
            Collection.objects.filter(is_active=True)
            .select_related("region")
            .order_by("pk")
            .first()
        )
        if collection and collection.region_id and not effective_state:
            r = collection.region
            effective_state = (r.abbrev or "").strip() or (r.name or "").strip()

    return region, collection, effective_state


MARKING_DATE_BOUNDARY_KEYS = (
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


def _truthy_payload_bool(data: dict, key: str) -> bool:
    value = data.get(key)
    if value is True:
        return True
    if isinstance(value, int) and value == 1:
        return True
    if isinstance(value, str):
        return value.strip().lower() in {"true", "1", "yes", "on"}
    return False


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
        if _truthy_payload_bool(data, unknown_key):
            continue
        has_component = any(
            _payload_has_value(data, key)
            for key in (year_key, month_key, day_key)
        )
        has_legacy_date = _payload_has_value(data, date_key)
        if not has_component and not has_legacy_date:
            return "{} must include a date component or set Date unknown.".format(label)
        if not has_component:
            continue
        row = DateSeen(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=0,
            date_year=_parse_int(data.get(year_key)),
            date_month=_parse_int(data.get(month_key)),
            date_day=_parse_int(data.get(day_key)),
        )
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            return "Invalid {} components: {}".format(label.lower(), exc)
    return None


def _clear_replaced_marking_date_boundaries(existing_data: dict, submitted_data: dict) -> None:
    """
    Pending-submission edits merge JSON into the prior submitted_data. If a
    user changes LRD from unknown to a date, the old *_unknown=true key must not
    survive beside the new date keys.
    """
    for boundary_keys in MARKING_DATE_BOUNDARY_KEYS:
        if not any(key in submitted_data for key in boundary_keys):
            continue
        for key in boundary_keys:
            existing_data.pop(key, None)


def _submission_citations(data) -> dict:
    """Keep repeated form selections as one canonical Citation list."""
    result = {}
    for key in _CITATION_ID_KEYS:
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
            raise serializers.ValidationError({"reference_work_ids": "Use a list of positive Reference Work IDs."})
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
                raise serializers.ValidationError({"reference_work_details": "Use a list of Citation details."})
        if not isinstance(details, list) or any(not isinstance(row, dict) for row in details):
            raise serializers.ValidationError({"reference_work_details": "Use a list of Citation details."})
        result["reference_work_details"] = details
        break
    return result


# ---------------------------------------------------------------------------
# A Cover submitted together with a new Marking (Trello T37).
#
# Ian, 2026-10-19: "When adding a NEW marking, give the opportunity to add the
# corresponding cover at that time." The Cover cannot exist before its Marking
# does, so the Marking submission carries the Cover's fields and uploads under
# submitted_data["pending_cover"]; approving the Marking turns that into an
# ordinary pending cover submission for the new Marking (see
# _create_pending_cover_child). Both Entries are approved separately, as the
# card and ISSUE.md require. No model change: the link is the stamped ids.
# ---------------------------------------------------------------------------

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
# Bounds for what one request may carry: the Cover form's description is free
# text, and nothing else on this path caps a multipart request's file count.
PENDING_COVER_MAX_TEXT = 4000
PENDING_COVER_MAX_IMAGES = 12
_PENDING_COVER_TRANSPORT_KEYS = (
    "pending_cover",
    "drop_pending_cover",
    "pending_cover_removed_image_keys",
    "pending_cover_image",
    # Captions for the cover images (T43 parity with the Cover form):
    # positional over this request's pending_cover_image files, and a
    # {displayed URL: caption} map for images already saved with the draft.
    "pending_cover_image_descriptions",
    "pending_cover_existing_image_descriptions",
)


def _truthy(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in {"1", "true", "yes", "on"}


# Trello T70: the Marking form's county keys. `county_id` is a Region pk that
# approval validates and links (submission_apply._link_county); `county` is
# the display name; `county_proposed` is free text for a county not in the
# list, shown to the Editor and never applied. Shape, length, and that the id
# is a county of the submitted state are checked here; approval re-checks.
COUNTY_PROPOSED_MAX_TEXT = 200


def _county_request_error(data):
    county_id = data.get("county_id")
    if county_id not in (None, ""):
        if not Region.has_subregion_county():
            return "Subregion county selection is not enabled for this catalog."
        try:
            county_pk = int(str(county_id).strip())
        except (TypeError, ValueError):
            return "county_id must be a Region id."
        state_name = str(data.get("state") or "").strip()
        state_region = Region.primary_for_state_term(state_name) if state_name else None
        if state_region is not None and not Region.objects.filter(
            pk=county_pk, region_tier="COUNTY", parent_region=state_region
        ).exists():
            return f"county_id is not a county in {state_region.name}."
    for key, label in (("county_proposed", "proposed county name"), ("county", "county name")):
        value = data.get(key)
        if value is None:
            continue
        if not isinstance(value, str):
            # A JSON list or object would dodge the length bound and render as noise.
            return f"{key} must be text."
        if len(value) > COUNTY_PROPOSED_MAX_TEXT:
            return f"The {label} is too long (at most {COUNTY_PROPOSED_MAX_TEXT} characters)."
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
            fields[key] = _truthy(value)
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
    """Refuse an overlong pending-cover caption. The submit view calls this in
    its caption checks, before the Marking's own uploads are written, so a
    refused caption leaves no orphan files (unlike the bounds above, which run
    after the Marking files are saved)."""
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
    """Merge the request's pending-cover fields over what the row already holds.

    Returns the dict to store (without this request's new uploads, which
    _save_pending_cover_uploads adds after validation), or None when there is
    no cover: absent and nothing saved, or explicitly dropped. Saved images
    survive a resubmit unless named in pending_cover_removed_image_keys; keys
    arrive as the URLs the form displayed (".../media/<storage_filename>") or
    as bare storage filenames, and are matched exactly against this row's own
    metas, never by suffix.
    """
    if _truthy(data.get("drop_pending_cover")):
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
    # Changed captions of saved cover images, keyed like the removals and
    # matched exactly. An empty caption clears it. Metas are copied so the
    # row's stored dicts are not mutated in place.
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


def _save_pending_cover_uploads(pending_cover, uploads, region_abbrev, descriptions=()):
    """Write this request's cover uploads and append their metas. Called only
    after the field checks passed, so a refused request leaves no new files.

    `descriptions` is the parsed pending_cover_image_descriptions list,
    positional over `uploads` (e.g. ["Front", "", "Back"]); a non-empty entry
    becomes that upload's meta["image_description"], which approval of the
    child cover submission copies onto Image.image_description."""
    if pending_cover is None or not uploads:
        return pending_cover
    kept = list(pending_cover.get("image_metas") or [])
    for index, uploaded in enumerate(uploads):
        meta = _save_submission_image(uploaded, region_abbrev)
        if meta:
            # Index over the uploads, not the saved metas, so a failed save
            # cannot shift later captions onto the wrong image.
            if index < len(descriptions) and descriptions[index]:
                meta["image_description"] = descriptions[index]
            kept.append(meta)
    pending_cover["image_metas"] = kept[:PENDING_COVER_MAX_IMAGES]
    return pending_cover


def _validate_pending_cover(pending_cover, pending_upload_count=0):
    """The same three rules the Cover form enforces at final submit. Runs before
    this request's uploads are written, so it counts them rather than reading
    them back."""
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
    """On Marking approval, turn submitted_data["pending_cover"] into a pending
    cover submission for the new Marking. Returns the child or None.

    Runs inside the approval's transaction.atomic(), so a failure here rolls the
    whole approval back rather than leaving a Marking whose promised Cover never
    reached the queue. The child is an ordinary cover submission: same
    contributor, same Collection, real parent_marking_id, reviewed on the
    existing cover page.
    """
    sd = contrib.submitted_data or {}
    pending = sd.get("pending_cover")
    if not isinstance(pending, dict) or not pending:
        return None
    # New Markings only: a Marking edit has a published Marking whose Covers
    # are managed from its record page (Trello T92 for the edit-form offer).
    if _parse_int(sd.get("edit_marking_id")) is not None:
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


@method_decorator(csrf_exempt, name="dispatch")
class SubmissionSubmitView(APIView):
    """
    Public submission endpoint for new submissions.

    Accepts the unified payload shape: marking_* keys,
    plus `type` (TOWNMARK | RATEMARK | AUXMARK) and `desc`. The payload is
    persisted to Submission.submitted_data and routed to a Collection by
    state. Final application to the catalog (creating / updating Marking,
    Image, CoverMarking, DateSeen, CoverValuation rows) happens at approval
    time.
    """
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else dict(request.data)
        citation_data = _submission_citations(data)
        is_cover_submission = _is_cover_submission_data(data)
        is_draft = _is_save_as_draft_submission(data)
        edit_pk = None
        edit_raw = data.get("edit_submission_id") or data.get("editSubmissionId")
        if edit_raw not in (None, ""):
            try:
                edit_pk = int(edit_raw)
            except (TypeError, ValueError):
                return Response(
                    {"detail": "Invalid edit_submission_id."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        abandon_draft = str(
            data.get("abandon_draft") or data.get("abandonDraft") or ""
        ).lower() in {"1", "true", "yes", "on"}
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
            if not (is_cover_draft or is_marking_edit_draft):
                return Response(
                    {"detail": "This draft type cannot be abandoned via this endpoint."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            contrib.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)

        routing_state = _resolve_submission_state_value(data)
        region, collection, state_value = _resolve_collection_for_submission(
            state_value=routing_state,
            is_draft=is_draft,
            is_cover_submission=is_cover_submission,
        )
        routing_deferred = is_draft and is_cover_submission and not routing_state

        if collection is None:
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
            if type_value and type_value not in {"TOWNMARK", "RATEMARK", "AUXMARK"}:
                return Response(
                    {"detail": "type must be TOWNMARK, RATEMARK, or AUXMARK."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            county_error = _county_request_error(data)
            if county_error:
                return Response({"detail": county_error}, status=status.HTTP_400_BAD_REQUEST)
        elif type_value and type_value not in Cover.COVER_TYPE_CODES:
            # Cover submissions may send the cover type as `type`.
            return Response(
                {"detail": "For cover submissions, type must be one of {} when provided.".format(
                    ", ".join(code for code, _label in Cover.COVER_TYPE_CHOICES))},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # "Create cover from this image" (issues.md 167) names an existing
        # marking image by id and uploads nothing; approval repoints that row
        # to the new cover. The id is contributor-supplied, so pin it here to
        # the marking the cover is being created under -- otherwise any
        # positive integer would satisfy the image rule and, on approval, move
        # somebody else's image. Approval stays tolerant (an image moved or
        # cropped away since submission is not an error there).
        if is_cover_submission and data.get("source_marking_image_id") not in (None, ""):
            source_image_id = _source_marking_image_id(data)
            parent_pk = _parse_int(data.get("parent_marking_id") or data.get("marking_id"))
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

        # Per-upload captions (T43), positional over the uploaded files like
        # *_image_tags. Checked before any file is written so a rejected
        # caption cannot leave orphan files under MEDIA_ROOT.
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
                    {"detail": (
                        f"Caption for image {number} is longer than "
                        f"{MAX_IMAGE_DESCRIPTION_LENGTH} characters."
                    )},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        # Changed captions of images already saved with a resumed draft (T87),
        # keyed by image URL; applied to the draft's stored metas below.
        saved_image_descriptions = _parse_saved_image_descriptions(
            data.get("existing_image_descriptions")
        )
        if any(len(text) > MAX_IMAGE_DESCRIPTION_LENGTH for text in saved_image_descriptions.values()):
            return Response(
                {"detail": f"A caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # Captions for a Cover submitted with a new Marking (T37), same cap.
        pending_cover_caption_error = _pending_cover_caption_error(data)
        if pending_cover_caption_error:
            return Response({"detail": pending_cover_caption_error}, status=status.HTTP_400_BAD_REQUEST)

        # Save uploaded image files under MEDIA_ROOT/<region_abbrev>/.
        # Marking flow uses `marking_image`; cover draft flow uses `cover_image`.
        # stash the resulting metadata on Submission.submitted_data so the
        # editor portal can display previews. Approval-time materialization
        # into Image rows happens in the submission-apply pipeline.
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
        image_metas = []
        for index, uploaded in enumerate(uploaded_files):
            meta = _save_submission_image(uploaded, region_abbrev)
            if meta:
                # Index over the uploads, not the saved metas, so a file that
                # fails to save cannot shift later captions onto the wrong image.
                # Approval copies meta["image_description"] onto the Image row.
                if index < len(image_descriptions) and image_descriptions[index]:
                    meta["image_description"] = image_descriptions[index]
                image_metas.append(meta)

        # Contributor-chosen final image order: a list of tokens, one per
        # displayed image, where "__new__" is a freshly-uploaded file (consumed
        # FIFO from image_metas) and any other token is an existing image's
        # URL/storage_filename tail. Applied at submit time so the saved metas
        # list -- and thus display_order at approval -- matches the UI order.
        image_order = _parse_removed_image_keys(data.get("image_order"))

        # Strip multi-value form keys to plain values for the JSONField payload.
        # Skip raw file objects: they are not JSON-serializable and we have already
        # captured them in image_metas above.
        submitted_data = {}
        skip_keys = {
            *_CITATION_ID_KEYS,
            "reference_work_details",
            "referenceWorkDetails",
            "marking_image",
            "cover_image",
            # Captions are copied into the image metas above.
            "marking_image_descriptions",
            "cover_image_descriptions",
            "existing_image_descriptions",
            "edit_submission_id",
            "editSubmissionId",
            "removed_existing_image_keys",
            # Image-ordering control consumed by the *_image_metas builders;
            # not a display field for the review UI.
            "image_order",
            # Submit-mode controls -- consumed by _is_save_as_draft_submission
            # above; should not be persisted into the JSON submitted_data
            # payload that the review UI renders as field rows.
            "save_as_draft",
            "saveAsDraft",
            "status",
            # Trello T37: the cover submitted with a new marking travels as
            # pending_cover (JSON) + pending_cover_image files; resolved below.
            # The two provenance stamps are written by the approval, never taken
            # from the request.
            *_PENDING_COVER_TRANSPORT_KEYS,
            "pending_cover_submission_id",
            "created_from_submission_id",
        }
        user_can_submit_catalog_code = user_can_review_submissions(request.user)
        if not user_can_submit_catalog_code:
            skip_keys.update(CATALOG_CODE_KEYS)
            # ERD/LRD on Submit New Marking are editor-only (issue #27); the
            # same editor role gates both. Drop them from a non-editor's
            # submission so only an editor can set a marking's date.
            skip_keys.update(MARKING_DATE_SUBMIT_KEYS)
        for key in data:
            if key in skip_keys:
                continue
            value = data.get(key)
            if hasattr(value, "read") and hasattr(value, "name"):
                continue
            try:
                submitted_data[key] = value
            except Exception:
                submitted_data[key] = str(value)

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
            # Where the contributor left the carried-over tile (workspace
            # issues.md #181). image_order is consumed above and never stored,
            # so the index is persisted here for approval to honour. Absent
            # order means the tile's default slot, 0.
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
        if (
            not is_cover_submission
            and not is_draft
            and user_can_submit_catalog_code
        ):
            date_boundary_error = _validate_marking_date_boundary_payload(submitted_data)
            if date_boundary_error:
                return Response(
                    {"detail": date_boundary_error},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        # Collapse duplicate marking-edit drafts. When a contributor saves a
        # draft against an existing marking (edit_marking_id) without already
        # targeting a specific draft (no edit_submission_id), look for an
        # open draft of theirs against the same marking and route the save
        # through the update branch below. Closes the race where two tabs (or
        # a fast click before the frontend dedupe GET resolves) would each
        # create a parallel draft row. Form-posted values arrive as strings;
        # the JSON branch posts ints, so query both shapes.
        if edit_pk is None and is_draft:
            edit_marking_id_raw = submitted_data.get("edit_marking_id")
            if edit_marking_id_raw not in (None, ""):
                try:
                    epi_int = int(edit_marking_id_raw)
                except (TypeError, ValueError):
                    epi_int = None
                epi_str = str(edit_marking_id_raw)
                value_filter = Q(submitted_data__edit_marking_id=epi_str)
                if epi_int is not None:
                    value_filter |= Q(submitted_data__edit_marking_id=epi_int)
                existing_draft = (
                    Submission.objects.filter(
                        contributor=request.user,
                        status=Submission.STATUS_DRAFT,
                    )
                    .filter(value_filter)
                    .order_by("-modified_date")
                    .first()
                )
                if existing_draft is not None:
                    edit_pk = existing_draft.pk

        if edit_pk is not None:
            if is_draft:
                # Allow saving updates against editable, unapproved rows.
                # Pending rows stay pending; returned rows keep their status so
                # they stay in history with the original review_notes visible.
                target_statuses = [
                    Submission.STATUS_DRAFT,
                    Submission.STATUS_PENDING,
                    Submission.STATUS_NEEDS_REVISION,
                    Submission.STATUS_REJECTED,
                ]
                transition_to_pending = False
            else:
                # Non-draft submit with edit_pk: contributor is updating a
                # pending row, resubmitting a returned row, or promoting one of
                # their own drafts to pending review. All end as pending.
                target_statuses = [
                    Submission.STATUS_DRAFT,
                    Submission.STATUS_PENDING,
                    Submission.STATUS_NEEDS_REVISION,
                    Submission.STATUS_REJECTED,
                ]
                transition_to_pending = True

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
            existing_sd = dict(contrib.submitted_data or {})
            if "reference_work_ids" in citation_data:
                for key in _CITATION_ID_KEYS:
                    existing_sd.pop(key, None)
            if "reference_work_details" in citation_data:
                existing_sd.pop("referenceWorkDetails", None)

            # Honor contributor-side image removals and merge new uploads
            # against the draft's prior submitted_data. Frontend
            # (Contribute.tsx -> removeExistingImageAt) sends a JSON list of the
            # displayed URLs the user removed from the edit form; the helper
            # drops matching entries and merges any newly uploaded files.
            # Before the merge, so merged meta lists carry the new captions.
            _apply_saved_image_descriptions(existing_sd, saved_image_descriptions)
            image_updates = _apply_existing_image_reconciliation(
                existing_sd, data, image_metas, is_cover_submission, image_order
            )
            submitted_data.update(image_updates)
            if not user_can_submit_catalog_code:
                existing_sd = strip_catalog_code_keys(existing_sd)
                existing_sd = strip_marking_date_keys(existing_sd)
            else:
                _clear_replaced_marking_date_boundaries(existing_sd, submitted_data)
            existing_sd.update(submitted_data)
            draft_edit_marking_id = _parse_int(existing_sd.get("edit_marking_id"))
            if not is_cover_submission and draft_edit_marking_id is not None:
                _keep_marking_images_on_edit(existing_sd, draft_edit_marking_id)
            if not is_cover_submission and draft_edit_marking_id is not None:
                # A row that became a Marking edit cannot carry a cover.
                existing_sd.pop("pending_cover", None)
            elif not is_cover_submission:
                bound_error = _pending_cover_request_error(data, request)
                if bound_error:
                    return Response({"detail": bound_error}, status=status.HTTP_400_BAD_REQUEST)
                pending_cover = _resolve_pending_cover(data, existing_sd.get("pending_cover"))
                cover_uploads = _pending_cover_uploads(request)
                # A row that is (or stays) pending must carry a complete cover:
                # a draft-style save on a pending row keeps it in the queue.
                if transition_to_pending or contrib.status == Submission.STATUS_PENDING:
                    cover_error = _validate_pending_cover(pending_cover, len(cover_uploads))
                    if cover_error:
                        return Response({"detail": cover_error}, status=status.HTTP_400_BAD_REQUEST)
                pending_cover = _save_pending_cover_uploads(
                    pending_cover,
                    cover_uploads,
                    region_abbrev,
                    _parse_image_descriptions(data.get("pending_cover_image_descriptions")),
                )
                if pending_cover is None:
                    existing_sd.pop("pending_cover", None)
                else:
                    existing_sd["pending_cover"] = pending_cover
            if transition_to_pending:
                image_error = _validate_final_submission_image_choice(
                    existing_sd, is_cover_submission
                )
                if image_error:
                    return Response(
                        {"detail": image_error},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
            contrib.submitted_data = existing_sd
            contrib.collection = collection
            contrib.modified_by = request.user
            update_fields = ["submitted_data", "collection", "modified_date", "modified_by"]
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

        # Fresh submit (no edit_submission_id). When an edit marker is present
        # -- a PENDING edit submitted without first creating a draft -- rebuild
        # the FULL desired image set server-side from the catalog entry's
        # existing Image rows so approval-time apply reconciles correctly
        # (existing-image removals are otherwise dropped on this branch).
        # Otherwise this is a plain create: store the uploads as-is.
        edit_marking_marker = _parse_int(submitted_data.get("edit_marking_id"))
        edit_cover_marker = _parse_int(submitted_data.get("edit_cover_id"))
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
            bound_error = _pending_cover_request_error(data, request)
            if bound_error:
                return Response({"detail": bound_error}, status=status.HTTP_400_BAD_REQUEST)
            pending_cover = _resolve_pending_cover(data, None)
            cover_uploads = _pending_cover_uploads(request)
            if not is_draft:
                cover_error = _validate_pending_cover(pending_cover, len(cover_uploads))
                if cover_error:
                    return Response({"detail": cover_error}, status=status.HTTP_400_BAD_REQUEST)
            pending_cover = _save_pending_cover_uploads(
                pending_cover,
                cover_uploads,
                region_abbrev,
                _parse_image_descriptions(data.get("pending_cover_image_descriptions")),
            )
            if pending_cover is not None:
                submitted_data["pending_cover"] = pending_cover

        if not is_draft:
            image_error = _validate_final_submission_image_choice(
                submitted_data, is_cover_submission
            )
            if image_error:
                return Response(
                    {"detail": image_error},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        contrib = Submission.objects.create(
            contributor=request.user,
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


def _save_submission_image(uploaded_file, region_abbrev):
    """
    Save an uploaded marking image under MEDIA_ROOT/<region_abbrev>/
    and return a metadata dict suitable for Submission.submitted_data.

    Returns dict with storage_filename, original_filename, file_checksum,
    mime_type, image_width, image_height, file_size_bytes; or None if the
    file is missing, oversize, or not a recognized image format.

    storage_filename is returned as '<region_abbrev>/<uuid>.png'. Public
    URLs are built by ImageSerializer.get_image_url, which serves from
    MEDIA_URL directly (e.g. /media/<region_abbrev>/<uuid>.png).
    """
    from common.images import extract_image_metadata, normalize_image_upload

    if not uploaded_file or not getattr(uploaded_file, "read", None):
        return None
    content_type = getattr(uploaded_file, "content_type", "") or ""
    max_size_bytes = 100 * 1024 * 1024  # 100 MB
    try:
        uploaded_file.seek(0)
    except Exception:
        pass
    content = uploaded_file.read()
    if not content or len(content) > max_size_bytes:
        return None
    try:
        uploaded_file.seek(0)
    except Exception:
        pass
    try:
        content = normalize_image_upload(content, content_type)
    except ValueError:
        return None
    metadata = extract_image_metadata(content, "image/png")
    if metadata is None:
        return None
    abbrev = (region_abbrev or "").strip().lower() or "unknown"
    storage_name = f"{abbrev}/{uuid.uuid4().hex}.png"
    sub_dir = os.path.join(settings.MEDIA_ROOT, abbrev)
    os.makedirs(sub_dir, exist_ok=True)
    file_path = os.path.join(settings.MEDIA_ROOT, storage_name)
    with open(file_path, "wb") as f:
        f.write(content)
    return {
        "storage_filename": storage_name,
        "original_filename": (getattr(uploaded_file, "name", "image") or "image")[:255],
        **metadata,
    }


def _parse_removed_image_keys(raw):
    """Parse removed_existing_image_keys (a JSON string or a list) into a list
    of URL strings. Returns [] for anything else."""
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
    """True when the submission carries at least one picture.

    Two ways to satisfy it: a non-empty uploaded-metas list (`cover_image_metas`
    / `marking_image_metas` / `image_metas`), or, for covers only, a positive
    `source_marking_image_id` -- an existing catalog image carried over from
    the parent marking (issues.md 167). The view has already verified that id
    is on the parent marking before this runs.
    """
    keys = (
        ("cover_image_metas", "image_metas")
        if is_cover
        else ("marking_image_metas", "image_metas")
    )
    for key in keys:
        value = submitted_data.get(key)
        if isinstance(value, list) and len(value) > 0:
            return True
    # "Create cover from this image" (issues.md 167) carries a marking's
    # existing catalog image over by id and uploads no file, so there is no
    # meta to count. The image is real and approval repoints it
    # (_repoint_source_marking_image); it satisfies the rule. Without this the
    # form showed the picture and Submit said there was none (Ian, 2026-09-24).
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
    for key in (*keys, "no_image", "noImage"):
        value = submitted_data.get(key)
        if isinstance(value, bool):
            if value:
                return True
            continue
        if isinstance(value, int):
            if value == 1:
                return True
            continue
        if str(value or "").strip().lower() in {"true", "1", "yes", "on"}:
            return True
    return False


def _validate_final_submission_image_choice(submitted_data, is_cover):
    # An edit to a published Marking may leave its images alone: approval
    # keeps them (_keep_marking_images_on_edit), so there is nothing to require.
    if not is_cover and _parse_int(submitted_data.get("edit_marking_id")) is not None:
        return None
    if _submitted_payload_has_images(submitted_data, is_cover):
        return None
    if _submitted_payload_affirms_no_images(submitted_data, is_cover):
        return None
    label = "cover image" if is_cover else "marking image"
    return "Add at least one {} or confirm no image is available.".format(label)


def _parse_saved_image_descriptions(raw):
    """Parse existing_image_descriptions ({image URL: caption}) from a JSON
    string or dict into stripped captions. Non-text values are dropped; anything
    unparseable returns {}."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if not isinstance(raw, dict):
        return {}
    return {str(url): text.strip() for url, text in raw.items() if isinstance(text, str)}


def _apply_saved_image_descriptions(existing_sd, descriptions):
    """Set the caption of images already saved with a draft (Trello T87).

    Matches each URL against the stored metas' storage_filename with the same
    URL-tail rule as removals. Approval copies a meta's caption onto the Image
    row it creates, so nothing else changes. A Marking-edit draft's current
    Marking images are rebuilt from the catalog afterwards, so they stay
    add-only and keep their captions.
    """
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
    """True when storage_filename matches one of the removed URL keys. Mirrors
    the _meta_was_removed matcher: normalize both (strip leading slash) and test
    URL-tail against the storage_filename."""
    sf = str(storage_filename or "").lstrip("/")
    if not sf:
        return False
    for k in removed_set:
        kn = str(k).lstrip("/")
        if kn == sf or kn.endswith(sf):
            return True
    return False


def _parse_existing_image_tags(raw):
    """Parse existing_image_tags ({url: "tracing"|"photograph"}) from a JSON
    string or dict into a {str: str} map. Returns {} otherwise."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return {}
    if isinstance(raw, dict):
        return {str(k): str(v) for k, v in raw.items()}
    return {}


def _parse_image_descriptions(raw):
    """Parse positional captions for newly uploaded files (*_image_descriptions)
    from a JSON string or list into stripped strings. A non-string entry
    becomes "" so it keeps its position; anything unparseable returns []. The
    forms omit the key when no upload has a caption, so absent means none."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, TypeError):
            return []
    if not isinstance(raw, list):
        return []
    return [item.strip() if isinstance(item, str) else "" for item in raw]


def _existing_image_tag_value(storage_filename, existing_tags):
    """Return the tag for an image whose URL key in existing_tags matches the
    storage_filename (URL-tail match, legacy 'markings/' prefix stripped), or
    None when no key matches."""
    sfn = str(storage_filename or "").lstrip("/")
    if sfn.startswith("markings/"):
        sfn = sfn[len("markings/"):]
    for url, tag in existing_tags.items():
        urln = str(url or "").lstrip("/")
        if urln.startswith("markings/"):
            urln = urln[len("markings/"):]
        if urln == sfn or urln.endswith(sfn):
            return tag
    return None


def _normalize_order_key(value):
    """Normalize a storage_filename or image URL for tail-matching: strip a
    leading slash and the legacy 'markings/' prefix. Mirrors the normalization
    used by _existing_image_tag_value / _storage_filename_removed."""
    s = str(value or "").lstrip("/")
    if s.startswith("markings/"):
        s = s[len("markings/"):]
    return s


def _carried_image_position(image_order, storage_filename):
    """0-based index of the carried marking image in the contributor's gallery
    order, or None when the order is unusable or names no such tile.

    Workspace issues.md #181 / Trello T37. The form emits one token per tile:
    "__new__" for an upload, otherwise the tile's media URL, which for the
    carried image is the catalog row's storage_filename behind a media prefix.
    Matched by the same tail rule as _storage_filename_removed.
    """
    if not isinstance(image_order, list) or not image_order:
        return None
    sf = _normalize_order_key(storage_filename)
    if not sf:
        return None
    for index, token in enumerate(image_order):
        tok = _normalize_order_key(token)
        if tok == "__new__" or not tok:
            continue
        if tok == sf or tok.endswith(sf):
            return index
    return None


def _reorder_metas_by_image_order(combined, new_metas, image_order):
    """Return `combined` reordered to match the contributor-chosen `image_order`.

    image_order is a list of string tokens, one per displayed image, in the
    desired order. Each token is either the literal "__new__" (a newly-uploaded
    file, consumed FIFO from new_metas) or an existing image's key (its media
    URL / storage_filename tail, matched against each kept meta's
    storage_filename with the same tail-match used elsewhere).

    `combined` is the full meta list (kept metas + new_metas) in its current
    order; `new_metas` is this submit's newly-uploaded metas (a subset of
    `combined`, matched by identity). When image_order is missing, empty, or not
    a list, `combined` is returned unchanged. Any meta not consumed by a token is
    appended at the end (preserving `combined` order) so nothing is ever dropped.
    """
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
        tkey = _normalize_order_key(tok)
        if not tkey:
            continue
        for m in kept:
            if id(m) in used:
                continue
            mkey = _normalize_order_key(m.get("storage_filename"))
            if mkey and (mkey == tkey or tkey.endswith(mkey) or mkey.endswith(tkey)):
                result.append(m)
                used.add(id(m))
                break

    # Safety: append anything the tokens did not account for, in original order.
    for m in combined:
        if id(m) not in used:
            result.append(m)
            used.add(id(m))
    return result


def _apply_existing_image_reconciliation(
    existing_sd, data, image_metas, is_cover, image_order=None
):
    """
    Draft-resume image reconciliation. Mutates existing_sd in place to honor
    contributor-side removals (removed_existing_image_keys) against the draft's
    prior submitted_data (marking_images URL list, the *_metas lists, and the
    image_meta thumbnail pointer), then computes the merged meta set when there
    are new uploads. Returns a dict of submitted_data updates (the *_metas /
    image_metas / image_meta keys) for the caller to apply; an empty dict when
    there are no new uploads.
    """
    removed_keys = _parse_removed_image_keys(data.get("removed_existing_image_keys"))
    if removed_keys:
        removed_set = set(removed_keys)
        # marking_images is a list of URL strings; drop direct hits.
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
        # The carried-over marking image ("Create cover from this image",
        # Trello T37) has no meta row, so the filters above cannot see it and
        # the picture could never be un-carried: approval would still have
        # moved it. The form sends the tile's URL key like any other removal;
        # match it against the catalog row's storage_filename and drop the id.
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
        # image_meta is the catalog-default thumbnail pointer; if it was just
        # removed, replace it with the next surviving meta (or None if none).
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

    # The carried tile's slot follows the same reorder (workspace issues.md
    # #181): recompute it from this save's image_order when the tile is still
    # carried and the order names it. A save without an order keeps the stored
    # slot, exactly as it keeps the stored id.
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
    # When the contributor only reordered prior images (no new uploads),
    # image_metas is empty but image_order still needs to be applied to the
    # prior list so the new order persists on the draft.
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


_NO_MARKING_IMAGE_KEYS = (
    "no_marking_image", "noMarkingImage", "marking_no_image", "markingNoImage",
    "no_image", "noImage",
)


def _keep_marking_images_on_edit(submitted_data, marking_id):
    """Marking edits add images only (Ian, 2026-10-14).

    Rebuild the stored image list as the Marking's current Image rows, in
    their current order and tags, followed by the contributor's own uploads.
    Removals, retags and reorders of current rows, and "no image available",
    are dropped from the payload, so the review screen shows what approval
    will publish. Approval enforces the same rule on its own
    (_sync_images additive_only), which also covers older queued payloads.
    """
    for key in (*_NO_MARKING_IMAGE_KEYS, "existing_image_tags"):
        submitted_data.pop(key, None)
    rows = list(
        Image.objects.filter(
            subject_type=Image.SUBJECT_MARKING, subject_id=marking_id
        ).order_by("display_order", "image_id")
    )
    current = {_normalize_order_key(row.storage_filename) for row in rows}
    metas = submitted_data.get("marking_image_metas") or submitted_data.get("image_metas") or []
    uploads = [
        m for m in metas
        if isinstance(m, dict)
        and _normalize_order_key(m.get("storage_filename")) not in current
    ]
    combined = [_image_row_meta(row, bool(row.is_tracing)) for row in rows] + uploads
    submitted_data["marking_image_metas"] = combined
    submitted_data["image_metas"] = combined
    submitted_data["image_meta"] = combined[0] if combined else None


def _image_row_meta(row, tracing):
    """A catalog Image row as a submitted_data meta record."""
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
    submitted_data, data, image_metas, *, subject_type, subject_id, meta_key,
    image_order=None,
):
    """
    Build the FULL desired image set for a PENDING edit submitted fresh (no
    draft, so edit_pk is None). The database is the source of truth for kept
    images: query the edit target's existing Image rows, drop the ones the
    contributor removed (removed_existing_image_keys), convert each kept row
    into a submitted_data meta record (storage_filename + dimensions + a
    'tracing' flag derived from existing_image_tags, else the DB is_tracing),
    put the kept records first, then append the newly uploaded files' records.
    When image_order is supplied, reorder the combined set to the
    contributor-chosen sequence (kept images and new uploads may interleave, and
    any image may become the default at index 0). Store the combined set under
    meta_key + image_metas + image_meta so approval-time apply (_sync_images)
    reconciles correctly.
    """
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


###################################################################################################
## Collection (institutional unit, F7)
###################################################################################################
class CollectionViewSet(viewsets.ModelViewSet):
    """
    Reads: any authenticated user.
    Writes (incl. assign / unassign editor): Administrators only.
    """
    queryset = Collection.objects.select_related("region").all()
    serializer_class = CollectionSerializer
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ["region", "is_active"]
    search_fields = ["name", "description", "region__name", "region__abbrev"]
    ordering_fields = ["name", "created_date"]
    ordering = ["name"]

    def get_permissions(self):
        if self.action in ("list", "retrieve"):
            return [IsAuthenticated()]
        if self.action == "editors":
            # Names and emails of a state's editors are for editors (issues.md 177);
            # until 2026-09-24 any signed-in contributor could read them.
            return [IsEditor()]
        return [IsAdminUser()]

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)

    @action(detail=True, methods=["get"], url_path="editors")
    def editors(self, request, pk=None):
        collection = self.get_object()
        rows = collection.editor_assignments.select_related("user").order_by("user__username")
        return Response([
            {
                "id": ca.pk,
                "user_id": ca.user_id,
                "username": ca.user.username,
                "email": getattr(ca.user, "email", "") or "",
            }
            for ca in rows
        ])

    @action(detail=True, methods=["post"], url_path="assign-editor")
    def assign_editor(self, request, pk=None):
        collection = self.get_object()
        user_id = request.data.get("user_id")
        try:
            user_id = int(user_id) if user_id is not None else None
        except (TypeError, ValueError):
            user_id = None
        if not user_id:
            return Response({"detail": "user_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        target = User.objects.filter(pk=user_id).first()
        if not target:
            return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)
        ca, created = CollectionAssignment.objects.get_or_create(
            user=target,
            collection=collection,
            defaults={"created_by": request.user, "modified_by": request.user},
        )
        return Response(
            {
                "id": ca.pk,
                "user_id": target.pk,
                "username": target.username,
                "collection_id": collection.pk,
                "created": created,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @action(detail=True, methods=["delete"], url_path="unassign-editor/(?P<user_id>[^/.]+)")
    def unassign_editor(self, request, pk=None, user_id=None):
        collection = self.get_object()
        try:
            uid = int(user_id) if user_id is not None else None
        except (TypeError, ValueError):
            uid = None
        if not uid:
            return Response({"detail": "user_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        deleted, _ = CollectionAssignment.objects.filter(
            user_id=uid, collection=collection
        ).delete()
        if not deleted:
            return Response({"detail": "Assignment not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)



class EditorRosterView(APIView):
    """
    GET /editor-roster/ -- every active state editor, grouped by state (Trello T46,
    issues.md 177). Ian, 2026-09-23: "a listing of the editors that is viewable only
    by the editors."

    Built live from CollectionAssignment, so a proposed appointment can never
    appear (it has no assignment row). Access is restricted to Editors and
    Administrators. The response includes names and states, without emails.
    Superusers without an assignment are not state Editors and are not listed.
    """
    permission_classes = [IsEditor]

    def get(self, request):
        assignments = (
            CollectionAssignment.objects
            .filter(collection__is_active=True, user__is_active=True)
            .select_related("user", "collection__region")
        )
        states_by_user = {}
        for ca in assignments:
            states_by_user.setdefault(ca.user_id, set()).add(ca.collection.region.abbrev)
        groups = {}
        for ca in assignments:
            region = ca.collection.region
            group = groups.setdefault(region.abbrev, {
                "abbrev": region.abbrev, "name": region.name, "editors": {},
            })
            user = ca.user
            group["editors"][user.pk] = {
                "display_name": user.get_full_name().strip() or user.username,
                "states": sorted(states_by_user[user.pk]),
            }
        rows = []
        for group in sorted(groups.values(), key=lambda g: g["name"].lower()):
            editors = sorted(group["editors"].values(), key=lambda e: e["display_name"].lower())
            rows.append({"abbrev": group["abbrev"], "name": group["name"], "editors": editors})
        return Response(rows)

###################################################################################################
