###################################################################################################
## WoCo Commons - Resource classes for single-Marking backup/restore
##
## Mirrors the auth_resources.py pattern (Resource classes + DatasetSpec + JSON
## envelope) but rooted at one Marking. Restoring is idempotent: every dataset
## upserts on natural keys (name, code, transaction_uuid, etc.) rather than
## auto-increment PKs, so a backup file is portable across environments where
## the PK space differs.
##
## NOTE on timestamps: TimestampedModel fields and auto_now_add columns are
## re-stamped on restore. The audit trail in MarkingVersion.snapshot and
## SubmissionTransaction.before_payload / after_payload preserves the original
## state contents; only the row's created_at / modified_at on the destination
## reflect the restore time, not the source time.
###################################################################################################
import json
import uuid

from django.contrib.auth import get_user_model
from django.db.models import CharField as DjangoCharField, TextField as DjangoTextField

from import_export import resources, fields
from import_export.widgets import (
    ForeignKeyWidget,
    JSONWidget,
    Widget,
)

from common.admin import IsoDateTimeWidget, NullableCharWidget
from common.auth_resources import (
    ExportOnlyIdMixin,
    TimestampedRestoreMixin,
    _fallback_audit_user,
)
from common.submission_payload import (
    is_cover_payload as _is_cover_submission_payload,
    parse_positive_int as _parse_positive_int,
)
from common.models import (
    Citation,
    Collection,
    Color,
    Submission,
    SubmissionRecycleBin,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverValuation,
    CoverVersion,
    DateSeen,
    Image,
    Lettering,
    Marking,
    MarkingRecycleBin,
    MarkingVersion,
    PostOffice,
    PostOfficeRegion,
    ReferenceWork,
    Region,
    Shape,
    SubmissionTransaction,
)


User = get_user_model()
MARKING_BACKUP_SCHEMA = "worldcovers.marking_backup.v1"

# Special sentinel string used in subject_kind to distinguish from blank.
SUBJECT_KIND_COVER = "COVER"
SUBJECT_KIND_MARKING = "MARKING"


###################################################################################################
## Widgets
###################################################################################################


class UsernameForeignKeyWidget(ForeignKeyWidget):
    """User FK by username. Returns None on miss (TimestampedRestoreMixin or
    a dedicated before_save hook will substitute the audit user where the FK
    is PROTECT)."""

    def __init__(self, **kwargs):
        super().__init__(User, "username", **kwargs)

    def clean(self, value, row=None, **kwargs):
        if value in (None, ""):
            return None
        if not isinstance(value, str):
            value = str(value)
        try:
            return super().clean(value, row=row, **kwargs)
        except User.DoesNotExist:
            return None


class AllObjectsForeignKeyWidget(ForeignKeyWidget):
    """ForeignKeyWidget that consults model.all_objects so recycle-binned
    Markings / Covers are visible to FK resolution on import."""

    def get_queryset(self, value, row, *args, **kwargs):
        return self.model.all_objects.all()


class UuidForeignKeyWidget(ForeignKeyWidget):
    """ForeignKeyWidget that accepts both str and uuid.UUID."""

    def clean(self, value, row=None, **kwargs):
        if value in (None, ""):
            return None
        if isinstance(value, uuid.UUID):
            value = str(value)
        try:
            return super().clean(value, row=row, **kwargs)
        except self.model.DoesNotExist:
            return None


class SubmissionMarkingCodeWidget(Widget):
    """Submission FK widget keyed by the approved Marking.code.

    The command imports Submission rows before SubmissionTransaction rows, so
    a transaction can resolve its submission from the portable marking code.
    """

    def clean(self, value, row=None, **kwargs):
        if value in (None, ""):
            return None
        code = str(value).strip()
        if not code:
            return None
        return Submission.objects.filter(marking__code=code).first()

    def render(self, value, obj=None, **kwargs):
        if value is None or getattr(value, "marking_id", None) is None:
            return ""
        marking = getattr(value, "marking", None)
        return getattr(marking, "code", "") or ""


class UuidWidget(Widget):
    """UUIDField widget. Accepts str or UUID, renders as str."""

    def clean(self, value, row=None, **kwargs):
        if value in (None, ""):
            return None
        if isinstance(value, uuid.UUID):
            return value
        return uuid.UUID(str(value))

    def render(self, value, obj=None, **kwargs):
        if value is None:
            return ""
        return str(value)


class NullableJSONWidget(JSONWidget):
    """JSONWidget that tolerates already-parsed dict/list values (the JSON
    payload loader hands us native Python objects, not strings)."""

    def clean(self, value, row=None, **kwargs):
        if value in (None, ""):
            return None
        if isinstance(value, (dict, list)):
            return value
        return super().clean(value, row=row, **kwargs)

    def render(self, value, obj=None, **kwargs):
        return value


def encode_region_key(region):
    if region is None:
        return ""
    return json.dumps(
        {
            "name": region.name,
            "abbrev": region.abbrev,
            "tier": region.region_tier,
        },
        sort_keys=True,
    )


def _resolve_region_key(value):
    if value in (None, "", {}):
        return None
    if isinstance(value, str):
        try:
            data = json.loads(value)
        except json.JSONDecodeError:
            return None
    elif isinstance(value, dict):
        data = value
    else:
        return None
    if not isinstance(data, dict):
        return None

    name = (data.get("name") or "").strip()
    abbrev = (data.get("abbrev") or "").strip()
    tier = (data.get("tier") or "").strip()
    if not (name and tier):
        return None
    return Region.objects.filter(
        name=name,
        abbrev=abbrev,
        region_tier=tier,
    ).first()


def _encode_post_office_key(post_office):
    if post_office is None:
        return ""
    payload = {
        "name": post_office.name,
        "region_key": encode_region_key(post_office.region),
    }
    if post_office.code:
        payload["code"] = post_office.code
    return json.dumps(payload, sort_keys=True)


def _resolve_post_office_by_region(name, primary_region, *, allow_unlinked=False):
    name = (name or "").strip()
    if not name:
        return None
    candidates = list(PostOffice.objects.filter(name=name).order_by("pk"))
    if not candidates:
        return None
    if primary_region is None:
        return candidates[0]
    for candidate in candidates:
        if candidate.region == primary_region:
            return candidate
    if allow_unlinked:
        for candidate in candidates:
            if candidate.region is None:
                return candidate
    return None


