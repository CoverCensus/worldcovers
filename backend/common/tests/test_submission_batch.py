"""Tests for the reverse workflow backend (T153): SubmissionBatch, SubmissionLink,
atomic batch submit, any-order approval, unlinked-Cover responsibility, reject
warnings, whole-batch Editor approve, and purge-archive compatibility."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from common.models import (
    Citation,
    Collection,
    CollectionAssignment,
    Cover,
    CoverMarking,
    CoverRecycleBin,
    CoverVersion,
    DateSeen,
    Marking,
    MarkingRecycleBin,
    PostOffice,
    PostOfficeRegion,
    ReferenceWork,
    Region,
    Submission,
    SubmissionBatch,
    SubmissionLink,
    SubmissionTransaction,
)
from common.purge_archive import check_cascades, collect_scope


User = get_user_model()


class SubmissionBatchWorkflowTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("admin", "admin@example.com", "pw")
        self.contributor = User.objects.create_user(username="contrib", password="pw")
        self.other_contrib = User.objects.create_user(username="other", password="pw")

        editors_group, _ = Group.objects.get_or_create(name="Editors")
        editors_group.permissions.add(
            Permission.objects.get(codename="review_submission")
        )

        self.va_editor = User.objects.create_user(username="va_editor", password="pw")
        self.va_editor.groups.add(editors_group)
        self.md_editor = User.objects.create_user(username="md_editor", password="pw")
        self.md_editor.groups.add(editors_group)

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
        self.md_col = Collection.objects.create(
            name="Maryland",
            region=self.md,
            created_by=self.admin,
            modified_by=self.admin,
        )
        CollectionAssignment.objects.create(
            user=self.va_editor,
            collection=self.va_col,
            created_by=self.admin,
            modified_by=self.admin,
        )
        CollectionAssignment.objects.create(
            user=self.md_editor,
            collection=self.md_col,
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

        self.ref_work = ReferenceWork.objects.create(
            code="VPHC1",
            title="Virginia Postal History Catalog",
            authorship="VPHS",
            publisher="VPHS",
            publication_year=2020,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.existing_va_marking = Marking.objects.create(
            type="TOWNMARK",
            inscription_txt="RICHMOND VA",
            is_manuscript=True,
            post_office=self.va_po,
            created_by=self.admin,
            modified_by=self.admin,
        )
        Citation.objects.create(
            reference_work=self.ref_work,
            subject_type="MARKING",
            subject_id=self.existing_va_marking.pk,
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.existing_md_marking = Marking.objects.create(
            type="RATEMARK",
            inscription_txt="PAID 10",
            is_manuscript=True,
            post_office=self.md_po,
            created_by=self.admin,
            modified_by=self.admin,
        )
        self.existing_cover = Cover.objects.create(
            type="FL",
            description="Folded letter to Norfolk",
            created_by=self.admin,
            modified_by=self.admin,
        )
        CoverMarking.objects.create(
            cover=self.existing_cover,
            marking=self.existing_va_marking,
            created_by=self.admin,
            modified_by=self.admin,
        )

        self.client = APIClient()

    def _auth(self, user):
        self.client.force_authenticate(user)

    def _create_batch(self, user=None, notes=""):
        self._auth(user or self.contributor)
        resp = self.client.post("/api/v2/submission-batches/", {"notes": notes}, format="json")
        self.assertEqual(resp.status_code, 201, resp.data)
        return resp.data["id"]

    def _add_cover_draft(self, batch_id, **overrides):
        payload = {
            "batch_id": batch_id,
            "submission_kind": "cover",
            "save_as_draft": "true",
            "type": "FL",
            "cover_date_year": "1842",
            "cover_date_month": "5",
            "cover_date_day": "12",
            "no_cover_image": "true",
            "description": "Test folded letter",
        }
        payload.update(overrides)
        resp = self.client.post("/api/v2/submissions/", payload, format="json")
        self.assertEqual(resp.status_code, 201, resp.data)
        return resp.data["id"]

    def _add_marking_draft(self, batch_id, **overrides):
        payload = {
            "batch_id": batch_id,
            "submission_kind": "marking",
            "save_as_draft": "true",
            "state": "VA",
            "town": "Alexandria",
            "type": "TOWNMARK",
            "inscription_txt": "ALEXANDRIA VA",
            "is_manuscript": "true",
            "no_marking_image": "true",
        }
        payload.update(overrides)
        resp = self.client.post("/api/v2/submissions/", payload, format="json")
        self.assertEqual(resp.status_code, 201, resp.data)
        return resp.data["id"]

    def _set_links(self, batch_id, links):
        return self.client.patch(
            f"/api/v2/submission-batches/{batch_id}/",
            {"links": links},
            format="json",
        )

    # ------------------------------------------------------------------
    # Model constraints
    # ------------------------------------------------------------------
    def test_submission_collection_nullable_only_for_draft(self):
        draft = Submission.objects.create(
            contributor=self.contributor,
            collection=None,
            status=Submission.STATUS_DRAFT,
            submitted_data={"submission_kind": "cover"},
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        self.assertIsNone(draft.collection_id)

        pending = Submission(
            contributor=self.contributor,
            collection=None,
            status=Submission.STATUS_PENDING,
            submitted_data={"submission_kind": "cover"},
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        with self.assertRaises(ValidationError):
            pending.full_clean()
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                pending.save()

    def test_submission_link_constraints(self):
        batch = SubmissionBatch.objects.create(
            contributor=self.contributor,
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        csub = Submission.objects.create(
            contributor=self.contributor,
            batch=batch,
            collection=None,
            status=Submission.STATUS_DRAFT,
            submitted_data={"submission_kind": "cover"},
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        msub = Submission.objects.create(
            contributor=self.contributor,
            batch=batch,
            collection=self.va_col,
            status=Submission.STATUS_DRAFT,
            submitted_data={"submission_kind": "marking"},
            created_by=self.contributor,
            modified_by=self.contributor,
        )

        # Published-to-published link blocked by DB review gate.
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                SubmissionLink.objects.create(
                    batch=batch,
                    cover=self.existing_cover,
                    marking=self.existing_va_marking,
                    created_by=self.contributor,
                    modified_by=self.contributor,
                )

        # Both cover_submission and cover set blocked by XOR constraint.
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                SubmissionLink.objects.create(
                    batch=batch,
                    cover_submission=csub,
                    cover=self.existing_cover,
                    marking_submission=msub,
                    created_by=self.contributor,
                    modified_by=self.contributor,
                )

        # Duplicate pair blocked by UniqueConstraint.
        SubmissionLink.objects.create(
            batch=batch,
            cover_submission=csub,
            marking_submission=msub,
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                SubmissionLink.objects.create(
                    batch=batch,
                    cover_submission=csub,
                    marking_submission=msub,
                    created_by=self.contributor,
                    modified_by=self.contributor,
                )

    # ------------------------------------------------------------------
    # Draft CRUD, permissions, and filters
    # ------------------------------------------------------------------
    def test_batch_draft_crud_and_permissions(self):
        batch_id = self._create_batch(notes="Initial batch")
        csub_id = self._add_cover_draft(batch_id)
        msub_id = self._add_marking_draft(batch_id, state="")

        csub = Submission.objects.get(pk=csub_id)
        msub = Submission.objects.get(pk=msub_id)
        self.assertIsNone(csub.collection_id)
        self.assertTrue(csub.submitted_data.get("routing_deferred"))
        self.assertIsNone(msub.collection_id)

        # Cannot submit directly through POST /submissions/ when batch_id is given.
        resp = self.client.post(
            "/api/v2/submissions/",
            {
                "batch_id": batch_id,
                "submission_kind": "marking",
                "save_as_draft": "false",
                "state": "VA",
                "town": "Richmond",
                "type": "TOWNMARK",
                "inscription_txt": "RICHMOND",
                "is_manuscript": "true",
                "no_marking_image": "true",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 400)

        # Another contributor cannot access or modify the batch.
        self._auth(self.other_contrib)
        self.assertEqual(self.client.get(f"/api/v2/submission-batches/{batch_id}/").status_code, 404)
        self.assertEqual(
            self.client.patch(f"/api/v2/submission-batches/{batch_id}/", {"notes": "nope"}, format="json").status_code,
            404,
        )
        self.assertEqual(self.client.delete(f"/api/v2/submission-batches/{batch_id}/").status_code, 404)

        # Owner can filter drafts excluding batch drafts.
        self._auth(self.contributor)
        standalone = self.client.post(
            "/api/v2/submissions/",
            {"state": "VA", "save_as_draft": "true", "town": "Norfolk"},
            format="json",
        )
        self.assertEqual(standalone.status_code, 201)
        filtered = self.client.get("/api/v2/submissions/?status=draft&exclude_batch_drafts=true")
        self.assertEqual(filtered.status_code, 200)
        rows = filtered.data["results"] if isinstance(filtered.data, dict) else filtered.data
        ids = {r["id"] for r in rows}
        self.assertIn(standalone.data["id"], ids)
        self.assertNotIn(csub_id, ids)
        self.assertNotIn(msub_id, ids)

        # Review gate enforced on PATCH links.
        bad = self._set_links(
            batch_id,
            [{"cover_id": self.existing_cover.pk, "marking_id": self.existing_va_marking.pk}],
        )
        self.assertEqual(bad.status_code, 400)

        # Valid links sync.
        good = self._set_links(
            batch_id,
            [{"cover_submission_id": csub_id, "marking_submission_id": msub_id, "is_backstamp": True}],
        )
        self.assertEqual(good.status_code, 200, good.data)
        self.assertEqual(len(good.data["links"]), 1)
        self.assertTrue(good.data["links"][0]["is_backstamp"])

        # Delete draft batch logs tombstones and removes children + batch.
        deleted = self.client.delete(f"/api/v2/submission-batches/{batch_id}/")
        self.assertEqual(deleted.status_code, 204)
        self.assertFalse(SubmissionBatch.objects.filter(pk=batch_id).exists())
        self.assertFalse(Submission.objects.filter(pk__in=[csub_id, msub_id]).exists())
        self.assertEqual(
            SubmissionTransaction.objects.filter(
                action=SubmissionTransaction.ACTION_DRAFT_DELETED,
                extra_payload__deleted_batch_id=batch_id,
            ).count(),
            2,
        )

    # ------------------------------------------------------------------
    # Atomic submit validation and rollback
    # ------------------------------------------------------------------
    def test_atomic_submit_rolls_back_on_any_invalid_item(self):
        batch_id = self._create_batch()
        csub_id = self._add_cover_draft(batch_id)
        # Missing inscription_txt on marking draft -> invalid at final submit.
        msub_id = self._add_marking_draft(batch_id, inscription_txt="")
        self.assertEqual(
            self._set_links(
                batch_id,
                [{"cover_submission_id": csub_id, "marking_submission_id": msub_id}],
            ).status_code,
            200,
        )

        resp = self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json")
        self.assertEqual(resp.status_code, 400)
        self.assertIn(str(msub_id), resp.data["item_errors"])

        # Everything remains draft.
        self.assertEqual(SubmissionBatch.objects.get(pk=batch_id).status, SubmissionBatch.STATUS_DRAFT)
        self.assertEqual(Submission.objects.get(pk=csub_id).status, Submission.STATUS_DRAFT)
        self.assertEqual(Submission.objects.get(pk=msub_id).status, Submission.STATUS_DRAFT)

    # ------------------------------------------------------------------
    # Multi-region Cover routing (Decision 4 Option A)
    # ------------------------------------------------------------------
    def test_multi_region_cover_routing_prefers_townmark_and_allows_explicit_override(self):
        batch_id = self._create_batch()
        csub1 = self._add_cover_draft(batch_id)
        csub2 = self._add_cover_draft(batch_id, state="MD")
        # Link csub1 to MD ratemark first, VA townmark second -> should auto-route to VA!
        # Link csub2 to both VA townmark and MD ratemark with explicit state=MD -> should route to MD!
        self.assertEqual(
            self._set_links(
                batch_id,
                [
                    {"cover_submission_id": csub1, "marking_id": self.existing_md_marking.pk},
                    {"cover_submission_id": csub1, "marking_id": self.existing_va_marking.pk},
                    {"cover_submission_id": csub2, "marking_id": self.existing_va_marking.pk},
                    {"cover_submission_id": csub2, "marking_id": self.existing_md_marking.pk},
                ],
            ).status_code,
            200,
        )

        resp = self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json")
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(Submission.objects.get(pk=csub1).collection_id, self.va_col.pk)
        self.assertEqual(Submission.objects.get(pk=csub2).collection_id, self.md_col.pk)

        # Submitted batch cannot be patched or deleted.
        self.assertEqual(
            self.client.patch(f"/api/v2/submission-batches/{batch_id}/", {"notes": "edit"}, format="json").status_code,
            400,
        )
        self.assertEqual(self.client.delete(f"/api/v2/submission-batches/{batch_id}/").status_code, 400)

    # ------------------------------------------------------------------
    # Any-order approval: Cover first, then sibling Markings (Decision 1 Option B)
    # ------------------------------------------------------------------
    def test_cover_approved_before_markings_auto_links_and_preserves_editor_responsibility(self):
        batch_id = self._create_batch()
        csub_id = self._add_cover_draft(
            batch_id,
            cover_date_year="1842",
            cover_date_month="5",
            cover_date_day="12",
        )
        msub1_id = self._add_marking_draft(
            batch_id,
            town="Alexandria",
            inscription_txt="ALEXANDRIA VA",
            type="TOWNMARK",
            reference_work_ids=[self.ref_work.pk],
        )
        msub2_id = self._add_marking_draft(
            batch_id,
            town="Alexandria",
            inscription_txt="PAID 10",
            type="RATEMARK",
        )
        self.assertEqual(
            self._set_links(
                batch_id,
                [
                    {"cover_submission_id": csub_id, "marking_submission_id": msub1_id},
                    {
                        "cover_submission_id": csub_id,
                        "marking_submission_id": msub2_id,
                        "is_backstamp": True,
                        "placement": "reverse",
                    },
                ],
            ).status_code,
            200,
        )
        sub_resp = self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json")
        self.assertEqual(sub_resp.status_code, 200, sub_resp.data)

        # Approve Cover FIRST while both Markings are still pending.
        self._auth(self.va_editor)
        cov_approve = self.client.post(f"/api/v2/submissions/{csub_id}/approve/", {}, format="json")
        self.assertEqual(cov_approve.status_code, 200, cov_approve.data)
        cover_id = cov_approve.data["coverId"]
        cover = Cover.objects.get(pk=cover_id)
        # Catalog code used fallback from sibling Marking's ReferenceWork + collection Region.
        self.assertTrue(cover.code.startswith("VPHC1-VA-C"), cover.code)
        self.assertEqual(CoverMarking.objects.filter(cover=cover).count(), 0)
        self.assertEqual(Submission.objects.get(pk=csub_id).cover_id, cover_id)

        # Responsible VA Editor CAN manage the unlinked Cover; MD Editor gets 403.
        self.assertEqual(
            self.client.patch(
                f"/api/v2/covers/{cover_id}/",
                {"description": "Updated by VA editor"},
                format="json",
            ).status_code,
            200,
        )
        cov_detail = self.client.get(f"/api/v2/covers/{cover_id}/")
        self.assertEqual(cov_detail.status_code, 200)
        self.assertTrue(cov_detail.data["can_remove"])

        # Soft-remove and restore unlinked Cover works for VA Editor and appears in recycle bin.
        rem = self.client.post(f"/api/v2/covers/{cover_id}/remove/", {"reason": "check"}, format="json")
        self.assertEqual(rem.status_code, 200, rem.data)
        rb = self.client.get("/api/v2/covers/recycle-bin/")
        self.assertEqual(rb.status_code, 200)
        rb_rows = rb.data["results"] if isinstance(rb.data, dict) else rb.data
        self.assertIn(cover_id, {r["id"] for r in rb_rows})
        rest = self.client.post(f"/api/v2/covers/{cover_id}/restore/", {}, format="json")
        self.assertEqual(rest.status_code, 200, rest.data)

        # MD Editor is denied on unlinked VA Cover.
        self._auth(self.md_editor)
        self.assertEqual(
            self.client.patch(
                f"/api/v2/covers/{cover_id}/",
                {"description": "Should fail"},
                format="json",
            ).status_code,
            403,
        )

        # Now approve Marking 1 -> auto-creates CoverMarking, updates Marking dates, logs CoverVersion.
        self._auth(self.va_editor)
        m1_approve = self.client.post(f"/api/v2/submissions/{msub1_id}/approve/", {}, format="json")
        self.assertEqual(m1_approve.status_code, 200, m1_approve.data)
        marking1 = Marking.objects.get(pk=m1_approve.data["markingId"])
        cm1 = CoverMarking.objects.get(cover=cover, marking=marking1)
        self.assertEqual(cm1.review_status, CoverMarking.REVIEW_APPROVED)
        self.assertEqual(marking1.earliest_seen, date(1842, 5, 12))
        self.assertEqual(marking1.latest_seen, date(1842, 5, 12))
        self.assertGreaterEqual(CoverVersion.objects.filter(cover=cover).count(), 2)
        self.assertEqual(
            SubmissionLink.objects.get(cover_submission_id=csub_id, marking_submission_id=msub1_id).cover_marking_id,
            cm1.pk,
        )

        # Approve Marking 2 -> auto-creates second CoverMarking with backstamp & placement preserved.
        m2_approve = self.client.post(f"/api/v2/submissions/{msub2_id}/approve/", {}, format="json")
        self.assertEqual(m2_approve.status_code, 200, m2_approve.data)
        marking2 = Marking.objects.get(pk=m2_approve.data["markingId"])
        cm2 = CoverMarking.objects.get(cover=cover, marking=marking2)
        self.assertTrue(cm2.is_backstamp)
        self.assertEqual(cm2.placement, "reverse")

    # ------------------------------------------------------------------
    # Shared Marking across 2 Covers + Marking-first approval
    # ------------------------------------------------------------------
    def test_two_covers_sharing_one_new_marking(self):
        batch_id = self._create_batch()
        csub1 = self._add_cover_draft(batch_id, cover_date_year="1840", cover_date_month="", cover_date_day="")
        csub2 = self._add_cover_draft(batch_id, cover_date_year="1845", cover_date_month="", cover_date_day="")
        msub = self._add_marking_draft(batch_id, town="Lynchburg", inscription_txt="LYNCHBURG VA")
        self.assertEqual(
            self._set_links(
                batch_id,
                [
                    {"cover_submission_id": csub1, "marking_submission_id": msub},
                    {"cover_submission_id": csub2, "marking_submission_id": msub},
                ],
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json").status_code,
            200,
        )

        # Approve Cover 1 -> Marking -> Cover 2.
        self._auth(self.va_editor)
        r_c1 = self.client.post(f"/api/v2/submissions/{csub1}/approve/", {}, format="json")
        self.assertEqual(r_c1.status_code, 200, r_c1.data)
        r_m = self.client.post(f"/api/v2/submissions/{msub}/approve/", {}, format="json")
        self.assertEqual(r_m.status_code, 200, r_m.data)
        r_c2 = self.client.post(f"/api/v2/submissions/{csub2}/approve/", {}, format="json")
        self.assertEqual(r_c2.status_code, 200, r_c2.data)

        marking = Marking.objects.get(pk=r_m.data["markingId"])
        linked_cover_ids = set(
            CoverMarking.objects.filter(marking=marking).values_list("cover_id", flat=True)
        )
        self.assertEqual(linked_cover_ids, {r_c1.data["coverId"], r_c2.data["coverId"]})
        self.assertEqual(marking.earliest_seen, date(1840, 1, 1))
        self.assertEqual(marking.latest_seen, date(1845, 1, 1))

    # ------------------------------------------------------------------
    # Reject warning on last pending Marking for an already-approved Cover
    # ------------------------------------------------------------------
    def test_rejecting_last_marking_warns_about_unlinked_cover(self):
        batch_id = self._create_batch()
        csub = self._add_cover_draft(batch_id)
        msub = self._add_marking_draft(batch_id)
        self.assertEqual(
            self._set_links(batch_id, [{"cover_submission_id": csub, "marking_submission_id": msub}]).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json").status_code,
            200,
        )

        self._auth(self.va_editor)
        r_c = self.client.post(f"/api/v2/submissions/{csub}/approve/", {}, format="json")
        self.assertEqual(r_c.status_code, 200)
        cover_id = r_c.data["coverId"]

        r_rej = self.client.post(
            f"/api/v2/submissions/{msub}/reject/",
            {"review_notes": "Duplicate marking"},
            format="json",
        )
        self.assertEqual(r_rej.status_code, 200, r_rej.data)
        self.assertEqual(r_rej.data.get("unlinkedCoverIds"), [cover_id])
        self.assertIn("no linked Markings", r_rej.data.get("warning", ""))

    # ------------------------------------------------------------------
    # Decision 2 Option A: Contributor Cover edit proposing existing Marking link
    # ------------------------------------------------------------------
    def test_contributor_cover_edit_can_propose_existing_marking_link_for_review(self):
        # Direct unreviewed link stays 403 for Contributors.
        self._auth(self.contributor)
        direct = self.client.post(
            "/api/v2/cover-markings/",
            {"cover": self.existing_cover.pk, "marking": self.existing_md_marking.pk},
            format="json",
        )
        self.assertEqual(direct.status_code, 403)

        batch_id = self._create_batch()
        csub = self._add_cover_draft(
            batch_id,
            edit_cover_id=self.existing_cover.pk,
            type="FL",
            cover_date_unknown="true",
            no_cover_image="true",
            description="Folded letter to Norfolk (with MD ratemark)",
        )
        self.assertEqual(
            self._set_links(
                batch_id,
                [{"cover_submission_id": csub, "marking_id": self.existing_md_marking.pk}],
            ).status_code,
            200,
        )
        sub_resp = self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json")
        self.assertEqual(sub_resp.status_code, 200, sub_resp.data)

        # Not linked until Editor approves!
        self.assertFalse(
            CoverMarking.objects.filter(
                cover=self.existing_cover, marking=self.existing_md_marking
            ).exists()
        )

        # Approval routes to VA (existing Cover's Townmark collection) and materializes link.
        self._auth(self.va_editor)
        app = self.client.post(f"/api/v2/submissions/{csub}/approve/", {}, format="json")
        self.assertEqual(app.status_code, 200, app.data)
        self.assertTrue(
            CoverMarking.objects.filter(
                cover=self.existing_cover, marking=self.existing_md_marking
            ).exists()
        )

    # ------------------------------------------------------------------
    # Decision 3: Whole-batch Editor Submit & Approve + Collection scoping
    # ------------------------------------------------------------------
    def test_editor_bulk_approve_orders_markings_first_and_scopes_by_collection(self):
        batch_id = self._create_batch(user=self.va_editor)
        csub = self._add_cover_draft(batch_id)
        va_msub = self._add_marking_draft(
            batch_id,
            state="VA",
            town="Charlottesville",
            inscription_txt="CHARLOTTESVILLE VA",
            reference_work_ids=[self.ref_work.pk],
        )
        md_msub = self._add_marking_draft(
            batch_id,
            state="MD",
            town="Annapolis",
            inscription_txt="ANNAPOLIS MD",
            type="RATEMARK",
        )
        self.assertEqual(
            self._set_links(
                batch_id,
                [
                    {"cover_submission_id": csub, "marking_submission_id": va_msub},
                    {"cover_submission_id": csub, "marking_submission_id": md_msub},
                ],
            ).status_code,
            200,
        )
        sub_resp = self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json")
        self.assertEqual(sub_resp.status_code, 200, sub_resp.data)

        # Pass Cover BEFORE VA Marking, plus out-of-scope MD Marking.
        bulk = self.client.post(
            "/api/v2/submissions/bulk-approve/",
            {"ids": [csub, va_msub, md_msub]},
            format="json",
        )
        self.assertEqual(bulk.status_code, 200, bulk.data)
        self.assertEqual(bulk.data["approved"], [va_msub, csub])
        self.assertEqual(len(bulk.data["failed"]), 1)
        self.assertEqual(bulk.data["failed"][0]["id"], md_msub)

        # MD Marking remains pending; VA Marking + Cover are approved and linked.
        self.assertEqual(Submission.objects.get(pk=md_msub).status, Submission.STATUS_PENDING)
        cover_sub = Submission.objects.get(pk=csub)
        va_marking_sub = Submission.objects.get(pk=va_msub)
        self.assertTrue(
            CoverMarking.objects.filter(
                cover_id=cover_sub.cover_id, marking_id=va_marking_sub.marking_id
            ).exists()
        )
        self.assertTrue(cover_sub.cover.code.startswith("VPHC1-VA-C"), cover_sub.cover.code)

        # MD Editor sees safe cross-batch summary on GET /submission-batches/{id}/ and batch_links on detail.
        self._auth(self.md_editor)
        batch_detail = self.client.get(f"/api/v2/submission-batches/{batch_id}/")
        self.assertEqual(batch_detail.status_code, 200, batch_detail.data)
        sub_detail = self.client.get(f"/api/v2/submissions/{md_msub}/")
        self.assertEqual(sub_detail.status_code, 200, sub_detail.data)
        self.assertEqual(len(sub_detail.data["batch_links"]), 1)
        self.assertEqual(sub_detail.data["batch_links"][0]["cover_summary"]["status"], "approved")
        self.assertFalse(sub_detail.data["batch_links"][0]["cover_summary"]["can_review"])

    # ------------------------------------------------------------------
    # Purge archive cascade check compatibility
    # ------------------------------------------------------------------
    def test_purge_archive_collect_scope_handles_submission_cover_and_links(self):
        batch_id = self._create_batch()
        csub = self._add_cover_draft(batch_id)
        msub = self._add_marking_draft(batch_id)
        self.assertEqual(
            self._set_links(batch_id, [{"cover_submission_id": csub, "marking_submission_id": msub}]).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json").status_code,
            200,
        )
        self._auth(self.va_editor)
        r_m = self.client.post(f"/api/v2/submissions/{msub}/approve/", {}, format="json")
        r_c = self.client.post(f"/api/v2/submissions/{csub}/approve/", {}, format="json")
        marking = Marking.objects.get(pk=r_m.data["markingId"])
        cover = Cover.objects.get(pk=r_c.data["coverId"])

        CoverRecycleBin.objects.create(cover=cover, removed_by=self.admin)
        MarkingRecycleBin.objects.create(marking=marking, removed_by=self.admin)

        # Must not raise CommandError for either Cover-only, Marking-only, or combined purge.
        check_cascades(collect_scope([], [cover.pk]))
        check_cascades(collect_scope([marking.pk], []))
        check_cascades(collect_scope([marking.pk], [cover.pk]))

    def test_marking_first_approval_and_list_location_fallback(self):
        batch_id = self._create_batch()
        csub = self._add_cover_draft(
            batch_id,
            cover_date_year="1844",
            cover_date_month="",
            cover_date_day="",
        )
        msub = self._add_marking_draft(
            batch_id,
            town="Fredericksburg",
            inscription_txt="FREDERICKSBURG VA",
            reference_work_ids=[self.ref_work.pk],
        )
        self.assertEqual(
            self._set_links(
                batch_id,
                [{"cover_submission_id": csub, "marking_submission_id": msub}],
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/v2/submission-batches/{batch_id}/submit/", {}, format="json").status_code,
            200,
        )

        # Editor queue list resolves town/state and batch metadata for the Cover submission.
        self._auth(self.va_editor)
        queue = self.client.get("/api/v2/submissions/?mode=editor&status=pending")
        self.assertEqual(queue.status_code, 200)
        rows = queue.data["results"] if isinstance(queue.data, dict) else queue.data
        cover_row = next(r for r in rows if r["id"] == csub)
        self.assertEqual(cover_row["batch_id"], batch_id)
        self.assertEqual(cover_row["batch_item_count"], 2)
        self.assertEqual(cover_row["town_display"], "Fredericksburg")
        self.assertIn("Fredericksburg", cover_row["display_name"])

        # Approve Marking first, then Cover.
        r_m = self.client.post(f"/api/v2/submissions/{msub}/approve/", {}, format="json")
        self.assertEqual(r_m.status_code, 200, r_m.data)
        r_c = self.client.post(f"/api/v2/submissions/{csub}/approve/", {}, format="json")
        self.assertEqual(r_c.status_code, 200, r_c.data)
        self.assertEqual(len(r_c.data.get("materializedCoverMarkingIds") or []), 1)

        marking = Marking.objects.get(pk=r_m.data["markingId"])
        cover = Cover.objects.get(pk=r_c.data["coverId"])
        self.assertTrue(cover.code.startswith("VPHC1-VA-C"), cover.code)
        self.assertEqual(marking.earliest_seen, date(1844, 1, 1))
        self.assertTrue(CoverMarking.objects.filter(cover=cover, marking=marking).exists())

    def test_county_tier_site_pack_routes_batch_cover_and_marking(self):
        bpmc_cfg = replace(
            settings.WOCO_SITE_CONFIG,
            default_reference_code="BPMC",
            primary_region_tiers=("COUNTY",),
            subregion_tiers=(),
            enable_va_wv_split=False,
        )
        with override_settings(WOCO_SITE_CONFIG=bpmc_cfg):
            kent = Region.objects.create(
                name="Kent",
                abbrev="KEN",
                region_tier="COUNTY",
                created_by=self.admin,
                modified_by=self.admin,
            )
            kent_col = Collection.objects.create(
                name="Kent",
                region=kent,
                created_by=self.admin,
                modified_by=self.admin,
            )
            batch_id = self._create_batch()
            csub = self._add_cover_draft(batch_id)
            msub = self._add_marking_draft(
                batch_id,
                state="Kent",
                town="Canterbury",
                inscription_txt="CANTERBURY",
            )
            self.assertEqual(
                self._set_links(
                    batch_id,
                    [{"cover_submission_id": csub, "marking_submission_id": msub}],
                ).status_code,
                200,
            )
            resp = self.client.post(
                f"/api/v2/submission-batches/{batch_id}/submit/",
                {},
                format="json",
            )
            self.assertEqual(resp.status_code, 200, resp.data)
            self.assertEqual(Submission.objects.get(pk=msub).collection_id, kent_col.pk)
            self.assertEqual(Submission.objects.get(pk=csub).collection_id, kent_col.pk)

    def test_migration_0030_preflight_guard_blocks_orphaned_collection_ids(self):
        import importlib
        from django.apps import apps
        from django.db import connection, migrations

        mig = importlib.import_module("common.migrations.0030_submission_batch_and_links")
        check = mig.check_no_orphaned_submission_collections

        # Preflight must be the first operation before any DDL runs.
        self.assertIsInstance(mig.Migration.operations[0], migrations.RunPython)
        self.assertIs(mig.Migration.operations[0].code, check)

        # Clean DB passes.
        with connection.schema_editor() as editor:
            check(apps, editor)

        # Insert an orphaned collection_id bypassing FK constraints and confirm preflight raises.
        sub = Submission.objects.create(
            collection=self.va_col,
            contributor=self.contributor,
            status="draft",
            submitted_data={"submission_kind": "marking"},
            created_by=self.contributor,
            modified_by=self.contributor,
        )
        with connection.constraint_checks_disabled():
            with connection.cursor() as cursor:
                cursor.execute(
                    f"UPDATE {connection.ops.quote_name(Submission._meta.db_table)} "
                    "SET collection_id = %s WHERE id = %s",
                    [999999, sub.pk],
                )
            with connection.schema_editor() as editor:
                with self.assertRaises(RuntimeError) as ctx:
                    check(apps, editor)
            self.assertIn("collection_id=999999 (1 rows)", str(ctx.exception))
            # Restore valid FK before TestCase teardown checks constraints.
            with connection.cursor() as cursor:
                cursor.execute(
                    f"UPDATE {connection.ops.quote_name(Submission._meta.db_table)} "
                    "SET collection_id = %s WHERE id = %s",
                    [self.va_col.pk, sub.pk],
                )
