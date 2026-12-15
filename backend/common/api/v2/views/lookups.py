"""Lookup and geography CRUD ViewSets for API v2."""

from __future__ import annotations

from django.db import IntegrityError, ProgrammingError, transaction
from django.db.models import F, Prefetch, ProtectedError
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import filters, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from common.audit import (
    build_postmaster_snapshot,
    build_postmaster_tenure_snapshot,
    log_submission_transaction,
)
from common.models import (
    Color,
    FAQEntry,
    Lettering,
    PostOffice,
    PostOfficeRegion,
    Postmaster,
    PostmasterTenure,
    ReferenceWork,
    Region,
    Shape,
    SubmissionTransaction,
)

from ..permissions import (
    CanManageReferenceWorks,
    IsEditorOrAdminWrite,
    IsEditorWriteSuperuserDelete,
    IsResponsibleForTenureOffice,
    user_is_responsible_for_post_office,
)
from ..serializers import (
    ColorSerializer,
    FAQEntrySerializer,
    LetteringSerializer,
    PostOfficeSerializer,
    PostmasterSerializer,
    PostmasterTenureSerializer,
    ReferenceWorkSerializer,
    RegionSerializer,
    ShapeSerializer,
)
from .mixins import ProtectedDeleteMixin, TimestampedWriteMixin


class ColorViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    queryset = Color.objects.all()
    serializer_class = ColorSerializer
    permission_classes = [IsEditorWriteSuperuserDelete]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name"]
    ordering = ["name"]


class RegionViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    """Regions; supports ?assigned_only=true to scope to the user's Collections."""

    queryset = Region.objects.all().select_related("parent_region")
    serializer_class = RegionSerializer
    permission_classes = [IsEditorWriteSuperuserDelete]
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


class PostOfficeViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    serializer_class = PostOfficeSerializer
    permission_classes = [IsEditorWriteSuperuserDelete]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = {"post_office_regions__region": ["exact"]}
    search_fields = [
        "name",
        "post_office_regions__region__name",
        "post_office_regions__region__abbrev",
    ]
    ordering_fields = ["name", "created_date"]
    ordering = ["name"]

    def get_queryset(self):
        return PostOffice.objects.all().prefetch_related(
            "post_office_regions__region",
            Prefetch(
                "post_office_regions",
                queryset=PostOfficeRegion.primary_links(),
                to_attr="_primary_region_links",
            ),
            Prefetch(
                "post_office_regions",
                queryset=PostOfficeRegion.county_links(),
                to_attr="_county_region_links",
            ),
        )

    @extend_schema(
        responses=inline_serializer(
            name="PostOfficeCount",
            fields={"count": serializers.IntegerField(min_value=0)},
        )
    )
    @action(detail=False, methods=["get"])
    def count(self, request):
        return Response({"count": PostOffice.objects.count()})

    @action(detail=False, methods=["get"], url_path="town-options")
    def town_options(self, request):
        """Lightweight {town, state} payload for autocomplete controls.

        A row is a (town, state) *pair*, so a town linked to its county as
        well as its state emitted one pair per link and the county one read as
        a state (issue #103). Iterate the junction rather than PostOffice so
        excluding subregion tiers does not drop towns that also have county links.
        """
        primary_qs = PostOfficeRegion.objects.filter(
            region__region_tier__in=Region.configured_primary_tiers(),
        )
        pairs = (
            primary_qs
            .exclude(post_office__name__isnull=True)
            .exclude(post_office__name__exact="")
            .values_list("post_office__name", "region__name")
            .order_by("post_office__name", "region__name")
            .distinct()
        )
        seen_pairs = {
            ((town or "").strip(), (state or "").strip())
            for town, state in pairs
        }

        towns_with_a_state = set(primary_qs.values_list("post_office_id", flat=True))
        out = [
            {"town": town, "state": state}
            for town, state in seen_pairs
        ]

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


class LetteringViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    queryset = Lettering.objects.all()
    serializer_class = LetteringSerializer
    permission_classes = [IsEditorWriteSuperuserDelete]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name"]
    ordering_fields = ["name", "created_date"]
    ordering = ["name"]


class ShapeViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    queryset = Shape.objects.all()
    serializer_class = ShapeSerializer
    permission_classes = [IsEditorWriteSuperuserDelete]
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields = ["name", "code"]
    ordering_fields = ["name", "code", "created_date"]
    ordering = ["name"]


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
    """People. Public reads; Editors add and rename (Trello T71)."""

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
    """Appointment events, filterable by office or by person (Trello T71)."""

    queryset = PostmasterTenure.objects.select_related(
        "postmaster", "post_office"
    ).order_by(F("date_appointed").asc(nulls_last=True), "tenure_id")
    serializer_class = PostmasterTenureSerializer
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForTenureOffice]
    http_method_names = ["get", "head", "options", "post", "patch"]
    filter_backends = [DjangoFilterBackend, filters.OrderingFilter]
    filterset_fields = {
        "post_office": ["exact"],
        "postmaster": ["exact"],
        "event": ["exact"],
    }
    ordering_fields = ["date_appointed", "tenure_id"]

    def _assert_responsible(self, post_office):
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
