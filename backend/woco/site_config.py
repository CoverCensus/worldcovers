"""Site-pack configuration loader (Trello T125).

Each WorldCovers deployment points WOCO_SITE_DIR at a site pack directory
containing site.json, assets/, and docs/ (defaulting to sites/apmc so existing
APMC hosts work without .env changes). Validation fails closed at Django startup
so a typo or missing key never silently renders another society's branding.
"""
from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured

DEFAULT_SITE_SUBDIR = Path("sites") / "apmc"
SITE_CONFIG_FILENAME = "site.json"

# Must match Region.REGION_TIER_CHOICES in common/models.py.
VALID_REGION_TIERS = frozenset({
    "COUNTRY",
    "TERRITORY",
    "STATE",
    "PROVINCE",
    "COUNTY",
    "CITY",
    "DISTRICT",
    "ISLES",
    "OTHER",
})

VALID_RATE_UNIT_POSITIONS = frozenset({"prefix", "suffix"})

RATE_UNIT_KEYS = frozenset({"name", "singular", "symbol", "position", "space"})

SITE_CODE_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
REFERENCE_CODE_RE = re.compile(r"^[A-Z0-9][A-Z0-9_-]*$")

REQUIRED_KEYS = frozenset({
    "site_code",
    "app_name",
    "app_long_name",
    "org_name",
    "org_url",
    "contact_email",
    "default_reference_code",
    "default_production_url",
    "donate_url",
    "rights_statement",
    "about_summary",
    "home_subtitle",
    "search_subtitle",
    "primary_region_tiers",
    "subregion_tiers",
    "region_label",
    "editor_label",
    "rate_unit",
    "enable_va_wv_split",
})


@dataclass(frozen=True)
class RateUnit:
    """Site-level display and entry unit for Marking.rate_val."""

    name: str
    singular: str
    symbol: str
    position: str
    space: bool

    def to_public_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "singular": self.singular,
            "symbol": self.symbol,
            "position": self.position,
            "space": self.space,
        }


@dataclass(frozen=True)
class SiteConfig:
    site_dir: Path
    site_code: str
    app_name: str
    app_long_name: str
    org_name: str
    org_url: str | None
    contact_email: str
    default_reference_code: str
    default_production_url: str
    donate_url: str | None
    rights_statement: str
    about_summary: str
    home_subtitle: str
    search_subtitle: str
    primary_region_tiers: tuple[str, ...]
    subregion_tiers: tuple[str, ...]
    region_label: str
    editor_label: str
    rate_unit: RateUnit
    enable_va_wv_split: bool

    @property
    def assets_dir(self) -> Path:
        return self.site_dir / "assets"

    @property
    def docs_dir(self) -> Path:
        return self.site_dir / "docs"

    def asset_url(self, stem: str) -> str | None:
        for ext in (".png", ".svg", ".jpg", ".jpeg", ".webp"):
            if (self.assets_dir / f"{stem}{ext}").is_file():
                return f"/site-assets/{stem}{ext}"
        return None

    def to_public_dict(self) -> dict[str, object]:
        return {
            "site_code": self.site_code,
            "app_name": self.app_name,
            "app_long_name": self.app_long_name,
            "org_name": self.org_name,
            "org_url": self.org_url,
            "contact_email": self.contact_email,
            "default_reference_code": self.default_reference_code,
            "donate_url": self.donate_url,
            "rights_statement": self.rights_statement,
            "about_summary": self.about_summary,
            "home_subtitle": self.home_subtitle,
            "search_subtitle": self.search_subtitle,
            "primary_region_tiers": list(self.primary_region_tiers),
            "subregion_tiers": list(self.subregion_tiers),
            "region_label": self.region_label,
            "editor_label": self.editor_label,
            "rate_unit": self.rate_unit.to_public_dict(),
            "org_seal_url": self.asset_url("org-seal"),
            "hero_image_url": self.asset_url("hero-cover"),
        }


