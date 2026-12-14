###################################################################################################
## WoCo Commons - API v2 Serializers (Phase 2 rewrite)
##
## Unified Marking model: Townmark / Ratemark / Auxmark are rows in a single
## Marking table discriminated by `type`. CoverMarking carries placement.
## CoverValuation belongs to Cover. DateSeen is polymorphic over
## (subject_type, subject_id) and can be attached to a Cover or a Marking.
## Image is polymorphic over (subject_type, subject_id).
###################################################################################################
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils import timezone

import re

from rest_framework import serializers

from common.catalog_codes import (
    CatalogCodeError,
    strip_catalog_code_keys,
    validate_unique_catalog_code,
)
from common.submission_apply import (
    _parse_int,
    _source_marking_image_id,
    _source_marking_image_position,
    describe_county_intent,
)
from common.submission_consolidation import submission_target
from common.edit_baseline import cover_edit_baseline, marking_edit_baseline
from common.models import (
    Citation,
    Collection,
    CollectionAssignment,
    Color,
    Submission,
    SubmissionBatch,
    SubmissionLink,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverValuation,
    DateSeen,
    FAQEntry,
    Image,
    Lettering,
    Marking,
    MarkingRecycleBin,
    MarkingType,
    PostOffice,
    Postmaster,
    PostmasterTenure,
    ReferenceWork,
    Region,
    Shape,
)
from common.postmaster_names import postmaster_sort_name

from .permissions import (
    _user_is_responsible_for_cover,
    _user_is_responsible_for_marking,
    REVIEW_SUBMISSION_PERM,
    user_assigned_collection_ids,
    user_can_review_submissions,
)


User = get_user_model()


def _viewer_may_see_catalog_code(user) -> bool:
    return user_can_review_submissions(user)


def _redact_catalog_code(serializer, data):
    request = serializer.context.get("request") if serializer.context else None
    user = getattr(request, "user", None)
    if not _viewer_may_see_catalog_code(user):
        data["code"] = None
    return data


def _can_change_submitter_name(serializer, entry) -> bool:
    request = serializer.context.get("request")
    user = getattr(request, "user", None)
    return bool(user and user.is_authenticated and entry.created_by_id == user.pk)


def _validate_submitter_name_preference(serializer, value):
    if serializer.instance is not None and not _can_change_submitter_name(serializer, serializer.instance):
        raise serializers.ValidationError(
            "Only the original Contributor can change their public-name preference."
        )
    return value


###################################################################################################
## Lookup / shared
###################################################################################################
class ColorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Color
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]

    def validate_name(self, value):
        # Trello T65: "RED 35", "--" and "30" reached the Color table once and
        # every row shows in the search dropdown. A colour name is words only.
        name = (value or "").strip()
        if not name or not re.fullmatch(r"[A-Za-z]+(?:[\s\-][A-Za-z]+)*", name):
            raise serializers.ValidationError(
                "A colour name is letters only, such as RED or RED-ORANGE.")
        return name


class RegionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Region
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]


class PostOfficeSerializer(serializers.ModelSerializer):
    # PostOffice.region is a property that resolves to the most-recent active
    # Region via the post_office_regions junction; both fields return "" when
    # the PO has no junction row.
    region_name = serializers.CharField(source="region.name", read_only=True, default="")
    region_abbrev = serializers.CharField(source="region.abbrev", read_only=True, default="")

    class Meta:
        model = PostOffice
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]


class PostmasterSerializer(serializers.ModelSerializer):
    """A person. Editors may add or rename one (Trello T71).

    sort_name is derived when the caller leaves it blank, with the same
    surname-first rule the importer uses, so manual and imported people sort
    together. Two people with the same name are two rows: identity is never
    inferred from the name.
    """
    class Meta:
        model = Postmaster
        fields = ["id", "name", "sort_name"]
        extra_kwargs = {"sort_name": {"required": False, "allow_blank": True}}

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("A name is required.")
        return value

    def validate(self, attrs):
        # Derive on create, or when the caller sends a blank sort_name. A PATCH
        # that omits the field leaves the stored value alone.
        blank_sort_name = not (attrs.get("sort_name") or "").strip()
        derive = blank_sort_name and (self.instance is None or "sort_name" in attrs)
        if derive:
            name = attrs.get("name") or (self.instance.name if self.instance else "")
            attrs["sort_name"] = postmaster_sort_name(name)
        if "sort_name" in attrs:
            # ", " inserted into a 255-character name would overflow the column.
            attrs["sort_name"] = attrs["sort_name"][:255]
        return attrs


class PostmasterTenureSerializer(serializers.ModelSerializer):
    """One appointment event, flattened for display; writable by Editors (T71).

    The office keeps its own name alongside the id so a postmaster's career can
    be listed without a second round trip per town. origin and source_ref are
    read-only: the view sets origin on create and only the importer writes a
    workbook locator. Manual evidence goes in source_note.
    """
    postmaster_name = serializers.CharField(
        source="postmaster.name", read_only=True, default="")
    post_office_name = serializers.CharField(
        source="post_office.name", read_only=True, default="")

    class Meta:
        model = PostmasterTenure
        fields = [
            "tenure_id", "post_office", "post_office_name", "postmaster",
            "postmaster_name", "event", "date_appointed",
            "date_appointed_granularity", "source_ref", "origin", "source_note",
        ]
        read_only_fields = ["tenure_id", "source_ref", "origin"]
        extra_kwargs = {
            "postmaster": {"required": False, "allow_null": True},
            "date_appointed": {"required": False, "allow_null": True},
            "date_appointed_granularity": {"required": False, "allow_null": True},
            "source_note": {"required": False, "allow_blank": True},
        }

    def _effective(self, attrs, key):
        if key in attrs:
            return attrs[key]
        return getattr(self.instance, key) if self.instance is not None else None

    def validate(self, attrs):
        if "source_note" in attrs:
            attrs["source_note"] = (attrs["source_note"] or "").strip()
        date = self._effective(attrs, "date_appointed")
        gran = self._effective(attrs, "date_appointed_granularity") or None
        if date is not None and gran is None:
            raise serializers.ValidationError(
                {"date_appointed_granularity": ["Say how much of the date the source gave: YEAR, MONTH or DAY."]})
        if date is None and gran is not None:
            raise serializers.ValidationError(
                {"date_appointed": ["A date precision needs a date."]})
        if date is not None:
            # Store the precision the source stated and nothing finer: a
            # year-only date is 1 January, a month-only date the 1st.
            if gran == "YEAR":
                date = date.replace(month=1, day=1)
            elif gran == "MONTH":
                date = date.replace(day=1)
            attrs["date_appointed"] = date
            attrs["date_appointed_granularity"] = gran
        event = self._effective(attrs, "event") or PostmasterTenure.EVENT_APPOINTMENT
        person = self._effective(attrs, "postmaster")
        named_event = event in (PostmasterTenure.EVENT_APPOINTMENT, PostmasterTenure.EVENT_REAPPOINTMENT)
        # On create always; on update only when the payload touches the person
        # or the event, so an imported person-less row stays patchable for a
        # source_note-only correction.
        touches_identity = self.instance is None or "postmaster" in attrs or "event" in attrs
        if named_event and person is None and touches_identity:
            raise serializers.ValidationError(
                {"postmaster": ["An appointment names a person. Use an office-level event for a closure."]})
        origin = PostmasterTenure.ORIGIN_MANUAL if self.instance is None else self.instance.origin
        if origin == PostmasterTenure.ORIGIN_MANUAL and not self._effective(attrs, "source_note"):
            raise serializers.ValidationError(
                {"source_note": ["Say where this event comes from (a catalog, a document, a page)."]})
        office = self._effective(attrs, "post_office")
        # MySQL's unique index lets NULLs repeat, so an undated or office-level
        # duplicate would otherwise slip past tenure_office_person_date_event_unique.
        dupes = PostmasterTenure.objects.filter(post_office=office, event=event)
        dupes = dupes.filter(postmaster=person) if person is not None else dupes.filter(postmaster__isnull=True)
        dupes = dupes.filter(date_appointed=date) if date is not None else dupes.filter(date_appointed__isnull=True)
        if self.instance is not None:
            dupes = dupes.exclude(pk=self.instance.pk)
        if dupes.exists():
            raise serializers.ValidationError(
                {"non_field_errors": ["This event is already recorded for this office."]})
        return attrs


class LetteringSerializer(serializers.ModelSerializer):
    class Meta:
        model = Lettering
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]


class ShapeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Shape
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]


