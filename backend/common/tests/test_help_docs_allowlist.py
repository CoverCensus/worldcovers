"""The public Help endpoint must publish only allowlisted docs.

Regression cover for the 2026-09-15 disclosure: HelpDocsView used to rglob every
markdown file under docs/ and exclude only docs/devel/, so two internal
engineering writeups (the #59 load-test report and the v1 cover-image-routing
defect analysis) were world-readable on production. The endpoint is AllowAny,
so "what it returns" is "what anyone on the internet can read".
"""
from pathlib import Path

from django.conf import settings
from django.test import TestCase
from rest_framework.test import APIClient

from common.api.help import PUBLISHED_DOCS

URL = "/api/v2/help-docs/"


class HelpDocsAllowlistTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.docs_dir = settings.WOCO_SITE_CONFIG.docs_dir
        self._scratch = []

    def tearDown(self):
        for path in self._scratch:
            path.unlink(missing_ok=True)

    def _write_scratch(self, relative_name, body="# Scratch\n\nnot for publication\n"):
        path = self.docs_dir / relative_name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body, encoding="utf-8")
        self._scratch.append(path)
        return path

    def _slugs(self):
        response = self.client.get(URL)
        self.assertEqual(response.status_code, 200)
        return {item["slug"] for item in response.data["results"]}

    def test_publishes_only_allowlisted_docs(self):
        # Every slug returned must be on the allowlist. This is the assertion
        # that would have failed before the fix.
        self.assertTrue(self._slugs().issubset(PUBLISHED_DOCS))

    def test_getting_started_is_published_with_content(self):
        # The guide is the one doc editors are actually sent to; an allowlist
        # that accidentally excluded it would be a silent regression.
        response = self.client.get(URL)
        guide = [i for i in response.data["results"] if i["slug"] == "getting-started"]
        self.assertEqual(len(guide), 1)
        self.assertGreater(len(guide[0]["markdown"]), 0)

    def test_getting_started_describes_the_live_site_and_the_review_flow(self):
        # Trello T100: one site only, self-signup steps, and an Editor review
        # walkthrough with the two training videos.
        response = self.client.get(URL)
        guide = [i for i in response.data["results"] if i["slug"] == "getting-started"][0]
        for phrase in (
            "Create account",
            "Check Your Email",
            "Review pending submissions",
            "Review This Submission",
            "https://youtu.be/VvQ1ZWW1cpk",
            "https://www.youtube.com/watch?v=cLGOXS7Q7Ko",
        ):
            self.assertIn(phrase, guide["markdown"])
        self.assertNotIn("Request a login", guide["markdown"])

    def test_how_to_add_cover_and_marking_image_is_published_with_content(self):
        response = self.client.get(URL)
        docs = [
            doc
            for doc in response.data["results"]
            if doc["slug"] == "how-to-add-cover-and-marking-image"
        ]
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0]["title"], "How to add a cover and add a marking image")
        self.assertIn("Submit New Cover", docs[0]["markdown"])

    def test_published_docs_never_name_the_development_site(self):
        # Trello T100: editors were sent to woco.dev by the guide; Help names
        # one site only. The badge note is allowed, the hostname is not.
        response = self.client.get(URL)
        offenders = {
            doc["slug"] for doc in response.data["results"] if "woco.dev" in doc["markdown"].lower()
        }
        self.assertEqual(offenders, set())

    def test_rights_and_attribution_is_published_with_content(self):
        # Trello T69: Guests must be able to read the rights and credit guidance.
        response = self.client.get(URL)
        docs = [doc for doc in response.data["results"] if doc["slug"] == "rights-and-attribution"]
        self.assertEqual(len(docs), 1)
        self.assertEqual(docs[0]["title"], "Rights and Attribution")
        self.assertIn("Not yet confirmed", docs[0]["markdown"])
        self.assertIn("creativecommons.org/licenses/by/4.0", docs[0]["markdown"])

    def test_acknowledgements_ends_with_the_funding_lines(self):
        # Trello T91 (Ian, 2026-10-19): the page ends with the IanThom Foundation
        # funding line and its link, below the Beals Trust line from PR #166.
        response = self.client.get(URL)
        docs = [doc for doc in response.data["results"] if doc["slug"] == "acknowledgements"]
        self.assertEqual(len(docs), 1)
        markdown = docs[0]["markdown"].rstrip()
        self.assertIn("David T. Beals Charitable Trust", markdown)
        self.assertTrue(
            markdown.endswith(
                "Funding was provided by The IanThom Foundation, [www.IanThom.org](https://www.ianthom.org)."
            ),
            markdown[-200:],
        )

    def test_new_doc_dropped_in_docs_is_not_published(self):
        # The actual failure mode: someone adds a markdown file to docs/ and it
        # goes public without anyone deciding that it should.
        self._write_scratch("zzz-internal-scratch.md")
        self.assertNotIn("zzz-internal-scratch", self._slugs())

    def test_devel_docs_stay_unpublished(self):
        self._write_scratch("devel/zzz-internal-scratch.md")
        self.assertNotIn("zzz-internal-scratch", self._slugs())

    def test_previously_leaked_reports_are_not_published(self):
        # Named explicitly so that re-adding either file to docs/ fails loudly
        # rather than quietly republishing it.
        slugs = self._slugs()
        self.assertNotIn("load-test-report", slugs)
        self.assertNotIn("v1-cover-image-routing", slugs)

    def test_endpoint_is_public(self):
        # Documenting intent: this is deliberately unauthenticated, which is
        # exactly why the allowlist carries the weight it does.
        self.assertEqual(self.client.get(URL).status_code, 200)

    def test_published_doc_titles_use_the_product_name(self):
        # Trello T98: the catalog presents as APMC; no public Help page may
        # still be titled for the retired product name.
        response = self.client.get(URL)
        self.assertEqual(response.status_code, 200)
        titles = {doc["slug"]: doc["title"] for doc in response.data["results"]}
        offenders = {slug: title for slug, title in titles.items() if "WorldCovers" in title}
        self.assertEqual(offenders, {})
