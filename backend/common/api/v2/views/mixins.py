"""Shared mixins and version-restore helpers for API v2 ViewSets."""

from __future__ import annotations

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DatabaseError, IntegrityError, transaction
from django.db.models import ProtectedError
from django.http import Http404
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from common.audit import log_submission_transaction
from common.models import (
    Marking,
    PostOffice,
    SubmissionTransaction,
)
from common.submission_payload import parse_positive_int
from common.version_restore import (
    RestorePlanError,
    apply_restore_plan,
    preview_payload,
)

from ..permissions import _get_user_assigned_regions


RESTORE_FAILED_DETAIL = "Restore could not be completed; nothing was changed."
MAX_VERSION_NO = 2**31 - 1  # version_no is an IntegerField
RESTORE_OUTSIDE_REGION_DETAIL = "This version links markings in a region you are not responsible for."


class TimestampedWriteMixin:
    """Stamp created_by / modified_by on simple CRUD ViewSets."""

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user, modified_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(modified_by=self.request.user)


class ProtectedDeleteMixin:
    """Convert FK ProtectedError on DELETE into HTTP 409 Conflict."""

    protected_delete_detail = (
        "This record is referenced by existing records and cannot be deleted."
    )

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response(
                {"detail": self.protected_delete_detail},
                status=status.HTTP_409_CONFLICT,
            )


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
    return dict(SubmissionTransaction.ACTION_CHOICES).get(
        txn.action, txn.action.replace("_", " ").title()
    )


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
        return None, Response(
            {"detail": RESTORE_OUTSIDE_REGION_DETAIL},
            status=status.HTTP_403_FORBIDDEN,
        )
    return plan, None


