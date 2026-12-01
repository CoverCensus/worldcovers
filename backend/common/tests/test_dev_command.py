"""'woco dev SITE' requires a site pack and hands it to Django.

Run from repo root:
  DEBUG=True .venv/bin/python backend/manage.py test common.tests.test_dev_command --keepdb --noinput
Expected exit code 0. No servers start: subprocess.Popen and os.wait are mocked.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings

from common.management.commands import dev


class AvailableSitesTests(SimpleTestCase):
    def test_lists_only_folders_with_site_json(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "sites" / "bpmc").mkdir(parents=True)
            (root / "sites" / "bpmc" / "site.json").write_text("{}")
            (root / "sites" / "apmc").mkdir()
            (root / "sites" / "apmc" / "site.json").write_text("{}")
            (root / "sites" / "scratch").mkdir()
            self.assertEqual(dev.available_sites(root), ["apmc", "bpmc"])

    def test_repo_has_both_catalog_site_packs(self):
        self.assertEqual(dev.available_sites(settings.REPO_ROOT), ["apmc", "bpmc"])


class DevCommandArgumentTests(SimpleTestCase):
    def test_missing_site_is_an_error(self):
        with self.assertRaisesMessage(CommandError, "the following arguments are required: site"):
            call_command("dev")

    def test_unknown_site_is_an_error(self):
        with self.assertRaisesMessage(CommandError, "invalid choice: 'usa'"):
            call_command("dev", "usa")

    @override_settings(DEBUG=True)
    def test_site_reaches_django_child_as_woco_site_dir(self):
        fake_child = mock.Mock(pid=4242)
        fake_child.poll.return_value = 0
        with mock.patch.object(dev.subprocess, "Popen", return_value=fake_child) as popen, \
                mock.patch.object(dev.os, "wait", return_value=(4242, 0)), \
                mock.patch.object(dev.signal, "signal"):
            with self.assertRaises(SystemExit):
                call_command("dev", "bpmc", stdout=mock.Mock())

        # Popen call 0 is Vite (no env override); call 1 is Django.
        vite_kwargs = popen.call_args_list[0].kwargs
        django_kwargs = popen.call_args_list[1].kwargs
        self.assertNotIn("env", vite_kwargs)
        self.assertEqual(django_kwargs["env"]["WOCO_SITE_DIR"], "sites/bpmc")
