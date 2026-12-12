"""Region scoping and audit for /api/v2/dates-seen/ (issue #128).

DateSeenViewSet was a bare ModelViewSet with a role-only permission class, so
any editor could add, alter or delete any marking's dates in any state, and
none of it was logged. These cover the scoping predicate on every write verb,
the audit rows each write now emits, and the two validation paths that used to
be a 500 or a silent relocation.

Setup follows test_entry_remove_permissions.py: a VA-assigned editor, an
unassigned MD region, and a superuser.
"""
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import IntegrityError
from django.test import TestCase
from rest_framework.test import APIClient

from common.models import (
    Collection,
    CollectionAssignment,
    Cover,
    CoverMarking,
    CoverVersion,
    DateSeen,
    Marking,
    MarkingVersion,
    PostOffice,
    PostOfficeRegion,
    Region,
    SubmissionTransaction,
)


User = get_user_model()


class DateSeenPermissionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            username="admin",
            email="admin@example.com",
            password="pw",
        )
        self.editor = User.objects.create_user(username="editor", password="pw")
        editors = Group.objects.create(name="Editors")
        editors.permissions.add(
            Permission.objects.get(codename="review_submission")
        )
        self.editor.groups.add(editors)

        self.virginia = self._region("Virginia", "VA")
        self.maryland = self._region("Maryland", "MD")
        virginia_collection = Collection.objects.create(
            name="Virginia Collection",
            region=self.virginia,
            created_by=self.admin,
            modified_by=self.admin,
        )
        Collection.objects.create(
            name="Maryland Collection",
            region=self.maryland,
            created_by=self.admin,
            modified_by=self.admin,
        )
        CollectionAssignment.objects.create(
            user=self.editor,
            collection=virginia_collection,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.virginia_marking = self._marking("Richmond", self.virginia)
        self.maryland_marking = self._marking("Baltimore", self.maryland)

    def _region(self, name, abbrev):
        return Region.objects.create(
            name=name,
            abbrev=abbrev,
            region_tier="STATE",
            created_by=self.admin,
            modified_by=self.admin,
        )

    def _marking(self, town, region):
        post_office = PostOffice.objects.create(
            name=town,
            created_by=self.admin,
            modified_by=self.admin,
        )
        PostOfficeRegion.objects.create(
            post_office=post_office,
            region=region,
            created_by=self.admin,
            modified_by=self.admin,
        )
        return Marking.objects.create(
            type="TOWNMARK",
            inscription_txt=town.upper(),
            is_manuscript=True,
            post_office=post_office,
            created_by=self.admin,
            modified_by=self.admin,
        )

    def _cover(self, *markings):
        cover = Cover.objects.create(
            type="FC",
            created_by=self.admin,
            modified_by=self.admin,
        )
        for marking in markings:
            CoverMarking.objects.create(
                cover=cover,
                marking=marking,
                created_by=self.admin,
                modified_by=self.admin,
            )
        return cover

    def _date(self, subject, subject_type=DateSeen.SUBJECT_MARKING, year=1850):
        return DateSeen.objects.create(
            subject_type=subject_type,
            subject_id=subject.pk,
            date_year=year,
            granularity=DateSeen.GRANULARITY_YEAR,
            created_by=self.admin,
            modified_by=self.admin,
        )

    def _post(self, subject, subject_type=DateSeen.SUBJECT_MARKING, year=1850):
        return self.client.post(
            "/api/v2/dates-seen/",
            {
                "subject_type": subject_type,
                "subject_id": subject.pk,
                "date_year": year,
                "granularity": DateSeen.GRANULARITY_YEAR,
            },
            format="json",
        )

    # --- scoping -----------------------------------------------------------

    def test_editor_cannot_create_date_on_marking_in_unassigned_state(self):
        self.client.force_authenticate(self.editor)
        response = self._post(self.maryland_marking)
        self.assertEqual(response.status_code, 403, response.data)
        self.assertEqual(DateSeen.objects.count(), 0)

    def test_editor_can_create_date_on_assigned_marking_and_it_is_audited(self):
        self.client.force_authenticate(self.editor)
        response = self._post(self.virginia_marking)
        self.assertEqual(response.status_code, 201, response.data)

        txn = SubmissionTransaction.objects.get(
            marking=self.virginia_marking,
            action=SubmissionTransaction.ACTION_DATE_SEEN_ADDED,
        )
        self.assertEqual(txn.actor, self.editor)
        self.assertEqual(txn.extra_payload["date_seen_id"], response.data["id"])
        version = MarkingVersion.objects.get(marking=self.virginia_marking)
        self.assertEqual(len(version.snapshot["dates_seen"]), 1)

    def test_editor_cannot_update_or_delete_date_on_unassigned_marking(self):
        row = self._date(self.maryland_marking)
        self.client.force_authenticate(self.editor)

        patched = self.client.patch(
            f"/api/v2/dates-seen/{row.pk}/", {"date_year": 1851}, format="json"
        )
        self.assertEqual(patched.status_code, 403, patched.data)

        deleted = self.client.delete(f"/api/v2/dates-seen/{row.pk}/")
        self.assertEqual(deleted.status_code, 403, deleted.data)

        row.refresh_from_db()
        self.assertEqual(row.date_year, 1850)

    # --- audit -------------------------------------------------------------

    def test_delete_writes_tombstone_and_version(self):
        row = self._date(self.virginia_marking)
        self.client.force_authenticate(self.editor)

        response = self.client.delete(f"/api/v2/dates-seen/{row.pk}/")
        self.assertIn(response.status_code, (200, 204))
        self.assertFalse(DateSeen.objects.filter(pk=row.pk).exists())

        txn = SubmissionTransaction.objects.get(
            marking=self.virginia_marking,
            action=SubmissionTransaction.ACTION_DATE_SEEN_REMOVED,
        )
        self.assertEqual(txn.extra_payload["deleted_date_seen_id"], row.pk)
        self.assertEqual(len(txn.before_payload["dates_seen"]), 1)

        version = MarkingVersion.objects.filter(
            marking=self.virginia_marking
        ).first()
        self.assertEqual(version.snapshot["dates_seen"], [])

    # ------------------------------------------------------------------
    # issues.md 107 -- editing dates from the marking page. The changelog
    # used to say "Record deleted by ..." for a removed date, which reads as
    # though the marking itself was deleted.

    def _changelog_labels(self, marking):
        response = self.client.get(f"/api/v2/markings/{marking.pk}/changelog/")
        self.assertEqual(response.status_code, 200, response.data)
        data = response.data
        events = data.get("events", data) if isinstance(data, dict) else data
        return [e["action_label"] for e in events]

    def test_date_events_are_labelled_as_dates_in_the_changelog(self):
        self.client.force_authenticate(self.editor)
        created = self._post(self.virginia_marking)
        self.assertEqual(created.status_code, 201, created.data)
        patched = self.client.patch(
            f"/api/v2/dates-seen/{created.data['id']}/",
            {"date_year": 1851, "date_month": None, "date_day": None},
            format="json",
        )
        self.assertEqual(patched.status_code, 200, patched.data)
        deleted = self.client.delete(f"/api/v2/dates-seen/{created.data['id']}/")
        self.assertIn(deleted.status_code, (200, 204))

        labels = self._changelog_labels(self.virginia_marking)
        self.assertEqual(labels[:3], ["Date removed", "Date changed", "Date added"])
        self.assertNotIn("Record deleted", labels)
        self.assertNotIn("Record created", labels)

    def test_month_only_via_parts_creates_a_row_with_no_sortable_date(self):
        self.client.force_authenticate(self.editor)
        response = self.client.post(
            "/api/v2/dates-seen/",
            {"subject_type": "MARKING", "subject_id": self.virginia_marking.pk,
             "date_year": None, "date_month": 6, "date_day": None},
            format="json",
        )
        self.assertEqual(response.status_code, 201, response.data)
        row = DateSeen.objects.get(pk=response.data["id"])
        self.assertIsNone(row.date)
        self.assertEqual(row.granularity, DateSeen.GRANULARITY_MONTH_ONLY)
        self.virginia_marking.refresh_from_db()
        self.assertIsNone(self.virginia_marking.earliest_seen)  # partial dates never set the range

    def test_patch_with_all_parts_changes_precision_and_refreshes_the_range(self):
        self.client.force_authenticate(self.editor)
        row = DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_MARKING, subject_id=self.virginia_marking.pk,
            date_year=1850, date_month=3, date_day=12,
            created_by=self.admin, modified_by=self.admin)
        response = self.client.patch(
            f"/api/v2/dates-seen/{row.pk}/",
            {"date_year": 1851, "date_month": None, "date_day": None},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        row.refresh_from_db()
        self.assertEqual(row.granularity, DateSeen.GRANULARITY_YEAR)
        self.assertEqual(str(row.date), "1851-01-01")
        self.virginia_marking.refresh_from_db()
        self.assertEqual(str(self.virginia_marking.earliest_seen), "1851-01-01")

    def test_patch_of_one_part_keeps_the_others_so_the_client_must_send_all_three(self):
        # Documents the serializer's behaviour the UI is built around.
        self.client.force_authenticate(self.editor)
        row = DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_MARKING, subject_id=self.virginia_marking.pk,
            date_year=1850, date_month=3, date_day=12,
            created_by=self.admin, modified_by=self.admin)
        response = self.client.patch(
            f"/api/v2/dates-seen/{row.pk}/", {"date_year": 1851}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        row.refresh_from_db()
        self.assertEqual((row.date_year, row.date_month, row.date_day), (1851, 3, 12))

    def test_contributor_cannot_post_a_marking_date(self):
        contributor = User.objects.create_user(username="contributor", password="pw")
        self.client.force_authenticate(contributor)
        response = self._post(self.virginia_marking)
        self.assertEqual(response.status_code, 403, response.data)

    def test_can_edit_dates_is_region_scoped_on_the_detail_only(self):
        def flag(user, marking):
            if user is None:
                self.client.force_authenticate(None)
            else:
                self.client.force_authenticate(user)
            response = self.client.get(f"/api/v2/markings/{marking.pk}/")
            self.assertEqual(response.status_code, 200, response.data)
            return response.data.get("can_edit_dates")

        self.assertIs(flag(self.editor, self.virginia_marking), True)
        self.assertIs(flag(self.editor, self.maryland_marking), False)
        self.assertIs(flag(None, self.virginia_marking), False)
        self.assertIs(flag(self.admin, self.maryland_marking), True)
        listing = self.client.get("/api/v2/markings/")
        self.assertNotIn("can_edit_dates", listing.data["results"][0])

    def test_cover_date_scoped_to_all_linked_marking_regions(self):
        """A cover's region is the union of its markings' -- the editor must own all."""
        self.client.force_authenticate(self.editor)

        mixed = self._cover(self.virginia_marking, self.maryland_marking)
        denied = self._post(mixed, subject_type=DateSeen.SUBJECT_COVER)
        self.assertEqual(denied.status_code, 403, denied.data)

        virginia_only = self._cover(self.virginia_marking)
        allowed = self._post(virginia_only, subject_type=DateSeen.SUBJECT_COVER)
        self.assertEqual(allowed.status_code, 201, allowed.data)

        self.assertTrue(
            SubmissionTransaction.objects.filter(
                cover=virginia_only,
                action=SubmissionTransaction.ACTION_DATE_SEEN_ADDED,
            ).exists()
        )
        self.assertTrue(CoverVersion.objects.filter(cover=virginia_only).exists())

    # --- validation --------------------------------------------------------

    def test_duplicate_date_returns_400_not_500(self):
        self.client.force_authenticate(self.editor)
        self.assertEqual(self._post(self.virginia_marking).status_code, 201)

        duplicate = self._post(self.virginia_marking)
        self.assertEqual(duplicate.status_code, 400, duplicate.data)
        self.assertEqual(DateSeen.objects.count(), 1)

        # date_key varies by which parts are present, so a full date is not a
        # duplicate of the year-only row it shares a year with.
        full = self.client.post(
            "/api/v2/dates-seen/",
            {
                "subject_type": DateSeen.SUBJECT_MARKING,
                "subject_id": self.virginia_marking.pk,
                "date_year": 1850,
                "date_month": 3,
                "date_day": 4,
                "granularity": DateSeen.GRANULARITY_DAY,
            },
            format="json",
        )
        self.assertEqual(full.status_code, 201, full.data)

    def test_unrelated_integrity_error_is_not_reported_as_a_duplicate(self):
        """The race backstop matches on the constraint name, not IntegrityError.

        perform_create's atomic block also writes a version row, and
        create_marking_version reads max(version_no) then inserts against a
        unique_together -- so concurrent edits to one marking raise
        IntegrityError from the *version*, not the date. A bare except there
        would tell the editor their date was a duplicate when it was not.
        """
        self.client.force_authenticate(self.editor)
        with mock.patch(
            "common.api.v2.views.covers.create_marking_version",
            side_effect=IntegrityError("Duplicate entry for key 'marking_id'"),
        ):
            with self.assertRaises(IntegrityError):
                self._post(self.virginia_marking)

    def test_subject_cannot_be_moved(self):
        row = self._date(self.virginia_marking)
        self.client.force_authenticate(self.editor)

        response = self.client.patch(
            f"/api/v2/dates-seen/{row.pk}/",
            {"subject_id": self.maryland_marking.pk},
            format="json",
        )
        self.assertEqual(response.status_code, 400, response.data)

        row.refresh_from_db()
        self.assertEqual(row.subject_id, self.virginia_marking.pk)
