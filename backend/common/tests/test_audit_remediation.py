"""Regression tests for the code-audit remediation (Phases 4, 5, and 6)."""
from __future__ import annotations

from io import StringIO
import json
import tempfile
from datetime import date
from decimal import Decimal
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import RequestFactory, TestCase, override_settings
from rest_framework.test import APIClient

from common.apps import REVERSION_EXCLUDED_MODELS
from common.audit import build_cover_snapshot
from common.catalog_codes import (
    final_code_for_submission,
    suggest_direct_catalog_code,
    suggest_for_submission,
)
from common.models import (
    CatalogSourceItem,
    Citation,
    Collection,
    CollectionAssignment,
    Color,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverValuation,
    DateSeen,
    Image,
    Lettering,
    Marking,
    MarkingRecycleBin,
    PostOffice,
    PostOfficeRegion,
    ReferenceWork,
    Region,
    Shape,
    Submission,
    SubmissionTransaction,
)
from common.submission_apply import SubmissionApplyError
from common.version_restore import (
    LIMIT_COVER_DESCRIPTION,
    apply_restore_plan,
    plan_cover_restore,
)
from woco.site_config import load_site_config
from woco.views import ServeSPAView

User = get_user_model()
REPO_ROOT = Path(__file__).resolve().parents[3]
BPMC_SITE_CONFIG = load_site_config(REPO_ROOT / "sites" / "bpmc")


class AuditRemediationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser("audit_admin", "admin@example.com", "pw")
        self.va_editor = User.objects.create_user("audit_va_ed", "va@example.com", "pw")
        self.md_editor = User.objects.create_user("audit_md_ed", "md@example.com", "pw")
        self.contributor = User.objects.create_user("audit_contrib", "contrib@example.com", "pw")
        self.audit = {"created_by": self.admin, "modified_by": self.admin}

        self.va = Region.objects.create(
            code="USA-VA1", name="Virginia", abbrev="VA", region_tier="STATE", **self.audit
        )
        self.md = Region.objects.create(
            code="USA-MD1", name="Maryland", abbrev="MD", region_tier="STATE", **self.audit
        )
        self.va_county = Region.objects.create(
            code="USA-VA-HEN",
            name="Henrico",
            abbrev="VA",
            region_tier="COUNTY",
            parent_region=self.va,
            **self.audit,
        )
        self.va_col = Collection.objects.create(name="Virginia", region=self.va, **self.audit)
        self.md_col = Collection.objects.create(name="Maryland", region=self.md, **self.audit)
        CollectionAssignment.objects.create(user=self.va_editor, collection=self.va_col, **self.audit)
        CollectionAssignment.objects.create(user=self.md_editor, collection=self.md_col, **self.audit)

        self.va_office = PostOffice.objects.create(name="Richmond", **self.audit)
        PostOfficeRegion.objects.create(post_office=self.va_office, region=self.va, **self.audit)
        self.md_office = PostOffice.objects.create(name="Baltimore", **self.audit)
        PostOfficeRegion.objects.create(post_office=self.md_office, region=self.md, **self.audit)

        self.black = Color.objects.create(name="Black", **self.audit)
        self.red = Color.objects.create(name="Red", **self.audit)
        self.circle = Shape.objects.create(name="Circle", code="C", **self.audit)
        self.roman = Lettering.objects.create(name="Roman", **self.audit)
        self.ref_work = ReferenceWork.objects.create(
            code="ASCC1",
            title="ASCC Vol 1",
            authorship="Author",
            publisher="Pub",
            publication_year=1999,
            **self.audit,
        )

        self.va_marking = Marking.objects.create(
            code="ASCC1-VA-M0001",
            type="TOWNMARK",
            inscription_txt="RICHMOND VA",
            is_manuscript=False,
            shape=self.circle,
            color=self.black,
            lettering=self.roman,
            post_office=self.va_office,
            **self.audit,
        )
        self.md_marking = Marking.objects.create(
            code="ASCC1-MD-M0001",
            type="TOWNMARK",
            inscription_txt="BALTIMORE MD",
            is_manuscript=False,
            shape=self.circle,
            color=self.black,
            post_office=self.md_office,
            **self.audit,
        )
        self.va_cover = Cover.objects.create(
            code="ASCC1-VA-C0001",
            type="FC",
            color=self.black,
            width=Decimal("120.00"),
            height=Decimal("80.00"),
            description="Original cover note",
            **self.audit,
        )
        self.va_cm = CoverMarking.objects.create(
            cover=self.va_cover,
            marking=self.va_marking,
            review_status=CoverMarking.REVIEW_APPROVED,
            reviewer=self.va_editor,
            **self.audit,
        )
        self.md_cover = Cover.objects.create(
            code="ASCC1-MD-C0001",
            type="FC",
            color=self.black,
            **self.audit,
        )
        self.md_cm = CoverMarking.objects.create(
            cover=self.md_cover,
            marking=self.md_marking,
            review_status=CoverMarking.REVIEW_APPROVED,
            reviewer=self.md_editor,
            **self.audit,
        )

    # -- Phase 4.1: edit catalog-code preservation --

    def test_edit_submissions_preserve_existing_catalog_code(self):
        marking_edit = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={
                "submission_kind": "marking",
                "edit_marking_id": self.va_marking.pk,
                "state": "VA",
                "town": "Richmond",
                "type": "TOWNMARK",
                "desc": "Updated note",
            },
            **self.audit,
        )
        sugg = suggest_for_submission(marking_edit, force=False)
        self.assertEqual(sugg.catalog_code, "ASCC1-VA-M0001")
        final = final_code_for_submission(marking_edit, requested_code=None)
        self.assertEqual(final.catalog_code, "ASCC1-VA-M0001")

        direct = suggest_direct_catalog_code(
            {"subject_type": "MARKING", "edit_marking_id": self.va_marking.pk, "state": "VA"}
        )
        self.assertEqual(direct.catalog_code, "ASCC1-VA-M0001")

        cover_edit = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={
                "submission_kind": "cover",
                "edit_cover_id": self.va_cover.pk,
                "parent_marking_id": self.va_marking.pk,
                "state": "VA",
                "description": "Updated cover",
            },
            **self.audit,
        )
        self.assertEqual(
            final_code_for_submission(cover_edit, requested_code=None).catalog_code,
            "ASCC1-VA-C0001",
        )

    # -- Phase 4.2: /submissions/ids/ scoping --

    def test_submission_ids_endpoint_respects_mode_and_collection_scope(self):
        va_pending = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={"state": "VA", "town": "Richmond"},
            **self.audit,
        )
        Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_DRAFT,
            submitted_data={"state": "VA", "town": "Richmond"},
            **self.audit,
        )
        Submission.objects.create(
            contributor=self.contributor,
            collection=self.md_col,
            status=Submission.STATUS_PENDING,
            submitted_data={"state": "MD", "town": "Baltimore"},
            **self.audit,
        )

        self.client.force_authenticate(self.va_editor)
        res = self.client.get("/api/v2/submissions/ids/", {"mode": "editor"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["ids"], [va_pending.pk])

        self.client.force_authenticate(self.contributor)
        res = self.client.get("/api/v2/submissions/ids/", {"mode": "editor"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["ids"], [])

    # -- Phase 4.3: blank unique codes & manuscript update_fields --

    def test_blank_code_normalizes_to_none_and_manuscript_update_fields_clears(self):
        m1 = Marking.objects.create(
            code="",
            type="TOWNMARK",
            inscription_txt="ONE",
            is_manuscript=False,
            shape=self.circle,
            lettering=self.roman,
            is_irreg=True,
            post_office=self.va_office,
            **self.audit,
        )
        m2 = Marking.objects.create(
            code="   ",
            type="TOWNMARK",
            inscription_txt="TWO",
            is_manuscript=False,
            post_office=self.va_office,
            **self.audit,
        )
        self.assertIsNone(m1.code)
        self.assertIsNone(m2.code)

        m1.is_manuscript = True
        m1.save(update_fields=["is_manuscript"])
        m1.refresh_from_db()
        self.assertIsNone(m1.shape_id)
        self.assertIsNone(m1.lettering_id)
        self.assertIsNone(m1.is_irreg)

    # -- Phase 4.4: purge_recycle_bin handles CatalogSourceItem --

    def test_purge_recycle_bin_relinks_catalog_source_item(self):
        item = CatalogSourceItem.objects.create(
            reference_work=self.ref_work,
            kind="MARKING",
            source_key="SRC-1",
            evidence={"row": {}},
            decision={"action": "create"},
            marking=self.va_marking,
            applied=True,
        )
        MarkingRecycleBin.objects.create(marking=self.va_marking, removed_by=self.admin)
        with tempfile.TemporaryDirectory() as tmp:
            call_command(
                "purge_recycle_bin",
                no_input=True,
                archive_dir=str(Path(tmp) / "bundle"),
                stdout=StringIO(),
            )
        item.refresh_from_db()
        self.assertIsNone(item.marking_id)
        self.assertFalse(Marking.all_objects.filter(pk=self.va_marking.pk).exists())

    # -- Phase 4.5: cover recycle-bin date-range cache --

    def test_cover_recycle_bin_updates_marking_date_range(self):
        DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=self.va_marking.pk,
            date_year=1850,
            granularity=DateSeen.GRANULARITY_YEAR,
            **self.audit,
        )
        DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_COVER,
            subject_id=self.va_cover.pk,
            date=date(1840, 5, 1),
            granularity=DateSeen.GRANULARITY_DAY,
            **self.audit,
        )
        self.va_marking.refresh_from_db()
        self.assertEqual(self.va_marking.earliest_seen, date(1840, 5, 1))

        bin_row = CoverRecycleBin.objects.create(cover=self.va_cover, removed_by=self.admin)
        self.va_marking.refresh_from_db()
        self.assertEqual(self.va_marking.earliest_seen, date(1850, 1, 1))

        bin_row.delete()
        self.va_marking.refresh_from_db()
        self.assertEqual(self.va_marking.earliest_seen, date(1840, 5, 1))

    # -- Phase 4.6: cover clear, strict FK, multi-citation, corrupt upload --

    def test_cover_edit_clears_color_dimensions_and_rejects_unknown_color(self):
        edit = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={
                "submission_kind": "cover",
                "edit_cover_id": self.va_cover.pk,
                "parent_marking_id": self.va_marking.pk,
                "state": "VA",
                "color": "",
                "width_mm": "",
                "height_mm": "",
                "no_cover_image": True,
            },
            **self.audit,
        )
        edit.apply_to_catalog()
        self.va_cover.refresh_from_db()
        self.assertIsNone(self.va_cover.color_id)
        self.assertIsNone(self.va_cover.width)
        self.assertIsNone(self.va_cover.height)

        bad_edit = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={
                "submission_kind": "cover",
                "edit_cover_id": self.va_cover.pk,
                "parent_marking_id": self.va_marking.pk,
                "state": "VA",
                "color": "NoSuchColor999",
            },
            **self.audit,
        )
        with self.assertRaises(SubmissionApplyError):
            bad_edit.apply_to_catalog()

    def test_multiple_citations_same_reference_work_survive_approval(self):
        sub = Submission.objects.create(
            contributor=self.contributor,
            collection=self.va_col,
            status=Submission.STATUS_PENDING,
            submitted_data={
                "submission_kind": "marking",
                "edit_marking_id": self.va_marking.pk,
                "state": "VA",
                "town": "Richmond",
                "type": "TOWNMARK",
                "is_manuscript": False,
                "inscription_txt": "RICHMOND VA",
                "no_marking_image": True,
                "reference_work_ids": [self.ref_work.pk, self.ref_work.pk],
                "reference_work_details": [
                    {"reference_work_id": self.ref_work.pk, "catalog_number": "VA-1", "page_number": "10"},
                    {"reference_work_id": self.ref_work.pk, "catalog_number": "VA-2", "page_number": "22"},
                ],
            },
            **self.audit,
        )
        sub.apply_to_catalog()
        cits = list(
            Citation.objects.filter(subject_type="MARKING", subject_id=self.va_marking.pk)
            .order_by("catalog_number")
            .values_list("catalog_number", "citation_detail")
        )
        self.assertEqual(cits, [("VA-1", "p. 10"), ("VA-2", "p. 22")])

    def test_submit_rejects_corrupt_upload_and_leaves_no_orphan_files(self):
        self.client.force_authenticate(self.contributor)
        with tempfile.TemporaryDirectory() as media_dir:
            with override_settings(MEDIA_ROOT=media_dir):
                bad = SimpleUploadedFile("bad.jpg", b"not-a-real-image", content_type="image/jpeg")
                res = self.client.post(
                    "/api/v2/submissions/",
                    {
                        "state": "VA",
                        "town": "Richmond",
                        "type": "TOWNMARK",
                        "inscription_txt": "TEST",
                        "images": [bad],
                    },
                    format="multipart",
                )
                self.assertEqual(res.status_code, 400)
                self.assertEqual(list(Path(media_dir).rglob("*")), [])

    # -- Phase 4.7: backup_user_markings with counties & REVERSION_EXCLUDED_MODELS --

    def test_backup_user_markings_handles_state_with_counties_and_uncoded_office(self):
        self.assertIn("submissionrecyclebin", REVERSION_EXCLUDED_MODELS)
        with tempfile.TemporaryDirectory() as out_dir:
            call_command("backup_user_markings", out_dir, "--state", "VA", verbosity=0)
            manifest = json.loads((Path(out_dir) / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["codes"], ["ASCC1-VA-M0001"])

    # -- Phase 5.1: cross-Collection IDORs, superuser delete, email redaction --

    def test_cross_collection_write_idors_are_blocked(self):
        self.client.force_authenticate(self.va_editor)

        # Cannot PATCH another Collection's Cover.
        res = self.client.patch(
            f"/api/v2/covers/{self.md_cover.pk}/", {"description": "hijack"}, format="json"
        )
        self.assertEqual(res.status_code, 403)

        # Cannot POST a Marking into another Collection's PostOffice.
        res = self.client.post(
            "/api/v2/markings/",
            {
                "type": "TOWNMARK",
                "inscription_txt": "HIJACK",
                "is_manuscript": True,
                "post_office": self.md_office.pk,
            },
            format="json",
        )
        self.assertEqual(res.status_code, 403)

        # Cannot move own Marking into another Collection's PostOffice.
        res = self.client.patch(
            f"/api/v2/markings/{self.va_marking.pk}/",
            {"post_office": self.md_office.pk},
            format="json",
        )
        self.assertEqual(res.status_code, 403)

        # Cannot POST Citation onto another Collection's Marking.
        res = self.client.post(
            "/api/v2/citations/",
            {
                "reference_work": self.ref_work.pk,
                "subject_type": "MARKING",
                "subject_id": self.md_marking.pk,
                "citation_detail": "p. 1",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 403)

        # Cannot POST CoverValuation onto another Collection's Cover.
        res = self.client.post(
            "/api/v2/cover-valuations/",
            {"cover": self.md_cover.pk, "amt": "10.00"},
            format="json",
        )
        self.assertEqual(res.status_code, 403)

        # Cannot POST CoverMarking targeting another Collection's Marking.
        res = self.client.post(
            "/api/v2/cover-markings/",
            {"cover": self.va_cover.pk, "marking": self.md_marking.pk},
            format="json",
        )
        self.assertEqual(res.status_code, 403)

        # Non-superuser Editor cannot DELETE lookup rows.
        for url in (
            f"/api/v2/colors/{self.red.pk}/",
            f"/api/v2/shapes/{self.circle.pk}/",
            f"/api/v2/letterings/{self.roman.pk}/",
            f"/api/v2/regions/{self.va_county.pk}/",
            f"/api/v2/post-offices/{self.va_office.pk}/",
            f"/api/v2/collections/{self.va_col.pk}/",
        ):
            res = self.client.delete(url)
            self.assertEqual(res.status_code, 403, url)

        # Superuser DELETE on a protected row returns 409 Conflict.
        self.client.force_authenticate(self.admin)
        res = self.client.delete(f"/api/v2/colors/{self.black.pk}/")
        self.assertEqual(res.status_code, 409)

    def test_collection_editors_omits_email_for_non_superusers(self):
        self.client.force_authenticate(self.va_editor)
        res = self.client.get(f"/api/v2/collections/{self.va_col.pk}/editors/")
        self.assertEqual(res.status_code, 200)
        self.assertNotIn("email", res.data[0])

        self.client.force_authenticate(self.admin)
        res = self.client.get(f"/api/v2/collections/{self.va_col.pk}/editors/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data[0]["email"], "va@example.com")

    # -- Phase 5.2 & 5.4: ServeSPAView, ForgotPassword, filters, pagination --

    def test_serve_spa_view_renders_index_html_and_blocks_prefix_bypass(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "dist"
            sibling = Path(tmp) / "dist-secret"
            root.mkdir()
            sibling.mkdir()
            (root / "index.html").write_text(
                "<html><head><title>App</title></head><body>ok</body></html>",
                encoding="utf-8",
            )
            (sibling / "secret.txt").write_text("TOP SECRET", encoding="utf-8")
            with override_settings(FRONTEND_DIST=root):
                view = ServeSPAView.as_view()
                factory = RequestFactory()
                resp = view(factory.get("/index.html"), frontend_path="index.html")
                self.assertEqual(resp.status_code, 200)
                self.assertIn(b"window.__WOCO_SITE__", resp.content)

                traversal = view(
                    factory.get("/../dist-secret/secret.txt"),
                    frontend_path="../dist-secret/secret.txt",
                )
                self.assertEqual(traversal.status_code, 200)
                self.assertNotIn(b"TOP SECRET", traversal.content)
                self.assertIn(b"window.__WOCO_SITE__", traversal.content)

    def test_forgot_password_unknown_email_returns_generic_200(self):
        res = self.client.post(
            "/api/v2/forgot-password/",
            {"email": "nobody-known@example.com"},
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn("If an account exists", res.data["detail"])

    def test_filters_and_deferred_pagination_guards(self):
        res = self.client.get("/api/v2/markings/", {"earliest_use_year_min": "0"})
        self.assertEqual(res.status_code, 400)

        self.client.force_authenticate(self.va_editor)
        res = self.client.get("/api/v2/submissions/", {"mode": "editor", "q": "\u00b2"})
        self.assertEqual(res.status_code, 200)

        # Exactly 2 markings exist; page_size=2 with include_count=false -> next is None.
        res = self.client.get(
            "/api/v2/markings/", {"page_size": 2, "include_count": "false", "page": "-5"}
        )
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.data["next"])
        self.assertIsNone(res.data["previous"])

    # -- Phase 6.1 & 6.2: resubmit, catalog code visibility, cover description, BPMC --

    def test_contributor_can_resubmit_cover_marking_and_txn_logs_cover(self):
        cm = CoverMarking.objects.create(
            cover=self.md_cover,
            marking=self.va_marking,
            review_status=CoverMarking.REVIEW_NEEDS_REVISION,
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        self.client.force_authenticate(self.contributor)
        res = self.client.post(f"/api/v2/cover-markings/{cm.pk}/resubmit/")
        self.assertEqual(res.status_code, 200, res.data)
        txn = SubmissionTransaction.objects.filter(
            action=SubmissionTransaction.ACTION_EDIT_SUBMISSION,
            cover=self.md_cover,
            marking=self.va_marking,
        ).first()
        self.assertIsNotNone(txn)

    def test_collection_assigned_editor_without_group_perm_sees_catalog_code(self):
        self.va_editor.groups.clear()
        self.client.force_authenticate(self.va_editor)
        res = self.client.get(f"/api/v2/markings/{self.va_marking.pk}/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["code"], "ASCC1-VA-M0001")

    def test_cover_snapshot_and_restore_preserve_description(self):
        snap = build_cover_snapshot(self.va_cover)
        self.assertEqual(snap["description"], "Original cover note")

        self.va_cover.description = "Changed cover note"
        self.va_cover.save(update_fields=["description"])

        plan = plan_cover_restore(self.va_cover, snap)
        self.assertNotIn(LIMIT_COVER_DESCRIPTION, plan.limitations)
        apply_restore_plan(plan, self.admin)
        self.va_cover.refresh_from_db()
        self.assertEqual(self.va_cover.description, "Original cover note")

        legacy_snap = {k: v for k, v in snap.items() if k != "description"}
        legacy_plan = plan_cover_restore(self.va_cover, legacy_snap)
        self.assertIn(LIMIT_COVER_DESCRIPTION, legacy_plan.limitations)

    @override_settings(WOCO_SITE_CONFIG=BPMC_SITE_CONFIG)
    def test_bpmc_country_link_does_not_displace_county_primary_region(self):
        uk = Region.objects.create(
            code="GBR", name="United Kingdom", abbrev="GBR", region_tier="COUNTRY", **self.audit
        )
        kent = Region.objects.create(
            code="GBR-KEN",
            name="Kent",
            abbrev="KEN",
            region_tier="COUNTY",
            parent_region=uk,
            **self.audit,
        )
        dover = PostOffice.objects.create(name="Dover", **self.audit)
        PostOfficeRegion.objects.create(post_office=dover, region=uk, **self.audit)
        PostOfficeRegion.objects.create(post_office=dover, region=kent, **self.audit)
        self.assertEqual(dover.region, kent)

    def test_editor_roster_keys_by_region_id_when_abbrevs_collide(self):
        dup = Region.objects.create(
            code="USA-VA2", name="Virginia East", abbrev="VA", region_tier="STATE", **self.audit
        )
        dup_col = Collection.objects.create(name="Virginia East", region=dup, **self.audit)
        CollectionAssignment.objects.create(user=self.md_editor, collection=dup_col, **self.audit)

        self.client.force_authenticate(self.va_editor)
        res = self.client.get("/api/v2/editor-roster/")
        self.assertEqual(res.status_code, 200)
        names = [row["name"] for row in res.data]
        self.assertIn("Virginia", names)
        self.assertIn("Virginia East", names)
