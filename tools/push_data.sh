#!/usr/bin/env bash
# Push local tools/wip/ and backend/media/ to the selected host.
#
# Files land on the server owned <remote-user>:<remote-user> (via `sudo rsync`
# + --chown) so the app runtime can read them without a manual chown dance.
# With --import, also triggers <root>/tools/refresh_data.sh as <remote-user>.
#
# Target selection (env vars; instance names: docs/devel/DEPLOY.md, Hosts):
#   WOCO_HOST         SSH target, user@host. Default: ${WOCO_DEPLOY_USER}@hellowoco.app
#   WOCO_REMOTE_USER  app runtime user on the server. Default: wocod
#   WOCO_REMOTE_ROOT  app checkout on the server.     Default: /srv/woco
# The defaults are the production layout. Each staging instance needs all
# three set together (APMC: apmc + /srv/apmc, BPMC: bpmc + /srv/bpmc).
#
# No SSH username is baked into this script. Set WOCO_DEPLOY_USER in the
# repo-root .env (gitignored; see .env.example), or export WOCO_HOST=user@host
# to override the full target. Files on the server are always owned by
# <remote-user> regardless of who pushes.
#
# With --import, existing catalog records are kept. The regular importer
# skips existing natural keys.
#
# Prereq on the server: your SSH user needs passwordless sudo for exactly the
# two commands below, per instance. Use a scoped drop-in (replace <user> with
# your SSH user) rather than blanket NOPASSWD -- blanket sudo makes the SSH
# key root-equivalent:
#   # /etc/sudoers.d/<user>-rsync
#   <user> ALL=(root) NOPASSWD: /usr/bin/rsync
#   <user> ALL=(<remote-user>) NOPASSWD: <root>/tools/refresh_data.sh
# For example:
#   <user> ALL=(wocod) NOPASSWD: /srv/woco/tools/refresh_data.sh   # hellowoco.app
#   <user> ALL=(apmc) NOPASSWD: /srv/apmc/tools/refresh_data.sh    # woco.dev
#   <user> ALL=(bpmc) NOPASSWD: /srv/bpmc/tools/refresh_data.sh    # uk.woco.dev
#
# Usage (cwd: anywhere; the script cd's to the repo root; exit code 0 on success):
#   ./tools/push_data.sh              # push only, production
#   ./tools/push_data.sh --import --state VA
#                                     # push, then import tools/wip/out/v1_va as wocod
#   ./tools/push_data.sh --import --bundle-dir tools/wip/out/v1_va
#                                     # push, then import an explicit bundle as wocod
#   ./tools/push_data.sh --dry-run    # show what rsync would do
#                                     # (refuses --import: the import is never a dry run)
#   WOCO_HOST=me@woco.dev WOCO_REMOTE_USER=apmc WOCO_REMOTE_ROOT=/srv/apmc \
#     ./tools/push_data.sh --state VA
#                                     # APMC staging: push only the VA bundle and media
#   WOCO_HOST=me@uk.woco.dev WOCO_REMOTE_USER=bpmc WOCO_REMOTE_ROOT=/srv/bpmc \
#     ./tools/push_data.sh --state VA
#                                     # BPMC staging: push only the VA bundle and media

set -euo pipefail
cd "$(dirname "$0")/.."

DO_IMPORT=0
DRY_RUN=0
IMPORT_STATE=""
IMPORT_BUNDLE=""
RSYNC_EXTRA=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --import)  DO_IMPORT=1 ;;
    --dry-run) DRY_RUN=1; RSYNC_EXTRA+=("--dry-run") ;;
    --state)
      if [[ -z "${2:-}" || "${2:-}" == --* ]]; then
        echo "push_data.sh: --state requires a value." >&2
        exit 2
      fi
      IMPORT_STATE="$2"
      shift
      ;;
    --bundle-dir)
      if [[ -z "${2:-}" || "${2:-}" == --* ]]; then
        echo "push_data.sh: --bundle-dir requires a value." >&2
        exit 2
      fi
      IMPORT_BUNDLE="$2"
      shift
      ;;
    -h|--help)
      sed -n '2,49p' "$0"; exit 0 ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
  shift
done

