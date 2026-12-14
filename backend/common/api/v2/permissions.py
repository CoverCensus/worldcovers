"""
DRF permission classes backed by real Django RBAC.

Role mapping (see plan in
.claude/plans/currently-the-system-has-prancy-wilkinson.md):

    Guest          -> anonymous request
    Contributor    -> in `Contributors` group
    Editor         -> assigned to at least one Collection, or has
                      `common.review_submission`
    Administrator  -> `is_superuser` (single-person admin per design)

There is no separate Administrator group. `IsSuperuser` below is the
Administrator check for new endpoints (Trello T84). `CollectionViewSet` writes
still use DRF's `IsAdminUser`, which tests `is_staff`, a looser pre-existing
definition left as found.
"""
from __future__ import annotations

from rest_framework.permissions import BasePermission, SAFE_METHODS

from common.models import Submission, Region


REVIEW_SUBMISSION_PERM = "common.review_submission"


def user_assigned_collection_ids(user) -> set[int]:
    """Return the set of Collection IDs this user is assigned to as an Editor."""
    if not user or not user.is_authenticated:
        return set()
    return set(
        user.collection_assignments.values_list("collection_id", flat=True)
    )


def user_can_review_submissions(user) -> bool:
    """
    Return True when the user can enter review flows.

    CollectionAssignment is the scoped editor source of truth. The
    `common.review_submission` permission is retained for legacy group-based
    editor accounts and broad catalog tooling.
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if user.has_perm(REVIEW_SUBMISSION_PERM):
        return True
    return bool(user_assigned_collection_ids(user))


def _get_user_assigned_regions(user):
    if not user or not user.is_authenticated:
        return Region.objects.none()
    assigned = Region.objects.filter(collection__editor_assignments__user=user)
    return Region.including_counties(assigned)


def user_is_responsible_for_post_office(user, post_office):
    """Whether ``user`` may write rows that hang off ``post_office``.

    The office's current state/territory region (PostOffice.region, which
    skips county tiers) must be one of the user's assigned regions. Shared by
    the marking check below and by PostmasterTenure writes (Trello T71).
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if not user_can_review_submissions(user):
        return False
    if post_office is None:
        return False
    region = post_office.region
    if region is None:
        return False
    return _get_user_assigned_regions(user).filter(pk=region.pk).exists()


def _user_is_responsible_for_marking(user, marking):
    if not marking or not marking.post_office_id:
        return bool(user and user.is_authenticated and user.is_superuser)
    return user_is_responsible_for_post_office(user, marking.post_office)


