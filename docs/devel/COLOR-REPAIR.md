# Catalog Color Repair and Consolidation

A maintainer with server access runs these commands. An AI assistant must not
connect to either server. Use account 1 (`--actor 1`).

## Files and release

- `sites/apmc/color_consolidation.csv`: tracked canonical APMC rule table
  (80 Colors -> 11 kept, 69 merged; Trello T158).
- `tools/build_color_mapping.py`: builds a site-specific ID-bound mapping CSV
  from a host's live `--report` CSV and a rule table. Fails closed if the host
  contains any unlisted Color or missing merge target.
- `backend/common/management/commands/repair_catalog_colors.py`: reports,
  dry-runs, and commits Color merges/nulls across `Marking`, `Cover`
  (including recycle-binned rows), `MarkingVersion`, `CoverVersion`,
  `Submission`, and unapplied `CatalogSourceItem` rows. Pass `--note-old-color`
  for shade consolidation to append `Original color: <old name>` to `desc`
  (and `Cover.description`) on all merged records.
- `tools/check_catalog_colors.py`: tracked read-only database hash checks.
  Its output file holds hashes and affected IDs, not a database backup.
  Set `T65_NOTE_OLD_COLOR=1` when checking a `--note-old-color` run.

Never reuse one site's mapping CSV or `check.json` on another site: `woco.dev`
and `hellowoco.app` have independent `Color` primary keys (`color_id`) and can
have different live rows. Operator CSVs and run logs belong under ignored
`tools/wip/`.

Deploy code and docs through `staging` to `woco.dev` first (`uk.woco.dev` BPMC
is separate and untouched). After `woco.dev` passes and is accepted, roll the
code onto `main` (either a focused cherry-pick PR onto `main` or the standard
`promote/staging-YYYY-MM-DD` linear-history PR per `AGENTS.md`), verify locally
against MariaDB 10.11, and run the production steps on `hellowoco.app`.

Local test command (requires the local MariaDB test database):

```sh
DEBUG=True .venv/bin/python backend/manage.py test common.tests.test_repair_catalog_colors --keepdb --noinput
```

## APMC Staging (`woco.dev`): prepare and pause writes