# --dry-run only previews the rsyncs; there is no dry-run for the import,
# which writes to the live DB. Refuse the combination outright.
if [[ $DRY_RUN -eq 1 && $DO_IMPORT -eq 1 ]]; then
  echo "push_data.sh: refusing --import with --dry-run; the import step is never a dry run." >&2
  exit 2
fi

if [[ -n "$IMPORT_STATE" && -n "$IMPORT_BUNDLE" ]]; then
  echo "push_data.sh: use either --state or --bundle-dir, not both." >&2
  exit 2
fi

if [[ -z "$IMPORT_STATE" && -z "$IMPORT_BUNDLE" && -n "${WOCO_IMPORT_BUNDLE:-}" ]]; then
  IMPORT_BUNDLE="$WOCO_IMPORT_BUNDLE"
fi

if [[ -n "$IMPORT_STATE" ]]; then
  IMPORT_STATE="$(printf '%s' "$IMPORT_STATE" | tr '[:lower:]' '[:upper:]')"
  if [[ ! "$IMPORT_STATE" =~ ^[A-Z][A-Z]$ ]]; then
    echo "push_data.sh: --state must be a two-letter abbreviation." >&2
    exit 2
  fi
  IMPORT_BUNDLE="tools/wip/out/v1_$(printf '%s' "$IMPORT_STATE" | tr '[:upper:]' '[:lower:]')"
fi

if [[ $DO_IMPORT -eq 1 || -n "$IMPORT_STATE" ]]; then
  if [[ -z "$IMPORT_BUNDLE" ]]; then
    echo "push_data.sh: --import requires --state, --bundle-dir, or WOCO_IMPORT_BUNDLE." >&2
    exit 2
  fi
  NORMALIZED_IMPORT_BUNDLE="${IMPORT_BUNDLE%/}"
  if [[ "$NORMALIZED_IMPORT_BUNDLE" == "tools/wip/out" ]]; then
    echo "push_data.sh: refusing to import bare tools/wip/out." >&2
    echo "Pass --state STATE or --bundle-dir tools/wip/out/v1_state." >&2
    exit 2
  fi
  if [[ ! -d "$NORMALIZED_IMPORT_BUNDLE" ]]; then
    echo "push_data.sh: bundle directory not found: $NORMALIZED_IMPORT_BUNDLE" >&2
    exit 2
  fi
  IMPORT_BUNDLE="$NORMALIZED_IMPORT_BUNDLE"
fi

# Resolve the SSH target. Precedence: WOCO_HOST env > WOCO_DEPLOY_USER env >
# WOCO_DEPLOY_USER from .env. The .env is extracted with sed, not sourced --
# it is a Django-style env file whose unquoted values would break bash.
if [[ -z "${WOCO_DEPLOY_USER:-}" && -f .env ]]; then
  # Strip any trailing inline comment and whitespace so "alice  # ssh user"
  # yields "alice" instead of a silently broken SSH target.
  WOCO_DEPLOY_USER="$(sed -n 's/^WOCO_DEPLOY_USER=\([^#]*\).*/\1/p' .env | tail -1 | tr -d '[:space:]')"
fi
if [[ -z "${WOCO_HOST:-}" ]]; then
  if [[ -z "${WOCO_DEPLOY_USER:-}" ]]; then
    echo "push_data.sh: no deploy user configured." >&2
    echo "Set WOCO_DEPLOY_USER=<your-ssh-user> in .env (see .env.example)," >&2
    echo "or export WOCO_HOST=user@host to override the full target." >&2
    exit 2
  fi
  WOCO_HOST="${WOCO_DEPLOY_USER}@hellowoco.app"
fi
HOST="$WOCO_HOST"
REMOTE_ROOT="${WOCO_REMOTE_ROOT:-/srv/woco}"
# Runtime user that owns the pushed files and runs refresh_data.sh. Must match
# the instance at REMOTE_ROOT (see the header); the default is production.
REMOTE_USER="${WOCO_REMOTE_USER:-wocod}"
# It is interpolated into the remote sudo command, so accept only a plain
# POSIX user name.
if [[ ! "$REMOTE_USER" =~ ^[a-z_][a-z0-9_-]*$ ]]; then
  echo "push_data.sh: WOCO_REMOTE_USER is not a valid user name: $REMOTE_USER" >&2
  exit 2
