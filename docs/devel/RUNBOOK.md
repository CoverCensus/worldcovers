# Operator Runbook

Day-to-day commands for running WorldCovers on staging and production.

Source of truth:

- Deployment flow (manual, both hosts): `docs/devel/DEPLOY.md`, section Deploy Flow
- App build steps: `deploy/deploy.sh`
- Data refresh: `tools/reload_data.sh`
- Service definition: `deploy/worldcovers.service`
- Instance names, users, and paths: `docs/devel/DEPLOY.md`, section Hosts

## Instances

Three instances run on two servers. Commands below use the placeholders in
the header row; substitute the values for the instance you are working on.
This table mirrors [DEPLOY.md Hosts](DEPLOY.md#hosts); change both together.

| Instance | Host | `<user>` | `<root>` | `<service>` | `<db>` | `<backups>` |
| --- | --- | --- | --- | --- | --- | --- |
| APMC production | `hellowoco.app` | `wocod` | `/srv/woco` | `worldcovers` | `worldcovers` | `/var/backups/woco` |
| APMC staging | `woco.dev` | `apmc` | `/srv/apmc` | `worldcovers-apmc` | `apmc` | `/var/backups/apmc` |
| BPMC staging | `uk.woco.dev` (same server as `woco.dev`) | `bpmc` | `/srv/bpmc` | `worldcovers-bpmc` | `bpmc` | `/var/backups/bpmc` |

## Service Management

Each instance runs as its own systemd service backed by gunicorn. On the
staging server, `worldcovers-apmc` and `worldcovers-bpmc` run side by side;
stopping one does not affect the other.

```sh
sudo systemctl status <service>
sudo systemctl stop <service>
sudo systemctl start <service>
sudo systemctl restart <service>
sudo journalctl -u <service> -f
```

Expected exit code for successful commands: `0`.

## Manual Deploy

The deploy procedure is written once, in
[DEPLOY.md Deploy Flow](DEPLOY.md#deploy-flow): local verification first, then
one copy-paste block per instance (APMC staging as `apmc`, BPMC staging as
`bpmc`, production as `wocod`), then the `GET /api/v2/site/` checks. Staging
deploys `origin/staging`; production deploys `origin/main`.

For key rotation, unit-file updates, and sudoers requirements, see the other
sections of [DEPLOY.md](DEPLOY.md).

## Data Refresh

From a local checkout with prepared `tools/wip/` and `backend/media/` data,
run `tools/push_data.sh` (cwd: repo root; expected exit code `0`). Three env
vars pick the instance; set all three together for a staging instance:

| Env var | Meaning | Default (production) |
| --- | --- | --- |
| `WOCO_HOST` | SSH target, `you@host` | `$WOCO_DEPLOY_USER@hellowoco.app` |
| `WOCO_REMOTE_USER` | `<user>` from [Instances](#instances) | `wocod` |
| `WOCO_REMOTE_ROOT` | `<root>` from [Instances](#instances) | `/srv/woco` |

APMC production (defaults):

```sh
./tools/push_data.sh --dry-run
./tools/push_data.sh --import --state VA
```

APMC staging (`woco.dev`):

```sh
WOCO_HOST=you@woco.dev WOCO_REMOTE_USER=apmc WOCO_REMOTE_ROOT=/srv/apmc ./tools/push_data.sh --dry-run
WOCO_HOST=you@woco.dev WOCO_REMOTE_USER=apmc WOCO_REMOTE_ROOT=/srv/apmc ./tools/push_data.sh --import --state VA
```

BPMC staging (`uk.woco.dev`):

```sh
WOCO_HOST=you@uk.woco.dev WOCO_REMOTE_USER=bpmc WOCO_REMOTE_ROOT=/srv/bpmc ./tools/push_data.sh --dry-run
WOCO_HOST=you@uk.woco.dev WOCO_REMOTE_USER=bpmc WOCO_REMOTE_ROOT=/srv/bpmc ./tools/push_data.sh --import --state VA
```

Pushed files are owned `<user>:<user>`. `--import` then runs
`<root>/tools/refresh_data.sh` on the server as `<user>` for the selected
bundle. The refresh keeps existing catalog records (the importer skips
existing natural keys); see [TOOLS.md](TOOLS.md#toolsrefresh_datash). It
does not truncate. For a full truncate-and-replace, run
`<root>/tools/reload_data.sh` on the server as `<user>` instead; the reload
truncates and replaces all catalog import tables but does not touch
submission, version, or recycle-bin history. See
[TOOLS.md](TOOLS.md#toolsreload_datash) for exactly what it runs and when to
pair it with `wipe_user_data`.

Your SSH user needs a scoped sudoers drop-in on the server for each instance
it pushes to; the exact lines are in the header comment of
`tools/push_data.sh`.

## Auth Backups

Run before destructive staging refreshes when you need a portable copy of
users, groups, email addresses, collections, and assignments. Both commands
take a single JSON file path:

```sh
./woco backup_auth /tmp/woco-auth.json
./woco restore_auth /tmp/woco-auth.json --dry-run
./woco restore_auth /tmp/woco-auth.json
```

Pass `--emit-csv` with a directory path instead of a file to export or
import a directory of per-table CSVs, which is easier to inspect by eye.

The backup contains email addresses and password hashes. Treat it like a
secret: move it only over SSH/scp, keep it out of git, and delete it from
every host once the restore is confirmed.

## Auth Sync Between Hosts

Use this procedure for an auth transfer between hosts with Administrator
authorization. Regular Editor work takes place on `hellowoco.app`. Before
restoring to staging, check which accounts and Collection assignments the
file would restore. See [T107](https://trello.com/c/XuNSaaes).

`restore_auth` runs inside a single transaction and imports groups, then
users, then emails, then collections, then assignments. Run with no
arguments to see usage.

Export on the source (production) host:

```sh
# On the prod host, as the app user, with uv on PATH:
sudo -u wocod -H bash -lc \
  'export PATH=$HOME/.local/bin:$PATH && cd /srv/woco && ./woco backup_auth /tmp/woco-auth.json'
```

Move the file. Root login should be disabled on both boxes, so connect as
your own user (in the sudo group):

```sh
# Pull prod -> local, then push local -> target (never store it long-term):
scp <prod>:/tmp/woco-auth.json ./woco-auth.json
scp ./woco-auth.json <your-user>@<target-server>:/tmp/woco-auth.json
```

Restore on the target instance, dry-run first. Use the target's `<user>`
and `<root>` from [Instances](#instances); this example targets APMC staging
on `woco.dev`:

```sh
sudo -u apmc -H bash -lc \
  'export PATH=$HOME/.local/bin:$PATH && cd /srv/apmc && ./woco restore_auth /tmp/woco-auth.json --dry-run'

sudo -u apmc -H bash -lc \
  'export PATH=$HOME/.local/bin:$PATH && cd /srv/apmc && ./woco restore_auth /tmp/woco-auth.json'
```

The `apmc` user must be able to read `/tmp/woco-auth.json`; after `scp`, run
`sudo chown apmc /tmp/woco-auth.json` if it cannot.

Behavior notes:

- Collections whose name conflicts with a Region the target host already
  owns are skipped, along with their assignments; the command prints which
  were skipped. This is expected on a box that only carries a subset of
  states.
- Assignments are mirrored: rows not present in the backup are removed, so
  the target ends up matching the source's assignment set.
- Existing target users with the same natural key are updated in place, so
  the box's own `admin` is preserved unless prod also defines it.

Clean up after the restore is confirmed:

```sh
rm -f ./woco-auth.json                                   # local copy
sudo rm -f /tmp/woco-auth.json                           # on the target
# and remove /tmp/woco-auth.json on prod
```

## Collection Transfer Between Instances

Use this operator procedure to copy one complete Collection, including
pending work and image files. This is separate from full-system recovery
and the S25/S26 application interfaces.

1. Identify the source Collection ID. Check the code revisions and migration
   state on both instances. Apply the transfer migration before restore.
   Inventory target differences, missing usernames, shared Covers, and
   external Markings. Resolve conflicts explicitly; restore has no overwrite
   option and does not create accounts or change Editor assignments.
2. Run `backup_collection <collection-id> <new-bundle-directory>` on the
   source. Use `tools/wip/out/` for output. Copy the entire completed bundle
   over SSH to `tools/wip/in/` on the destination.
3. Test with the existing local database and media directory: run
   `restore_collection <bundle> --dry-run`, then `restore_collection <bundle>`
   and `verify_collection <bundle> --report <report.json>`. Keep reports under
   `tools/wip/out/`, outside the bundle. Inspect representative Marking and
   Cover pages, images, review work, history, and credit. Repeat restore and
   verification to check that no records are duplicated. Local conflicts
   stop the test; do not erase or overwrite local records to bypass them.
4. Pause source writes for the final export. If source contents changed,
   export to a new directory and test that final bundle locally. Existing
   local records that differ require review before the final test can pass.
5. Before the live destination restore, take and verify a tagged full
   database/media backup using [BACKUP.md](BACKUP.md). Run the same Collection
   dry-run, restore, verification, and page checks on the destination. Retain
   the exact bundle and its destination verification report off the source.
6. Obtain acceptance from the person who requested the transfer before source
   removal. Take and verify a
   tagged full source backup. Copy the destination verification report back
   to the source. Resolve the Region code from the backed-up Collection and
   preview the guarded removal:

   ```sh
   ./woco ascc drop <region-code> --bundle tools/wip/out/collection-backup --verification-report tools/wip/in/collection-verification.json --dry-run
   ```

   Review deletion counts and shared records. Run the same command without
   `--dry-run` only after acceptance. The guard refuses a stale bundle,
   mismatched report, wrong source instance, or changed source contents.
7. Confirm the selected contents are gone from the source and unrelated
   Collections remain intact. Collection configuration, accounts, Editor
   assignments, shared records, and image files remain. Do not sweep media
   files as part of this transfer.

For Hawaii, the source is woco.dev and the destination is hellowoco.app.
The actual Collection ID, Region code, counts, deployed revisions, report,
and acceptance must come from that run. A code test or this procedure does
not establish that Hawaii has been transferred.

## Database Restore

Each instance has its own nightly timer and snapshot directory: production
uses `worldcovers-backup.timer` and `/var/backups/woco/snapshots/`; staging
uses `worldcovers-backup-apmc.timer` (`/var/backups/apmc`) and
`worldcovers-backup-bpmc.timer` (`/var/backups/bpmc`). Full detail in
[BACKUP.md](BACKUP.md).

The backup and restore scripts default to the production instance. The
production commands:

```sh
# health, without logging in
ssh <your-user>@hellowoco.app 'cat /var/backups/woco/STATUS.json'

# on-demand snapshot before something destructive (no password needed)
sudo -u wocod /usr/local/sbin/worldcovers-backup --tag pre-something

# rehearsal restore into a scratch database (service and media untouched)
sudo -u wocod /usr/local/sbin/worldcovers-restore \
  --snapshot <name> --into worldcovers_rehearsal

# real restore: stops gunicorn, reloads the DB, restores media, restarts
sudo -u wocod /usr/local/sbin/worldcovers-restore \
  --snapshot <name> --into worldcovers \
  --i-understand-this-overwrites $(hostname)
```

Expected exit code: `0`.

On the staging server, pass the instance settings to each script with `env`
(the same variables the per-instance timers set). APMC staging:

```sh
ssh <your-user>@woco.dev 'cat /var/backups/apmc/STATUS.json'

sudo -u apmc env WOCO_BACKUP_DIR=/var/backups/apmc WOCO_APP_ROOT=/srv/apmc WOCO_DB_NAME=apmc \
  /usr/local/sbin/worldcovers-backup --tag pre-something

sudo -u apmc env WOCO_BACKUP_DIR=/var/backups/apmc WOCO_APP_ROOT=/srv/apmc WOCO_DB_NAME=apmc \
  WOCO_SERVICE=worldcovers-apmc \
  /usr/local/sbin/worldcovers-restore --snapshot <name> --into apmc_rehearsal

sudo -u apmc env WOCO_BACKUP_DIR=/var/backups/apmc WOCO_APP_ROOT=/srv/apmc WOCO_DB_NAME=apmc \
  WOCO_SERVICE=worldcovers-apmc \
  /usr/local/sbin/worldcovers-restore --snapshot <name> --into apmc \
  --i-understand-this-overwrites $(hostname)
```

For BPMC staging, replace every `apmc` in those commands with `bpmc`.
Expected exit code: `0`. A restore without these variables targets the
production defaults (`/srv/woco`, database `worldcovers`) and fails on the
staging server.

**Always restore both halves.** The dump contains the `images` rows but not
the files -- `MEDIA_ROOT` is a directory on disk. A database-only restore gives a
complete-looking catalog with every image link broken.

**Check the snapshot engine and version.** Both hosts now use MariaDB, but
older staging snapshots contain MySQL dumps. The restore tool rejects a
cross-engine restore (`ISSUE-2026-08-10-01`). See [BACKUP.md](BACKUP.md) for
compatibility notes and [database versions](DEPLOY.md#database-versions) for
the current environment status.

## Revision Maintenance

Run the one-time django-reversion baseline after the skip-list code is live.
The order matters because excluded audit/snapshot models should not get
baseline revisions. Run as the instance's `<user>` from its `<root>` (see
[Instances](#instances)); production shown:

```sh
cd /srv/woco
./woco createinitialrevisions --comment "Initial baseline revision."
```

Expected exit code: `0`. The command prints per-model counts.

Run revision pruning manually as needed, for example monthly. No systemd timer
or cron job is installed for *revision pruning* yet (the only timer this project
installs is the backup timer; see [BACKUP.md](BACKUP.md)). Again run as
`<user>` from `<root>`; production shown:

```sh
cd /srv/woco
./woco prune_revisions --dry-run
./woco prune_revisions
```

Expected exit code: `0`. The dry run reports counts and rolls back. The
retention policy lives in `backend/woco/settings.py` as
`REVERSION_PRUNE_RETENTION_DAYS` and `REVERSION_PRUNE_KEEP_PER_OBJECT`.

## Admin Checks

Spot-check these paths after deploys and data refreshes:

- `/admin/`
- `/admin/common/contribution/`
- `/search`
- `/help`

For management command details, see [TOOLS.md](TOOLS.md).

## Runtime Environment

Each instance reads its own files under its `<root>` (see
[Instances](#instances)):

- `<root>/mysql.cnf`: database credentials.
- `<root>/backend/.env`: `DEBUG`, `DJANGO_SECRET_KEY`, and other
  decouple-backed Django settings. Written by `deploy/provision.sh`. This is
  also where the site is chosen: `WOCO_SITE_DIR` (`sites/apmc` or
  `sites/bpmc`; unset means `sites/apmc`), `WOCO_SITE_ROLE`, and
  `WOCO_PRODUCTION_URL`.

For the full picture of which env file lives where and who reads it, see
[BUILD.md](BUILD.md#environment-files).