class ReferenceWorkSerializer(serializers.ModelSerializer):
    """
    Editors add and edit Reference Works from the SPA (Trello S19).

    DRF trims text; an empty code is stored as NULL so the unique index on
    `code` never collides on blanks and codes are folded to upper case. A work whose title and edition match an
    existing one is refused (T15: never duplicate VPHC1). A code that existing
    Citations rely on cannot change, because catalog codes are generated from
    the first cited work's code (common/catalog_codes.py).
    """

    MIN_YEAR = 1000

    class Meta:
        model = ReferenceWork
        fields = [
            "id", "code", "title", "authorship", "publisher", "publication_year",
            "edition", "volume", "isbn", "url",
            "created_date", "modified_date", "created_by", "modified_by",
        ]
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]

    def validate_publication_year(self, value):
        latest = timezone.now().year + 1
        if value < self.MIN_YEAR or value > latest:
            raise serializers.ValidationError(
                f"Publication year must be between {self.MIN_YEAR} and {latest}."
            )
        return value

    def validate(self, attrs):
        if "code" in attrs:
            # Codes are upper-case identifiers (ASCC6, VPHC1); fold case so the
            # unique index cannot hold both spellings on a case-sensitive database.
            attrs["code"] = attrs["code"].upper() if attrs["code"] else None
        instance = self.instance
        if attrs.get("code"):
            clash = ReferenceWork.objects.filter(code__iexact=attrs["code"])
            if instance is not None:
                clash = clash.exclude(pk=instance.pk)
            if clash.exists():
                raise serializers.ValidationError({"code": "A Reference Work with this code already exists."})
        title = attrs.get("title", instance.title if instance else "")
        edition = attrs.get("edition", instance.edition if instance else "") or ""
        candidates = ReferenceWork.objects.filter(title__iexact=title)
        if instance is not None:
            candidates = candidates.exclude(pk=instance.pk)
        for other in candidates:
            if (other.edition or "").strip().lower() == edition.strip().lower():
                raise serializers.ValidationError({
                    "title": (
                        "A Reference Work with this title and edition already exists "
                        f"({other.code or f'id {other.pk}'}). Edit that one instead."
                    )
                })
        # A work that never had a code may be given one; only a code that
        # Entries already carry is frozen.
        if (
            instance is not None
            and instance.code
            and "code" in attrs
            and attrs["code"] != instance.code
        ):
            if instance.citations.exists() or self._entries_carry_prefix(instance.code):
                raise serializers.ValidationError({
                    "code": (
                        "This code is cited by existing Entries or appears in their catalog "
                        "codes; it cannot be changed."
                    )
                })
        return attrs

    @staticmethod
    def _entries_carry_prefix(code):
        """Catalog codes keep the prefix after a Citation is deleted; guard those too."""
        if not code:
            return False
        prefix = f"{code}-"
        return (
            Marking.all_objects.filter(code__startswith=prefix).exists()
            or Cover.all_objects.filter(code__startswith=prefix).exists()
        )


class FAQEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = FAQEntry
        fields = ["faq_entry_id", "question", "answer", "is_active", "display_order"]


###################################################################################################
## Image (polymorphic over COVER | MARKING)
###################################################################################################
def image_public_url(image, request):
    """
    Build the public URL for a stored image file.

    Current layout: contributor uploads live under
    MEDIA_ROOT/<region_abbrev>/<uuid>.<ext>, with storage_filename
    like 'va/<uuid>.png'. The public URL is MEDIA_URL + storage_filename,
    e.g. /media/va/<uuid>.png.

    Some imported storage_filename values include their media subdirectory;
    those files still live under MEDIA_ROOT at that exact path.

    Shared by ImageSerializer and by the submission detail's resolved
    carried-over image (Trello T37), so both render the same URL.
    """
    storage = (getattr(image, "storage_filename", "") or "").lstrip("/")
    if not storage:
        return None
    if not request:
        return None
    media_url = settings.MEDIA_URL.rstrip("/")
    if storage.startswith("markings/"):
        # Legacy stored value: strip the markings/ prefix so files served
        # from the new MEDIA_ROOT/<abbrev>/ layout resolve correctly.
        storage = storage[len("markings/"):]
    path = f"{media_url}/{storage}"
    return request.build_absolute_uri(path)


class ImageSerializer(serializers.ModelSerializer):
    """Polymorphic image attached to either a Cover or a Marking by (subject_type, subject_id)."""
    image_url = serializers.SerializerMethodField()
    # Multipart upload support: clients may POST a raw image file under `file`.
    # We store it under MEDIA_ROOT and persist storage_filename + extracted metadata.
    # Use FileField (not ImageField): ImageField runs PIL validation before `create()`
    # and can reject uploads that we still handle via extract_image_metadata.
    file = serializers.FileField(write_only=True, required=False, allow_null=True)

    class Meta:
        model = Image
        fields = [
            "image_id",
            "subject_type",
            "subject_id",
            "file",
            "original_filename",
            "storage_filename",
            "file_checksum",
            "mime_type",
            "image_width",
            "image_height",
            "file_size_bytes",
            "image_view",
            "image_description",
            "is_tracing",
            "display_order",
            "uploaded_by",
            "image_url",
            "created_date",
            # Set only by the crop action (issue #77); never client-supplied.
            "cropped_from",
        ]
        read_only_fields = [
            "image_id",
            "created_date",
            "modified_date",
            "uploaded_by",
            "cropped_from",
        ]
        # These are always filled server-side when `file` is uploaded. DRF would
        # otherwise require them on the incoming payload before `create()` runs.
        extra_kwargs = {
            "original_filename": {"required": False, "allow_blank": True},
            "storage_filename": {"required": False, "allow_blank": True},
            "mime_type": {"required": False, "allow_blank": True},
            "image_width": {"required": False},
            "image_height": {"required": False},
            "file_size_bytes": {"required": False},
            "file_checksum": {"required": False, "allow_blank": True},
        }

    def validate_image_description(self, value):
        from common.images import MAX_IMAGE_DESCRIPTION_LENGTH

        text = (value or "").strip()
        if len(text) > MAX_IMAGE_DESCRIPTION_LENGTH:
            raise serializers.ValidationError(
                f"Caption is longer than {MAX_IMAGE_DESCRIPTION_LENGTH} characters."
            )
        return text

    def get_unique_together_validators(self):
        # File uploads get a new server-generated path in create(). The
        # manual-import path still needs the subject/path uniqueness check.
        if self.instance is None and getattr(self, "initial_data", {}).get("file") is not None:
            return []
        return super().get_unique_together_validators()

    def validate(self, attrs):
        # Create: either multipart `file` (normal SPA upload) or a full manual row
        # (imports) with storage_filename + metadata.
        if self.instance is not None:
            return self._validate_update(attrs)
        has_file = attrs.get("file") is not None
        if has_file:
            return attrs
        storage = (attrs.get("storage_filename") or "").strip()
        if not storage:
            raise serializers.ValidationError(
                {
                    "file": (
                        "Send the image as multipart form field `file`. "
                        "Optional text fields (original_filename, mime_type, etc.) "
                        "may be included but are derived server-side when `file` is present."
                    )
                }
            )
        manual = (
            "original_filename",
            "mime_type",
            "image_width",
            "image_height",
            "file_size_bytes",
            "file_checksum",
        )
        missing = [k for k in manual if attrs.get(k) is None]
        if missing:
            raise serializers.ValidationError(
                {k: "Required when `file` is omitted (import path)." for k in missing}
            )
        return attrs

    def _validate_update(self, attrs):
        """
        Update path. subject_type/subject_id are writable so editors can move
        an image between a marking and a cover (issue #48; v1 attached every
        upload to the marking). subject_id is a plain integer column, so the
        target's existence must be checked here, and the image_view/subject
        pairing is validated so a mismatch is a 400 instead of the DB check
        constraint's 500.
        """
        subject_type = attrs.get("subject_type", self.instance.subject_type)
        subject_id = attrs.get("subject_id", self.instance.subject_id)
        image_view = attrs.get("image_view", self.instance.image_view)

        subject_changed = (
            subject_type != self.instance.subject_type
            or subject_id != self.instance.subject_id
        )
        if subject_changed:
            if subject_type == Image.SUBJECT_MARKING:
                target_exists = Marking.all_objects.filter(pk=subject_id).exists()
            else:
                target_exists = Cover.all_objects.filter(pk=subject_id).exists()
            if not target_exists:
                raise serializers.ValidationError(
                    {"subject_id": f"{subject_type} {subject_id} does not exist."}
                )

        allowed_views = (
            Image.MARKING_VIEW_CHOICES
            if subject_type == Image.SUBJECT_MARKING
            else Image.COVER_VIEW_CHOICES
        )
        if image_view not in allowed_views:
            raise serializers.ValidationError(
                {
                    "image_view": (
                        f"Must be one of {allowed_views} when "
                        f"subject_type={subject_type}."
                    )
                }
            )
        return attrs

    def create(self, validated_data):
        """
        Support multipart upload: when `file` is provided, write it to MEDIA_ROOT
        and populate the Image metadata fields server-side.

        Clients may alternatively create Image rows by directly supplying
        storage_filename + metadata (e.g. for imported assets); in that case
        `file` can be omitted.
        """
        uploaded = validated_data.pop("file", None)
        if uploaded is None:
            return super().create(validated_data)

        # Ignore empty client hints so computed metadata always wins.
        for k in (
            "original_filename",
            "storage_filename",
            "mime_type",
            "image_width",
            "image_height",
            "file_size_bytes",
            "file_checksum",
        ):
            validated_data.pop(k, None)

        from common.images import ImageUploadError, save_uploaded_image

        try:
            saved = save_uploaded_image(uploaded, "uploads")
        except ImageUploadError as exc:
            raise serializers.ValidationError({"file": str(exc)}) from exc

        validated_data["storage_filename"] = saved["storage_filename"]
        validated_data["original_filename"] = saved["original_filename"]
        validated_data["mime_type"] = saved["mime_type"]
        validated_data["image_width"] = saved["image_width"]
        validated_data["image_height"] = saved["image_height"]
        validated_data["file_size_bytes"] = saved["file_size_bytes"]
        validated_data["file_checksum"] = saved["file_checksum"]

        from pathlib import Path

        written_path = Path(settings.MEDIA_ROOT) / saved["storage_filename"]
        try:
            return super().create(validated_data)
        except Exception:
            written_path.unlink(missing_ok=True)
            raise

    def get_image_url(self, obj):
        return image_public_url(obj, self.context.get("request"))