def _resolve_post_office_from_key(po_key_raw, *, allow_unlinked=False):
    po_data = _json_object(po_key_raw)
    name = (po_data.get("name") or "").strip()
    code = (po_data.get("code") or "").strip()
    if code:
        by_code = PostOffice.objects.filter(code=code).first()
        if by_code is not None:
            return name or by_code.name, by_code
    if not name:
        return "", None
    primary_key_raw = po_data.get("region_key") or ""
    primary_region = _resolve_region_key(primary_key_raw) if primary_key_raw else None
    if primary_key_raw and primary_region is None:
        return name, None
    return name, _resolve_post_office_by_region(
        name,
        primary_region,
        allow_unlinked=allow_unlinked,
    )


def _resolve_region_key_or_name(value):
    resolved = _resolve_region_key(value)
    if resolved is not None:
        return resolved
    if isinstance(value, str):
        text = value.strip()
        if text and not text.startswith("{"):
            return (
                Region.primary_for_state_term(text)
                or Region.objects.filter(name=text).order_by("pk").first()
            )
    return None


class RegionNaturalKeyWidget(Widget):
    """JSON-encoded natural key for a Region: {name, abbrev, tier}.

    Region.name is NOT unique on its own; abbrev + tier disambiguates the
    common cases. Two regions sharing all three are rare and will collapse
    -- documented in marking_resources.py and the backup_marking docstring.
    """

    def clean(self, value, row=None, **kwargs):
        return _resolve_region_key(value)

    def render(self, value, obj=None, **kwargs):
        return encode_region_key(value)


class RegionOrLegacyNameWidget(RegionNaturalKeyWidget):
    """RegionNaturalKeyWidget that also accepts legacy plain Region names."""

    def clean(self, value, row=None, **kwargs):
        return _resolve_region_key_or_name(value)


class ReferenceWorkNaturalKeyWidget(Widget):
    """ReferenceWork FK widget supporting both coded and code=None works."""

    def clean(self, value, row=None, **kwargs):
        if value in (None, "", {}):
            return None
        if isinstance(value, dict):
            data = value
        elif isinstance(value, str) and value.strip().startswith("{"):
            data = _json_object(value)
        else:
            code = str(value).strip()
            if not code:
                return None
            return ReferenceWork.objects.filter(code=code).first()
        code = (data.get("code") or "").strip()
        if code:
            return ReferenceWork.objects.filter(code=code).first()
        title = (data.get("title") or "").strip()
        pub_year = data.get("publication_year")
        if not title or pub_year in (None, ""):
            return None
        try:
            pub_year_int = int(pub_year)
        except (TypeError, ValueError):
            return None
        return ReferenceWork.objects.filter(
            code__isnull=True,
            title=title,
            publication_year=pub_year_int,
        ).first()

    def render(self, value, obj=None, **kwargs):
        if value is None:
            return ""
        if (value.code or "").strip():
            return value.code.strip()
        return json.dumps(
            {
                "title": value.title,
                "publication_year": value.publication_year,
            },
            sort_keys=True,
        )


class CollectionNaturalKeyWidget(ForeignKeyWidget):
    """Resolve Collection by name, falling back to collection_region_key."""

    def __init__(self, **kwargs):
        super().__init__(Collection, "name", **kwargs)

    def clean(self, value, row=None, **kwargs):
        if value not in (None, ""):
            found = Collection.objects.filter(name=str(value).strip()).first()
            if found is not None:
                return found
        if isinstance(row, dict):
            region = _resolve_region_key_or_name(row.get("collection_region_key"))
            if region is not None:
                found = Collection.objects.filter(region=region).order_by("pk").first()
                if found is not None:
                    return found
        return super().clean(value, row=row, **kwargs)


def _json_object(value):
    if isinstance(value, dict):
        return dict(value)
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return dict(parsed) if isinstance(parsed, dict) else {}
    return {}


def _marking_code_from_payload(payload):
    for key in (
        "parent_marking_id",
        "parentMarkingId",
        "marking_id",
        "markingId",
        "marking",
        "edit_marking_id",
        "editMarkingId",
    ):
        marking_id = _parse_positive_int(payload.get(key))
        if marking_id is None:
            continue
        marking = Marking.all_objects.filter(pk=marking_id).first()
        if marking is not None:
            return marking.code or ""
    return ""


def _cover_code_from_payload(payload):
    for key in (
        "edit_cover_id",
        "editCoverId",
        "cover_id",
        "coverId",
        "materialized_cover_id",
    ):
        cover_id = _parse_positive_int(payload.get(key))
        if cover_id is None:
            continue
        cover = Cover.all_objects.filter(pk=cover_id).first()
        if cover is not None:
            return cover.code or ""
    return ""


def _coerce_id_like(raw_value, pk):
    if isinstance(raw_value, int) and not isinstance(raw_value, bool):
        return pk
    return str(pk)


def _remap_submission_payload_ids(payload, marking_code, cover_code):
    data = dict(payload)
    marking = None
    if marking_code:
        marking = Marking.all_objects.filter(code=marking_code).first()
    if marking is not None:
        for key in (
            "parent_marking_id",
            "parentMarkingId",
            "marking_id",
            "markingId",
            "marking",
            "edit_marking_id",
            "editMarkingId",
        ):
            if key in data and _parse_positive_int(data.get(key)) is not None:
                data[key] = _coerce_id_like(data[key], marking.pk)

    cover = None
    if cover_code:
        cover = Cover.all_objects.filter(code=cover_code).first()
    if cover is not None:
        for key in (
            "edit_cover_id",
            "editCoverId",
            "cover_id",
            "coverId",
            "materialized_cover_id",
        ):
            if key in data and _parse_positive_int(data.get(key)) is not None:
                data[key] = _coerce_id_like(data[key], cover.pk)

    if marking is not None and cover is not None:
        link = CoverMarking.objects.filter(cover=cover, marking=marking).first()
        if link is not None:
            for key in (
                "edit_cover_marking_id",
                "editCoverMarkingId",
                "cover_marking_id",
                "materialized_cover_marking_id",
            ):
                if key in data and _parse_positive_int(data.get(key)) is not None:
                    data[key] = _coerce_id_like(data[key], link.pk)
    return data


_remap_cover_payload_ids = _remap_submission_payload_ids


###################################################################################################
## Base resource
###################################################################################################


