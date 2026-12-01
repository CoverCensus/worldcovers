"""'woco dev SITE' -- local launcher for the Vite + Django dev session.

SITE is required and names a site pack under sites/ (a folder holding
site.json), e.g. `./woco dev apmc` or `./woco dev bpmc`. Run from the repo
root; with no SITE, or an unknown one, argparse prints the valid choices and
the command exits with code 2 before starting anything. (Via call_command()
in tests the same mistake raises CommandError instead.)

Decision: the launcher sets WOCO_SITE_DIR=sites/<SITE> in the environment of
the Django child process. python-decouple reads os.environ before .env, so
the argument always wins over any WOCO_SITE_DIR line in .env. Vite needs no
site setting: the SPA asks Django which site it is (GET /api/v2/site/).

Behavior mirrors the old run.sh (now removed) and is driven by Django's
DEBUG setting:

  DEBUG=True   Start Vite dev server on :8080 + Django on :8000 (HMR).
               Open http://localhost:8080
  DEBUG=False  Build the frontend (frontend/dist/), then serve via
               Django only. Open http://127.0.0.1:8000

Ctrl+C tears down both processes. If either child exits on its own,
the other is terminated too.
"""
import os
from pathlib import Path
import signal
import subprocess
import sys

from django.conf import settings
from django.core.management.base import BaseCommand

from woco.site_config import SITE_CONFIG_FILENAME


def available_sites(repo_root: Path) -> list[str]:
    """Site pack names under repo_root/sites, e.g. ["apmc", "bpmc"]."""
    sites_dir = Path(repo_root) / "sites"
    if not sites_dir.is_dir():
        return []
    return sorted(
        child.name
        for child in sites_dir.iterdir()
        if child.is_dir() and (child / SITE_CONFIG_FILENAME).is_file()
    )


def django_env(site: str) -> dict[str, str]:
    """Environment for the Django child: the current env plus WOCO_SITE_DIR.

    Example: django_env("bpmc")["WOCO_SITE_DIR"] == "sites/bpmc"
    (relative paths resolve against the repo root in settings.py).
    """
    env = dict(os.environ)
    env["WOCO_SITE_DIR"] = f"sites/{site}"
    return env


class Command(BaseCommand):
    help = (
        "Run the local dev session for one site pack "
        "(Vite + Django, or build + Django)."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "site",
            choices=available_sites(settings.REPO_ROOT),
            help="Site pack to serve, a folder name under sites/ (e.g. apmc, bpmc).",
        )

    def handle(self, *args, **options):
        repo_root = settings.REPO_ROOT
        frontend = repo_root / "frontend"
        site = options["site"]
        env = django_env(site)
        self.stdout.write(f"Serving site pack: {site} (WOCO_SITE_DIR={env['WOCO_SITE_DIR']})")

        if not settings.DEBUG:
            self.stdout.write(
                "DEBUG=False detected. Building frontend (frontend/dist/)..."
            )
            subprocess.check_call(["npm", "run", "build"], cwd=str(frontend))
            self.stdout.write("Starting Django at http://127.0.0.1:8000/ ...")
            os.chdir(str(repo_root))
            # execvpe replaces this process; flush first or buffered status
            # lines are lost when stdout is redirected to a file or pipe.
            self.stdout.flush()
            os.execvpe(
                sys.executable,
                [sys.executable, "backend/manage.py", "runserver"],
                env,
            )
            return

        self.stdout.write(
            "DEBUG=True. Starting Vite dev server at "
            "http://localhost:8080/ (HMR)..."
        )
        vite = subprocess.Popen(
            ["npm", "run", "dev"],
            cwd=str(frontend),
            start_new_session=True,
        )

        self.stdout.write(
            "Starting Django at http://127.0.0.1:8000/ (proxied by Vite)..."
        )
        django = subprocess.Popen(
            [sys.executable, "backend/manage.py", "runserver"],
            cwd=str(repo_root),
            env=env,
            start_new_session=True,
        )

        children = [vite, django]

        def shutdown(signum, frame):
            self.stdout.write("\nShutting down...")
            for child in children:
                if child.poll() is None:
                    try:
                        os.killpg(os.getpgid(child.pid), signal.SIGTERM)
                    except ProcessLookupError:
                        pass

        signal.signal(signal.SIGINT, shutdown)
        signal.signal(signal.SIGTERM, shutdown)

        try:
            pid, _ = os.wait()
        except ChildProcessError:
            return
        except KeyboardInterrupt:
            shutdown(signal.SIGINT, None)
            pid = None

        for child in children:
            if pid is not None and child.pid == pid:
                continue
            if child.poll() is None:
                try:
                    os.killpg(os.getpgid(child.pid), signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(os.getpgid(child.pid), signal.SIGKILL)

        sys.exit(0)