###################################################################################################
## Citation (subject_type COVER | MARKING)
###################################################################################################
class CitationSerializer(serializers.ModelSerializer):
    # Nested read-only view of the linked ReferenceWork so callers (the
    # Marking detail endpoint, in particular) can render citation rows
    # without a second round-trip to /reference-works/. Mirrors the
    # `cover_details` pattern on CoverMarkingSerializer. The writable
    # `reference_work` FK field is still exposed for create/update.
    reference_work_details = ReferenceWorkSerializer(source="reference_work", read_only=True)

    class Meta:
        model = Citation
        fields = "__all__"
        read_only_fields = ["id", "created_date", "modified_date", "created_by", "modified_by"]

    def validate_subject_type(self, value):
        if value not in {"COVER", "MARKING"}:
            raise serializers.ValidationError("subject_type must be COVER or MARKING.")
        return value

    def validate(self, attrs):
        subject_type = attrs.get(
            "subject_type",
            self.instance.subject_type if self.instance is not None else None,
        )
        subject_id = attrs.get(
            "subject_id",
            self.instance.subject_id if self.instance is not None else None,
        )
        if subject_type and subject_id is not None:
            model = Cover if subject_type == "COVER" else Marking
            if not model.all_objects.filter(pk=subject_id).exists():
                raise serializers.ValidationError(
                    {"subject_id": f"{subject_type} {subject_id} does not exist."}
                )
        return attrs


###################################################################################################
## Cover, DateSeen, CoverValuation, CoverMarking
###################################################################################################
class DateSeenSerializer(serializers.ModelSerializer):
    class Meta:
        model = DateSeen
        # Explicit field list (mirrors CoverSerializer / CoverMarkingSerializer)
        # so DRF doesn't auto-generate `created_by` / `modified_by` as
        # required write fields. Those columns come from the
        # TimestampedModel base and are populated by the viewset's
        # perform_create / perform_update from request.user; if they're
        # exposed on the serializer the SPA gets a 400 like
        # `{created_by: ["This field is required."], modified_by: [...]}`
        # because validation runs before perform_create.
        fields = [
            "id",
            "subject_type",
            "subject_id",
            "date",
            "granularity",
            "date_year",
            "date_month",
            "date_day",
            "created_date",
            "modified_date",
        ]
        read_only_fields = ["id", "created_date", "modified_date"]
        extra_kwargs = {
            "date": {"required": False, "allow_null": True},
            "granularity": {"required": False},
            "date_year": {"required": False, "allow_null": True},
            "date_month": {"required": False, "allow_null": True},
            "date_day": {"required": False, "allow_null": True},
        }

    def validate_subject_type(self, value):
        if value not in {DateSeen.SUBJECT_COVER, DateSeen.SUBJECT_MARKING}:
            raise serializers.ValidationError("subject_type must be COVER or MARKING.")
        return value

    def validate(self, attrs):
        # A PATCH that changes subject_type/subject_id relocates the row, and
        # DRF only ever shows has_object_permission the *old* object -- so an
        # editor could move a date they own onto a marking they do not
        # (issue #128). Delete-and-recreate is exactly equivalent and is fully
        # audited, and it keeps one row hanging off one parent, so the audit
        # trail never has to fork across two. The ORM path used by the admin,
        # the importers and submission_apply is untouched.
        if self.instance is not None:
            for key in ("subject_type", "subject_id"):
                if key in attrs and attrs[key] != getattr(self.instance, key):
                    raise serializers.ValidationError(
                        {
                            key: [
                                "A date cannot be moved to a different record. "
                                "Delete it and add it to the other record instead."
                            ]
                        }
                    )

        component_keys = {"date_year", "date_month", "date_day"}
        has_component_input = any(key in attrs for key in component_keys)
        has_legacy_date_input = "date" in attrs

        values = {}
        for key in (
            "subject_type",
            "subject_id",
            "date",
            "granularity",
            "date_year",
            "date_month",
            "date_day",
        ):
            if self.instance is not None:
                values[key] = getattr(self.instance, key)
            else:
                values[key] = None
            if key in attrs:
                values[key] = attrs[key]

        if has_legacy_date_input and not has_component_input:
            values["date_year"] = None
            values["date_month"] = None
            values["date_day"] = None

        # A parts edit states its precision by which parts it sends (issues.md
        # 107): 1851 with month and day cleared is a YEAR row now, whatever the
        # row was before. Let normalize_date_parts derive the granularity
        # rather than letting the instance's old value veto the change.
        if has_component_input and "granularity" not in attrs:
            values["granularity"] = None

        row = DateSeen(**values)
        try:
            row.normalize_date_parts()
        except DjangoValidationError as exc:
            if hasattr(exc, "message_dict"):
                raise serializers.ValidationError(exc.message_dict)
            raise serializers.ValidationError(exc.messages)

        # The API used to happily create dates pointing at nothing. It also
        # leaves the audit trail with no parent to hang a transaction on.
        subject_exists = (
            Marking.all_objects.filter(pk=values["subject_id"]).exists()
            if values["subject_type"] == DateSeen.SUBJECT_MARKING
            else Cover.all_objects.filter(pk=values["subject_id"]).exists()
        )
        if not subject_exists:
            raise serializers.ValidationError(
                {"subject_id": ["No such record."]}
            )

        # dates_seen_subject_parts_unique (models.py) otherwise surfaces as a
        # raw IntegrityError -- a 500 where the client should see a 400. This
        # cannot be a UniqueTogetherValidator: date_key is editable=False, so
        # ModelSerializer never generates one and DRF skips the constraint.
        # normalize_date_parts() above is what puts date_key on `row`, so this
        # is the first point in the request where the check is possible.
        # Field tuple deliberately mirrors the constraint's, even though
        # granularity is functionally determined by date_key.
        duplicates = DateSeen.objects.filter(
            subject_type=values["subject_type"],
            subject_id=values["subject_id"],
            granularity=row.granularity,
            date_key=row.date_key,
        )
        if self.instance is not None:
            duplicates = duplicates.exclude(pk=self.instance.pk)
        if duplicates.exists():
            raise serializers.ValidationError(
                {"non_field_errors": ["This date is already recorded for this record."]}
            )

        attrs["date"] = row.date
        attrs["granularity"] = row.granularity
        attrs["date_year"] = row.date_year
        attrs["date_month"] = row.date_month
        attrs["date_day"] = row.date_day
        return attrs


