###################################################################################################
## WoCo - SPA (React) fallback view and site-pack asset views
## Serves the frontend index.html and site-pack assets for the active WOCO_SITE_DIR
###################################################################################################
import html
import json
from pathlib import Path
import re

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponse
from django.views import View


_FAVICON_FILES = {
    "favicon.ico": "image/x-icon",
    "favicon.svg": "image/svg+xml",
    "favicon-96x96.png": "image/png",
    "apple-touch-icon.png": "image/png",
    "web-app-manifest-192x192.png": "image/png",
    "web-app-manifest-512x512.png": "image/png",
    "site.webmanifest": "application/manifest+json",
}

_SITE_ASSET_TYPES = {
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
}


class FaviconView(View):
    """Serve the active site pack's favicon and manifest files."""

    def get(self, request, *_args, **_kwargs):
        name = request.path.rstrip("/").rsplit("/", 1)[-1]
        content_type = _FAVICON_FILES.get(name)
        if content_type is None:
            raise Http404("Unknown favicon asset: {0}".format(name))
        assets_dir = settings.WOCO_SITE_CONFIG.assets_dir
        favicon_path = assets_dir / name
        if favicon_path.is_file():
            return FileResponse(favicon_path.open("rb"), content_type=content_type)
        raise Http404(
            "Favicon asset {0} not found in {1}".format(name, assets_dir)
        )


class SiteAssetView(View):
    """Serve society-specific brand assets (seal, hero cover) from WOCO_SITE_DIR/assets/."""

    def get(self, request, filename="", *_args, **_kwargs):
        if (
            not filename
            or "/" in filename
            or "\\" in filename
            or filename in (".", "..")
            or Path(filename).name != filename
        ):
            raise Http404("Invalid site asset name")
        content_type = _SITE_ASSET_TYPES.get(Path(filename).suffix.lower())
        if content_type is None:
            raise Http404("Unsupported site asset type")
        asset_path = settings.WOCO_SITE_CONFIG.assets_dir / filename
        if not asset_path.is_file():
            raise Http404("Site asset not found: {0}".format(filename))
        return FileResponse(asset_path.open("rb"), content_type=content_type)


class AdminFaviconView(View):
    """Serve the admin-only favicon set so the Django admin can use a distinct icon from the SPA.

    Reads from STATIC_ROOT/admin-favicon/ first (the post-collectstatic location used in
    production), and falls back to the in-repo source at backend/static/admin-favicon/ for
    dev environments where collectstatic has not been run.
    """

    def get(self, request, *_args, **_kwargs):
        name = request.path.rstrip("/").rsplit("/", 1)[-1]
        content_type = _FAVICON_FILES.get(name)
        if content_type is None:
            raise Http404("Unknown admin favicon asset: {0}".format(name))
        for root in (
            Path(settings.STATIC_ROOT) / "admin-favicon",
            Path(settings.REPO_ROOT) / "backend" / "static" / "admin-favicon",
        ):
            favicon_path = root / name
            if favicon_path.is_file():
                return FileResponse(favicon_path.open("rb"), content_type=content_type)
        raise Http404("Admin favicon asset {0} not found. Add backend/static/admin-favicon/{0}".format(name))


def _replace_meta_tag(document: str, attr: str, name: str, content: str) -> str:
    escaped = html.escape(content, quote=True)
    pattern = re.compile(
        r'<meta\s+' + re.escape(attr) + r'="' + re.escape(name) + r'"\s+content="[^"]*"\s*/?>'
    )
    replacement = f'<meta {attr}="{name}" content="{escaped}" />'
    return pattern.sub(lambda _m: replacement, document, count=1)


def render_spa_html(document: str, request) -> str:
    """Apply the active site pack's title and social metadata to index.html."""
    cfg = settings.WOCO_SITE_CONFIG
    title = f"{cfg.app_name} - {cfg.app_long_name}"
    escaped_title = html.escape(title, quote=False)
    rendered = re.sub(
        r"<title>[^<]*</title>",
        lambda _m: f"<title>{escaped_title}</title>",
        document,
        count=1,
    )
    share_icon = (
        "/web-app-manifest-512x512.png"
        if (cfg.assets_dir / "web-app-manifest-512x512.png").is_file()
        else "/favicon.svg"
    )
    share_image_url = request.build_absolute_uri(share_icon)
    keywords = f"postal history, philately, {cfg.app_long_name}, postal markings, historical mail"

    rendered = _replace_meta_tag(rendered, "name", "description", cfg.about_summary)
    rendered = _replace_meta_tag(rendered, "name", "author", cfg.org_name)
    rendered = _replace_meta_tag(rendered, "name", "keywords", keywords)
    rendered = _replace_meta_tag(rendered, "property", "og:title", title)
    rendered = _replace_meta_tag(rendered, "property", "og:description", cfg.home_subtitle)
    rendered = _replace_meta_tag(rendered, "property", "og:image", share_image_url)
    rendered = _replace_meta_tag(rendered, "name", "twitter:image", share_image_url)

    site_payload = {
        "hostname": settings.DJANGO_APP_HOSTNAME,
        "role": settings.WOCO_SITE_ROLE,
        "production_url": settings.WOCO_PRODUCTION_URL,
        **cfg.to_public_dict(),
    }
    safe_json = (
        json.dumps(site_payload)
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
    )
    bootstrap_tag = f"<script>window.__WOCO_SITE__={safe_json};</script>\n  </head>"
    rendered = rendered.replace("</head>", bootstrap_tag, 1)
    return rendered


class ServeSPAView(View):
    """
    Serve frontend/dist for any path not handled by API/admin/accounts/media/static.
    If the path is a file under FRONTEND_DIST (e.g. robots.txt), serve it; else serve index.html
    with the active site pack's title and metadata applied.
    """

    def get(self, request, frontend_path="", *_args, **_kwargs):
        root = Path(settings.FRONTEND_DIST).resolve()
        if not root.is_dir():
            raise Http404(
                "Frontend not built. From project root run: cd frontend && npm run build"
            )
        # Serve static assets under FRONTEND_DIST directly, except index.html
        # which must always be rendered with window.__WOCO_SITE__ metadata.
        raw_path = (frontend_path or "").strip()
        if raw_path and not raw_path.startswith("/") and "\\" not in raw_path:
            parts = Path(raw_path).parts
            if ".." not in parts and raw_path.lstrip("/") != "index.html":
                file_path = (root / raw_path).resolve()
                if file_path.is_file() and file_path.is_relative_to(root):
                    return FileResponse(file_path.open("rb"))
        index_path = root / "index.html"
        if not index_path.is_file():
            raise Http404(
                "Frontend not built. From project root run: cd frontend && npm run build"
            )
        html_doc = index_path.read_text(encoding="utf-8")
        return HttpResponse(
            render_spa_html(html_doc, request),
            content_type="text/html; charset=utf-8",
        )
