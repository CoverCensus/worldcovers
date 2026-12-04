"""Phase 2 tests for config-driven primary Region tiers and VA/WV split gating (Trello T126)."""
from datetime import date
from pathlib import Path

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from common.api.v2.permissions import (
    _user_is_responsible_for_cover,
    _user_is_responsible_for_marking,
    user_is_responsible_for_image,
    user_is_responsible_for_subject,
)
from common.catalog_codes import suggest_direct_catalog_code
from common.edit_baseline import marking_edit_baseline
from common.models import (
    Collection,
    CollectionAssignment,
    Cover,
    CoverMarking,
    DateSeen,
    Image,
    Marking,
    PostOffice,
    PostOfficeRegion,
    Region,
)
from common.submission_apply import SubmissionApplyError, _validate_county
from woco.site_config import load_site_config

REPO_ROOT = Path(__file__).resolve().parents[3]
BPMC_SITE_CONFIG = load_site_config(REPO_ROOT / "sites" / "bpmc")
User = get_user_model()


@override_settings(WOCO_SITE_CONFIG=BPMC_SITE_CONFIG)
class BpmcRegionTierTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("bpmc_admin", "admin@example.com", "pw")
        self.kent_editor = User.objects.create_user("kent_editor", "kent@example.com", "pw")
        self.sussex_editor = User.objects.create_user("sussex_editor", "sussex@example.com", "pw")
        self.england_editor = User.objects.create_user("england_editor", "eng@example.com", "pw")
        self.audit = {"created_by": self.admin, "modified_by": self.admin}

        self.england = Region.objects.create(
            name="England", abbrev="ENG", region_tier="COUNTRY", **self.audit,
        )
        self.kent = Region.objects.create(
            name="Kent", abbrev="KEN", region_tier="COUNTY", parent_region=self.england, **self.audit,
        )
        self.sussex = Region.objects.create(
            name="Sussex", abbrev="SSX", region_tier="COUNTY", parent_region=self.england, **self.audit,
        )
        self.birmingham = Region.objects.create(
            name="Birmingham", abbrev="BM", region_tier="CITY", parent_region=self.england, **self.audit,
        )

        for user, region in (
            (self.kent_editor, self.kent),
            (self.sussex_editor, self.sussex),
            (self.england_editor, self.england),
        ):
            collection = Collection.objects.create(name=region.name, region=region, **self.audit)
            CollectionAssignment.objects.create(user=user, collection=collection, **self.audit)

        self.canterbury = PostOffice.objects.create(name="Canterbury", **self.audit)
        PostOfficeRegion.objects.create(post_office=self.canterbury, region=self.kent, **self.audit)
        self.birmingham_office = PostOffice.objects.create(name="Birmingham", **self.audit)
        PostOfficeRegion.objects.create(
            post_office=self.birmingham_office, region=self.birmingham, **self.audit,
        )
        self.marking = Marking.objects.create(
            post_office=self.canterbury,
            type="TOWNMARK",
            inscription_txt="CANTERBURY",
            is_manuscript=False,
            **self.audit,
        )
        self.cover = Cover.objects.create(type="FC", **self.audit)
        CoverMarking.objects.create(cover=self.cover, marking=self.marking, **self.audit)
        self.image = Image.objects.create(
            subject_type=Image.SUBJECT_MARKING,
            subject_id=self.marking.pk,
            image_view="FULL",
            original_filename="canterbury.jpg",
            storage_filename="markings/canterbury.jpg",
            file_checksum="bpmc-test-checksum",
            mime_type="image/jpeg",
            image_width=100,
            image_height=100,
            file_size_bytes=1024,
            uploaded_by=self.admin,
            **self.audit,
        )
        self.date_seen = DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=self.marking.pk,
            date=date(1798, 5, 10),
            granularity="DAY",
            **self.audit,
        )
        self.client = APIClient()

    def test_county_is_primary_region_and_never_walks_up_to_country(self):
        self.assertEqual(self.canterbury.region, self.kent)
        self.assertEqual(self.birmingham_office.region, self.birmingham)
        self.assertEqual(Region.primary_for_state_term("Kent"), self.kent)
        self.assertEqual(Region.primary_for_state_term("KEN"), self.kent)
        self.assertEqual(Region.primary_for_state_term("BM"), self.birmingham)
        self.assertFalse(Region.has_subregion_county())

    def test_regions_and_town_options_surface_county_and_city_as_primary(self):
        response = self.client.get(
            "/api/v2/regions/",
            {"region_tier__in": "COUNTY,CITY,COUNTRY,OTHER", "page_size": 100},
        )
        self.assertEqual(response.status_code, 200, response.data)
        names = {row["name"] for row in response.data["results"]}
        self.assertEqual(names, {"Birmingham", "England", "Kent", "Sussex"})

        towns_res = self.client.get("/api/v2/post-offices/town-options/")
        self.assertEqual(towns_res.status_code, 200, towns_res.data)
        self.assertEqual(
            towns_res.data,
            [
                {"town": "Birmingham", "state": "Birmingham"},
                {"town": "Canterbury", "state": "Kent"},
            ],
        )

    def test_catalog_code_mints_bpmc_prefix_from_county_and_city_region(self):
        suggestion = suggest_direct_catalog_code({"subject_type": "MARKING", "state": "Kent"})
        self.assertEqual(suggestion.catalog_code, "BPMC-KEN-M0001")
        self.assertEqual(suggestion.reference_code, "BPMC")
        self.assertEqual(suggestion.region_abbrev, "KEN")

        city_suggestion = suggest_direct_catalog_code({"subject_type": "MARKING", "state": "Birmingham"})
        self.assertEqual(city_suggestion.catalog_code, "BPMC-BM-M0001")
        self.assertEqual(city_suggestion.region_abbrev, "BM")

    def test_collection_scoped_editor_permissions_for_county_collection(self):
        # Kent Editor owns Marking, Cover, Image, and DateSeen at Canterbury.
        self.assertTrue(_user_is_responsible_for_marking(self.kent_editor, self.marking))
        self.assertTrue(_user_is_responsible_for_cover(self.kent_editor, self.cover))
        self.assertTrue(user_is_responsible_for_image(self.kent_editor, self.image))
        self.assertTrue(
            user_is_responsible_for_subject(self.kent_editor, DateSeen.SUBJECT_MARKING, self.marking.pk)
        )

        # Sussex Editor has no authority over Kent.
        self.assertFalse(_user_is_responsible_for_marking(self.sussex_editor, self.marking))
        self.assertFalse(_user_is_responsible_for_cover(self.sussex_editor, self.cover))
        self.assertFalse(user_is_responsible_for_image(self.sussex_editor, self.image))
        self.assertFalse(
            user_is_responsible_for_subject(self.sussex_editor, DateSeen.SUBJECT_MARKING, self.marking.pk)
        )

        # England Editor must not inherit child COUNTY Collections when COUNTY is primary.
        self.assertFalse(_user_is_responsible_for_marking(self.england_editor, self.marking))
        self.assertFalse(_user_is_responsible_for_cover(self.england_editor, self.cover))

        # Verify live API DateSeen and Marking list endpoints respect COUNTY Collections.
        self.client.force_authenticate(self.kent_editor)
        assigned = self.client.get("/api/v2/markings/my-assigned/")
        self.assertEqual(assigned.status_code, 200, assigned.data)
        self.assertEqual([row["id"] for row in assigned.data["results"]], [self.marking.pk])

        self.client.force_authenticate(self.sussex_editor)
        forbidden_date = self.client.delete(f"/api/v2/dates-seen/{self.date_seen.pk}/")
        self.assertEqual(forbidden_date.status_code, 403, forbidden_date.data)

        self.client.force_authenticate(self.kent_editor)
        allowed_date = self.client.patch(
            f"/api/v2/dates-seen/{self.date_seen.pk}/",
            {"granularity": "DAY"},
            format="json",
        )
        self.assertEqual(allowed_date.status_code, 200, allowed_date.data)

    def test_edit_baseline_and_county_validation_skip_subregion_county(self):
        baseline = marking_edit_baseline(
            {
                "state": "Kent",
                "state_abbrev": "KEN",
                "town": "Canterbury",
                "regions": [{"id": self.kent.pk, "name": "Kent", "abbrev": "KEN", "region_tier": "COUNTY"}],
                "type": "TOWNMARK",
            }
        )
        self.assertEqual(baseline["state"], "Kent")
        self.assertEqual(baseline["county"], "")
        self.assertIsNone(baseline["county_id"])

        with self.assertRaises(SubmissionApplyError):
            _validate_county({"county_id": self.kent.pk, "county": "Kent"}, "Kent")

    def test_va_wv_split_is_disabled_on_bpmc(self):
        va = Region.objects.create(name="Virginia", abbrev="VA", region_tier="STATE", **self.audit)
        wv = Region.objects.create(name="West Virginia", abbrev="WV", region_tier="STATE", **self.audit)
        wv_office = PostOffice.objects.create(name="Wheeling", **self.audit)
        PostOfficeRegion.objects.create(post_office=wv_office, region=wv, **self.audit)
        wv_marking = Marking.objects.create(
            post_office=wv_office,
            type="TOWNMARK",
            inscription_txt="WHEELING",
            is_manuscript=False,
            **self.audit,
        )
        DateSeen.objects.create(
            subject_type=DateSeen.SUBJECT_MARKING,
            subject_id=wv_marking.pk,
            date=date(1850, 3, 1),
            granularity="DAY",
            **self.audit,
        )
        va_office = PostOffice.objects.create(name="Richmond", **self.audit)
        PostOfficeRegion.objects.create(post_office=va_office, region=va, **self.audit)
        va_marking = Marking.objects.create(
            post_office=va_office,
            type="TOWNMARK",
            inscription_txt="RICHMOND",
            is_manuscript=False,
            **self.audit,
        )

        list_res = self.client.get("/api/v2/markings/", {"state": "VA"})
        self.assertEqual(list_res.status_code, 200, list_res.data)
        ids = [row["id"] for row in list_res.data["results"]]
        self.assertEqual(ids, [va_marking.pk])

        detail_res = self.client.get(f"/api/v2/markings/{wv_marking.pk}/")
        self.assertEqual(detail_res.status_code, 200, detail_res.data)
        self.assertFalse(detail_res.data["cross_listed_pre_statehood"])
