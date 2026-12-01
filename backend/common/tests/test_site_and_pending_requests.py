"""Site identity and the pending login-request list (Trello T84).

Eight people requested logins on woco.dev instead of hellowoco.app and nobody
noticed, because a login request is only an inactive User row and nothing
reports new rows. Two endpoints fix the two halves: GET /site/ tells the SPA
which site it is on (so the test site can point requesters at production), and
GET /login-requests/pending/ shows Administrators the rows waiting on them.
"""
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.core.exceptions import ImproperlyConfigured
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from common.account_access import LEGACY_EMAIL_GROUP
from common.api.auth import PENDING_LOGIN_REQUESTS_LIMIT
from woco.site_role import (
    absolute_frontend_url,
    allowed_hosts,
    derive_site_role,
    served_hostnames,
    validate_site_role,
)

User = get_user_model()

SITE_URL = "/api/v2/site/"
PENDING_URL = "/api/v2/login-requests/pending/"
REQUEST_URL = "/api/v2/login-requests/"


class SiteRoleDerivationTests(SimpleTestCase):
    """The load-bearing rule: which hostnames count as production."""

    def test_production_host_with_or_without_www_is_production(self):
        self.assertEqual(derive_site_role("hellowoco.app", "https://hellowoco.app"), "production")
        self.assertEqual(derive_site_role("www.hellowoco.app", "https://hellowoco.app"), "production")
        self.assertEqual(derive_site_role("hellowoco.app", "https://www.hellowoco.app/"), "production")

    def test_any_other_host_is_staging(self):
        self.assertEqual(derive_site_role("woco.dev", "https://hellowoco.app"), "staging")
        self.assertEqual(derive_site_role("localhost", "https://hellowoco.app"), "staging")
        self.assertEqual(derive_site_role("", "https://hellowoco.app"), "staging")

    def test_override_must_be_a_known_role(self):
        self.assertEqual(validate_site_role("staging"), "staging")
        with self.assertRaises(ImproperlyConfigured):
            validate_site_role("development")

    def test_frontend_url_always_has_a_scheme(self):
        # T109: prod's FRONTEND_BASE_URL is "hellowoco.app"; without a scheme
        # allauth resolved the confirm link against the signup API path.
        self.assertEqual(absolute_frontend_url("hellowoco.app"), "https://hellowoco.app")
        self.assertEqual(absolute_frontend_url(" hellowoco.app/ "), "https://hellowoco.app")
        self.assertEqual(absolute_frontend_url("https://woco.dev/"), "https://woco.dev")
        self.assertEqual(absolute_frontend_url("http://localhost:8080"), "http://localhost:8080")
        self.assertEqual(absolute_frontend_url("HTTPS://hellowoco.app"), "HTTPS://hellowoco.app")

    def test_extra_hostnames_are_added_after_the_primary(self):
        # T105: empty extras must leave today's single-name lists unchanged.
        self.assertEqual(served_hostnames("hellowoco.app", ""), ["hellowoco.app"])
        self.assertEqual(
            served_hostnames("hellowoco.app", " AmericanPostmarkCatalog.org , ,hellowoco.app"),
            ["hellowoco.app", "americanpostmarkcatalog.org"],
        )
        for bad in ("*", ".org", "https://americanpostmarkcatalog.org", "apmc.org:8443"):
            with self.subTest(bad=bad), self.assertRaises(ImproperlyConfigured):
                served_hostnames("hellowoco.app", bad)

    def test_account_email_links_are_absolute(self):
        for name, url in settings.HEADLESS_FRONTEND_URLS.items():
            with self.subTest(name=name):
                self.assertTrue(url.startswith(("https://", "http://")), url)


NEW_NAME = "americanpostmarkcatalog.org"


class SecondHostnameSignInTests(TestCase):
    """T105: a listed second name serves the site and sign-in passes CSRF on it.

    Only ALLOWED_HOSTS changes: Django accepts a same-origin Origin header for
    any allowed host, so CSRF_TRUSTED_ORIGINS is not what makes this work.
    """

    def setUp(self):
        self.user = User.objects.create_user("member", "member@example.com", "CorrectHorse1!")
        self.user.groups.add(Group.objects.get(name=LEGACY_EMAIL_GROUP))
        self.client = Client(enforce_csrf_checks=True, HTTP_HOST=NEW_NAME)

    def sign_in(self):
        self.client.get("/api/v2/me/", secure=True)
        return self.client.post(
            "/api/v2/auth/login/",
            {"username": self.user.email, "password": "CorrectHorse1!"},
            content_type="application/json",
            secure=True,
            HTTP_ORIGIN=f"https://{NEW_NAME}",
            HTTP_X_CSRFTOKEN=self.client.cookies["csrftoken"].value,
        )

    def test_listed_second_name_signs_in(self):
        with self.settings(ALLOWED_HOSTS=allowed_hosts(served_hostnames("hellowoco.app", NEW_NAME))):
            self.assertEqual(self.sign_in().status_code, 200)

    def test_unlisted_name_is_refused(self):
        with self.settings(ALLOWED_HOSTS=allowed_hosts(["hellowoco.app"])), \
                self.assertLogs("django.security.DisallowedHost", level="ERROR"):
            self.assertEqual(self.client.get("/api/v2/me/", secure=True).status_code, 400)


class SiteInfoTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    @override_settings(
        DJANGO_APP_HOSTNAME="woco.dev",
        WOCO_SITE_ROLE="staging",
        WOCO_PRODUCTION_URL="https://hellowoco.app",
    )
    def test_anonymous_visitor_learns_the_site_role_and_where_production_is(self):
        response = self.client.get(SITE_URL)

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["hostname"], "woco.dev")
        self.assertEqual(response.data["role"], "staging")
        self.assertEqual(response.data["production_url"], "https://hellowoco.app")
        self.assertEqual(response.data["site_code"], settings.WOCO_SITE_CONFIG.site_code)
        self.assertEqual(response.data["app_name"], settings.WOCO_SITE_CONFIG.app_name)

    @override_settings(DJANGO_APP_HOSTNAME="hellowoco.app", WOCO_SITE_ROLE="production")
    def test_production_answers_production(self):
        self.assertEqual(self.client.get(SITE_URL).data["role"], "production")


class PendingLoginRequestsTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser("admin", "admin@example.com", "pw")
        self.contributor = User.objects.create_user("contributor", password="pw")
        self.editor = User.objects.create_user("editor", password="pw")
        group = Group.objects.create(name="Editors")
        group.permissions.add(Permission.objects.get(codename="review_submission"))
        self.editor.groups.add(group)

        # The request: what LoginRequestView creates.
        self.pending = User(
            username="newcomer@example.com", email="newcomer@example.com",
            first_name="Nina", last_name="Newcomer", is_active=False,
        )
        self.pending.set_unusable_password()
        self.pending.save()
        # Not requests: a deactivated former member, an admin-created account that
        # has a password but was never activated, and the active accounts above.
        User.objects.create_user(
            "former", email="former@example.com", password="pw",
            is_active=False, last_login=timezone.now(),
        )
        User.objects.create_user(
            "drafted", email="drafted@example.com", password="pw", is_active=False,
        )

    def _get(self, user=None):
        if user is not None:
            self.client.force_authenticate(user)
        return self.client.get(PENDING_URL)

    def test_only_a_superuser_may_list_pending_requests(self):
        self.assertIn(self._get().status_code, (401, 403))
        self.assertEqual(self._get(self.contributor).status_code, 403)
        self.assertEqual(self._get(self.editor).status_code, 403)
        self.assertEqual(self._get(self.admin).status_code, 200)

    def test_lists_never_signed_in_inactive_users_with_an_admin_link(self):
        response = self._get(self.admin)

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual([row["email"] for row in response.data["results"]], ["newcomer@example.com"])
        row = response.data["results"][0]
        self.assertEqual(row["id"], self.pending.pk)
        self.assertEqual((row["first_name"], row["last_name"]), ("Nina", "Newcomer"))
        self.assertEqual(row["admin_url"], f"/admin/auth/user/{self.pending.pk}/change/")
        self.assertIsNotNone(row["requested_at"])

    def test_old_login_requests_are_retired(self):
        response = self.client.post(REQUEST_URL, {
            "email": "rob@example.com", "first_name": "Rob", "last_name": "Collector",
        }, format="json")
        self.assertEqual(response.status_code, 410)
        self.assertFalse(User.objects.filter(email="rob@example.com").exists())

    def test_a_flood_is_capped_but_counted(self):
        """The public form is unthrottled; the Administrator's page must stay small."""
        flood = []
        for i in range(PENDING_LOGIN_REQUESTS_LIMIT):
            user = User(username=f"spam{i}@example.com", email=f"spam{i}@example.com", is_active=False)
            user.set_unusable_password()
            flood.append(user)
        User.objects.bulk_create(flood)

        response = self._get(self.admin)

        self.assertEqual(response.data["count"], PENDING_LOGIN_REQUESTS_LIMIT + 1)
        self.assertEqual(len(response.data["results"]), PENDING_LOGIN_REQUESTS_LIMIT)
        # Newest first: the one that falls off the end is the oldest, self.pending.
        emails = {row["email"] for row in response.data["results"]}
        self.assertNotIn("newcomer@example.com", emails)
        self.assertIn("spam0@example.com", emails)