class AuditedEntryMixin:
    """Shared recycle-bin, changelog, audit, and version-restore actions for Marking and Cover."""

    entry_model = None
    entry_label = ""
    entry_id_field = ""
    changelog_id_field = ""
    recycle_bin_model = None
    recycle_bin_fk_name = ""
    version_model = None
    version_fk_name = ""

    def _entry_all_queryset(self):
        return self.entry_model.all_objects.all()

    def _get_all_entry_or_none(self, raw_pk):
        pk = parse_positive_int(raw_pk)
        if pk is None:
            return None
        return self._entry_all_queryset().filter(pk=pk).first()

    def _is_responsible_for_entry(self, user, entry) -> bool:
        raise NotImplementedError

    def _build_entry_snapshot(self, entry) -> dict:
        raise NotImplementedError

    def _create_entry_version(self, entry, txn, actor):
        raise NotImplementedError

    def _log_entry_removed(self, entry, actor, reason: str):
        raise NotImplementedError

    def _log_entry_restored(self, entry, actor):
        raise NotImplementedError

    def _plan_entry_restore(self, entry, snapshot):
        raise NotImplementedError

    def _entry_txn_kwargs(self, entry) -> dict:
        raise NotImplementedError

    def _changelog_txns(self, entry):
        raise NotImplementedError

    def _summarize_snapshot(self, snap: dict) -> dict:
        raise NotImplementedError

    def get_object(self):
        raw_pk = self.kwargs.get(self.lookup_field)
        if parse_positive_int(raw_pk) is None:
            raise Http404
        try:
            return super().get_object()
        except Http404:
            # The default manager hides removed Entries. Allow ONLY the editor
            # responsible for this Entry (or a superuser) to load a removed
            # Entry on the detail page so they can restore it. Detail (retrieve)
            # reads only; every other caller keeps getting 404.
            if self.action != "retrieve":
                raise
            entry = self._get_all_entry_or_none(raw_pk)
            if entry and self._is_responsible_for_entry(self.request.user, entry):
                self.check_object_permissions(self.request, entry)
                return entry
            raise

    def perform_create(self, serializer):
        with transaction.atomic():
            entry = serializer.save(created_by=self.request.user, modified_by=self.request.user)
            after_snapshot = self._build_entry_snapshot(entry)
            txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_RECORD_CREATE,
                actor=self.request.user,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload={},
                after_payload=after_snapshot,
                **self._entry_txn_kwargs(entry),
            )
            self._create_entry_version(entry, txn, self.request.user)

    def perform_update(self, serializer):
        with transaction.atomic():
            before_snapshot = self._build_entry_snapshot(serializer.instance)
            entry = serializer.save(modified_by=self.request.user)
            after_snapshot = self._build_entry_snapshot(entry)
            txn = log_submission_transaction(
                action=SubmissionTransaction.ACTION_RECORD_UPDATE,
                actor=self.request.user,
                source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                before_payload=before_snapshot,
                after_payload=after_snapshot,
                **self._entry_txn_kwargs(entry),
            )
            self._create_entry_version(entry, txn, self.request.user)

    @action(detail=True, methods=["post"], url_path="remove", permission_classes=[IsAuthenticated])
    def remove(self, request, pk=None):
        entry = self._get_all_entry_or_none(pk)
        label_lower = self.entry_label.lower()
        if not entry:
            return Response(
                {"detail": f"{self.entry_label} not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if not self._is_responsible_for_entry(request.user, entry):
            return Response(
                {"detail": f"You are not allowed to remove this {label_lower}."},
                status=status.HTTP_403_FORBIDDEN,
            )
        fk_filter = {self.recycle_bin_fk_name: entry}
        if self.recycle_bin_model.objects.filter(**fk_filter).exists():
            return Response(
                {"detail": f"{self.entry_label} is already in the recycle bin."},
                status=status.HTTP_409_CONFLICT,
            )
        reason = ""
        if isinstance(request.data, dict):
            reason = (request.data.get("reason") or "").strip()
        try:
            with transaction.atomic():
                self._log_entry_removed(entry, request.user, reason)
                self.recycle_bin_model.objects.create(
                    **fk_filter,
                    removed_by=request.user,
                    reason=reason,
                )
        except IntegrityError:
            return Response(
                {"detail": f"{self.entry_label} is already in the recycle bin."},
                status=status.HTTP_409_CONFLICT,
            )
        return Response(
            {"detail": f"{self.entry_label} removed.", self.entry_id_field: entry.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="restore", permission_classes=[IsAuthenticated])
    def restore(self, request, pk=None):
        entry = self._get_all_entry_or_none(pk)
        label_lower = self.entry_label.lower()
        if not entry:
            return Response(
                {"detail": f"{self.entry_label} not found."},
                status=status.HTTP_404_NOT_FOUND,
            )
        if not self._is_responsible_for_entry(request.user, entry):
            return Response(
                {"detail": f"You are not allowed to restore this {label_lower}."},
                status=status.HTTP_403_FORBIDDEN,
            )
        fk_filter = {self.recycle_bin_fk_name: entry}
        bin_row = self.recycle_bin_model.objects.filter(**fk_filter).first()
        if not bin_row:
            return Response(
                {"detail": f"{self.entry_label} is not in the recycle bin."},
                status=status.HTTP_404_NOT_FOUND,
            )
        with transaction.atomic():
            bin_row.delete()
            self._log_entry_restored(entry, request.user)
        return Response(
            {"detail": f"{self.entry_label} restored.", self.entry_id_field: entry.pk},
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get"], url_path="changelog", permission_classes=[IsAuthenticated])
    def changelog(self, request, pk=None):
        # Use all_objects so a removed (recycle-binned) Entry's history stays
        # viewable; the default manager would 404 it. Responsibility is checked
        # explicitly below.
        entry = self._get_all_entry_or_none(pk)
        if not entry:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if not self._is_responsible_for_entry(request.user, entry):
            return Response(
                {"detail": "You are not allowed to view changelog for this record."},
                status=status.HTTP_403_FORBIDDEN,
            )

        txns = list(
            self._changelog_txns(entry)
            .select_related("actor", "submission")
            .order_by("-created_at", "-id")
            .distinct()
        )
        versions = list(
            self.version_model.objects.filter(**{self.version_fk_name: entry})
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
                    "action_label": action_labels.get(
                        txn.action, txn.action.replace("_", " ").title()
                    ),
                    "actor": actor_name,
                    "actor_email": actor_email,
                    "source": txn.source,
                    "submission_id": txn.submission_id,
                    "version_no": version_no_by_txn_id.get(txn.id),
                    "diff": txn.diff_payload or [],
                    "caption_change": _caption_change(txn),
                    "summary": (
                        f"{action_labels.get(txn.action, txn.action)} "
                        f"by {actor_email or actor_name or 'system'}"
                    ),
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
            txn = (
                txn_by_id.get(version.transaction_id)
                if version.transaction_id is not None
                else None
            )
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
                "snapshot": self._summarize_snapshot(version.snapshot),
            }
            version_rows.append(row)
            if txn_action in approved_actions:
                approved_version_rows.append(row)

        return Response(
            {
                self.changelog_id_field: entry.pk,
                "events": events,
                "versions": version_rows,
                "approved_versions": approved_version_rows,
            }
        )

    @action(
        detail=True,
        methods=["get"],
        url_path="restore-preview",
        permission_classes=[IsAuthenticated],
    )
    def restore_preview(self, request, pk=None):
        """What restoring a version would change, without writing (Trello T74)."""
        entry = self.get_object()
        if not self._is_responsible_for_entry(request.user, entry):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        version, error = _version_for_restore(
            self.version_model,
            {self.version_fk_name: entry},
            request.query_params.get("version_no"),
        )
        if error:
            return error
        plan, error = _restore_plan_response(
            self._plan_entry_restore, entry, version, request.user
        )
        if error:
            return error
        return Response(preview_payload(plan, version, _version_action_label(version)))

    @action(
        detail=True,
        methods=["post"],
        url_path="restore-version",
        permission_classes=[IsAuthenticated],
    )
    def restore_version(self, request, pk=None):
        entry = self.get_object()
        if not self._is_responsible_for_entry(request.user, entry):
            return Response(
                {"detail": "You are not allowed to restore this record."},
                status=status.HTTP_403_FORBIDDEN,
            )
        restore_from, error = _version_for_restore(
            self.version_model,
            {self.version_fk_name: entry},
            (request.data or {}).get("version_no"),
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
                try:
                    entry = self.entry_model.objects.select_for_update().get(pk=entry.pk)
                except self.entry_model.DoesNotExist:
                    return Response(
                        {"detail": f"{self.entry_label} not found."},
                        status=status.HTTP_404_NOT_FOUND,
                    )
                plan, error = _restore_plan_response(
                    self._plan_entry_restore, entry, restore_from, request.user
                )
                if error:
                    return error
                before_snapshot = self._build_entry_snapshot(entry)
                apply_restore_plan(plan, request.user)
                entry.refresh_from_db()
                after_snapshot = self._build_entry_snapshot(entry)
                txn = log_submission_transaction(
                    action=SubmissionTransaction.ACTION_RESTORE_VERSION,
                    actor=request.user,
                    source=SubmissionTransaction.SOURCE_EDITOR_PORTAL,
                    before_payload=before_snapshot,
                    after_payload=after_snapshot,
                    extra_payload={
                        "restored_from_version_no": restore_from.version_no,
                        "limitations": plan.limitations,
                        "relationships": plan.relationship_counts(),
                    },
                    **self._entry_txn_kwargs(entry),
                )
                new_version = self._create_entry_version(entry, txn, request.user)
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
