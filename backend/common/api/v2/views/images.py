"""Polymorphic Image ViewSet (COVER | MARKING) for API v2."""

from __future__ import annotations

import math
import uuid
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Max
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import filters, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response

from common.audit import (
    build_cover_snapshot,
    build_marking_snapshot,
    create_cover_version,
    create_marking_version,
    log_submission_transaction,
)
from common.images import (
    MAX_IMAGE_DESCRIPTION_LENGTH,
    CropError,
    RotateError,
    crop_image_bytes,
    extract_image_metadata,
    normalize_angle,
    resolve_media_path,
    rotate_image_bytes,
)
from common.models import (
    Cover,
    CoverMarking,
    Image,
    Marking,
    SubmissionTransaction,
)
from common.submission_payload import parse_int

from ..permissions import (
    IsEditorOrAdminWrite,
    IsResponsibleForImageSubject,
    user_is_responsible_for_subject,
)
from ..serializers import ImageSerializer


def _parse_angle(raw):
    """A rotation in clockwise degrees, normalized to (-180, 180], or None.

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


def _resolve_existing_media_path(storage_filename: str) -> Path | None:
    try:
        resolved = resolve_media_path(storage_filename)
    except ValueError:
        return None
    return resolved if resolved.is_file() else None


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
        """Save a rectangle of this image as a new image."""
        source = self.get_object()
        self.check_object_permissions(request, source)

        source_subject, _, _ = _image_entry(source)
        if source_subject is None:
            return Response(
                {"detail": "This image's Entry is not in the catalog."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_description = request.data.get("image_description", "")
        if raw_description is None:
            raw_description = ""
        if not isinstance(raw_description, str):
            return Response(
                {"detail": "image_description must be text."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        image_description = raw_description.strip()
        if len(image_description) > MAX_IMAGE_DESCRIPTION_LENGTH:
            return Response(
                {"detail": f"Caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        # Optional destination (workspace issues.md #182 / Trello T37).
        destination = None
        dest_type_raw = str(request.data.get("subject_type") or "").strip().upper()
        dest_id_raw = request.data.get("subject_id")
        if dest_type_raw or dest_id_raw not in (None, ""):
            dest_id = parse_int(dest_id_raw)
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
                    {"detail": f"Unknown marking id: {dest_id}."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not CoverMarking.objects.filter(
                cover_id=source.subject_id,
                marking_id=dest_id,
                review_status=CoverMarking.REVIEW_APPROVED,
            ).exists():
                return Response(
                    {"detail": f"Marking {dest_id} is not an approved association of this Cover."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if Image.objects.filter(
                subject_type=Image.SUBJECT_MARKING, subject_id=dest_id
            ).exists():
                return Response(
                    {
                        "detail": (
                            f"Marking {dest_id} already has an image; cropping into it is "
                            "offered only when it has none."
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not user_is_responsible_for_subject(request.user, Image.SUBJECT_MARKING, dest_id):
                return Response(
                    {"detail": f"You are not responsible for Marking {dest_id}."},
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

        angle = 0.0
        raw_angle = request.data.get("angle")
        if raw_angle is not None:
            angle = _parse_angle(raw_angle)
            if angle is None:
                return Response(
                    {"detail": "angle must be a number of degrees."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        resolved = _resolve_existing_media_path(source.storage_filename)
        if resolved is None:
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

        media_root = Path(settings.MEDIA_ROOT).resolve()
        destination_path = resolved.parent / f"{uuid.uuid4().hex}.png"
        storage_name = destination_path.relative_to(media_root).as_posix()
        destination_path.write_bytes(content)

        try:
            with transaction.atomic():
                if destination is not None:
                    if Image.objects.select_for_update().filter(
                        subject_type=target_type, subject_id=target_id
                    ).exists():
                        destination_path.unlink(missing_ok=True)
                        return Response(
                            {"detail": f"Marking {target_id} already has an image."},
                            status=status.HTTP_409_CONFLICT,
                        )
                    display_order = 0
                else:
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
                    image_description=image_description,
                    is_tracing=source.is_tracing,
                    display_order=display_order,
                    cropped_from=source,
                    uploaded_by=request.user,
                    created_by=request.user,
                    modified_by=request.user,
                    **metadata,
                )
        except Exception:
            destination_path.unlink(missing_ok=True)
            raise

        serializer = self.get_serializer(cropped)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[IsEditorOrAdminWrite, IsResponsibleForImageSubject],
    )
    def rotate(self, request, pk=None):
        """Turn a Marking or Cover image clockwise by any angle, in place (Trello T66)."""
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
        resolved = _resolve_existing_media_path(previous_storage_filename)
        if resolved is None:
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

        media_root = Path(settings.MEDIA_ROOT).resolve()
        destination_path = resolved.parent / f"{uuid.uuid4().hex}.png"
        storage_name = destination_path.relative_to(media_root).as_posix()
        destination_path.write_bytes(content)

        try:
            with transaction.atomic():
                try:
                    image = Image.objects.select_for_update().get(pk=image.pk)
                except Image.DoesNotExist:
                    destination_path.unlink(missing_ok=True)
                    return Response(
                        {"detail": "Image not found."},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                if (
                    image.storage_filename != previous_storage_filename
                    or (image.subject_type, image.subject_id) != previous_subject
                ):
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
        except Exception:
            destination_path.unlink(missing_ok=True)
            raise

        serializer = self.get_serializer(image)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[IsEditorOrAdminWrite, IsResponsibleForImageSubject],
    )
    def caption(self, request, pk=None):
        """Change a saved image's caption (Trello T87)."""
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
            try:
                image = Image.objects.select_for_update().get(pk=image.pk)
            except Image.DoesNotExist:
                return Response(
                    {"detail": "Image not found."},
                    status=status.HTTP_404_NOT_FOUND,
                )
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
                    next_default.save(
                        update_fields=["display_order", "modified_by", "modified_date"]
                    )