def _user_is_responsible_for_cover(user, cover):
    """
    A cover's regions are derived from the markings linked to it
    (CoverMarking -> Marking -> post_office -> region). An editor is
    responsible for the whole cover only if every one of those regions is in
    their assigned regions.

    When an approved Cover has no CoverMarking rows yet (for example, it was
    approved before its sibling Marking Submissions in a reverse-workflow
    batch), fall back to the Collection(s) of its approved Cover Submissions.
    A Cover with neither linked Markings nor an approved Submission remains
    superuser-only.
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    if not user_can_review_submissions(user):
        return False
    assigned_ids = set(
        _get_user_assigned_regions(user).values_list("pk", flat=True)
    )
    assigned_collection_ids = user_assigned_collection_ids(user)
    if not assigned_ids and not assigned_collection_ids:
        return False
    cms = list(cover.cover_markings.select_related("marking__post_office").all())
    if cms:
        if not assigned_ids:
            return False
        region_ids = set()
        for cm in cms:
            post_office = cm.marking.post_office if cm.marking else None
            # PostOffice.region is a property resolving the most-recent active region.
            region = post_office.region if post_office else None
            if region is None:
                return False
            region_ids.add(region.pk)
        return bool(region_ids) and region_ids.issubset(assigned_ids)
    if not assigned_collection_ids:
        return False
    approved_collection_ids = set(
        Submission.objects.filter(
            cover_id=cover.pk,
            status=Submission.STATUS_APPROVED,
            collection__isnull=False,
        ).values_list("collection_id", flat=True)
    )
    if not approved_collection_ids:
        return False
    return approved_collection_ids.issubset(assigned_collection_ids)


class IsSuperuser(BasePermission):
    """
    Administrator only: `is_superuser` (there is no Administrator group).

    Used for the pending login-request list (Trello T84), which carries the
    requesters' names and email addresses -- the same rows the Administrator
    already sees in Django admin, and never part of a public response.
    """

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_superuser)


class IsEditor(BasePermission):
    """
    Granted to assigned editors, users with the review permission, or superusers.

    This is a pure role check; it does NOT scope to a specific Collection.
    Use `CanReviewSubmission` when you need to also verify the user is
    assigned to the submission's Collection.
    """

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        return user_can_review_submissions(user)


class IsEditorOrAdminWrite(IsEditor):
    """
    Public reads pass; unsafe writes require an Editor or Administrator.

    Use this for direct catalog endpoints where contributors must go through
    the submission review flow, but editors are allowed to enter live catalog
    vocabulary and records.
    """

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return super().has_permission(request, view)


def user_is_responsible_for_subject(user, subject_type, subject_id):
    """Whether ``user`` may act on the (subject_type, subject_id) a row hangs off.

    The polymorphic children -- Image, DateSeen -- carry no FK to their parent,
    so the subject has to be looked up before the ordinary marking/cover checks
    apply. They share the same 'COVER'/'MARKING' subject_type values, so this
    takes the pair rather than a row: object-level permission checks have an
    instance to read it off, but CREATE does not, and has to pass the values
    straight out of validated_data.

    A row pointing at a subject that no longer exists is superuser-only: there
    is no region to reason about. (Deleting a Marking or Cover orphans its
    child rows silently -- there is no cascade.) `all_objects` is deliberate:
    a recycle-binned subject still resolves to its region.
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    from common.models import Cover, Marking

    # Literals rather than Image.SUBJECT_* / DateSeen.SUBJECT_*: this is
    # generic over the polymorphic children, and keying it on one model's
    # constants would read as though the others were being coerced to it.
    # The two models define the same values (models.py, Image and DateSeen).
    if subject_type == "MARKING":
        marking = Marking.all_objects.filter(pk=subject_id).first()
        return _user_is_responsible_for_marking(user, marking)
    if subject_type == "COVER":
        cover = Cover.all_objects.filter(pk=subject_id).first()
        if cover is None:
            return False
        return _user_is_responsible_for_cover(user, cover)
    return False


def user_is_responsible_for_image(user, image):
    """Whether ``user`` may act on ``image``, via the subject it hangs off."""
    if not user or not user.is_authenticated:
        return False
    # Superuser short-circuits ahead of the None check, so a superuser passes
    # even for a row we could not load. Preserved from the pre-extraction
    # version deliberately -- callers depend on it.
    if user.is_superuser:
        return True
    if image is None:
        return False
    return user_is_responsible_for_subject(user, image.subject_type, image.subject_id)


class _ResponsibleWritePermission(BasePermission):
    """Shared base for object-level Editor/Admin writes scoped to a Collection."""

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (user.is_superuser or user_can_review_submissions(user))
        )

    def has_object_permission(self, request, view, obj):
        if request.method in SAFE_METHODS:
            return True
        return self._is_responsible(request.user, obj)

    def _is_responsible(self, user, obj) -> bool:
        raise NotImplementedError


class IsResponsibleForRegion(_ResponsibleWritePermission):
    """Object-level write check for Marking-bound resources."""

    def _is_responsible(self, user, obj) -> bool:
        from common.models import Marking

        marking = obj if isinstance(obj, Marking) else getattr(obj, "marking", None)
        return _user_is_responsible_for_marking(user, marking)


class IsResponsibleForCover(_ResponsibleWritePermission):
    """Object-level write check for Cover and CoverValuation rows."""

    def _is_responsible(self, user, obj) -> bool:
        from common.models import Cover

        cover = obj if isinstance(obj, Cover) else getattr(obj, "cover", None)
        if cover is None:
            return bool(user and user.is_authenticated and user.is_superuser)
        return _user_is_responsible_for_cover(user, cover)


class IsResponsibleForCoverMarking(_ResponsibleWritePermission):
    """Object-level write check for CoverMarking rows, scoped to Marking's region."""

    def _is_responsible(self, user, obj) -> bool:
        return _user_is_responsible_for_marking(user, getattr(obj, "marking", None))


