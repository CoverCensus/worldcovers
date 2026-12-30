# Catalog Color Repair and Consolidation

A maintainer with server access runs these commands. An AI assistant must not
connect to either server.

## Files

- `sites/apmc/color_consolidation.csv`: approved APMC 80 -> 11 rule table (T158).
- `tools/consolidate_colors.py`: one-command runner (census, ID-bound mapping,
  `before` hash check, dry run, `dry` check, optional `--commit`, `after` check,
  and display-hex check). Logs go under ignored `tools/wip/color-consolidation/`.
- `tools/build_color_mapping.py`: builds a site's ID-bound mapping CSV (matches
  hyphens/spaces like `BLUE-GREEN` == `BLUE GREEN`; fails closed on unknown Colors).
- `backend/common/management/commands/repair_catalog_colors.py`: underlying
  command (`--note-old-color` appends `Original color: <old name>` to `desc` /
  `description` on all merged Markings, Covers, open new Submissions, and
  unapplied new `CatalogSourceItem` rows).
- `tools/check_catalog_colors.py`: read-only SHA-256 verification before/after.

Local tests:

```sh
.venv/bin/pytest tools/tests/test_build_color_mapping.py
DEBUG=True .venv/bin/python backend/manage.py test common.tests.test_repair_catalog_colors --keepdb --noinput
```

## APMC Staging (`woco.dev`)

`woco.dev` runs under user `apmc` at `/srv/apmc`, service `worldcovers-apmc`,
DB `apmc` (`uk.woco.dev` / `bpmc` is untouched). Deploy `staging` first, then:

```sh
sudo -n /bin/systemctl stop worldcovers-apmc
sudo -u apmc env WOCO_BACKUP_DIR=/var/backups/apmc WOCO_APP_ROOT=/srv/apmc WOCO_DB_NAME=apmc \
  /usr/local/sbin/worldcovers-backup --tag pre-color-consolidation

# Preview (dry run + checks)
sudo -u apmc -H bash -lc 'cd /srv/apmc && .venv/bin/python tools/consolidate_colors.py'

# Apply (commit + checks)
sudo -u apmc -H bash -lc 'cd /srv/apmc && .venv/bin/python tools/consolidate_colors.py --commit'

sudo -n /bin/systemctl start worldcovers-apmc
```

Verify `GET https://woco.dev/api/v2/colors/` returns the 11 kept Colors and
spot-check Search, Marking detail (`Original color: ...` in `desc`), and
pending Submissions.

## APMC Production (`hellowoco.app`, after staging acceptance)

Deploy the verified `main` revision to `/srv/woco` first, then:

```sh
sudo -n /bin/systemctl stop worldcovers
sudo -u wocod /usr/local/sbin/worldcovers-backup --tag pre-color-consolidation
SNAP=$(basename "$(sudo -u wocod readlink /var/backups/woco/latest)")
sudo -u wocod /usr/local/sbin/worldcovers-backup --verify-only "$SNAP"

# Preview (dry run + checks)
sudo -u wocod -H bash -lc 'cd /srv/woco && .venv/bin/python tools/consolidate_colors.py'

# Apply (commit + checks)
sudo -u wocod -H bash -lc 'cd /srv/woco && .venv/bin/python tools/consolidate_colors.py --commit'

sudo -n /bin/systemctl start worldcovers
```

If verification fails after `--commit`, keep writes stopped and restore the
verified snapshot (DB + media):

```sh
sudo -u wocod /usr/local/sbin/worldcovers-restore --snapshot "$SNAP" --into worldcovers --i-understand-this-overwrites "$(hostname)"
```
