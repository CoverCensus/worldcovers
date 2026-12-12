"""Marking ViewSet, date-range summary, and catalog-code suggestion views for API v2."""

from __future__ import annotations

from django.db.models import Exists, Max, Min, OuterRef, Prefetch, Q
from django.db.models.functions import ExtractYear
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from common.audit import (
    build_marking_snapshot,
    create_marking_version,
    log_marking_removed,
    log_marking_restored,
)
from common.catalog_codes import CatalogCodeError, suggest_direct_catalog_code
from common.filters import (
    AliasedOrderingFilter,
    CitationAwareMarkingSearchFilter,
    MarkingListFilter,
    pre_statehood_wv_marking_ids,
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
from common.models import (
    Image,
    Marking,
    MarkingRecycleBin,
    MarkingType,
    MarkingVersion,
    PostOffice,
    PostOfficeRegion,
    Region,
    SubmissionTransaction,
)
from common.submission_apply import _parse_decimal
from common.submission_payload import parse_int
from common.version_restore import plan_marking_restore
from woco.pagination import MarkingListPagination

from ..permissions import (
    IsEditorOrAdminWrite,
    IsResponsibleForRegion,
    _get_user_assigned_regions,
    _user_is_responsible_for_marking,
    user_can_review_submissions,
    user_is_responsible_for_post_office,
)
from ..serializers import (
    MarkingListSerializer,
    MarkingSerializer,
    RecycleBinMarkingSerializer,
    _format_decimal,
    image_public_url,
)
from .mixins import AuditedEntryMixin


def _marking_list_queryset():
    """Optimized queryset for Marking list-style endpoints."""
    return Marking.objects.select_related(
        "post_office", "shape", "lettering", "color"
    ).prefetch_related(
        "post_office__post_office_regions__region"
    ).annotate(
        primary_region_name=_primary_region_subquery("name"),
        primary_region_abbrev=_primary_region_subquery("abbrev"),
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


class MarkingViewSet(AuditedEntryMixin, viewsets.ModelViewSet):
    """Unified marking ViewSet (TOWNMARK | RATEMARK | AUXMARK)."""

    pagination_class = MarkingListPagination
    queryset = Marking.objects.all()
    permission_classes = [IsEditorOrAdminWrite, IsResponsibleForRegion]
    filter_backends = [DjangoFilterBackend, CitationAwareMarkingSearchFilter, AliasedOrderingFilter]
    filterset_class = MarkingListFilter
    http_method_names = ["get", "post", "put", "patch", "head", "options", "trace"]
    search_fields = [
        "code",
        "inscription_txt",
        "desc",
        "type",
        "post_office__post_office_regions__region__name",
        "post_office__name",
        "shape__name",
        "lettering__name",
        "color__name",
    ]
    ordering_aliases = {
        "post_office__post_office_regions__region__name": "primary_region_name",
        "post_office__post_office_regions__region__abbrev": "primary_region_abbrev",
    }
    ordering_fields = [
        "primary_region_name",
        "primary_region_abbrev",
        "post_office__name",
        "code",
        "type",
        "is_manuscript",
        "shape__name",
        "lettering__name",
        "color__name",
        "width",
        "height",
        "earliest_seen",
        "latest_seen",
        "id",
    ]
    default_ordering = [
        "primary_region_name",
        "is_manuscript",
        "post_office__name",
        "earliest_seen",
        "id",
    ]

    entry_model = Marking
    entry_label = "Marking"
    entry_id_field = "markingId"
    changelog_id_field = "marking_id"
    recycle_bin_model = MarkingRecycleBin
    recycle_bin_fk_name = "marking"
    version_model = MarkingVersion
    version_fk_name = "marking"

    def _entry_all_queryset(self):
        return (
            Marking.all_objects
            .select_related("post_office", "shape", "lettering", "color")
            .prefetch_related("post_office__post_office_regions__region")
        )

    def _is_responsible_for_entry(self, user, entry) -> bool:
        return _user_is_responsible_for_marking(user, entry)

    def perform_create(self, serializer):
        post_office = serializer.validated_data.get("post_office")
        if not user_is_responsible_for_post_office(self.request.user, post_office):
            raise PermissionDenied(
                "You are not assigned to the region this post office belongs to."
            )
        super().perform_create(serializer)

    def perform_update(self, serializer):
        new_po = serializer.validated_data.get("post_office")
        if new_po is not None and new_po.pk != serializer.instance.post_office_id:
            if not user_is_responsible_for_post_office(self.request.user, new_po):
                raise PermissionDenied(
                    "You are not assigned to the region this post office belongs to."
                )
        super().perform_update(serializer)

    def _build_entry_snapshot(self, entry) -> dict:
        return build_marking_snapshot(entry)

    def _create_entry_version(self, entry, txn, actor):
        return create_marking_version(entry, txn, actor)

    def _log_entry_removed(self, entry, actor, reason: str):
        log_marking_removed(entry, actor, reason)

    def _log_entry_restored(self, entry, actor):
        log_marking_restored(entry, actor)

    def _plan_entry_restore(self, entry, snapshot):
        return plan_marking_restore(entry, snapshot)

    def _entry_txn_kwargs(self, entry) -> dict:
        return {
            "submission": getattr(entry, "submission", None),
            "marking": entry,
        }

    def _changelog_txns(self, entry):
        return SubmissionTransaction.objects.filter(
            Q(marking=entry) | Q(submission__marking=entry)
        )

    def _summarize_snapshot(self, snap: dict) -> dict:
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

    @property
    def ordering(self):
        default = list(self.default_ordering)
        request = getattr(self, "request", None)
        if request is None:
            return default
        params = request.query_params
        if not str(params.get("state") or "").strip():
            return default
        if params.get("ordering"):
            return default
        return [key for key in default if key != "primary_region_name"]

    def get_queryset(self):
        return _marking_list_queryset()

    def get_serializer_class(self):
        if self.action == "list":
            return MarkingListSerializer
        return MarkingSerializer

    @extend_schema(
        responses=inline_serializer(
            name="MarkingCount",
            fields={"count": serializers.IntegerField(min_value=0)},
        )
    )
    @action(detail=False, methods=["get"])
    def count(self, request):
        return Response({"count": Marking.objects.count()})

    @staticmethod
    def _hydrate_marking_page(page_ids, base_qs):
        if not page_ids:
            return []
        rows = base_qs.filter(pk__in=page_ids).order_by().prefetch_related(None)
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
            subject_type=Image.SUBJECT_MARKING, subject_id__in=by_id
        ).order_by("display_order", "image_id"):
            by_id[image.subject_id]._marking_images.append(image)
        return [by_id[pk] for pk in page_ids if pk in by_id]

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page_ids = self.paginate_queryset(queryset.values_list("pk", flat=True))
        page = self._hydrate_marking_page(page_ids, self.get_queryset())
        return self.get_paginated_response(self.get_serializer(page, many=True).data)

    @action(
        detail=False,
        methods=["get"],
        url_path="recycle-bin",
        permission_classes=[IsAuthenticated],
    )
    def recycle_bin(self, request):
        """List markings currently in the recycle bin, scoped to the editor's active regions."""
        user = request.user
        if not user_can_review_submissions(user):
            return Response(
                {"detail": "You are not allowed to view the recycle bin."},
                status=status.HTTP_403_FORBIDDEN,
            )
        base_qs = (
            Marking.all_objects.filter(recycle_bin_entry__isnull=False)
            .select_related(
                "post_office",
                "shape",
                "lettering",
                "color",
                "recycle_bin_entry",
                "recycle_bin_entry__removed_by",
            )
            .annotate(
                primary_region_name=_primary_region_subquery("name"),
                primary_region_abbrev=_primary_region_subquery("abbrev"),
                cross_listed_pre_statehood=Exists(
                    pre_statehood_wv_marking_ids().filter(pk=OuterRef("pk"))
                ),
            )
            .order_by("-recycle_bin_entry__removed_at")
        )
        qs = base_qs
        if not user.is_superuser:
            assigned_primary_ids = set(
                Region.objects.filter(
                    collection__editor_assignments__user=user
                ).values_list("pk", flat=True)
            )
            if assigned_primary_ids:
                qs = qs.annotate(
                    _active_primary_region_id=_primary_region_subquery("id")
                ).filter(_active_primary_region_id__in=assigned_primary_ids)
            else:
                qs = qs.none()
        page_ids = self.paginate_queryset(qs.values_list("pk", flat=True))
        if page_ids is not None:
            page = self._hydrate_marking_page(page_ids, base_qs)
            serializer = RecycleBinMarkingSerializer(
                page, many=True, context=self.get_serializer_context()
            )
            return self.get_paginated_response(serializer.data)
        all_ids = list(qs.values_list("pk", flat=True))
        rows = self._hydrate_marking_page(all_ids, base_qs)
        serializer = RecycleBinMarkingSerializer(
            rows, many=True, context=self.get_serializer_context()
        )
        return Response(serializer.data)

    @action(
        detail=False,
        methods=["get"],
        url_path="my-assigned",
        permission_classes=[IsAuthenticated],
    )
    def my_assigned(self, request):
        user = request.user
        assigned_primary_ids = set(
            Region.objects.filter(
                collection__editor_assignments__user=user
            ).values_list("pk", flat=True)
        )
        if not assigned_primary_ids:
            empty = self.get_queryset().none()
            page = self.paginate_queryset(empty)
            if page is not None:
                serializer = MarkingListSerializer(
                    page, many=True, context=self.get_serializer_context()
                )
                return self.get_paginated_response(serializer.data)
            return Response(
                MarkingListSerializer(
                    empty, many=True, context=self.get_serializer_context()
                ).data
            )
        base_qs = self.get_queryset()
        qs = (
            base_qs.annotate(_active_primary_region_id=_primary_region_subquery("id"))
            .filter(_active_primary_region_id__in=assigned_primary_ids)
            .order_by("-created_date")
        )
        page_ids = self.paginate_queryset(qs.values_list("pk", flat=True))
        if page_ids is not None:
            page = self._hydrate_marking_page(page_ids, base_qs)
            serializer = MarkingListSerializer(
                page, many=True, context=self.get_serializer_context()
            )
            return self.get_paginated_response(serializer.data)
        all_ids = list(qs.values_list("pk", flat=True))
        rows = self._hydrate_marking_page(all_ids, base_qs)
        return Response(
            MarkingListSerializer(
                rows, many=True, context=self.get_serializer_context()
            ).data
        )

    @action(detail=False, methods=["get"], url_path="similar")
    def similar(self, request):
        """Existing Markings that look like the one a Contributor is typing (T48)."""
        empty = {"results": [], "match_count": 0, "related_count": 0}
        params = request.query_params
        type_ = (params.get("type") or "").strip().upper()
        town = (params.get("town") or "").strip()
        typed_inscription = inscription_key(params.get("inscription"))
        typed_town_key = town_match_key(town)
        if (
            type_ not in MarkingType.values
            or not typed_town_key
            or not typed_inscription
        ):
            return Response(empty)
        region = Region.primary_for_state_term(params.get("state"))
        if region is None:
            return Response(empty)

        region_scope = Region.including_counties(Region.objects.filter(pk=region.pk))
        office_ids = [
            office_id
            for office_id, name in PostOffice.objects.filter(
                post_office_regions__region__in=region_scope
            )
            .distinct()
            .values_list("id", "name")
            if town_match_key(name or "") == typed_town_key
        ]
        if not office_ids:
            return Response(empty)

        rows = Marking.objects.filter(post_office_id__in=office_ids, type=type_)
        exclude_id = parse_int(params.get("exclude"))
        if exclude_id is not None:
            rows = rows.exclude(pk=exclude_id)
        rows = (
            rows.annotate(
                primary_region_id=_primary_region_subquery("id"),
                state_abbrev=_primary_region_subquery("abbrev"),
                state_code=_primary_region_subquery("code"),
            )
            .filter(primary_region_id=region.pk)
            .values(*SCAN_FIELDS, "color__hex_val")
            .order_by("id")
        )

        typed = {
            "state_code": region.code,
            "post_office__name": town,
            "type": type_,
            "inscription_txt": params.get("inscription"),
            "shape_id": parse_int(params.get("shape")),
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
        return Response(
            {
                "results": results,
                "match_count": len(matches),
                "related_count": len(related),
            }
        )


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
