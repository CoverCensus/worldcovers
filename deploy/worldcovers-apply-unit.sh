#!/usr/bin/env bash
# Install the staging systemd unit from the checked-out repo.
#
# Install this file as root:
#   install -o root -g root -m 0755 /srv/woco/deploy/worldcovers-apply-unit.sh /usr/local/sbin/worldcovers-apply-unit
#
# Sudoers entry for staging:
#   wocod ALL=(root) NOPASSWD: /usr/local/sbin/worldcovers-apply-unit
#
# This helper is for the disposable staging host only. Production unit changes
# are applied manually by a root operator after review.

set -euo pipefail

SOURCE="/srv/woco/deploy/worldcovers.service"
TARGET="/etc/systemd/system/worldcovers.service"
EXPECTED_OWNER="wocod:wocod"

die() {
  echo "worldcovers-apply-unit: $*" >&2
  exit 1
}

if [ "$(id -u)" -ne 0 ]; then
  die "must run as root"
fi

[ ! -L "$SOURCE" ] || die "source must not be a symlink: $SOURCE"
[ -f "$SOURCE" ] || die "source not found: $SOURCE"
[ ! -L "$TARGET" ] || die "target must not be a symlink: $TARGET"
[ -f "$TARGET" ] || die "target not found: $TARGET"

owner="$(stat -c '%U:%G' "$SOURCE")"
[ "$owner" = "$EXPECTED_OWNER" ] || die "source owner is $owner, expected $EXPECTED_OWNER"

# Copy into a root-owned temp directory before inspecting or installing to eliminate TOCTOU.
TMP_DIR="$(mktemp -d /tmp/worldcovers-unit.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT
chmod 700 "$TMP_DIR"
TMP_UNIT="$TMP_DIR/worldcovers.service"
cp -- "$SOURCE" "$TMP_UNIT"
chmod 600 "$TMP_UNIT"

require_exact_once() {
  local expected="$1"
  local count
  count="$(grep -Fxc -- "$expected" "$TMP_UNIT" || true)"
  [ "$count" -eq 1 ] || die "expected exactly one line matching: $expected (found $count)"
}

require_key_once() {
  local key="$1"
  local count
  count="$(grep -Ec "^[[:space:]]*${key}[[:space:]]*=" "$TMP_UNIT" || true)"
  [ "$count" -eq 1 ] || die "expected exactly one ${key}= directive (found $count)"
}

require_exact_once "[Unit]"
require_exact_once "[Service]"
require_exact_once "[Install]"
require_exact_once "User=wocod"
require_exact_once "Group=wocod"
require_exact_once "WorkingDirectory=/srv/woco/backend"
require_exact_once "ExecStart=/srv/woco/.venv/bin/gunicorn woco.wsgi:application --bind 127.0.0.1:8000 --workers 5"

require_key_once "User"
require_key_once "Group"
require_key_once "WorkingDirectory"
require_key_once "ExecStart"

# Strict allowlist of sections and directives; reject line continuations and unsafe env vars.
section=""
while IFS= read -r raw_line || [ -n "$raw_line" ]; do
  line="${raw_line%$'\r'}"
  case "$line" in
    ""|"#"*|";"*)
      continue
      ;;
  esac
  if [[ "$line" == *\\ ]]; then
    die "line continuations are not permitted: $line"
  fi
  if [[ "$line" =~ ^\[(Unit|Service|Install)\]$ ]]; then
    section="${BASH_REMATCH[1]}"
    continue
  fi
  if [[ "$line" =~ ^\[.*\]$ ]]; then
    die "forbidden systemd section: $line"
  fi
  if [[ ! "$line" =~ ^([A-Za-z][A-Za-z0-9]*)=(.*)$ ]]; then
    die "unrecognized systemd line: $line"
  fi
  key="${BASH_REMATCH[1]}"
  val="${BASH_REMATCH[2]}"
  case "$section:$key" in
    Unit:Description|Unit:After|Unit:Wants) ;;
    Service:User|Service:Group|Service:WorkingDirectory|Service:ExecStart) ;;
    Service:Restart|Service:RestartSec) ;;
    Install:WantedBy) ;;
    Service:Environment)
      case "$val" in
        PYTHONPATH=/srv/woco/backend|DJANGO_SETTINGS_MODULE=woco.settings) ;;
        DB_NAME=*|WOCO_SITE_DIR=*)
          env_val="${val#*=}"
          [[ "$env_val" =~ ^[A-Za-z0-9_./-]+$ ]] || die "unsafe Environment value: $val"
          ;;
        *)
          die "forbidden Environment directive: $val"
          ;;
      esac
      ;;
    *)
      die "forbidden systemd directive in [$section]: $key"
      ;;
  esac
done < "$TMP_UNIT"

systemd-analyze verify "$TMP_UNIT"
/usr/bin/install -o root -g root -m 644 "$TMP_UNIT" "$TARGET"
/bin/systemctl daemon-reload

echo "Installed $TARGET"
