"""Collection and Editor Roster views for API v2."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.db.models import Count
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from common.models import Collection, CollectionAssignment

from ..permissions import IsEditor, IsSuperuser
from ..serializers import CollectionSerializer
from .mixins import ProtectedDeleteMixin, TimestampedWriteMixin


User = get_user_model()


class CollectionViewSet(ProtectedDeleteMixin, TimestampedWriteMixin, viewsets.ModelViewSet):
    """
    Reads: any authenticated user.
    Writes (incl. assign / unassign editor): Administrators only.
    """

    queryset = (
        Collection.objects.select_related("region")
        .annotate(_editor_count=Count("editor_assignments"))
        .all()
    )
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
            return [IsEditor()]
        if self.action == "destroy":
            return [IsSuperuser()]
        return [IsAdminUser()]

    @action(detail=True, methods=["get"], url_path="editors")
    def editors(self, request, pk=None):
        collection = self.get_object()
        rows = collection.editor_assignments.select_related("user").order_by("user__username")
        include_email = bool(request.user and request.user.is_superuser)
        payload = []
        for ca in rows:
            item = {
                "id": ca.pk,
                "user_id": ca.user_id,
                "username": ca.user.username,
            }
            if include_email:
                item["email"] = getattr(ca.user, "email", "") or ""
            payload.append(item)
        return Response(payload)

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
    GET /editor-roster/ -- every active state editor, grouped by state (Trello T46).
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
            group = groups.setdefault(
                region.pk,
                {"abbrev": region.abbrev, "name": region.name, "editors": {}},
            )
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