class IsResponsibleForSubject(_ResponsibleWritePermission):
    """Object-level write check for polymorphic (subject_type, subject_id) rows."""

    def _is_responsible(self, user, obj) -> bool:
        return user_is_responsible_for_subject(user, obj.subject_type, obj.subject_id)


class IsResponsibleForImageSubject(_ResponsibleWritePermission):
    """
    Object-level write check for Image rows, scoped to the subject's region.

    Applies to update, delete, and crop. Creation and move destinations are
    checked in ImageViewSet against the validated subject before saving.
    """

    def _is_responsible(self, user, obj) -> bool:
        return user_is_responsible_for_image(user, obj)


class IsResponsibleForDateSeenSubject(IsResponsibleForSubject):
    """
    Object-level write check for DateSeen rows, scoped to the subject's region.

    This covers PUT/PATCH/DELETE only -- DRF does not call
    has_object_permission on create, so DateSeenViewSet.perform_create runs the
    same check by hand against validated_data.
    """


class IsResponsibleForTenureOffice(_ResponsibleWritePermission):
    """
    Object-level write check for PostmasterTenure rows, scoped to the office's
    region (Trello T71).
    """

    def _is_responsible(self, user, obj) -> bool:
        return user_is_responsible_for_post_office(user, obj.post_office)


class CanReviewSubmission(BasePermission):
    """
    Object-level: user can review (approve/reject/edit) THIS submission.

    Allowed if:
    - superuser, or
    - is assigned to the submission's Collection, with legacy support for
      users carrying `common.review_submission`.

    For collection-listing actions (no object yet), allow any authenticated user
    in the Editors group; per-object filtering happens in get_queryset.
    """

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        return True  # Allow contributors to list their own; per-object check below

    def has_object_permission(self, request, view, obj):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True

        # Read access: contributors can see their own; editors can see anything in their collections.
        if request.method in SAFE_METHODS:
            if getattr(obj, "contributor_id", None) == user.id:
                return True
            if not user_can_review_submissions(user):
                return False
            return obj.collection_id in user_assigned_collection_ids(user)

        # Write access (approve/reject/edit): must be assigned to this Collection.
        if not user_can_review_submissions(user):
            return False
        return obj.collection_id in user_assigned_collection_ids(user)


class IsOwnDeletableSubmission(BasePermission):
    """
    Object-level: a user may hard-DELETE (withdraw) a Submission they own as
    long as it has NOT been approved. Draft, pending, needs_revision and
    rejected submissions have no published Marking of their own yet -- the
    catalog row is only created/updated on approval -- so deleting them has no
    downstream catalog impact, the same rationale that made draft delete safe.
    An approved submission can never be hard-deleted through this path (not
    even by a superuser); removing the resulting published marking goes through
    the marking REMOVE / recycle-bin flow instead. The owner (contributor) may
    delete their own; superusers may delete any non-approved submission.
    """

    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated)

    def has_object_permission(self, request, view, obj):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        # Approved submissions are off-limits to this true-delete path.
        if getattr(obj, "status", None) == Submission.STATUS_APPROVED:
            return False
        if user.is_superuser:
            return True
        return getattr(obj, "contributor_id", None) == user.id


class IsEditorWriteSuperuserDelete(BasePermission):
    """
    Reads (GET/HEAD/OPTIONS): public.
    POST/PUT/PATCH: Editors and Administrators.
    DELETE: Administrators (superusers) only.
    """

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        if request.method in ("POST", "PUT", "PATCH"):
            return user_can_review_submissions(user)
        return False


class CanManageReferenceWorks(IsEditorWriteSuperuserDelete):
    """
    Reads (GET/HEAD/OPTIONS): anyone, signed in or not. Reference Works are
    public bibliography that every Citation card and the public cover page
    show; gating them made CoverDetail fail for signed-out visitors, because
    it loads /reference-works/ alongside the cover and one 403 rejected the
    whole page.
    Writes (POST/PUT/PATCH): Editors and Administrators by the project's Editor
    rule (a CollectionAssignment, the review permission, or superuser), the same
    rule the Color, Shape and Lettering endpoints use. Trello S19.
    DELETE: refused except for a superuser -- the story is "add and edit".
    Closes the F6 gap where reference works were writable by any contributor.
    """