fi

# -a           preserve timestamps/symlinks
# --delete     mirror source (removes server-side files missing locally)
# --chown=...  force ownership on server (requires remote rsync running as root)
# --chmod=...  dirs: u=rwx, g/o=rx ; files: u=rw, g/o=r
# --rsync-path="sudo -n rsync"  run remote rsync as root via passwordless sudo
#
# Two flag sets: tools/wip is MIRRORED (--delete) so the import bundle on
# the server matches local byte-for-byte; backend/media is ADDITIVE (no
# --delete) so server-side files (manual uploads, prior catalog generations)
# survive a re-push.
RSYNC_FLAGS_COMMON=(
  -a --info=progress2
  --chown="${REMOTE_USER}:${REMOTE_USER}"
  --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r
  --rsync-path="sudo -n rsync"
  --exclude='.DS_Store'
)

# wip: mirror + skip munger intermediate work dirs that the server never
# reads. *_images/ is the per-marking PNG dump from ascc_image_extract.py
# (Step 11 of the munger has already copied those into backend/media/<state>/
# by the time we push). *_subchunks/ and *_subchunks_report.csv are
# diagnostic outputs from the same tool. None of them are in
# import_ascc_bundle's ASCC_LOAD_ORDER.
RSYNC_FLAGS_WIP=(
  "${RSYNC_FLAGS_COMMON[@]}"
  --delete
  --exclude='*_images/'
  --exclude='*_subchunks/'
  --exclude='*_subchunks_report.csv'
  "${RSYNC_EXTRA[@]}"
)

# media: additive only.
RSYNC_FLAGS_MEDIA=(
  "${RSYNC_FLAGS_COMMON[@]}"
  "${RSYNC_EXTRA[@]}"
)

push_tree() {
  local src="$1" dst="$2"
  shift 2
  local flags=("$@")
  echo "==> rsync ${src} -> ${HOST}:${dst}"
  rsync "${flags[@]}" "${src}/" "${HOST}:${dst}/"
}

if [[ -n "$IMPORT_STATE" ]]; then
  push_tree "$IMPORT_BUNDLE" "${REMOTE_ROOT}/$IMPORT_BUNDLE" "${RSYNC_FLAGS_WIP[@]}"
  STATE_MEDIA="backend/media/$(printf '%s' "$IMPORT_STATE" | tr '[:upper:]' '[:lower:]')"
  if [[ -d "$STATE_MEDIA" ]]; then
    push_tree "$STATE_MEDIA" "${REMOTE_ROOT}/$STATE_MEDIA" "${RSYNC_FLAGS_MEDIA[@]}"
  fi
else
  push_tree "tools/wip"     "${REMOTE_ROOT}/tools/wip"     "${RSYNC_FLAGS_WIP[@]}"
  push_tree "backend/media" "${REMOTE_ROOT}/backend/media" "${RSYNC_FLAGS_MEDIA[@]}"
fi

if [[ $DO_IMPORT -eq 1 ]]; then
  [[ "$REMOTE_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || {
    echo "push_data.sh: invalid REMOTE_USER: $REMOTE_USER" >&2
    exit 2
  }
  [[ "$REMOTE_ROOT" =~ ^/[A-Za-z0-9._/-]+$ && "/$REMOTE_ROOT/" != */../* ]] || {
    echo "push_data.sh: invalid REMOTE_ROOT: $REMOTE_ROOT" >&2
    exit 2
  }
  [[ "$IMPORT_BUNDLE" =~ ^[A-Za-z0-9._/-]+$ && "$IMPORT_BUNDLE" != /* && "/$IMPORT_BUNDLE/" != */../* ]] || {
    echo "push_data.sh: invalid IMPORT_BUNDLE: $IMPORT_BUNDLE" >&2
    exit 2
  }
  echo "==> running refresh_data.sh as ${REMOTE_USER} on ${HOST} for ${IMPORT_BUNDLE}"
  printf -v REMOTE_CMD 'sudo -u %q %q %q' \
    "$REMOTE_USER" "${REMOTE_ROOT}/tools/refresh_data.sh" "$IMPORT_BUNDLE"
  ssh -t "$HOST" "$REMOTE_CMD"
fi

echo "Done."