class PortableTimestampedResource(
    ExportOnlyIdMixin,
    TimestampedRestoreMixin,
    resources.ModelResource,
):
    """Base for TimestampedModel-derived resources. Audit FKs are exported by
    username (portable across environments) and timestamps as ISO 8601.
    TimestampedRestoreMixin re-stamps created/modified at restore time and
    falls back to the audit user when the original is missing."""

    created_by = fields.Field(
        column_name="created_by",
        attribute="created_by",
        widget=UsernameForeignKeyWidget(),
    )
    modified_by = fields.Field(
        column_name="modified_by",
        attribute="modified_by",
        widget=UsernameForeignKeyWidget(),
    )
    created_date = fields.Field(
        column_name="created_date",
        attribute="created_date",
        widget=IsoDateTimeWidget(),
    )
    modified_date = fields.Field(
        column_name="modified_date",
        attribute="modified_date",
        widget=IsoDateTimeWidget(),
    )

    class Meta:
        abstract = True

    @classmethod
    def widget_from_django_field(cls, f, default=Widget):
        if isinstance(f, (DjangoCharField, DjangoTextField)) and getattr(f, "null", False):
            return NullableCharWidget
        return super().widget_from_django_field(f, default=default)


class RestoreNoDiffMixin:
    """Disable import-export diffs for command-only restore resources.

    Catalog-only truncate reloads can leave audit rows whose FK ids point at
    removed catalog rows. The restore command overwrites those FKs from backup
    natural keys, but import-export builds diffs before it repairs the row.
    """

    class Meta:
        abstract = True
        skip_diff = True


###################################################################################################
## Polymorphic mixin -- subject_kind + subject_code -> subject_id
###################################################################################################


class PolymorphicPortableResource(PortableTimestampedResource):
    """Translates between (subject_type, subject_id) on the model and a
    (subject_kind, subject_code) pair on the backup row. The code is the
    Cover.code or Marking.code natural key.

    On export the resource consults `code_lookup`: {(kind, pk): code}.
    On import the resource consults `resolver`: callable(kind, code) -> pk.

    Both are passed via the resource constructor at backup/restore time so
    the resource has no global state.
    """

    subject_kind = fields.Field(
        column_name="subject_kind",
    )
    subject_code = fields.Field(
        column_name="subject_code",
    )

    class Meta(PortableTimestampedResource.Meta):
        abstract = True

    def __init__(self, code_lookup=None, resolver=None, **kwargs):
        super().__init__(**kwargs)
        self._poly_code_lookup = code_lookup or {}
        self._poly_resolver = resolver

    def dehydrate_subject_kind(self, obj):
        return obj.subject_type or ""

    def dehydrate_subject_code(self, obj):
        return self._poly_code_lookup.get((obj.subject_type, obj.subject_id), "")

    def before_import_row(self, row, **kwargs):
        kind = (row.get("subject_kind") or "").strip()
        code = (row.get("subject_code") or "").strip()
        if not kind:
            raise ValueError("Polymorphic row is missing subject_kind")
        if not code:
            raise ValueError(f"Polymorphic row ({kind}) is missing subject_code")
        if self._poly_resolver is None:
            raise RuntimeError("Polymorphic resolver not configured on resource")
        subject_id = self._poly_resolver(kind, code)
        if subject_id is None:
            raise ValueError(
                f"Cannot resolve polymorphic subject {kind}/{code} "
                "-- expected Cover.code or Marking.code in this backup"
            )
        row["subject_id"] = subject_id
        row["subject_type"] = kind
        super().before_import_row(row, **kwargs)


###################################################################################################
## Reference-table resources
###################################################################################################


