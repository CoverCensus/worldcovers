"""Tests for Cover search and summary serialization (T153)."""

from __future__ import annotations

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from common.models import (
    Collection,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    DateSeen,
    Image,
    Marking,
    PostOffice,
    PostOfficeRegion,
    Region,
    Submission,
)


User = get_user_model()


class CoverSearchApiTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("admin", "admin@example.com", "pw")
        self.contrib = User.objects.create_user(
            username="collector",
            email="private@example.com",
            first_name="Jane",
            last_name="Doe",
            password="pw",
        )
        self.va = Region.objects.create(
            name="Virginia",
            abbrev="VA",
            region_tier="STATE",
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.md = Region.objects.create(
            name="Maryland",
            abbrev="MD",
            region_tier="STATE",
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.va_col = Collection.objects.create(
            name="Virginia",
            region=self.va,
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.va_po = PostOffice.objects.create(
            name="Richmond",
            created_by=self.admin,
            modified_by=self.admin,
        )
        PostOfficeRegion.objects.create(
            post_office=self.va_po,
            region=self.va,
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.md_po = PostOffice.objects.create(
            name="Baltimore",
            created_by=self.admin,
            modified_by=self.admin,
        )
        PostOfficeRegion.objects.create(
            post_office=self.md_po,
            region=self.md,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.va_marking = Marking.objects.create(
            type="TOWNMARK",
            inscription_txt="RICHMOND VA",
            is_manuscript=True,
            post_office=self.va_po,
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.md_marking = Marking.objects.create(
            type="TOWNMARK",
            inscription_txt="BALTIMORE MD",
            is_manuscript=True,
            post_office=self.md_po,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.va_cover = Cover.objects.create(
            code="APMC-VA-C0001",
            type="FL",
            description="Ship letter via Norfolk",
            display_submitter_name=False,
            created_by=self.contrib,
            modified_by=self.contrib,
        )
        CoverMarking.objects.create(
            cover=self.va_cover,
            marking=self.va_marking,
            is_backstamp=False,
            created_by=self.admin,
            modified_by=self.admin,
        )
        DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_COVER,
            subject_id=self.va_cover.pk,
            date_year=1842,
            date_month=5,
            date_day=10,
            created_by=self.admin,
            modified_by=self.admin,
        )
        Image.objects.create(
            subject_type=Image.SUBJECT_COVER,
            subject_id=self.va_cover.pk,
            original_filename="cover1.jpg",
            storage_filename="va/cover1.jpg",
            file_checksum="a" * 64,
            mime_type="image/jpeg",
            image_width=800,
            image_height=600,
            file_size_bytes=12345,
            image_view="FRONT",
            display_order=0,
            uploaded_by=self.contrib,
            created_by=self.contrib,
            modified_by=self.contrib,
        )

        self.md_cover = Cover.objects.create(
            code="APMC-MD-C0001",
            type="ENV",
            description="Baltimore stampless envelope",
            display_submitter_name=True,
            created_by=self.contrib,
            modified_by=self.contrib,
        )
        CoverMarking.objects.create(
            cover=self.md_cover,
            marking=self.md_marking,
            created_by=self.admin,
            modified_by=self.admin,
        )
        DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_COVER,
            subject_id=self.md_cover.pk,
            date_year=1851,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.unlinked_va_cover = Cover.objects.create(
            code="APMC-VA-C0002",
            type="FLS",
            description="Pending sibling marking cover",
            created_by=self.contrib,
            modified_by=self.contrib,
        )
        Submission.objects.create(
            contributor=self.contrib,
            collection=self.va_col,
            cover=self.unlinked_va_cover,
            status=Submission.STATUS_APPROVED,
            submitted_data={"submission_kind": "cover", "type": "FLS"},
            created_by=self.contrib,
            modified_by=self.admin,
        )

        self.binned_cover = Cover.objects.create(
            code="APMC-VA-C0099",
            type="FL",
            description="Removed Norfolk letter",
            created_by=self.admin,
            modified_by=self.admin,
        )
        CoverRecycleBin.objects.create(cover=self.binned_cover, removed_by=self.admin)

        self.client = APIClient()

    def _ids(self, url):
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, 200, resp.data)
        rows = resp.data["results"] if isinstance(resp.data, dict) else resp.data
        return {row["id"] for row in rows}, rows

    def test_search_and_filters_exclude_recycle_bin(self):
        # q matches description, inscription, town, year, and excludes recycle-binned Cover.
        ids, _ = self._ids("/api/v2/covers/?q=Norfolk")
        self.assertEqual(ids, {self.va_cover.pk})

        ids, _ = self._ids("/api/v2/covers/?q=RICHMOND")
        self.assertEqual(ids, {self.va_cover.pk})

        ids, _ = self._ids("/api/v2/covers/?q=1851")
        self.assertEqual(ids, {self.md_cover.pk})

        # State filter includes both linked VA Cover and unlinked approved VA Cover.
        ids, _ = self._ids("/api/v2/covers/?state=VA")
        self.assertEqual(ids, {self.va_cover.pk, self.unlinked_va_cover.pk})

        ids, _ = self._ids("/api/v2/covers/?town=Baltimore")
        self.assertEqual(ids, {self.md_cover.pk})

        ids, _ = self._ids("/api/v2/covers/?year=1842")
        self.assertEqual(ids, {self.va_cover.pk})

    def test_public_payload_includes_thumbnail_and_markings_summary_without_privacy_leaks(self):
        _, rows = self._ids(f"/api/v2/covers/?q={self.va_cover.pk}")
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertIsNone(row["code"])
        self.assertIsNone(row["submitter_name"])
        self.assertTrue(row["thumbnail_url"].endswith("/media/va/cover1.jpg"))
        self.assertEqual(len(row["associated_markings_summary"]), 1)
        summary = row["associated_markings_summary"][0]
        self.assertEqual(summary["id"], self.va_marking.pk)
        self.assertEqual(summary["town"], "Richmond")
        self.assertEqual(summary["state"], "VA")
        self.assertNotIn("private@example.com", str(row))