def resolve_site_dir(raw_value: str, repo_root: Path) -> Path:
    """Resolve WOCO_SITE_DIR relative to repo_root when not absolute."""
    cleaned = (raw_value or "").strip()
    candidate = Path(cleaned) if cleaned else DEFAULT_SITE_SUBDIR
    if not candidate.is_absolute():
        candidate = Path(repo_root) / candidate
    resolved = candidate.resolve()
    if not resolved.is_dir():
        raise ImproperlyConfigured(
            f"WOCO_SITE_DIR does not point to an existing directory: {resolved}"
        )
    return resolved


def _require_non_empty_str(data: dict[str, object], key: str) -> str:
    value = data[key]
    if not isinstance(value, str) or not value.strip():
        raise ImproperlyConfigured(f"site.json field {key!r} must be a non-empty string")
    return value.strip()


def _require_pattern(
    data: dict[str, object],
    key: str,
    pattern: re.Pattern[str],
) -> str:
    value = _require_non_empty_str(data, key)
    if not pattern.fullmatch(value):
        raise ImproperlyConfigured(
            f"site.json field {key!r} has invalid format: {value!r}"
        )
    return value


def _require_http_url(
    data: dict[str, object],
    key: str,
    *,
    allow_empty: bool = False,
    allow_none: bool = False,
    origin_only: bool = False,
) -> str | None:
    value = data[key]
    if value is None:
        if allow_none:
            return None
        raise ImproperlyConfigured(f"site.json field {key!r} must not be null")
    if not isinstance(value, str):
        raise ImproperlyConfigured(f"site.json field {key!r} must be a string")
    cleaned = value.strip()
    if not cleaned:
        if allow_empty:
            return ""
        raise ImproperlyConfigured(f"site.json field {key!r} must be a non-empty http(s) URL")
    if origin_only:
        cleaned = cleaned.rstrip("/")
    parsed = urlsplit(cleaned)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ImproperlyConfigured(
            f"site.json field {key!r} must be a valid http(s) URL, got {value!r}"
        )
    if origin_only and (parsed.path or parsed.query or parsed.fragment):
        raise ImproperlyConfigured(
            f"site.json field {key!r} must be an origin without a path, got {value!r}"
        )
    return cleaned


def _require_email(data: dict[str, object], key: str) -> str:
    value = _require_non_empty_str(data, key)
    local, sep, domain = value.partition("@")
    if not sep or not local or "." not in domain or any(ch.isspace() for ch in value):
        raise ImproperlyConfigured(
            f"site.json field {key!r} must be a valid email address, got {value!r}"
        )
    return value


def _require_tiers(
    data: dict[str, object],
    key: str,
    *,
    allow_empty: bool = False,
) -> tuple[str, ...]:
    value = data[key]
    if not isinstance(value, list):
        raise ImproperlyConfigured(f"site.json field {key!r} must be a list of Region tiers")
    tiers: list[str] = []
    for item in value:
        if not isinstance(item, str) or item not in VALID_REGION_TIERS:
            raise ImproperlyConfigured(
                f"site.json field {key!r} contains unknown Region tier {item!r}"
            )
        if item in tiers:
            raise ImproperlyConfigured(
                f"site.json field {key!r} contains duplicate Region tier {item!r}"
            )
        tiers.append(item)
    if not allow_empty and not tiers:
        raise ImproperlyConfigured(f"site.json field {key!r} must not be empty")
    return tuple(tiers)


def _require_bool(data: dict[str, object], key: str) -> bool:
    value = data[key]
    if not isinstance(value, bool):
        raise ImproperlyConfigured(f"site.json field {key!r} must be a boolean")
    return value