class MarkingColorResource(PortableTimestampedResource):
    class Meta(PortableTimestampedResource.Meta):
        model = Color
        fields = (
            "id",
            "name",
            "hex_val",
            "pantone_code",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("name",)


class MarkingShapeResource(PortableTimestampedResource):
    class Meta(PortableTimestampedResource.Meta):
        model = Shape
        fields = (
            "id",
            "name",
            "code",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("name",)


class MarkingLetteringResource(PortableTimestampedResource):
    class Meta(PortableTimestampedResource.Meta):
        model = Lettering
        fields = (
            "id",
            "name",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("name",)


class MarkingReferenceWorkResource(PortableTimestampedResource):
    """ReferenceWork.code is unique but NULLABLE. Match by unique code first;
    when code is null, fall back to (code=NULL, title, publication_year)."""

    class Meta(PortableTimestampedResource.Meta):
        model = ReferenceWork
        fields = (
            "id",
            "code",
            "title",
            "authorship",
            "publisher",
            "publication_year",
            "edition",
            "volume",
            "isbn",
            "url",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("code", "title", "publication_year")

    def get_instance(self, instance_loader, row):
        code = self.fields["code"].clean(row)
        if code:
            return ReferenceWork.objects.filter(code=code).first()
        title = self.fields["title"].clean(row)
        pub_year = self.fields["publication_year"].clean(row)
        if title and pub_year is not None:
            return ReferenceWork.objects.filter(
                code__isnull=True,
                title=title,
                publication_year=pub_year,
            ).first()
        return None


class MarkingCollectionResource(
    TimestampedRestoreMixin,
    ExportOnlyIdMixin,
    resources.ModelResource,
):
    """Collection sidecar keyed by Region for single-marking restore.

    Collection.name is editor configuration, not a stable catalog key. Old
    backups can contain stale names, so restoring by region keeps editor
    dashboard visibility on the destination's local Collection.
    """

    region = fields.Field(
        column_name="region",
        attribute="region",
        widget=RegionOrLegacyNameWidget(),
    )

    class Meta:
        model = Collection
        fields = ("id", "name", "description", "region", "is_active")
        import_id_fields = ("region",)

    def before_save_instance(self, instance, row, **kwargs):
        if instance.pk:
            existing = Collection.objects.only(
                "name",
                "description",
                "is_active",
            ).get(pk=instance.pk)
            instance.name = existing.name
            instance.description = existing.description
            instance.is_active = existing.is_active
        super().before_save_instance(instance, row, **kwargs)


###################################################################################################
## Region + PostOffice (special natural-key handling)
###################################################################################################


class MarkingRegionResource(PortableTimestampedResource):
    """Region resource using (name, abbrev, region_tier) as the natural key.
    The parent_region FK is serialized as a JSON-encoded natural-key string."""

    parent_region = fields.Field(
        column_name="parent_region",
        attribute="parent_region",
        widget=RegionNaturalKeyWidget(),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = Region
        fields = (
            "id",
            "code",
            "name",
            "abbrev",
            "region_tier",
            "established_date",
            "defunct_date",
            "parent_region",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("name", "abbrev", "region_tier")


class MarkingPostOfficeResource(PortableTimestampedResource):
    """PostOffice.name is NOT unique. We denormalize the active primary region
    (PostOffice.region property) into `primary_region_key` and override
    get_instance to match on (name, primary_region)."""

    primary_region_key = fields.Field(
        column_name="primary_region_key",
        widget=RegionNaturalKeyWidget(),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = PostOffice
        fields = (
            "id",
            "code",
            "name",
            "population",
            "primary_region_key",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("name",)

    def dehydrate_primary_region_key(self, obj):
        return encode_region_key(obj.region)

    def get_instance(self, instance_loader, row):
        code = (row.get("code") or "").strip()
        if code:
            by_code = PostOffice.objects.filter(code=code).first()
            if by_code is not None:
                return by_code
        name = (row.get("name") or "").strip()
        if not name:
            return None
        primary_key_raw = row.get("primary_region_key")
        primary_region = self.fields["primary_region_key"].clean(row)
        if primary_key_raw not in (None, "", {}) and primary_region is None:
            return None
        return _resolve_post_office_by_region(name, primary_region)


class MarkingPostOfficeRegionResource(PortableTimestampedResource):
    """Junction with natural-key FKs."""

    post_office_key = fields.Field(
        column_name="post_office_key",
    )
    region_key = fields.Field(
        column_name="region_key",
        attribute="region",
        widget=RegionNaturalKeyWidget(),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = PostOfficeRegion
        fields = (
            "id",
            "post_office_key",
            "region_key",
            "valid_from",
            "valid_to",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("post_office_key", "region_key")

    def dehydrate_post_office_key(self, obj):
        return _encode_post_office_key(obj.post_office)

    def get_instance(self, instance_loader, row):
        po_key_raw = row.get("post_office_key") or ""
        region = self.fields["region_key"].clean(row)
        if not po_key_raw or region is None:
            return None
        _name, candidate = _resolve_post_office_from_key(
            po_key_raw,
            allow_unlinked=True,
        )
        if candidate is None:
            return None
        valid_from = None
        if "valid_from" in row and row.get("valid_from") not in (None, ""):
            valid_from = self.fields["valid_from"].clean(row)
        return PostOfficeRegion.objects.filter(
            post_office=candidate,
            region=region,
            valid_from=valid_from,
        ).first()

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "post_office_id", None) is None:
            name, chosen = _resolve_post_office_from_key(
                row.get("post_office_key") or "",
                allow_unlinked=True,
            )
            if chosen is None:
                raise ValueError(
                    f"PostOfficeRegion row references unknown PostOffice: {name!r}"
                )
            instance.post_office = chosen
        super().before_save_instance(instance, row, **kwargs)


###################################################################################################
## Cover side
###################################################################################################


class MarkingCoverResource(PortableTimestampedResource):
    color = fields.Field(
        column_name="color",
        attribute="color",
        widget=ForeignKeyWidget(Color, "name"),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = Cover
        fields = (
            "id",
            "code",
            "color",
            "type",
            "has_adhesive",
            "height",
            "is_institutional",
            "width",
            "display_submitter_name",
            "description",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("code",)

    def get_queryset(self):
        return Cover.all_objects.all()

    def before_save_instance(self, instance, row, **kwargs):
        if not (instance.code or "").strip():
            raise ValueError(
                "Cover row in backup is missing a code; refusing to import "
                "because Cover.save() would mint a fresh C-{pk} value and "
                "lose the natural key."
            )
        super().before_save_instance(instance, row, **kwargs)


class _BaseRecycleBinResource(
    ExportOnlyIdMixin,
    resources.ModelResource,
):
    """Shared soft-delete sidecar resource for CoverRecycleBin and MarkingRecycleBin."""

    removed_by = fields.Field(
        column_name="removed_by",
        attribute="removed_by",
        widget=UsernameForeignKeyWidget(),
    )
    removed_at = fields.Field(
        column_name="removed_at",
        attribute="removed_at",
        widget=IsoDateTimeWidget(),
        readonly=True,
    )

    class Meta:
        abstract = True

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "removed_by_id", None) is None:
            fallback = _fallback_audit_user()
            if fallback is None:
                raise ValueError(
                    f"Cannot restore {self._meta.model.__name__}: removed_by user "
                    "missing and no fallback audit user exists."
                )
            instance.removed_by = fallback
        super().before_save_instance(instance, row, **kwargs)


class MarkingCoverRecycleBinResource(_BaseRecycleBinResource):
    cover = fields.Field(
        column_name="cover_code",
        attribute="cover",
        widget=AllObjectsForeignKeyWidget(Cover, "code"),
    )

    class Meta(_BaseRecycleBinResource.Meta):
        model = CoverRecycleBin
        fields = ("cover", "removed_by", "removed_at", "reason")
        import_id_fields = ("cover",)


class MarkingCoverValuationResource(PortableTimestampedResource):
    cover = fields.Field(
        column_name="cover_code",
        attribute="cover",
        widget=AllObjectsForeignKeyWidget(Cover, "code"),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = CoverValuation
        fields = (
            "id",
            "cover",
            "amt",
            "appraisal_date",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("cover", "appraisal_date")


###################################################################################################
## Marking + recycle bin
###################################################################################################


class MarkingMarkingResource(PortableTimestampedResource):
    color = fields.Field(
        column_name="color",
        attribute="color",
        widget=ForeignKeyWidget(Color, "name"),
    )
    shape = fields.Field(
        column_name="shape",
        attribute="shape",
        widget=ForeignKeyWidget(Shape, "name"),
    )
    lettering = fields.Field(
        column_name="lettering",
        attribute="lettering",
        widget=ForeignKeyWidget(Lettering, "name"),
    )
    post_office_key = fields.Field(
        column_name="post_office_key",
    )

    class Meta(PortableTimestampedResource.Meta):
        model = Marking
        fields = (
            "id",
            "code",
            "type",
            "catalog_txt",
            "inscription_txt",
            "desc",
            "is_manuscript",
            "shape",
            "lettering",
            "color",
            "is_irreg",
            "width",
            "height",
            "date_fmt",
            "impression",
            "rate_val",
            "post_office_key",
            "is_reviewed",
            "display_submitter_name",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("code",)

    def get_queryset(self):
        return Marking.all_objects.all()

    def dehydrate_post_office_key(self, obj):
        if obj.post_office_id is None:
            return ""
        return _encode_post_office_key(obj.post_office)

    def before_save_instance(self, instance, row, **kwargs):
        if not (instance.code or "").strip():
            raise ValueError(
                "Marking row in backup has no code; cannot restore portably "
                "because Marking has no fallback minting."
            )
        if getattr(instance, "post_office_id", None) is None:
            name, chosen = _resolve_post_office_from_key(
                row.get("post_office_key") or "",
                allow_unlinked=True,
            )
            if chosen is None:
                raise ValueError(
                    f"Marking row references unknown PostOffice: {name!r}"
                )
            instance.post_office = chosen
        super().before_save_instance(instance, row, **kwargs)


class MarkingRecycleBinResource(_BaseRecycleBinResource):
    marking = fields.Field(
        column_name="marking_code",
        attribute="marking",
        widget=AllObjectsForeignKeyWidget(Marking, "code"),
    )

    class Meta(_BaseRecycleBinResource.Meta):
        model = MarkingRecycleBin
        fields = ("marking", "removed_by", "removed_at", "reason")
        import_id_fields = ("marking",)


###################################################################################################
## Audit trail
###################################################################################################


class MarkingSubmissionTransactionResource(
    ExportOnlyIdMixin,
    RestoreNoDiffMixin,
    resources.ModelResource,
):
    transaction_uuid = fields.Field(
        column_name="transaction_uuid",
        attribute="transaction_uuid",
        widget=UuidWidget(),
    )
    actor = fields.Field(
        column_name="actor",
        attribute="actor",
        widget=UsernameForeignKeyWidget(),
    )
    submission = fields.Field(
        column_name="submission_marking_code",
        attribute="submission",
        widget=SubmissionMarkingCodeWidget(),
    )
    marking = fields.Field(
        column_name="marking_code",
        attribute="marking",
        widget=AllObjectsForeignKeyWidget(Marking, "code"),
    )
    cover = fields.Field(
        column_name="cover_code",
        attribute="cover",
        widget=AllObjectsForeignKeyWidget(Cover, "code"),
    )
    before_payload = fields.Field(
        column_name="before_payload",
        attribute="before_payload",
        widget=NullableJSONWidget(),
    )
    after_payload = fields.Field(
        column_name="after_payload",
        attribute="after_payload",
        widget=NullableJSONWidget(),
    )
    diff_payload = fields.Field(
        column_name="diff_payload",
        attribute="diff_payload",
        widget=NullableJSONWidget(),
    )
    extra_payload = fields.Field(
        column_name="extra_payload",
        attribute="extra_payload",
        widget=NullableJSONWidget(),
    )
    created_at = fields.Field(
        column_name="created_at",
        attribute="created_at",
        widget=IsoDateTimeWidget(),
        readonly=True,
    )

    class Meta(RestoreNoDiffMixin.Meta):
        model = SubmissionTransaction
        fields = (
            "id",
            "transaction_uuid",
            "actor",
            "action",
            "submission",
            "marking",
            "cover",
            "source",
            "before_payload",
            "after_payload",
            "diff_payload",
            "extra_payload",
            "created_at",
        )
        import_id_fields = ("transaction_uuid",)

    def before_save_instance(self, instance, row, **kwargs):
        for json_attr in (
            "before_payload",
            "after_payload",
            "extra_payload",
        ):
            if getattr(instance, json_attr) is None:
                setattr(instance, json_attr, {})
        if getattr(instance, "diff_payload") is None:
            instance.diff_payload = []
        super().before_save_instance(instance, row, **kwargs)


class MarkingSubmissionResource(PortableTimestampedResource):
    """Submission.marking is OneToOne -- one Submission per Marking. We
    key on marking_code so restoring is idempotent. Pending cover rows have no
    Submission.marking yet, so the resource also exports target codes from
    submitted_data and remaps those JSON ids before import."""

    contributor = fields.Field(
        column_name="contributor",
        attribute="contributor",
        widget=UsernameForeignKeyWidget(),
    )
    marking = fields.Field(
        column_name="marking_code",
        attribute="marking",
        widget=AllObjectsForeignKeyWidget(Marking, "code"),
    )
    collection = fields.Field(
        column_name="collection",
        attribute="collection",
        widget=CollectionNaturalKeyWidget(),
    )
    collection_region_key = fields.Field(
        column_name="collection_region_key",
        readonly=True,
    )
    reviewer = fields.Field(
        column_name="reviewer",
        attribute="reviewer",
        widget=UsernameForeignKeyWidget(),
    )
    submitted_data = fields.Field(
        column_name="submitted_data",
        attribute="submitted_data",
        widget=NullableJSONWidget(),
    )
    target_marking_code = fields.Field(
        column_name="target_marking_code",
        readonly=True,
    )
    target_cover_code = fields.Field(
        column_name="target_cover_code",
        readonly=True,
    )

    class Meta(PortableTimestampedResource.Meta):
        model = Submission
        fields = (
            "id",
            "contributor",
            "marking",
            "target_marking_code",
            "target_cover_code",
            "collection",
            "collection_region_key",
            "submitted_data",
            "status",
            "reviewer",
            "review_notes",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("marking",)

    def dehydrate_collection_region_key(self, obj):
        if obj.collection_id is None:
            return ""
        return encode_region_key(obj.collection.region)

    def dehydrate_target_marking_code(self, obj):
        payload = obj.submitted_data or {}
        return _marking_code_from_payload(payload) or getattr(obj.marking, "code", "")

    def dehydrate_target_cover_code(self, obj):
        payload = obj.submitted_data or {}
        return _cover_code_from_payload(payload)

    def before_import_row(self, row, **kwargs):
        payload = _json_object(row.get("submitted_data"))
        target_marking_code = (row.get("target_marking_code") or "").strip()
        target_cover_code = (row.get("target_cover_code") or "").strip()
        if payload and (target_marking_code or target_cover_code):
            row["submitted_data"] = _remap_submission_payload_ids(
                payload,
                target_marking_code,
                target_cover_code,
            )
        super().before_import_row(row, **kwargs)

    def get_instance(self, instance_loader, row):
        marking = self.fields["marking"].clean(row)
        if marking is not None:
            return Submission.objects.filter(marking=marking).first()

        payload = _json_object(row.get("submitted_data"))
        contributor = self.fields["contributor"].clean(row)
        if contributor is None:
            return None
        status = row.get("status")
        candidates = Submission.objects.filter(
            contributor=contributor,
            marking__isnull=True,
        )
        if status:
            candidates = candidates.filter(status=status)

        if _is_cover_submission_payload(payload):
            target_marking = str(
                payload.get("parent_marking_id") or payload.get("marking_id") or ""
            ).strip()
            target_cover = str(
                payload.get("edit_cover_id") or payload.get("cover_id") or ""
            ).strip()
            catalog_code = str(payload.get("catalog_code") or "").strip()
            checksum = ""
            first_meta = payload.get("image_meta")
            if isinstance(first_meta, dict):
                checksum = str(first_meta.get("file_checksum") or "").strip()

            for candidate in candidates.order_by("pk"):
                candidate_payload = candidate.submitted_data or {}
                if not _is_cover_submission_payload(candidate_payload):
                    continue
                candidate_marking = str(
                    candidate_payload.get("parent_marking_id")
                    or candidate_payload.get("marking_id")
                    or ""
                ).strip()
                if target_marking and candidate_marking != target_marking:
                    continue
                candidate_cover = str(
                    candidate_payload.get("edit_cover_id")
                    or candidate_payload.get("cover_id")
                    or ""
                ).strip()
                if target_cover and candidate_cover != target_cover:
                    continue
                candidate_code = str(candidate_payload.get("catalog_code") or "").strip()
                if catalog_code and candidate_code != catalog_code:
                    continue
                candidate_checksum = ""
                candidate_meta = candidate_payload.get("image_meta")
                if isinstance(candidate_meta, dict):
                    candidate_checksum = str(
                        candidate_meta.get("file_checksum") or ""
                    ).strip()
                if checksum and candidate_checksum != checksum:
                    continue
                return candidate
            return None

        edit_marking_id = _parse_positive_int(
            payload.get("edit_marking_id") or payload.get("editMarkingId")
        )
        if edit_marking_id is not None:
            for candidate in candidates.order_by("pk"):
                candidate_payload = candidate.submitted_data or {}
                if _is_cover_submission_payload(candidate_payload):
                    continue
                cand_edit_id = _parse_positive_int(
                    candidate_payload.get("edit_marking_id")
                    or candidate_payload.get("editMarkingId")
                )
                if cand_edit_id != edit_marking_id:
                    continue
                if candidate_payload == payload:
                    return candidate
        return None

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "submitted_data", None) is None:
            instance.submitted_data = {}
        if getattr(instance, "contributor_id", None) is None:
            fallback = _fallback_audit_user()
            if fallback is None:
                raise ValueError(
                    "Cannot restore Submission: contributor user missing "
                    "and no fallback audit user exists."
                )
            instance.contributor = fallback
        super().before_save_instance(instance, row, **kwargs)


class MarkingSubmissionRecycleBinResource(
    ExportOnlyIdMixin,
    resources.ModelResource,
):
    """Archive sidecar for Submission rows in single-marking backups."""

    submission = fields.Field(
        column_name="submission_marking_code",
        attribute="submission",
        widget=SubmissionMarkingCodeWidget(),
    )
    submission_contributor = fields.Field(
        column_name="submission_contributor",
        readonly=True,
    )
    submission_status = fields.Field(
        column_name="submission_status",
        readonly=True,
    )
    submission_target_marking_code = fields.Field(
        column_name="submission_target_marking_code",
        readonly=True,
    )
    submission_target_cover_code = fields.Field(
        column_name="submission_target_cover_code",
        readonly=True,
    )
    submission_catalog_code = fields.Field(
        column_name="submission_catalog_code",
        readonly=True,
    )
    archived_by = fields.Field(
        column_name="archived_by",
        attribute="archived_by",
        widget=UsernameForeignKeyWidget(),
    )
    archived_at = fields.Field(
        column_name="archived_at",
        attribute="archived_at",
        widget=IsoDateTimeWidget(),
        readonly=True,
    )

    class Meta:
        model = SubmissionRecycleBin
        fields = (
            "submission",
            "submission_contributor",
            "submission_status",
            "submission_target_marking_code",
            "submission_target_cover_code",
            "submission_catalog_code",
            "archived_by",
            "archived_at",
            "reason",
        )
        import_id_fields = ("submission",)

    def dehydrate_submission_contributor(self, obj):
        sub = getattr(obj, "submission", None)
        return getattr(getattr(sub, "contributor", None), "username", "") or ""

    def dehydrate_submission_status(self, obj):
        sub = getattr(obj, "submission", None)
        return getattr(sub, "status", "") or ""

    def dehydrate_submission_target_marking_code(self, obj):
        sub = getattr(obj, "submission", None)
        if sub is None:
            return ""
        return _marking_code_from_payload(sub.submitted_data or {}) or getattr(
            sub.marking, "code", ""
        )

    def dehydrate_submission_target_cover_code(self, obj):
        sub = getattr(obj, "submission", None)
        if sub is None:
            return ""
        return _cover_code_from_payload(sub.submitted_data or {})

    def dehydrate_submission_catalog_code(self, obj):
        sub = getattr(obj, "submission", None)
        if sub is None or not isinstance(sub.submitted_data, dict):
            return ""
        return str(sub.submitted_data.get("catalog_code") or "").strip()

    def _resolve_submission(self, row):
        marking_code = (row.get("submission_marking_code") or "").strip()
        if marking_code:
            found = Submission.objects.filter(marking__code=marking_code).first()
            if found is not None:
                return found
        username = (row.get("submission_contributor") or "").strip()
        if not username:
            return None
        qs = Submission.objects.filter(
            contributor__username=username,
            marking__isnull=True,
        )
        status = (row.get("submission_status") or "").strip()
        if status:
            qs = qs.filter(status=status)
        target_marking_code = (row.get("submission_target_marking_code") or "").strip()
        target_cover_code = (row.get("submission_target_cover_code") or "").strip()
        catalog_code = (row.get("submission_catalog_code") or "").strip()
        target_marking = (
            Marking.all_objects.filter(code=target_marking_code).first()
            if target_marking_code
            else None
        )
        target_cover = (
            Cover.all_objects.filter(code=target_cover_code).first()
            if target_cover_code
            else None
        )
        for candidate in qs.order_by("pk"):
            data = candidate.submitted_data or {}
            if not isinstance(data, dict):
                continue
            if catalog_code and str(data.get("catalog_code") or "").strip() != catalog_code:
                continue
            if target_marking is not None:
                ref_marking = None
                for key in (
                    "parent_marking_id",
                    "parentMarkingId",
                    "marking_id",
                    "markingId",
                    "marking",
                    "edit_marking_id",
                    "editMarkingId",
                ):
                    ref_marking = _parse_positive_int(data.get(key))
                    if ref_marking is not None:
                        break
                if ref_marking != target_marking.pk:
                    continue
            if target_cover is not None:
                ref_cover = None
                for key in (
                    "edit_cover_id",
                    "editCoverId",
                    "cover_id",
                    "coverId",
                    "materialized_cover_id",
                ):
                    ref_cover = _parse_positive_int(data.get(key))
                    if ref_cover is not None:
                        break
                if ref_cover != target_cover.pk:
                    continue
            return candidate
        return None

    def get_instance(self, instance_loader, row):
        submission = self._resolve_submission(row)
        if submission is None:
            return None
        return SubmissionRecycleBin.objects.filter(submission=submission).first()

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "submission_id", None) is None:
            submission = self._resolve_submission(row)
            if submission is not None:
                instance.submission = submission
        if getattr(instance, "archived_by_id", None) is None:
            fallback = _fallback_audit_user()
            if fallback is None:
                raise ValueError(
                    "Cannot restore SubmissionRecycleBin: archived_by user "
                    "missing and no fallback audit user exists."
                )
            instance.archived_by = fallback
        super().before_save_instance(instance, row, **kwargs)

    def skip_row(self, instance, original, row, import_validation_errors=None):
        if instance is None or getattr(instance, "submission_id", None) is None:
            return True
        return super().skip_row(
            instance,
            original,
            row,
            import_validation_errors=import_validation_errors,
        )


class _BaseVersionResource(
    ExportOnlyIdMixin,
    RestoreNoDiffMixin,
    resources.ModelResource,
):
    """Shared version snapshot resource for MarkingVersion and CoverVersion."""

    transaction = fields.Field(
        column_name="transaction_uuid",
        attribute="transaction",
        widget=UuidForeignKeyWidget(SubmissionTransaction, "transaction_uuid"),
    )
    created_by = fields.Field(
        column_name="created_by",
        attribute="created_by",
        widget=UsernameForeignKeyWidget(),
    )
    snapshot = fields.Field(
        column_name="snapshot",
        attribute="snapshot",
        widget=NullableJSONWidget(),
    )
    created_at = fields.Field(
        column_name="created_at",
        attribute="created_at",
        widget=IsoDateTimeWidget(),
        readonly=True,
    )

    class Meta(RestoreNoDiffMixin.Meta):
        abstract = True

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "snapshot", None) is None:
            instance.snapshot = {}
        super().before_save_instance(instance, row, **kwargs)


class MarkingVersionResource(_BaseVersionResource):
    marking = fields.Field(
        column_name="marking_code",
        attribute="marking",
        widget=AllObjectsForeignKeyWidget(Marking, "code"),
    )

    class Meta(_BaseVersionResource.Meta):
        model = MarkingVersion
        fields = (
            "id",
            "marking",
            "version_no",
            "snapshot",
            "transaction",
            "created_by",
            "created_at",
        )
        import_id_fields = ("marking", "version_no")


class MarkingCoverVersionResource(_BaseVersionResource):
    cover = fields.Field(
        column_name="cover_code",
        attribute="cover",
        widget=AllObjectsForeignKeyWidget(Cover, "code"),
    )

    class Meta(_BaseVersionResource.Meta):
        model = CoverVersion
        fields = (
            "id",
            "cover",
            "version_no",
            "snapshot",
            "transaction",
            "created_by",
            "created_at",
        )
        import_id_fields = ("cover", "version_no")


###################################################################################################
## CoverMarking junction (other markings on the same covers are NOT exported)
###################################################################################################


class MarkingCoverMarkingResource(PortableTimestampedResource):
    cover = fields.Field(
        column_name="cover_code",
        attribute="cover",
        widget=AllObjectsForeignKeyWidget(Cover, "code"),
    )
    marking = fields.Field(
        column_name="marking_code",
        attribute="marking",
        widget=AllObjectsForeignKeyWidget(Marking, "code"),
    )
    reviewer = fields.Field(
        column_name="reviewer",
        attribute="reviewer",
        widget=UsernameForeignKeyWidget(),
    )

    class Meta(PortableTimestampedResource.Meta):
        model = CoverMarking
        fields = (
            "id",
            "cover",
            "marking",
            "is_backstamp",
            "placement",
            "contributor_comment",
            "review_status",
            "reviewer",
            "review_notes",
            "reviewed_at",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = ("cover", "marking")

    def skip_row(self, instance, original, row, import_validation_errors=None):
        if (
            instance is None
            or getattr(instance, "cover_id", None) is None
            or getattr(instance, "marking_id", None) is None
        ):
            return True
        return super().skip_row(
            instance,
            original,
            row,
            import_validation_errors=import_validation_errors,
        )


###################################################################################################
## Polymorphic (DateSeen, Image, Citation)
###################################################################################################


class MarkingDateSeenResource(PolymorphicPortableResource):
    class Meta(PortableTimestampedResource.Meta):
        model = DateSeen
        fields = (
            "id",
            "subject_kind",
            "subject_code",
            "subject_type",
            "subject_id",
            "date",
            "granularity",
            "date_year",
            "date_month",
            "date_day",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = (
            "subject_type",
            "subject_id",
            "granularity",
            "date_year",
            "date_month",
            "date_day",
        )


class MarkingImageResource(PolymorphicPortableResource):
    uploaded_by = fields.Field(
        column_name="uploaded_by",
        attribute="uploaded_by",
        widget=UsernameForeignKeyWidget(),
    )
    cropped_from_key = fields.Field(
        column_name="cropped_from_key",
        readonly=True,
    )

    class Meta(PortableTimestampedResource.Meta):
        model = Image
        fields = (
            "subject_kind",
            "subject_code",
            "subject_type",
            "subject_id",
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
            "cropped_from_key",
            "uploaded_by",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = (
            "subject_type",
            "subject_id",
            "storage_filename",
        )

    def dehydrate_cropped_from_key(self, obj):
        source = getattr(obj, "cropped_from", None)
        if source is None:
            return ""
        code = self._poly_code_lookup.get((source.subject_type, source.subject_id), "")
        if not code:
            return ""
        return json.dumps(
            {
                "subject_kind": source.subject_type,
                "subject_code": code,
                "storage_filename": source.storage_filename,
            },
            sort_keys=True,
        )

    def before_import_row(self, row, **kwargs):
        row.pop("image_id", None)
        super().before_import_row(row, **kwargs)

    def before_save_instance(self, instance, row, **kwargs):
        if getattr(instance, "uploaded_by_id", None) is None:
            fallback = _fallback_audit_user()
            if fallback is None:
                raise ValueError(
                    "Cannot restore Image: uploaded_by user missing and "
                    "no fallback audit user exists."
                )
            instance.uploaded_by = fallback
        crop_key = _json_object(row.get("cropped_from_key"))
        if crop_key and self._poly_resolver is not None:
            kind = (crop_key.get("subject_kind") or "").strip()
            code = (crop_key.get("subject_code") or "").strip()
            storage = (crop_key.get("storage_filename") or "").strip()
            if kind and code and storage:
                parent_subject_id = self._poly_resolver(kind, code)
                if parent_subject_id is not None:
                    parent_image = Image.objects.filter(
                        subject_type=kind,
                        subject_id=parent_subject_id,
                        storage_filename=storage,
                    ).first()
                    if parent_image is not None:
                        instance.cropped_from = parent_image
        super().before_save_instance(instance, row, **kwargs)


class MarkingCitationResource(PolymorphicPortableResource):
    reference_work = fields.Field(
        column_name="reference_work_key",
        attribute="reference_work",
        widget=ReferenceWorkNaturalKeyWidget(),
    )

    def before_import(self, dataset, **kwargs):
        if dataset.headers and "catalog_number" not in dataset.headers:
            dataset.append_col([""] * len(dataset), header="catalog_number")
        super().before_import(dataset, **kwargs)

    def before_import_row(self, row, **kwargs):
        super().before_import_row(row, **kwargs)
        if row.get("catalog_number") is None:
            row["catalog_number"] = ""
        if row.get("citation_detail") is None:
            row["citation_detail"] = ""

    class Meta(PortableTimestampedResource.Meta):
        model = Citation
        fields = (
            "id",
            "reference_work",
            "subject_kind",
            "subject_code",
            "subject_type",
            "subject_id",
            "catalog_number",
            "citation_detail",
            "created_date",
            "modified_date",
            "created_by",
            "modified_by",
        )
        import_id_fields = (
            "subject_type",
            "subject_id",
            "reference_work",
            "catalog_number",
            "citation_detail",
        )


###################################################################################################
## Dataset spec
###################################################################################################


class MarkingDatasetSpec:
    """Mirror of AuthDatasetSpec for marking-rooted backups.

    `polymorphic` flags datasets that need the (kind, code) -> pk resolver
    bound at import time. `requires_audit_user_fallback` flags datasets
    whose resource needs the audit user to be guaranteed present before
    restore (PROTECT FKs that fall back to it).
    """

    def __init__(
        self,
        name,
        label,
        resource_class,
        polymorphic=False,
        required=False,
    ):
        self.name = name
        self.label = label
        self.resource_class = resource_class
        self.polymorphic = polymorphic
        self.required = required


MARKING_DATASET_SPECS = (
    MarkingDatasetSpec("colors", "colors", MarkingColorResource),
    MarkingDatasetSpec("shapes", "shapes", MarkingShapeResource),
    MarkingDatasetSpec("letterings", "letterings", MarkingLetteringResource),
    MarkingDatasetSpec(
        "reference_works",
        "reference works",
        MarkingReferenceWorkResource,
    ),
    MarkingDatasetSpec("regions", "regions", MarkingRegionResource),
    MarkingDatasetSpec(
        "post_offices",
        "post offices",
        MarkingPostOfficeResource,
    ),
    MarkingDatasetSpec(
        "post_office_regions",
        "post office regions",
        MarkingPostOfficeRegionResource,
    ),
    MarkingDatasetSpec("collections", "collections", MarkingCollectionResource),
    MarkingDatasetSpec("covers", "covers", MarkingCoverResource),
    MarkingDatasetSpec(
        "cover_recycle_bin",
        "cover recycle bin",
        MarkingCoverRecycleBinResource,
    ),
    MarkingDatasetSpec(
        "cover_valuations",
        "cover valuations",
        MarkingCoverValuationResource,
    ),
    MarkingDatasetSpec(
        "markings",
        "markings",
        MarkingMarkingResource,
        required=True,
    ),
    MarkingDatasetSpec(
        "marking_recycle_bin",
        "marking recycle bin",
        MarkingRecycleBinResource,
    ),
    MarkingDatasetSpec(
        "submissions",
        "submissions",
        MarkingSubmissionResource,
    ),
    MarkingDatasetSpec(
        "submission_recycle_bin",
        "submission recycle bin",
        MarkingSubmissionRecycleBinResource,
    ),
    MarkingDatasetSpec(
        "submission_transactions",
        "submission transactions",
        MarkingSubmissionTransactionResource,
    ),
    MarkingDatasetSpec(
        "marking_versions",
        "marking versions",
        MarkingVersionResource,
    ),
    MarkingDatasetSpec(
        "cover_versions",
        "cover versions",
        MarkingCoverVersionResource,
    ),
    MarkingDatasetSpec(
        "cover_markings",
        "cover-marking junctions",
        MarkingCoverMarkingResource,
    ),
    MarkingDatasetSpec(
        "dates_seen",
        "dates seen",
        MarkingDateSeenResource,
        polymorphic=True,
    ),
    MarkingDatasetSpec(
        "images",
        "images (metadata)",
        MarkingImageResource,
        polymorphic=True,
    ),
    MarkingDatasetSpec(
        "citations",
        "citations",
        MarkingCitationResource,
        polymorphic=True,
    ),
)


def marking_dataset_specs():
    return MARKING_DATASET_SPECS


###################################################################################################
## Polymorphic resolver helper
###################################################################################################


def build_polymorphic_resolver():
    """Build a (kind, code) -> pk lookup after Cover + Marking imports
    complete. MUST use all_objects -- a marking we just imported may have
    its recycle-bin sidecar landing in a later dataset, but the marking
    row itself is still present and addressable via all_objects."""

    covers = dict(Cover.all_objects.values_list("code", "pk"))
    markings = dict(Marking.all_objects.values_list("code", "pk"))

    def resolve(kind, code):
        kind = (kind or "").strip()
        code = (code or "").strip()
        if not kind or not code:
            return None
        if kind == SUBJECT_KIND_COVER:
            return covers.get(code)
        if kind == SUBJECT_KIND_MARKING:
            return markings.get(code)
        raise ValueError(f"Unknown polymorphic subject_kind: {kind!r}")

    return resolve


def build_polymorphic_code_lookup():
    """Build the export-side (kind, pk) -> code lookup."""

    lookup = {}
    for code, pk in Cover.all_objects.values_list("code", "pk"):
        lookup[(SUBJECT_KIND_COVER, pk)] = code
    for code, pk in Marking.all_objects.values_list("code", "pk"):
        lookup[(SUBJECT_KIND_MARKING, pk)] = code
    return lookup


###################################################################################################