class CoverSerializer(serializers.ModelSerializer):
    # `dates_seen` is not a reverse FK relation any more (DateSeen is polymorphic
    # via subject_type/subject_id), so we expose it via a SerializerMethodField
    # filtered to subject_type='COVER' and subject_id=cover.pk.
    color_name = serializers.CharField(source="color.name", read_only=True)
    dates_seen = serializers.SerializerMethodField()
    thumbnail_url = serializers.SerializerMethodField()
    associated_markings_summary = serializers.SerializerMethodField()
    is_removed = serializers.SerializerMethodField()
    can_remove = serializers.SerializerMethodField()
    # Derived display name of the submitter (the cover's created_by, i.e. the
    # contributor). Returned ONLY when the submitter opted in -- privacy is
    # enforced here at the API boundary, not just hidden in the UI.
    submitter_name = serializers.SerializerMethodField()
    can_change_submitter_name = serializers.SerializerMethodField()

    class Meta:
        model = Cover
        fields = [
            "id",
            "code",
            "color",
            "color_name",
            "type",
            "has_adhesive",
            "height",
            "is_institutional",
            "width",
            "display_submitter_name",
            "submitter_name",
            "can_change_submitter_name",
            "description",
            "dates_seen",
            "thumbnail_url",
            "associated_markings_summary",
            "is_removed",
            "can_remove",
            "created_date",
            "modified_date",
        ]
        # `code` is editor-writable so editors can override the auto-generated
        # C-{pk} value when importing catalogs that carry their own coding
        # systems. Cover.save() only auto-assigns when code is falsy, so an
        # editor-set value sticks across later saves. Contributor write access
        # is already blocked by the viewset's IsEditorOrAdminWrite permission.
        read_only_fields = ["id", "created_date", "modified_date"]

    def to_representation(self, instance):
        return _redact_catalog_code(self, super().to_representation(instance))

    def validate_code(self, value):
        code = str(value or "").strip()
        if not code:
            return None
        exclude_id = self.instance.pk if self.instance is not None else None
        try:
            return validate_unique_catalog_code(
                subject_type="COVER",
                code=code,
                exclude_id=exclude_id,
            )
        except CatalogCodeError as exc:
            raise serializers.ValidationError(str(exc))

    def get_submitter_name(self, obj):
        return _submitter_name_for_opted_in_record(obj)

    def get_can_change_submitter_name(self, obj):
        return _can_change_submitter_name(self, obj)

    def validate_display_submitter_name(self, value):
        return _validate_submitter_name_preference(self, value)

    def get_dates_seen(self, obj):
        preloaded = getattr(obj, "_cover_dates_seen", None)
        if preloaded is not None:
            return DateSeenSerializer(preloaded, many=True).data
        qs = DateSeen.objects.filter(
            subject_type=DateSeen.SUBJECT_COVER,
            subject_id=obj.pk,
        ).order_by("date", "date_year", "date_month", "date_day", "pk")
        return DateSeenSerializer(qs, many=True).data

    def get_thumbnail_url(self, obj):
        request = self.context.get("request") if self.context else None
        if hasattr(obj, "_cover_thumbnail_image"):
            img = obj._cover_thumbnail_image
        else:
            img = (
                Image.objects.filter(
                    subject_type=Image.SUBJECT_COVER,
                    subject_id=obj.pk,
                )
                .order_by("display_order", "image_id")
                .first()
            )
        if img is None:
            return None
        return image_public_url(img, request)

    def get_associated_markings_summary(self, obj):
        preloaded = getattr(obj, "_cover_markings_summary", None)
        if preloaded is not None:
            return preloaded
        active_marking_ids = set(
            Marking.objects.filter(
                pk__in=obj.cover_markings.values_list("marking_id", flat=True)
            ).values_list("pk", flat=True)
        )
        rows = []
        for cm in obj.cover_markings.all():
            if cm.marking_id not in active_marking_ids:
                continue
            marking = cm.marking
            po = marking.post_office if marking and marking.post_office_id else None
            region = po.region if po is not None else None
            rows.append(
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
        return rows

    def get_is_removed(self, obj):
        preloaded = getattr(obj, "_cover_is_removed", None)
        if preloaded is not None:
            return bool(preloaded)
        return CoverRecycleBin.objects.filter(cover_id=obj.pk).exists()

    def get_can_remove(self, obj):
        if "assigned_region_ids" in self.context:
            assigned_ids = self.context["assigned_region_ids"]
            if assigned_ids == "ALL":
                return True
            if not assigned_ids:
                return False
            cms = list(obj.cover_markings.all())
            if cms:
                region_ids = set()
                for cm in cms:
                    post_office = cm.marking.post_office if cm.marking_id and cm.marking else None
                    region = post_office.region if post_office else None
                    if region is None:
                        return False
                    region_ids.add(region.pk)
                return bool(region_ids) and region_ids.issubset(assigned_ids)
            assigned_cols = self.context.get("assigned_collection_ids") or set()
            if not assigned_cols:
                return False
            sub_col_ids = getattr(obj, "_approved_submission_collection_ids", None)
            if sub_col_ids is None:
                sub_col_ids = set(
                    Submission.objects.filter(
                        cover_id=obj.pk,
                        status=Submission.STATUS_APPROVED,
                        collection__isnull=False,
                    ).values_list("collection_id", flat=True)
                )
            return bool(sub_col_ids) and sub_col_ids.issubset(assigned_cols)
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if user is None:
            return False
        return _user_is_responsible_for_cover(user, obj)


class CoverValuationSerializer(serializers.ModelSerializer):
    class Meta:
        model = CoverValuation
        fields = [
            "id",
            "cover",
            "amt",
            "appraisal_date",
            "created_date",
            "modified_date",
        ]
        read_only_fields = ["id", "created_date", "modified_date"]


class CoverMarkingSerializer(serializers.ModelSerializer):
    cover_details = CoverSerializer(source="cover", read_only=True)
    reviewer_username = serializers.SerializerMethodField()
    contributor_comment = serializers.CharField(
        allow_blank=True,
        allow_null=True,
        required=False,
    )

    class Meta:
        model = CoverMarking
        fields = [
            "id",
            "cover",
            "cover_details",
            "marking",
            "is_backstamp",
            "placement",
            "contributor_comment",
            "review_status",
            "review_notes",
            "reviewed_at",
            "reviewer",
            "reviewer_username",
            "created_date",
            "modified_date",
        ]
        read_only_fields = [
            "id",
            "review_status",
            "review_notes",
            "reviewed_at",
            "reviewer",
            "reviewer_username",
            "created_date",
            "modified_date",
        ]

    def get_reviewer_username(self, obj):
        if obj.reviewer_id and obj.reviewer:
            return obj.reviewer.get_username()
        return ""


###################################################################################################
## Marking (unified TOWNMARK | RATEMARK | AUXMARK)
###################################################################################################
def _format_decimal(value):
    if value is None:
        return None
    try:
        return f"{float(value):g}"
    except (TypeError, ValueError):
        return None


def _marking_resolved_region(marking):
    """Active Region for a marking via PostOffice.post_office_regions (not a Marking FK)."""
    if not getattr(marking, "post_office_id", None):
        return None
    post_office = getattr(marking, "post_office", None)
    if post_office is None:
        return None
    return post_office.region


def _marking_state_name(marking) -> str:
    region = _marking_resolved_region(marking)
    return (region.name or "") if region else ""


def _marking_state_abbrev(marking) -> str:
    region = _marking_resolved_region(marking)
    return (region.abbrev or "") if region else ""


def _marking_cross_lists_to_virginia(marking) -> bool:
    """Issue #123 -- is this a West Virginia marking that also lists under VA?

    True only for a WV marking with evidence of use on or before West
    Virginia's separation from Virginia (1863-06-20). The state filter widens
    on exactly this predicate; this field is what tells the reader WHY a West
    Virginia town is showing up in Virginia results.

    Without it the catalogue looks broken: the State column correctly reads
    "West Virginia" (a marking has one home state -- Ian asked for "one entry
    with different state classifications"), so 1,066 rows would otherwise
    appear under Virginia with no explanation at all.

    The list endpoint annotates this (views._marking_list_queryset) so a page
    of 100 rows costs one correlated subquery, not 100 separate queries. The
    fallback below is for the detail view and for any caller holding a plain
    Marking; it is deliberately a query, not a re-implementation, so the two
    paths cannot drift.
    """
    from common.filters import pre_statehood_wv_marking_ids, va_wv_split_enabled

    if not va_wv_split_enabled():
        return False
    annotated = getattr(marking, "cross_listed_pre_statehood", None)
    if annotated is not None:
        return bool(annotated)
    if _marking_state_abbrev(marking).upper() != "WV":
        return False
    return pre_statehood_wv_marking_ids().filter(pk=marking.pk).exists()


def _marking_regions(marking):
    """All Regions for a marking's PostOffice (current-first), as serializable
    dicts. Empty list when there is no post office. Mirrors the single-region
    helpers above but exposes the town's full multi-territory history."""
    if not getattr(marking, "post_office_id", None):
        return []
    post_office = getattr(marking, "post_office", None)
    if post_office is None:
        return []
    return [
        {"id": r.id, "name": r.name, "abbrev": r.abbrev, "region_tier": r.region_tier}
        for r in post_office.regions
    ]


def _viewer_may_see_submission_notes(user, submission) -> bool:
    # submission: Submission | None. Returns True for any editor/admin/superuser
    # or the contributor who made it. False for anon and unrelated users. This is
    # intentionally NOT region-scoped (unlike _user_is_responsible_for_marking):
    # any editor may see the comment-for-editor and editor feedback.
    if user is None or not getattr(user, "is_authenticated", False):
        return False
    if submission is None:
        return False
    if user_can_review_submissions(user):
        return True
    return getattr(submission, "contributor_id", None) == user.id


def _comment_for_editor_from(submitted_data) -> str:
    # The contributor's "comment for editor" lives in Submission.submitted_data.
    # The submit form writes it under both contributor_comment and comment_for_editor;
    # fall back to plain "comment" for older rows.
    if not isinstance(submitted_data, dict):
        return ""
    for key in ("contributor_comment", "comment_for_editor", "comment"):
        val = submitted_data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _submitter_name_for_opted_in_record(obj):
    if not getattr(obj, "display_submitter_name", False):
        return None
    user = getattr(obj, "created_by", None)
    if user is None:
        return None
    full = (user.get_full_name() or "").strip()
    return full or user.get_username()


class MarkingListSerializer(serializers.ModelSerializer):
    """
    Lightweight Marking row used by /api/v2/markings/ list/search.

    Returns the same nested-name fields the frontend already consumes
    (state, town, shape_name, color_name, ...), plus the unified `type`
    discriminator and aggregated earliest_seen / latest_seen.
    """
    state = serializers.SerializerMethodField()
    state_abbrev = serializers.SerializerMethodField()
    region_name = serializers.SerializerMethodField()
    town = serializers.CharField(source="post_office.name", read_only=True, default="")
    shape_name = serializers.CharField(source="shape.name", read_only=True, default="")
    lettering_name = serializers.CharField(source="lettering.name", read_only=True, default="")
    color_name = serializers.CharField(source="color.name", read_only=True, default="")
    color_hex = serializers.CharField(source="color.hex_val", read_only=True, default="")
    post_office_name = serializers.CharField(source="post_office.name", read_only=True, default="")
    earliest_seen = serializers.DateField(read_only=True, allow_null=True, required=False)
    earliest_seen_granularity = serializers.CharField(read_only=True, allow_null=True, required=False)
    earliest_seen_cover_id = serializers.IntegerField(read_only=True, allow_null=True, required=False)
    latest_seen = serializers.DateField(read_only=True, allow_null=True, required=False)
    latest_seen_granularity = serializers.CharField(read_only=True, allow_null=True, required=False)
    latest_seen_cover_id = serializers.IntegerField(read_only=True, allow_null=True, required=False)
    main_image = serializers.SerializerMethodField()
    second_image = serializers.SerializerMethodField()
    size_display = serializers.SerializerMethodField()
    is_reviewed = serializers.BooleanField(read_only=True)
    cross_listed_pre_statehood = serializers.SerializerMethodField()

    class Meta:
        model = Marking
        fields = [
            "id",
            "code",
            "type",
            "catalog_txt",
            "inscription_txt",
            "desc",
            "is_manuscript",
            "is_irreg",
            "width",
            "height",
            "size_display",
            "date_fmt",
            "impression",
            "rate_val",
            "post_office",
            "shape",
            "lettering",
            "color",
            "state",
            "state_abbrev",
            "cross_listed_pre_statehood",
            "town",
            "shape_name",
            "lettering_name",
            "color_name",
            "post_office_name",
            "color_hex",
            "region_name",
            "is_reviewed",
            "earliest_seen",
            "earliest_seen_granularity",
            "earliest_seen_cover_id",
            "latest_seen",
            "latest_seen_granularity",
            "latest_seen_cover_id",
            "main_image",
            "second_image",
        ]

    def get_state(self, obj):
        return _marking_state_name(obj)

    def get_cross_listed_pre_statehood(self, obj):
        return _marking_cross_lists_to_virginia(obj)

    def to_representation(self, instance):
        return _redact_catalog_code(self, super().to_representation(instance))

    def get_state_abbrev(self, obj):
        return _marking_state_abbrev(obj)

    def get_region_name(self, obj):
        return _marking_state_name(obj)

    def _images_for(self, obj):
        cached = getattr(obj, "_marking_images", None)
        if cached is not None:
            return cached
        rows = list(
            Image.objects.filter(
                subject_type=Image.SUBJECT_MARKING,
                subject_id=obj.pk,
            ).order_by("display_order", "image_id")
        )
        obj._marking_images = rows
        return rows

    def _image_payload(self, image):
        if not image:
            return None
        return ImageSerializer(image, context=self.context).data

    def get_main_image(self, obj):
        rows = self._images_for(obj)
        return self._image_payload(rows[0] if rows else None)

    def get_second_image(self, obj):
        rows = self._images_for(obj)
        return self._image_payload(rows[1] if len(rows) > 1 else None)

    def get_size_display(self, obj):
        w = _format_decimal(obj.width)
        h = _format_decimal(obj.height)
        if w and h:
            return f"{w}x{h}"
        return w or h or None


class RecycleBinMarkingSerializer(MarkingListSerializer):
    """
    Recycle-bin rows: the normal list shape plus who removed the marking, when,
    and why (Issue #89 -- the bin previously showed a bare "Removed" badge, so
    an editor could not tell a duplicate from a mistake without opening each
    record). Kept as a subclass rather than folded into MarkingListSerializer
    because these reads would be one extra query per row on every catalog search;
    the recycle-bin endpoint select_relates the sidecar instead.
    """

    removed_at = serializers.DateTimeField(
        source="recycle_bin_entry.removed_at", read_only=True, default=None
    )
    removed_by_username = serializers.CharField(
        source="recycle_bin_entry.removed_by.username", read_only=True, default=None
    )
    removal_reason = serializers.CharField(
        source="recycle_bin_entry.reason", read_only=True, default=""
    )

    class Meta(MarkingListSerializer.Meta):
        fields = MarkingListSerializer.Meta.fields + [
            "removed_at",
            "removed_by_username",
            "removal_reason",
        ]


class MarkingSerializer(serializers.ModelSerializer):
    """
    Full Marking serializer used for retrieve / create / update.

    Includes images and citations attached to this marking, plus aggregated
    earliest_seen / latest_seen across covers it appears on.
    """
    state = serializers.SerializerMethodField()
    state_abbrev = serializers.SerializerMethodField()
    cross_listed_pre_statehood = serializers.SerializerMethodField()
    region_name = serializers.SerializerMethodField()
    regions = serializers.SerializerMethodField()
    town = serializers.CharField(source="post_office.name", read_only=True, default="")
    shape_name = serializers.CharField(source="shape.name", read_only=True, default="")
    lettering_name = serializers.CharField(source="lettering.name", read_only=True, default="")
    color_name = serializers.CharField(source="color.name", read_only=True, default="")
    color_hex = serializers.CharField(source="color.hex_val", read_only=True, default="")
    post_office_name = serializers.CharField(source="post_office.name", read_only=True, default="")
    earliest_seen = serializers.DateField(read_only=True, allow_null=True, required=False)
    earliest_seen_granularity = serializers.CharField(read_only=True, allow_null=True, required=False)
    earliest_seen_cover_id = serializers.IntegerField(read_only=True, allow_null=True, required=False)
    latest_seen = serializers.DateField(read_only=True, allow_null=True, required=False)
    latest_seen_granularity = serializers.CharField(read_only=True, allow_null=True, required=False)
    latest_seen_cover_id = serializers.IntegerField(read_only=True, allow_null=True, required=False)
    # Full list of MARKING-scoped DateSeen rows (one per observed date the catalog
    # records), not just the earliest/latest boundary. Exposed only on the detail
    # serializer so the UI can show a "Dates Seen" listing when a marking has
    # multiple dates (issue #25); kept off MarkingListSerializer to avoid an
    # N+1 query on search. Mirrors CoverSerializer.get_dates_seen.
    dates_seen = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()
    citations = serializers.SerializerMethodField()
    size_display = serializers.SerializerMethodField()
    is_removed = serializers.SerializerMethodField()
    can_remove = serializers.SerializerMethodField()
    # issues.md 107: may this viewer add/correct/remove this marking's dates? Same
    # predicate the dates-seen API enforces, so the UI never guesses.
    can_edit_dates = serializers.SerializerMethodField()
    comment_for_editor = serializers.SerializerMethodField()
    editor_feedback = serializers.SerializerMethodField()
    submitter_name = serializers.SerializerMethodField()
    can_change_submitter_name = serializers.SerializerMethodField()
    vphc_provenance = serializers.SerializerMethodField()

    class Meta:
        model = Marking
        fields = [
            "id",
            "code",
            "type",
            "catalog_txt",
            "inscription_txt",
            "desc",
            "is_manuscript",
            "is_irreg",
            "width",
            "height",
            "size_display",
            "date_fmt",
            "impression",
            "rate_val",
            "post_office",
            "shape",
            "lettering",
            "color",
            "state",
            "state_abbrev",
            "cross_listed_pre_statehood",
            "town",
            "shape_name",
            "lettering_name",
            "color_name",
            "post_office_name",
            "color_hex",
            "region_name",
            "regions",
            "is_reviewed",
            "earliest_seen",
            "earliest_seen_granularity",
            "earliest_seen_cover_id",
            "latest_seen",
            "latest_seen_granularity",
            "latest_seen_cover_id",
            "dates_seen",
            "images",
            "citations",
            "created_date",
            "modified_date",
            "is_removed",
            "can_remove",
            "can_edit_dates",
            "comment_for_editor",
            "editor_feedback",
            "display_submitter_name",
            "submitter_name",
            "can_change_submitter_name",
            "vphc_provenance",
        ]
        read_only_fields = ["id", "created_date", "modified_date"]

    def to_representation(self, instance):
        return _redact_catalog_code(self, super().to_representation(instance))

    def validate_code(self, value):
        code = str(value or "").strip()
        if not code:
            return None
        exclude_id = self.instance.pk if self.instance is not None else None
        try:
            return validate_unique_catalog_code(
                subject_type="MARKING",
                code=code,
                exclude_id=exclude_id,
            )
        except CatalogCodeError as exc:
            raise serializers.ValidationError(str(exc))

    def get_can_change_submitter_name(self, obj):
        return _can_change_submitter_name(self, obj)

    def validate_display_submitter_name(self, value):
        return _validate_submitter_name_preference(self, value)

    def get_is_removed(self, obj):
        return MarkingRecycleBin.objects.filter(marking_id=obj.pk).exists()

    def get_can_remove(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if user is None:
            return False
        return _user_is_responsible_for_marking(user, obj)

    def get_can_edit_dates(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if user is None:
            return False
        return _user_is_responsible_for_marking(user, obj)

    def get_submitter_name(self, obj):
        return _submitter_name_for_opted_in_record(obj)

    def get_editor_feedback(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        submission = getattr(obj, "submission", None)
        if not _viewer_may_see_submission_notes(user, submission):
            return ""
        return (submission.review_notes or "").strip()

    def get_comment_for_editor(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        submission = getattr(obj, "submission", None)
        if not _viewer_may_see_submission_notes(user, submission):
            return ""
        return _comment_for_editor_from(submission.submitted_data)

    def get_vphc_provenance(self, obj):
        # Issue #110. submission_apply strips the ingest's [VPHC: ...] markers
        # out of `desc` on approval, because `desc` is public. The doubt is not
        # discarded -- it stays on the submission -- but nothing linked an
        # approved marking back to it, so an editor looking at a flagged record
        # had no way to see why. This is that path.
        #
        # SECURITY: this endpoint is AllowAny. Returning the blob ungated would
        # republish exactly what the strip just removed, in a richer form, so
        # the gate below is load-bearing rather than defensive. It is the same
        # one comment_for_editor and editor_feedback use: any editor/admin, or
        # the contributor; never anonymous.
        request = self.context.get("request")
        user = getattr(request, "user", None)
        submission = getattr(obj, "submission", None)
        if not _viewer_may_see_submission_notes(user, submission):
            return None
        blob = (submission.submitted_data or {}).get("vphc")
        return blob if isinstance(blob, dict) else None

    def get_state(self, obj):
        return _marking_state_name(obj)

    def get_cross_listed_pre_statehood(self, obj):
        return _marking_cross_lists_to_virginia(obj)

    def get_state_abbrev(self, obj):
        return _marking_state_abbrev(obj)

    def get_region_name(self, obj):
        return _marking_state_name(obj)

    def get_regions(self, obj):
        return _marking_regions(obj)

    def get_dates_seen(self, obj):
        qs = DateSeen.objects.filter(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=obj.pk,
        ).order_by("date", "date_year", "date_month", "date_day", "pk")
        return DateSeenSerializer(qs, many=True).data

    def get_images(self, obj):
        rows = Image.objects.filter(
            subject_type=Image.SUBJECT_MARKING,
            subject_id=obj.pk,
        ).order_by("display_order", "image_id")
        return ImageSerializer(rows, many=True, context=self.context).data

    def get_citations(self, obj):
        rows = Citation.objects.filter(
            subject_type="MARKING",
            subject_id=obj.pk,
        ).select_related("reference_work").order_by("reference_work_id")
        return CitationSerializer(rows, many=True, context=self.context).data

    def get_size_display(self, obj):
        w = _format_decimal(obj.width)
        h = _format_decimal(obj.height)
        if w and h:
            return f"{w}x{h}"
        return w or h or None

    def validate_type(self, value):
        valid = {c[0] for c in MarkingType.choices}
        if value not in valid:
            raise serializers.ValidationError(f"type must be one of {sorted(valid)}.")
        return value


###################################################################################################
## Submission (moderation queue)
###################################################################################################
def _submission_submitted_data_is_cover(sd) -> bool:
    from common.submission_payload import is_cover_payload

    return is_cover_payload(sd)


_MONTH_LABELS = {
    1: "JAN",
    2: "FEB",
    3: "MAR",
    4: "APR",
    5: "MAY",
    6: "JUN",
    7: "JUL",
    8: "AUG",
    9: "SEP",
    10: "OCT",
    11: "NOV",
    12: "DEC",
}


def _submitted_cover_date_component(sd, key):
    raw = sd.get(key)
    if raw in (None, ""):
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _submitted_cover_date_label(sd) -> str:
    if str(sd.get("cover_date_unknown") or "").strip().lower() in {"true", "1", "yes", "on"}:
        return "Date unknown"
    legacy = str(sd.get("cover_date") or sd.get("coverDate") or "").strip()
    if legacy:
        granularity = str(sd.get("cover_granularity") or sd.get("coverGranularity") or "DAY").strip().upper()
        parts = legacy.split("-")
        if len(parts) >= 1 and granularity == "YEAR":
            return parts[0]
        if len(parts) >= 2 and granularity == "MONTH":
            month = _MONTH_LABELS.get(_submitted_cover_date_component({"m": parts[1]}, "m"))
            return "{}, {}".format(month, parts[0]) if month else legacy
        if len(parts) >= 3 and granularity == "DAY":
            month = _submitted_cover_date_component({"m": parts[1]}, "m")
            day = _submitted_cover_date_component({"d": parts[2]}, "d")
            if month in _MONTH_LABELS and day is not None:
                return "{:02d}/{:02d}/{}".format(month, day, parts[0])
        return legacy
    year = _submitted_cover_date_component(sd, "cover_date_year")
    month = _submitted_cover_date_component(sd, "cover_date_month")
    day = _submitted_cover_date_component(sd, "cover_date_day")
    month_label = _MONTH_LABELS.get(month)
    if year is not None and month_label and day is not None:
        return "{:02d}/{:02d}/{}".format(month, day, year)
    if year is not None and month_label:
        return "{}, {}".format(month_label, year)
    if year is not None and day is not None:
        return "Day {}, {} (month unknown)".format(day, year)
    if month_label and day is not None:
        return "{} {} (year unknown)".format(month_label, day)
    if year is not None:
        return str(year)
    if month_label:
        return "{} (year unknown)".format(month_label)
    if day is not None:
        return "Day {} (month/year unknown)".format(day)
    return ""


def _submission_target_marking_id(obj):
    sd = obj.submitted_data or {}
    if _submission_submitted_data_is_cover(sd):
        raw = sd.get("parent_marking_id") or sd.get("marking_id")
        if raw in (None, ""):
            return None
        try:
            value = int(raw)
        except (TypeError, ValueError):
            return None
        return value if value > 0 else None
    target = submission_target(obj)
    if target is None or target.kind != "marking":
        return None
    return target.id


def _submission_target_cover_id(obj):
    target = submission_target(obj)
    if target is None or target.kind != "cover":
        return None
    return target.id


class SubmissionListSerializer(serializers.ModelSerializer):
    """List view for submissions (moderation queue)."""
    contributor_username = serializers.CharField(source="contributor.username", read_only=True)
    reviewer_username = serializers.CharField(source="reviewer.username", read_only=True, allow_null=True)
    batch_id = serializers.IntegerField(read_only=True)
    batch_item_count = serializers.SerializerMethodField()
    marking_id = serializers.SerializerMethodField()
    cover_id = serializers.SerializerMethodField()
    state_display = serializers.SerializerMethodField()
    town_display = serializers.SerializerMethodField()
    type_display = serializers.SerializerMethodField()
    display_name = serializers.SerializerMethodField()
    # Wire format kept as created_at / updated_at for frontend stability; the
    # underlying model fields are created_date / modified_date from
    # TimestampedModel.
    created_at = serializers.DateTimeField(source="created_date", read_only=True)
    updated_at = serializers.DateTimeField(source="modified_date", read_only=True)
    # Issue #89 archive state. Present on every row (false / null when live) so
    # the dashboard can render one list shape for both the queue and the bin.
    is_archived = serializers.SerializerMethodField()
    archived_at = serializers.SerializerMethodField()
    archived_by_username = serializers.SerializerMethodField()
    archive_reason = serializers.SerializerMethodField()

    class Meta:
        model = Submission
        fields = [
            "id",
            "batch_id",
            "batch_item_count",
            "contributor",
            "contributor_username",
            "marking",
            "cover",
            "marking_id",
            "cover_id",
            "collection",
            "status",
            "reviewer",
            "reviewer_username",
            "review_notes",
            "created_at",
            "updated_at",
            "submitted_data",
            "state_display",
            "town_display",
            "type_display",
            "display_name",
            "is_archived",
            "archived_at",
            "archived_by_username",
            "archive_reason",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def get_batch_item_count(self, obj):
        if obj.batch_id is None:
            return None
        counts = (self.context or {}).get("batch_item_counts")
        if isinstance(counts, dict) and obj.batch_id in counts:
            return counts[obj.batch_id]
        return Submission.objects.filter(batch_id=obj.batch_id).count()

    def _archive_entry(self, obj):
        # OneToOne reverse accessor raises when absent; the viewset does not
        # select_related it because most rows are live.
        return getattr(obj, "recycle_bin_entry", None)

    def get_is_archived(self, obj):
        return self._archive_entry(obj) is not None

    def get_archived_at(self, obj):
        entry = self._archive_entry(obj)
        return entry.archived_at if entry else None

    def get_archived_by_username(self, obj):
        entry = self._archive_entry(obj)
        return entry.archived_by.username if entry else None

    def get_archive_reason(self, obj):
        entry = self._archive_entry(obj)
        return entry.reason if entry else ""

    def get_marking_id(self, obj):
        return _submission_target_marking_id(obj)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request") if self.context else None
        user = getattr(request, "user", None)
        if not _viewer_may_see_catalog_code(user):
            submitted = data.get("submitted_data")
            if isinstance(submitted, dict):
                data["submitted_data"] = strip_catalog_code_keys(submitted)
        return data

    def get_cover_id(self, obj):
        return _submission_target_cover_id(obj)

    def get_batch_links(self, obj):
        from .batch_helpers import serialize_submission_link, submission_links_for_submission

        request = self.context.get("request") if self.context else None
        viewer = getattr(request, "user", None)
        assigned_cols = None
        if viewer is not None and getattr(viewer, "is_authenticated", False) and not viewer.is_superuser:
            if user_can_review_submissions(viewer):
                assigned_cols = set(user_assigned_collection_ids(viewer))
        links = submission_links_for_submission(obj)
        return [
            serialize_submission_link(
                link,
                viewer,
                request,
                assigned_collection_ids=assigned_cols,
            )
            for link in links
        ]

    def _parent_location(self, obj):
        """(town, state) inherited from a cover's parent marking or batch links."""
        marking_id = _submission_target_marking_id(obj)
        if marking_id is not None:
            locations = (self.context or {}).get("parent_marking_locations") or {}
            found = locations.get(marking_id)
            if found:
                return found
        cover_locations = (self.context or {}).get("cover_submission_locations") or {}
        if obj.pk in cover_locations:
            return cover_locations[obj.pk]
        return "", ""

    def get_state_display(self, obj):
        sd = obj.submitted_data or {}
        if _submission_submitted_data_is_cover(sd) and not str(sd.get("state") or "").strip():
            _, state = self._parent_location(obj)
            if state:
                return state
        return sd.get("state", "-")

    def get_town_display(self, obj):
        sd = obj.submitted_data or {}
        if _submission_submitted_data_is_cover(sd) and not str(sd.get("town") or "").strip():
            town, _ = self._parent_location(obj)
            if town:
                return town
        return sd.get("town", "-")

    def get_type_display(self, obj):
        return (obj.submitted_data or {}).get("type", "-")

    def get_display_name(self, obj):
        sd = obj.submitted_data or {}

        if _submission_submitted_data_is_cover(sd):
            cover_types = Cover.COVER_TYPE_LABELS
            type_code = str(sd.get("type") or "").strip().upper()
            type_label = cover_types.get(type_code, type_code or "Cover")
            date = _submitted_cover_date_label(sd)
            # Issue #137: identifying facts lead so an editor reads the town
            # before the Cover type. Issue #135 is the same complaint: the town
            # was not there at all. Both come from the parent Marking. Submitted
            # location values keep priority when present.
            parent_town, parent_state = self._parent_location(obj)
            town = str(sd.get("town") or "").strip() or parent_town
            state = str(sd.get("state") or "").strip() or parent_state
            location = ", ".join([x for x in [town, state] if x])
            # An unresolvable parent leaves location empty and the label falls
            # back to the type-first form it had before #137. A draft whose
            # marking was deleted still has to render.
            parts = [location, type_label]
            if date:
                parts.append(date)
            label = " - ".join([p for p in parts if p])
            return label or f"Submission #{obj.id}"

        town = (sd.get("town") or "").strip()
        state = (sd.get("state") or "").strip()
        type_display = (sd.get("type") or "").strip()
        location = ", ".join([x for x in [town, state] if x])
        parts = [x for x in [location, type_display] if x and x.lower() != "unknown"]
        return " - ".join(parts) if parts else f"Submission #{obj.id}"


class SubmissionDetailSerializer(serializers.ModelSerializer):
    contributor_username = serializers.CharField(source="contributor.username", read_only=True)
    reviewer_username = serializers.CharField(source="reviewer.username", read_only=True, allow_null=True)
    batch_id = serializers.IntegerField(read_only=True)
    marking_id = serializers.SerializerMethodField()
    cover_id = serializers.SerializerMethodField()
    batch_links = serializers.SerializerMethodField()
    source_marking_image = serializers.SerializerMethodField()
    edit_baseline = serializers.SerializerMethodField()
    county_intent = serializers.SerializerMethodField()
    created_at = serializers.DateTimeField(source="created_date", read_only=True)
    updated_at = serializers.DateTimeField(source="modified_date", read_only=True)

    class Meta:
        model = Submission
        fields = [
            "id",
            "batch_id",
            "contributor",
            "contributor_username",
            "marking",
            "cover",
            "marking_id",
            "cover_id",
            "batch_links",
            "source_marking_image",
            "edit_baseline",
            "county_intent",
            "collection",
            "submitted_data",
            "status",
            "reviewer",
            "reviewer_username",
            "review_notes",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "batch_id", "contributor", "marking", "cover", "created_at"]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request") if self.context else None
        user = getattr(request, "user", None)
        if not _viewer_may_see_catalog_code(user):
            for key in ("submitted_data", "edit_baseline"):
                if isinstance(data.get(key), dict):
                    data[key] = strip_catalog_code_keys(data[key])
        return data

    def get_marking_id(self, obj):
        return _submission_target_marking_id(obj)

    def get_cover_id(self, obj):
        return _submission_target_cover_id(obj)

    def get_batch_links(self, obj):
        from .batch_helpers import serialize_submission_link, submission_links_for_submission

        request = self.context.get("request") if self.context else None
        viewer = getattr(request, "user", None)
        assigned_cols = None
        if viewer is not None and getattr(viewer, "is_authenticated", False) and not viewer.is_superuser:
            if user_can_review_submissions(viewer):
                assigned_cols = set(user_assigned_collection_ids(viewer))
        links = submission_links_for_submission(obj)
        return [
            serialize_submission_link(
                link,
                viewer,
                request,
                assigned_collection_ids=assigned_cols,
            )
            for link in links
        ]

    def get_source_marking_image(self, obj):
        """
        The marking image a "Create cover from this image" submission carries.

        Trello T37 (Michael, 2026-09-26): a resumed draft and the review
        gallery showed no picture, because submitted_data holds only the id
        (the bytes are never re-uploaded; approval repoints the one Image row)
        and the SPA had nothing to render. This resolves the id into the same
        descriptor the marking screen hands the form on first arrival, using
        the same "still on this marking" predicate as the submit-time pin and
        the approval-time repoint. None when the submission carries nothing,
        or when the image has since moved away and will not transfer.
        """
        sd = obj.submitted_data or {}
        image_id = _source_marking_image_id(sd)
        parent_pk = _submission_target_marking_id(obj)
        if image_id is None or parent_pk is None:
            return None
        row = Image.objects.filter(
            pk=image_id,
            subject_type=Image.SUBJECT_MARKING,
            subject_id=parent_pk,
        ).first()
        if row is None:
            return None
        request = self.context.get("request") if self.context else None
        return {
            "id": row.pk,
            "image_url": image_public_url(row, request),
            "original_filename": row.original_filename or "",
            "storage_filename": row.storage_filename or "",
            "marking_id": parent_pk,
            # Where the contributor left the tile (workspace issues.md #181);
            # the form and the review page place it there, approval too.
            "position": _source_marking_image_position(sd),
        }

    def get_edit_baseline(self, obj):
        """
        The edit's target as it stands now, in the submit keys (Trello T39).

        The review page lays it beside the submission so an Editor sees what
        approval will change. Only for a reviewer looking at an edit still
        awaiting a decision: once approved, the target already holds the
        change. A target that has since been recycle-binned still compares,
        since approval still applies to it; one that no longer exists gives
        None, as does any other submission.
        """
        request = self.context.get("request") if self.context else None
        if obj.status not in (Submission.STATUS_PENDING, Submission.STATUS_NEEDS_REVISION):
            return None
        if not user_can_review_submissions(getattr(request, "user", None)):
            return None
        sd = obj.submitted_data or {}
        cover_id = _parse_int(sd.get("edit_cover_id"))
        if cover_id is not None:
            cover = Cover.all_objects.filter(pk=cover_id).first()
            if cover is None:
                return None
            link = CoverMarking.objects.filter(
                pk=_parse_int(sd.get("edit_cover_marking_id")), cover_id=cover_id
            ).first()
            return cover_edit_baseline(cover, link)
        marking_id = _parse_int(sd.get("edit_marking_id"))
        if marking_id is None:
            return None
        marking = (
            Marking.all_objects.filter(pk=marking_id)
            .select_related("post_office", "shape", "lettering", "color")
            .prefetch_related("post_office__post_office_regions__region")
            .first()
        )
        if marking is None:
            return None
        return marking_edit_baseline(marking)


    def get_county_intent(self, obj):
        """
        What approval would do with the submission's county (Trello T70),
        computed server-side from the Region and the town's current links
        so the review page never trusts the client-sent name. For Marking
        submissions (new and edit) still awaiting a decision; None once
        approved (the town already carries the result). Cover submissions
        carry no county keys, so they get None without a special case.
        """
        if obj.status not in (
            Submission.STATUS_DRAFT, Submission.STATUS_PENDING, Submission.STATUS_NEEDS_REVISION
        ):
            return None
        return describe_county_intent(obj.submitted_data or {})


class SubmissionApproveRejectSerializer(serializers.Serializer):
    """Payload for approve / reject actions."""
    review_notes = serializers.CharField(required=False, allow_blank=True)
    catalog_code = serializers.CharField(required=False, allow_blank=True)
    office_code = serializers.CharField(required=False, max_length=40)
    marking_code = serializers.CharField(required=False, max_length=30)
    marking_is_backstamp = serializers.BooleanField(required=False, default=False)


class SubmissionBatchListSerializer(serializers.ModelSerializer):
    contributor_username = serializers.CharField(source="contributor.username", read_only=True)
    cover_count = serializers.SerializerMethodField()
    marking_count = serializers.SerializerMethodField()
    link_count = serializers.SerializerMethodField()
    created_at = serializers.DateTimeField(source="created_date", read_only=True)
    updated_at = serializers.DateTimeField(source="modified_date", read_only=True)

    class Meta:
        model = SubmissionBatch
        fields = [
            "id",
            "contributor",
            "contributor_username",
            "status",
            "notes",
            "cover_count",
            "marking_count",
            "link_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "contributor", "status", "created_at", "updated_at"]

    def _submissions(self, obj):
        return list(obj.submissions.all())

    def get_cover_count(self, obj):
        return sum(
            1 for s in self._submissions(obj) if _submission_submitted_data_is_cover(s.submitted_data or {})
        )

    def get_marking_count(self, obj):
        return sum(
            1 for s in self._submissions(obj) if not _submission_submitted_data_is_cover(s.submitted_data or {})
        )

    def get_link_count(self, obj):
        return len(list(obj.links.all()))


class SubmissionBatchDetailSerializer(SubmissionBatchListSerializer):
    submissions = serializers.SerializerMethodField()
    links = serializers.SerializerMethodField()

    class Meta(SubmissionBatchListSerializer.Meta):
        fields = [
            *SubmissionBatchListSerializer.Meta.fields,
            "submissions",
            "links",
        ]

    def _assigned_collection_ids(self):
        request = self.context.get("request") if self.context else None
        viewer = getattr(request, "user", None)
        if viewer is None or not getattr(viewer, "is_authenticated", False):
            return set()
        if viewer.is_superuser:
            return None
        if user_can_review_submissions(viewer):
            return set(user_assigned_collection_ids(viewer))
        return set()

    def get_submissions(self, obj):
        request = self.context.get("request") if self.context else None
        viewer = getattr(request, "user", None)
        is_owner_or_super = bool(
            viewer
            and getattr(viewer, "is_authenticated", False)
            and (viewer.is_superuser or viewer.pk == obj.contributor_id)
        )
        assigned_cols = self._assigned_collection_ids()
        rows = sorted(obj.submissions.all(), key=lambda s: s.pk)
        result = []
        for sub in rows:
            is_cover = _submission_submitted_data_is_cover(sub.submitted_data or {})
            can_review = bool(
                viewer
                and getattr(viewer, "is_authenticated", False)
                and (
                    viewer.is_superuser
                    or (assigned_cols is not None and sub.collection_id in assigned_cols)
                )
            )
            if is_owner_or_super or can_review:
                item = SubmissionDetailSerializer(sub, context=self.context).data
                item["kind"] = "cover" if is_cover else "marking"
                item["can_review"] = can_review
                result.append(item)
            else:
                sd = sub.submitted_data or {}
                result.append(
                    {
                        "id": sub.pk,
                        "batch_id": obj.pk,
                        "kind": "cover" if is_cover else "marking",
                        "status": sub.status,
                        "collection": sub.collection_id,
                        "marking_id": _submission_target_marking_id(sub),
                        "cover_id": _submission_target_cover_id(sub),
                        "town_display": str(sd.get("town") or ""),
                        "state_display": str(sd.get("state") or ""),
                        "type_display": str(sd.get("type") or ""),
                        "can_review": False,
                    }
                )
        return result

    def get_links(self, obj):
        from .batch_helpers import serialize_submission_link

        request = self.context.get("request") if self.context else None
        viewer = getattr(request, "user", None)
        assigned_cols = self._assigned_collection_ids()
        links = sorted(obj.links.all(), key=lambda lnk: lnk.pk)
        return [
            serialize_submission_link(
                link,
                viewer,
                request,
                assigned_collection_ids=assigned_cols,
            )
            for link in links
        ]


###################################################################################################
## Collection (institutional unit, F7)
###################################################################################################
class _NestedRegionSerializer(serializers.ModelSerializer):
    class Meta:
        model = Region
        fields = ["id", "name", "abbrev", "region_tier"]


class CollectionSerializer(serializers.ModelSerializer):
    region = _NestedRegionSerializer(read_only=True)
    region_id = serializers.PrimaryKeyRelatedField(
        queryset=Region.objects.all(), source="region", write_only=True,
    )
    editor_count = serializers.SerializerMethodField()

    class Meta:
        model = Collection
        fields = [
            "id",
            "name",
            "description",
            "region",
            "region_id",
            "is_active",
            "editor_count",
            "created_date",
            "modified_date",
        ]
        read_only_fields = ["id", "created_date", "modified_date", "editor_count"]

    def get_editor_count(self, obj):
        annotated = getattr(obj, "_editor_count", None)
        if annotated is not None:
            return annotated
        return obj.editor_assignments.count()


###################################################################################################