def _require_rate_unit(data: dict[str, object], key: str) -> RateUnit:
    value = data[key]
    if not isinstance(value, dict):
        raise ImproperlyConfigured(f"site.json field {key!r} must be a JSON object")
    keys = set(value.keys())
    missing = sorted(RATE_UNIT_KEYS - keys)
    if missing:
        raise ImproperlyConfigured(
            f"site.json field {key!r} is missing required keys: {', '.join(missing)}"
        )
    extra = sorted(keys - RATE_UNIT_KEYS)
    if extra:
        raise ImproperlyConfigured(
            f"site.json field {key!r} has unknown keys: {', '.join(extra)}"
        )
    name = _require_non_empty_str(value, "name")
    singular = _require_non_empty_str(value, "singular")
    symbol = _require_non_empty_str(value, "symbol")
    position = _require_non_empty_str(value, "position")
    if position not in VALID_RATE_UNIT_POSITIONS:
        raise ImproperlyConfigured(
            f"site.json field '{key}.position' must be 'prefix' or 'suffix', got {position!r}"
        )
    space = _require_bool(value, "space")
    return RateUnit(
        name=name,
        singular=singular,
        symbol=symbol,
        position=position,
        space=space,
    )


def load_site_config(site_dir: Path) -> SiteConfig:
    """Read and validate site.json from site_dir, failing closed on any error."""
    resolved_dir = Path(site_dir).resolve()
    config_path = resolved_dir / SITE_CONFIG_FILENAME
    if not config_path.is_file():
        raise ImproperlyConfigured(f"Missing site configuration file: {config_path}")
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ImproperlyConfigured(
            f"Could not read site configuration {config_path}: {exc}"
        ) from exc

    if not isinstance(raw, dict):
        raise ImproperlyConfigured(
            f"Site configuration {config_path} must be a JSON object"
        )

    keys = set(raw.keys())
    missing = sorted(REQUIRED_KEYS - keys)
    if missing:
        raise ImproperlyConfigured(
            f"Site configuration {config_path} is missing required keys: {', '.join(missing)}"
        )
    extra = sorted(keys - REQUIRED_KEYS)
    if extra:
        raise ImproperlyConfigured(
            f"Site configuration {config_path} has unknown keys: {', '.join(extra)}"
        )

    primary_tiers = _require_tiers(raw, "primary_region_tiers")
    subregion_tiers = _require_tiers(raw, "subregion_tiers", allow_empty=True)
    overlap = sorted(set(primary_tiers) & set(subregion_tiers))
    if overlap:
        raise ImproperlyConfigured(
            f"site.json primary_region_tiers and subregion_tiers overlap: {', '.join(overlap)}"
        )

    org_url = _require_http_url(raw, "org_url", allow_none=True)
    default_production_url = _require_http_url(
        raw,
        "default_production_url",
        allow_empty=True,
        origin_only=True,
    )
    donate_url = _require_http_url(raw, "donate_url", allow_none=True)
    assert default_production_url is not None

    return SiteConfig(
        site_dir=resolved_dir,
        site_code=_require_pattern(raw, "site_code", SITE_CODE_RE),
        app_name=_require_non_empty_str(raw, "app_name"),
        app_long_name=_require_non_empty_str(raw, "app_long_name"),
        org_name=_require_non_empty_str(raw, "org_name"),
        org_url=org_url,
        contact_email=_require_email(raw, "contact_email"),
        default_reference_code=_require_pattern(
            raw, "default_reference_code", REFERENCE_CODE_RE
        ),
        default_production_url=default_production_url,
        donate_url=donate_url,
        rights_statement=_require_non_empty_str(raw, "rights_statement"),
        about_summary=_require_non_empty_str(raw, "about_summary"),
        home_subtitle=_require_non_empty_str(raw, "home_subtitle"),
        search_subtitle=_require_non_empty_str(raw, "search_subtitle"),
        primary_region_tiers=primary_tiers,
        subregion_tiers=subregion_tiers,
        region_label=_require_non_empty_str(raw, "region_label"),
        editor_label=_require_non_empty_str(raw, "editor_label"),
        rate_unit=_require_rate_unit(raw, "rate_unit"),
        enable_va_wv_split=_require_bool(raw, "enable_va_wv_split"),
    )
