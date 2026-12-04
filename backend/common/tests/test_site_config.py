"""Site-pack configuration loading and validation tests (Trello T125)."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.test import RequestFactory, SimpleTestCase, override_settings
from rest_framework.test import APIClient

from common.api.help import PUBLISHED_DOCS
from common.catalog_codes import default_reference_code
from common.models import Region
from woco.site_config import (
    VALID_REGION_TIERS,
    load_site_config,
    resolve_site_dir,
)
from woco.site_role import derive_site_role
from woco.views import render_spa_html


def _valid_payload() -> dict[str, object]:
    return {
        "site_code": "demo",
        "app_name": "DEMO",
        "app_long_name": "Demo Postal Markings Catalog",
        "org_name": "Demo Philatelic Society",
        "org_url": "https://example.org/",
        "contact_email": "info@example.org",
        "default_reference_code": "DEMO",
        "default_production_url": "https://demo.example.org",
        "donate_url": None,
        "rights_statement": "Demo rights statement.",
        "about_summary": "Demo about summary.",
        "home_subtitle": "Demo home subtitle.",
        "search_subtitle": "Demo search subtitle.",
        "primary_region_tiers": ["COUNTY"],
        "subregion_tiers": ["CITY"],
        "region_label": "County",
        "editor_label": "County Editor",
        "rate_unit": {
            "name": "pence",
            "singular": "penny",
            "symbol": "d",
            "position": "suffix",
            "space": False,
        },
        "enable_va_wv_split": False,
    }


class SitePackRepoTests(SimpleTestCase):
    """Both in-repo site packs load cleanly and preserve society separation."""

    def test_valid_region_tiers_match_region_model_choices(self):
        model_tiers = {code for code, _label in Region.REGION_TIER_CHOICES}
        self.assertEqual(VALID_REGION_TIERS, model_tiers)

    def test_default_site_dir_loads_apmc(self):
        site_dir = resolve_site_dir("", settings.REPO_ROOT)
        cfg = load_site_config(site_dir)

        self.assertEqual(site_dir, (Path(settings.REPO_ROOT) / "sites" / "apmc").resolve())
        self.assertEqual(cfg.site_code, "apmc")
        self.assertEqual(cfg.app_name, "APMC")
        self.assertEqual(cfg.default_reference_code, "APMC")
        self.assertEqual(cfg.default_production_url, "https://hellowoco.app")
        self.assertIsNotNone(cfg.donate_url)
        self.assertEqual(cfg.primary_region_tiers, ("STATE", "TERRITORY", "DISTRICT"))
        self.assertEqual(cfg.subregion_tiers, ("COUNTY", "CITY"))
        self.assertEqual(cfg.rate_unit.name, "cents")
        self.assertEqual(cfg.rate_unit.singular, "cent")
        self.assertEqual(cfg.rate_unit.symbol, "\u00a2")
        self.assertEqual(cfg.rate_unit.position, "suffix")
        self.assertFalse(cfg.rate_unit.space)
        self.assertTrue(cfg.enable_va_wv_split)
        self.assertTrue(cfg.assets_dir.is_dir())
        self.assertTrue(cfg.docs_dir.is_dir())
        for slug in PUBLISHED_DOCS:
            self.assertTrue((cfg.docs_dir / f"{slug}.md").is_file(), slug)

    def test_bpmc_site_pack_loads_with_worldcovers_branding_and_no_leakage(self):
        site_dir = resolve_site_dir("sites/bpmc", settings.REPO_ROOT)
        cfg = load_site_config(site_dir)

        self.assertEqual(cfg.site_code, "bpmc")
        self.assertEqual(cfg.app_name, "WorldCovers")
        self.assertEqual(cfg.app_long_name, "British Postal Markings Catalog")
        self.assertEqual(cfg.org_name, "WorldCovers")
        self.assertIsNone(cfg.org_url)
        self.assertEqual(cfg.default_reference_code, "BPMC")
        self.assertEqual(cfg.default_production_url, "")
        self.assertIsNone(cfg.donate_url)
        self.assertEqual(cfg.primary_region_tiers, ("COUNTY", "CITY", "ISLES", "OTHER"))
        self.assertEqual(cfg.subregion_tiers, ())
        self.assertEqual(cfg.region_label, "County")
        self.assertEqual(cfg.editor_label, "County Editor")
        self.assertEqual(cfg.rate_unit.name, "pence")
        self.assertEqual(cfg.rate_unit.singular, "penny")
        self.assertEqual(cfg.rate_unit.symbol, "d")
        self.assertEqual(cfg.rate_unit.position, "suffix")
        self.assertFalse(cfg.rate_unit.space)
        self.assertFalse(cfg.enable_va_wv_split)
        self.assertEqual(derive_site_role("uk.woco.dev", cfg.default_production_url), "staging")

        self.assertTrue(cfg.assets_dir.is_dir())
        self.assertTrue(cfg.docs_dir.is_dir())
        for slug in PUBLISHED_DOCS:
            self.assertTrue((cfg.docs_dir / f"{slug}.md").is_file(), slug)

        # Ensure no APMC/USPCS strings appear anywhere in BPMC text files, and
        # no unconfirmed RPSL site-sponsorship strings appear outside factual
        # BCCPH source-rights attribution in rights_statement and rights-and-attribution.md.
        always_forbidden = (
            "apmc",
            "uspcs",
            "ascc",
            "vphc",
            "hellowoco.app",
            "woco.dev",
            "paypal",
        )
        sponsorship_forbidden = ("rpsl", "royal philatelic")
        text_exts = {".json", ".md", ".svg", ".webmanifest"}
        for path in [site_dir / "site.json", *cfg.docs_dir.glob("*.md"), *cfg.assets_dir.iterdir()]:
            if not path.is_file() or path.suffix.lower() not in text_exts:
                continue
            text = path.read_text(encoding="utf-8").lower()
            for token in always_forbidden:
                self.assertNotIn(token, text, f"Found {token!r} in {path}")
            if path.name == "site.json":
                non_rights = {
                    k: v for k, v in json.loads(path.read_text(encoding="utf-8")).items()
                    if k != "rights_statement"
                }
                non_rights_text = json.dumps(non_rights).lower()
                for token in sponsorship_forbidden:
                    self.assertNotIn(token, non_rights_text, f"Found {token!r} in {path}")
            elif path.name != "rights-and-attribution.md":
                for token in sponsorship_forbidden:
                    self.assertNotIn(token, text, f"Found {token!r} in {path}")

        self.assertIn("provisional approval", cfg.rights_statement)
        self.assertIn("embedded tracings", cfg.rights_statement)

        rights_text = (cfg.docs_dir / "rights-and-attribution.md").read_text(encoding="utf-8")
        self.assertIn("BCCPH2", rights_text)
        self.assertIn("0 9502797 8 1", rights_text)
        self.assertIn("provisional approval", rights_text)
        self.assertIn("embedded tracings", rights_text)

    def test_django_settings_wired_from_active_site_pack(self):
        self.assertEqual(settings.WOCO_SITE_CONFIG.site_code, "apmc")
        self.assertEqual(settings.SITE_NAME, settings.WOCO_SITE_CONFIG.app_name)
        self.assertEqual(settings.SPECTACULAR_SETTINGS["TITLE"], f"{settings.SITE_NAME} API")


class SiteConfigValidationTests(SimpleTestCase):
    """Invalid or missing site packs fail closed with ImproperlyConfigured."""

    def _load_payload(self, payload: object):
        with TemporaryDirectory() as tmpdir:
            site_dir = Path(tmpdir)
            (site_dir / "site.json").write_text(json.dumps(payload), encoding="utf-8")
            return load_site_config(site_dir)

    def test_resolve_site_dir_accepts_absolute_and_rejects_missing(self):
        with TemporaryDirectory() as tmpdir:
            resolved = resolve_site_dir(tmpdir, settings.REPO_ROOT)
            self.assertEqual(resolved, Path(tmpdir).resolve())
        with self.assertRaises(ImproperlyConfigured):
            resolve_site_dir("sites/does-not-exist", settings.REPO_ROOT)

    def test_missing_or_corrupt_site_json_fails_closed(self):
        with TemporaryDirectory() as tmpdir:
            site_dir = Path(tmpdir)
            with self.assertRaises(ImproperlyConfigured):
                load_site_config(site_dir)
            (site_dir / "site.json").write_text("{not valid json", encoding="utf-8")
            with self.assertRaises(ImproperlyConfigured):
                load_site_config(site_dir)
        with self.assertRaises(ImproperlyConfigured):
            self._load_payload(["not", "an", "object"])

    def test_missing_or_extra_keys_fail_closed(self):
        missing = _valid_payload()
        del missing["app_name"]
        with self.assertRaises(ImproperlyConfigured):
            self._load_payload(missing)

        extra = _valid_payload()
        extra["unexpected_key"] = "value"
        with self.assertRaises(ImproperlyConfigured):
            self._load_payload(extra)

    def test_invalid_field_values_fail_closed(self):
        bad_cases = [
            ("site_code", "Bad Code"),
            ("app_name", "   "),
            ("org_url", "ftp://example.org/"),
            ("org_url", ""),
            ("contact_email", "not-an-email"),
            ("default_reference_code", "lowercase"),
            ("default_production_url", "hellowoco.app"),
            ("default_production_url", "https://example.org/subpath"),
            ("donate_url", "javascript:alert(1)"),
            ("primary_region_tiers", []),
            ("primary_region_tiers", ["PARISH"]),
            ("primary_region_tiers", ["COUNTY", "COUNTY"]),
            ("subregion_tiers", ["COUNTY"]),
            ("rate_unit", "pence"),
            ("rate_unit", {"name": "pence"}),
            (
                "rate_unit",
                {
                    "name": "pence",
                    "singular": "penny",
                    "symbol": "d",
                    "position": "middle",
                    "space": False,
                },
            ),
            (
                "rate_unit",
                {
                    "name": "pence",
                    "singular": "penny",
                    "symbol": "d",
                    "position": "suffix",
                    "space": "no",
                },
            ),
            (
                "rate_unit",
                {
                    "name": "pence",
                    "singular": "penny",
                    "symbol": "d",
                    "position": "suffix",
                    "space": False,
                    "extra": 1,
                },
            ),
            ("enable_va_wv_split", "false"),
        ]
        for key, bad_value in bad_cases:
            with self.subTest(key=key, bad_value=bad_value):
                payload = _valid_payload()
                payload[key] = bad_value
                with self.assertRaises(ImproperlyConfigured):
                    self._load_payload(payload)

    def test_valid_payload_loads_and_serializes_public_dict(self):
        cfg = self._load_payload(_valid_payload())
        public = cfg.to_public_dict()
        self.assertEqual(public["site_code"], "demo")
        self.assertEqual(public["app_name"], "DEMO")
        self.assertIsNone(public["donate_url"])
        self.assertEqual(public["primary_region_tiers"], ["COUNTY"])
        self.assertEqual(public["subregion_tiers"], ["CITY"])
        self.assertEqual(
            public["rate_unit"],
            {
                "name": "pence",
                "singular": "penny",
                "symbol": "d",
                "position": "suffix",
                "space": False,
            },
        )
        self.assertNotIn("default_production_url", public)
        self.assertNotIn("enable_va_wv_split", public)


class SitePackBackendWiringTests(SimpleTestCase):
    """Phase 1B endpoints, assets, catalog codes, and SPA HTML honor WOCO_SITE_CONFIG."""

    def setUp(self):
        self.client = APIClient()
        self.bpmc_cfg = load_site_config(resolve_site_dir("sites/bpmc", settings.REPO_ROOT))

    def test_site_info_endpoint_returns_apmc_by_default(self):
        response = self.client.get("/api/v2/site/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["site_code"], "apmc")
        self.assertEqual(response.data["app_name"], "APMC")
        self.assertEqual(response.data["org_seal_url"], "/site-assets/org-seal.png")
        self.assertEqual(response.data["hero_image_url"], "/site-assets/hero-cover.jpg")
        self.assertIsNotNone(response.data["donate_url"])

    def test_site_info_endpoint_returns_bpmc_staging_with_empty_production_url(self):
        with override_settings(
            WOCO_SITE_CONFIG=self.bpmc_cfg,
            DJANGO_APP_HOSTNAME="uk.woco.dev",
            WOCO_SITE_ROLE="staging",
            WOCO_PRODUCTION_URL="",
        ):
            response = self.client.get("/api/v2/site/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["hostname"], "uk.woco.dev")
        self.assertEqual(response.data["role"], "staging")
        self.assertEqual(response.data["production_url"], "")
        self.assertEqual(response.data["site_code"], "bpmc")
        self.assertEqual(response.data["app_name"], "WorldCovers")
        self.assertEqual(response.data["org_name"], "WorldCovers")
        self.assertIsNone(response.data["org_url"])
        self.assertIsNone(response.data["donate_url"])
        self.assertIsNone(response.data["org_seal_url"])
        self.assertEqual(response.data["hero_image_url"], "/site-assets/hero-cover.jpg")
        self.assertEqual(
            response.data["primary_region_tiers"],
            ["COUNTY", "CITY", "ISLES", "OTHER"],
        )
        self.assertEqual(response.data["subregion_tiers"], [])
        self.assertEqual(
            response.data["rate_unit"],
            {
                "name": "pence",
                "singular": "penny",
                "symbol": "d",
                "position": "suffix",
                "space": False,
            },
        )

    def test_default_reference_code_follows_active_site_pack(self):
        self.assertEqual(default_reference_code(), "APMC")
        with override_settings(WOCO_SITE_CONFIG=self.bpmc_cfg):
            self.assertEqual(default_reference_code(), "BPMC")

    def test_help_docs_endpoint_serves_active_site_pack_with_allowlist(self):
        apmc_resp = self.client.get("/api/v2/help-docs/")
        self.assertEqual(apmc_resp.status_code, 200)
        apmc_slugs = {item["slug"] for item in apmc_resp.data["results"]}
        self.assertEqual(apmc_slugs, set(PUBLISHED_DOCS))

        with override_settings(WOCO_SITE_CONFIG=self.bpmc_cfg):
            bpmc_resp = self.client.get("/api/v2/help-docs/")
        self.assertEqual(bpmc_resp.status_code, 200)
        bpmc_docs = bpmc_resp.data["results"]
        self.assertEqual({item["slug"] for item in bpmc_docs}, set(PUBLISHED_DOCS))
        for doc in bpmc_docs:
            lowered = (doc["title"] + "\n" + doc["markdown"]).lower()
            for token in ("apmc", "uspcs", "ascc", "vphc", "hellowoco.app", "woco.dev"):
                self.assertNotIn(token, lowered, f"Leaked {token!r} in BPMC doc {doc['slug']}")

    def test_favicons_and_site_assets_are_isolated_per_site_pack(self):
        apmc_seal = self.client.get("/site-assets/org-seal.png")
        self.assertEqual(apmc_seal.status_code, 200)
        self.assertEqual(apmc_seal["Content-Type"], "image/png")
        apmc_seal.close()

        apmc_ico = self.client.get("/favicon.ico")
        self.assertEqual(apmc_ico.status_code, 200)
        apmc_ico_bytes = b"".join(apmc_ico.streaming_content)
        apmc_ico.close()

        with override_settings(WOCO_SITE_CONFIG=self.bpmc_cfg):
            bpmc_svg = self.client.get("/favicon.svg")
            self.assertEqual(bpmc_svg.status_code, 200)
            bpmc_svg.close()

            bpmc_ico = self.client.get("/favicon.ico")
            self.assertEqual(bpmc_ico.status_code, 200)
            bpmc_ico_bytes = b"".join(bpmc_ico.streaming_content)
            bpmc_ico.close()
            self.assertNotEqual(bpmc_ico_bytes, apmc_ico_bytes)

            # BPMC has no sponsor seal and does not fall back to APMC assets or serve site.json.
            self.assertEqual(self.client.get("/site-assets/org-seal.svg").status_code, 404)
            self.assertEqual(self.client.get("/site-assets/org-seal.png").status_code, 404)
            self.assertEqual(self.client.get("/site-assets/site.json").status_code, 404)
            self.assertEqual(self.client.get("/site-assets/missing.png").status_code, 404)

    def test_render_spa_html_rewrites_title_and_meta_for_bpmc(self):
        index_html = (Path(settings.REPO_ROOT) / "frontend" / "index.html").read_text(encoding="utf-8")
        request = RequestFactory().get("/", HTTP_HOST="uk.woco.dev", secure=True)

        with override_settings(
            WOCO_SITE_CONFIG=self.bpmc_cfg,
            ALLOWED_HOSTS=["uk.woco.dev"],
            DJANGO_APP_HOSTNAME="uk.woco.dev",
            WOCO_SITE_ROLE="staging",
            WOCO_PRODUCTION_URL="",
        ):
            rendered = render_spa_html(index_html, request)

        self.assertIn("<title>WorldCovers - British Postal Markings Catalog</title>", rendered)
        self.assertIn('name="author" content="WorldCovers"', rendered)
        self.assertIn(
            'property="og:title" content="WorldCovers - British Postal Markings Catalog"',
            rendered,
        )
        self.assertIn(
            'property="og:image" content="https://uk.woco.dev/web-app-manifest-512x512.png"',
            rendered,
        )
        self.assertIn('window.__WOCO_SITE__=', rendered)
        self.assertIn('"site_code": "bpmc"', rendered)
        self.assertIn('"production_url": ""', rendered)
        for token in ("APMC", "USPCS", "American", "hellowoco.app"):
            self.assertNotIn(token, rendered)
        rendered_without_rights = rendered.replace(self.bpmc_cfg.rights_statement, "")
        for token in ("RPSL", "Royal Philatelic"):
            self.assertNotIn(token, rendered_without_rights)