`woco.dev` runs under user `apmc` at `/srv/apmc` with service
`worldcovers-apmc` and database `apmc` (see [DEPLOY.md](DEPLOY.md#hosts) and
[RUNBOOK.md](RUNBOOK.md#instances)). Leave `worldcovers-bpmc` (`uk.woco.dev`)
untouched.

After deploying `staging` to `/srv/apmc` (with `worldcovers-apmc` stopped),
take a tagged staging backup and open an `apmc` shell:

```sh
sudo -n /bin/systemctl stop worldcovers-apmc
sudo -u apmc env WOCO_BACKUP_DIR=/var/backups/apmc WOCO_APP_ROOT=/srv/apmc WOCO_DB_NAME=apmc \
  /usr/local/sbin/worldcovers-backup --tag pre-color-consolidation

sudo -u apmc -H bash
cd /srv/apmc
git rev-parse HEAD
mkdir -p tools/wip/color-consolidation
export T65_RUN_DIR=$(mktemp -d /srv/apmc/tools/wip/color-consolidation/staging-run.XXXXXX)
export T65_MAPPING="$T65_RUN_DIR/staging.csv"
export T65_STATE="$T65_RUN_DIR/check.json"
export T65_NOTE_OLD_COLOR=1
printf '%s\n' "$T65_RUN_DIR"
```

Keep that directory path and continue with the shared steps below.

## Shared steps: census, build map, dry run, commit, check

Run each block separately. Stop on any error; do not continue to `--commit`
after a failed check. Run from `<root>` (`/srv/apmc` on staging, `/srv/woco`
on production) as the instance user (`apmc` or `wocod`).

1. Check actor 1, run the live census, build the site CSV, and record `before`
   hashes:

```sh
.venv/bin/python backend/manage.py shell -c 'from django.contrib.auth import get_user_model; u = get_user_model().objects.get(pk=1); assert u.is_active and u.is_superuser; print("Actor 1 is an active administrator")'
.venv/bin/python backend/manage.py repair_catalog_colors --report "$T65_RUN_DIR/before.csv" --no-color > "$T65_RUN_DIR/report.log"
test -s "$T65_RUN_DIR/before.csv"
.venv/bin/python tools/build_color_mapping.py --rules sites/apmc/color_consolidation.csv --report "$T65_RUN_DIR/before.csv" --output "$T65_MAPPING"
T65_PHASE=before .venv/bin/python backend/manage.py shell -c 'import runpy; runpy.run_path("tools/check_catalog_colors.py", run_name="__main__")'
```

`build_color_mapping.py` prints the exact merge count `N` (69 when all 80
colors exist on the host) and exits non-zero if any live Color is absent from
`sites/apmc/color_consolidation.csv`. Export `T65_EXPECT=<N>` using that exact
printed count. The last command must print `PASS: before`.

2. Run the dry run and prove nothing changed:

```sh
export T65_EXPECT=69  # replace with the exact count printed by build_color_mapping.py
.venv/bin/python backend/manage.py repair_catalog_colors --mapping "$T65_MAPPING" --expect "$T65_EXPECT" --actor 1 --note-old-color --no-color > "$T65_RUN_DIR/dry-run.log"
cat "$T65_RUN_DIR/dry-run.log"
T65_PHASE=dry .venv/bin/python backend/manage.py shell -c 'import runpy; runpy.run_path("tools/check_catalog_colors.py", run_name="__main__")'
```

Expect `would repair <N> colour row(s)` and `PASS: dry`. A conflicting
`Submission` (`color` and `color_id` disagree) stops the operation; resolve it
before proceeding.

3. Commit the consolidation and verify the exact result:

```sh
.venv/bin/python backend/manage.py repair_catalog_colors --mapping "$T65_MAPPING" --expect "$T65_EXPECT" --actor 1 --note-old-color --commit --no-color > "$T65_RUN_DIR/commit.log"
cat "$T65_RUN_DIR/commit.log"
T65_PHASE=after .venv/bin/python backend/manage.py shell -c 'import runpy; runpy.run_path("tools/check_catalog_colors.py", run_name="__main__")'
.venv/bin/python backend/manage.py repair_catalog_colors --report "$T65_RUN_DIR/after.csv" --no-color > "$T65_RUN_DIR/after.log"
.venv/bin/python backend/manage.py set_color_display_hex --dry-run
```

Expect `repaired <N> colour row(s)`, `Color: 11 rows checked`, and
`PASS: after`. All 11 kept Colors should already have hex values. Do not rerun
a successful commit (deleted source IDs no longer exist). If `--commit` raises
an error, its transaction rolls back automatically.

4. Leave the app user shell and start the service:

```sh
# Staging (woco.dev):
exit
sudo -n /bin/systemctl start worldcovers-apmc
sudo systemctl is-active worldcovers-apmc
```

In the browser and API (`GET /api/v2/colors/`), confirm only the 11 canonical
Colors appear, affected Markings display `Original color: <old name>` in
`desc`, and pending Submissions and Record History work. Staging acceptance is
required before touching production.

## Production (`hellowoco.app`): only after staging acceptance

`hellowoco.app` runs under user `wocod` at `/srv/woco` with service
`worldcovers` and database `worldcovers`. Deploy the verified `main` revision
first, then check backup tools before stopping the service:

```sh
sudo test -x /usr/local/sbin/worldcovers-backup
sudo test -x /usr/local/sbin/worldcovers-restore
```

Stop writes, take a tagged full DB + media backup, and verify it before
opening the `wocod` shell:

```sh
sudo -n /bin/systemctl stop worldcovers
sudo -u wocod /usr/local/sbin/worldcovers-backup --tag pre-color-consolidation
sudo -u wocod cat /var/backups/woco/STATUS.json
SNAP=$(basename "$(sudo -u wocod readlink /var/backups/woco/latest)")
printf 'Snapshot: %s\n' "$SNAP"
sudo -u wocod /usr/local/sbin/worldcovers-backup --verify-only "$SNAP"
```

Do not proceed without a passing `--verify-only` check. On backup failure,
restart `worldcovers` without applying changes.

Then open the `wocod` shell and run the shared steps above:

```sh
sudo -u wocod -H bash
cd /srv/woco
git rev-parse HEAD
mkdir -p tools/wip/color-consolidation
export T65_RUN_DIR=$(mktemp -d /srv/woco/tools/wip/color-consolidation/production-run.XXXXXX)
export T65_MAPPING="$T65_RUN_DIR/production.csv"
export T65_STATE="$T65_RUN_DIR/check.json"
export T65_NOTE_OLD_COLOR=1
printf '%s\n' "$T65_RUN_DIR"
```

After `PASS: after`, exit the `wocod` shell, start `worldcovers`, verify
`GET /api/v2/colors/` and the browser UI, and record the result on Trello T158.

On verification failure after a committed production run, keep writes stopped
and restore the verified pre-repair snapshot (database and media together) from
your operator shell:

```sh
sudo -u wocod /usr/local/sbin/worldcovers-restore --snapshot SNAPSHOT_NAME --into worldcovers --i-understand-this-overwrites "$(hostname)"
```
