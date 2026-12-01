# Deployment

This document describes the secure hosted deploy flow for WorldCovers.

WorldCovers hosted deployments target Ubuntu 24.04 LTS servers. The deploy
pipeline assumes systemd, nginx, MariaDB, Node 22, uv, and Python 3.13 on a
host laid out as described below. `deploy/provision.sh` is the supported path
for creating that host profile; it is not a generic Linux provisioning script.

Source of truth:

- [Deploy Flow](#deploy-flow) below: the manual steps for `woco.dev` and
  `hellowoco.app`
- [BUILD.md](BUILD.md#verification): the checks that must pass before a deploy
- `deploy/provision.sh`: one-time Ubuntu 24.04 root host build (see below)
- `deploy/deploy.sh`: unprivileged app build and migration steps
- `deploy/worldcovers.service`: gunicorn systemd service definition
- `deploy/worldcovers-apply-unit.sh`: staging-only root-owned unit helper

## Database Versions

MariaDB is the intended server family for every environment. The versions are
not yet aligned. Status recorded on 2026-09-13:

| Environment | Current evidence | Planned change |
|---|---|---|
| Former CI (historical) | Staging deploys and PRs targeting `staging` used `mariadb:12.3`. Production deploys and other PRs used `mariadb:10.11`. PR #227 removed these workflows. | Checks now run manually; see [verification](BUILD.md#verification). |
| Local workspace | MariaDB 12.2.2 was observed locally; setup does not enforce a release series. | No local upgrade has been made as part of this work. |
| Staging, `woco.dev` | Migration from MySQL to MariaDB LTS completed successfully, confirmed by the operator. The migration procedure targeted 12.3. | Align provisioning with the selected LTS series. |
| Production, `hellowoco.app` | MariaDB was reported; prior deployment records give 10.11.14. | A separate upgrade is planned. Completion is not confirmed. |

Provisioning installs MariaDB server, client, and development packages from
the host's configured apt repositories. It does not pin a release series or
configure the MariaDB 12.3 repository. It stops if an installed MySQL server
is detected. App deployment does not upgrade the database server.

The staging migration used a dump and reload into a fresh MariaDB data
directory, with the existing Linode server snapshot available for rollback.
Older staging backups still contain MySQL dumps. Keep the restore engine
checks when handling those dumps; the successful migration does not make
old backups directly compatible with MariaDB.

## Provisioning vs Deploying

Two scripts, two distinct jobs. Do not confuse them:

- `deploy/provision.sh` -- **build the host, once, as root.** Installs system
  packages (nginx, MariaDB, Node, certbot, build tools), creates the `wocod`
  service user, installs uv/Python, creates the MariaDB database and user,
  writes `mysql.cnf` and `backend/.env` (with generated secrets), and
  installs the systemd unit, sudoers drop-in, nginx site, and firewall. It
  finishes by calling `deploy.sh` once. It is idempotent. Use it only for
  first-time host provisioning or deliberate host rebuilds.
- `deploy/deploy.sh` -- **build the app, every release, as `wocod`
  (unprivileged).** Only `uv sync`, migrate, frontend build, collectstatic.
  No apt, no user creation, no MariaDB, no nginx, no root. This is what CI runs
  on every deploy, and what `./woco setup prod` aliases.

The privilege boundary is deliberate: per-release deploys never need root, so
a compromised CI key cannot touch the OS, MariaDB, or nginx. Provisioning is a
separate, rare, root-only event.

## Provisioning A Fresh Host

Run this only on a fresh Ubuntu 24.04 host. The repo must exist at
`/srv/woco` before the script starts, and the script must run as `root`.
Expected exit code: `0`.

```sh
git clone <repo-url> /srv/woco
WOCO_HOSTNAME=woco.dev WOCO_REPO_REF=staging /srv/woco/deploy/provision.sh
```

For production, set `WOCO_HOSTNAME=hellowoco.app` and
`WOCO_REPO_REF=main`. The script creates or reuses the `wocod` service user,
writes `/srv/woco/mysql.cnf`, writes `/srv/woco/backend/.env`, installs the
systemd unit, installs nginx, and runs `deploy/deploy.sh` once as `wocod`.

The script does not issue TLS certificates. After DNS points at the host, run
certbot as `root`:

```sh
certbot --nginx -d woco.dev --redirect -m <you@example.com> --agree-tos -n
```

Use the production hostname in that command when provisioning production.

## Hosts

Production (`hellowoco.app`) keeps one single-instance checkout at `/srv/woco`,
owned by `wocod:wocod`.

The staging host (`woco.dev`) co-hosts two isolated instances deploying from
`staging`: APMC staging (`woco.dev`) under `apmc` at `/srv/apmc` and BPMC
staging (`uk.woco.dev`) under `bpmc` at `/srv/bpmc`. Deploys run over SSH as
each instance's service user; nothing deploys as `root`.

```text
staging (APMC):
  host: woco.dev
  user: apmc
  root: /srv/apmc
  branch: staging
  service: worldcovers-apmc (127.0.0.1:8000)
  database: apmc (apmc@localhost; grants on apmc.*, test_apmc.*, apmc\_%.*)
  site pack: /srv/apmc/sites/apmc
  backups: /var/backups/apmc (worldcovers-backup-apmc.timer, 02:30 UTC)
  unit updates: manual root apply only

staging (BPMC):
  host: uk.woco.dev (same server as woco.dev)
  user: bpmc
  root: /srv/bpmc
  branch: staging
  service: worldcovers-bpmc (127.0.0.1:8001)
  database: bpmc (bpmc@localhost; grants on bpmc.*, test_bpmc.*, bpmc\_%.*)
  site pack: /srv/bpmc/sites/bpmc (WOCO_SITE_ROLE=staging, WOCO_PRODUCTION_URL=)
  backups: /var/backups/bpmc (worldcovers-backup-bpmc.timer, 03:00 UTC)
  unit updates: manual root apply only

production (APMC):
  host: hellowoco.app
  user: wocod
  root: /srv/woco
  branch: main
  service: worldcovers (127.0.0.1:8000)
  database: worldcovers
  unit updates: manual root apply only
```

On the co-hosted staging server, keep `log_format worldcovers_safe` once in
`/etc/nginx/conf.d/worldcovers-log-format.conf` so multiple site files
(`/etc/nginx/sites-available/apmc` and `/etc/nginx/sites-available/bpmc`) do
not duplicate the directive and fail `nginx -t`. Keep `SESSION_COOKIE_DOMAIN`
and `CSRF_COOKIE_DOMAIN` unset (`None`, host-only) so sessions never cross
between `woco.dev` and `uk.woco.dev`.

Expected checkout layout (under `/srv/apmc`, `/srv/bpmc`, or `/srv/woco`):

```text
<root>/
  backend/
  deploy/
  frontend/
  sites/
  tools/
  mysql.cnf
  backend/.env
  .venv/
```

## Serving A Second Hostname

`hellowoco.app` remains the production address. As checked on 2026-11-25,
`americanpostmarkcatalog.org` and its `www.` form redirect there. Track the
cutover plan and date in [T105](https://trello.com/c/ef4xlfpW).

`DJANGO_APP_EXTRA_HOSTNAMES` (comma-separated, empty by default) lets one host
answer on more names than `DJANGO_APP_HOSTNAME`, with the same site behind
each (Trello T105: americanpostmarkcatalog.org next to hellowoco.app). Each
extra name goes into `ALLOWED_HOSTS` (with its `www.` form),
`CSRF_TRUSTED_ORIGINS` and `CORS_ALLOWED_ORIGINS` (bare name, https). Entries
must be plain hostnames: `*`, a leading dot, a scheme or a port refuses to
start. Emails, sign-up links, the from-address and the site role stay on
`DJANGO_APP_HOSTNAME`. Sessions are per name: signing in on one name does not
sign you in on the other. Django's HSTS header (`includeSubDomains`,
`preload`) then covers the new domain too: every future subdomain of it must
serve HTTPS. Do not submit it to the browser preload list.

If T105 calls for serving both names directly, use this order as `root`:

1. Add `DJANGO_APP_EXTRA_HOSTNAMES=americanpostmarkcatalog.org` to
   `/srv/woco/backend/.env`, then `systemctl restart worldcovers`.
2. Add `americanpostmarkcatalog.org www.americanpostmarkcatalog.org` to every
   `server_name` line of the live nginx site, then `nginx -t` and
   `systemctl reload nginx`.
3. Point DNS for both names at this host, DNS only (not proxied), same A and
   AAAA as the primary, and delete the temporary Cloudflare redirect rules
   for them.
4. Run `certbot certificates` and note the existing certificate's name and
   domains (2026-10-30: hellowoco.app, www.hellowoco.app). Re-issue it with
   those domains plus the two new ones:

```sh
certbot --nginx --cert-name hellowoco.app -d hellowoco.app -d www.hellowoco.app \
  -d americanpostmarkcatalog.org -d www.americanpostmarkcatalog.org
```

HTTPS on the new name fails between steps 3 and 4, so run them together at a
quiet hour. Check from outside: `curl -sI https://americanpostmarkcatalog.org/`
answers 200 with no redirect, and hellowoco.app still answers 200.

Undo: empty the variable and restart, then point the new name somewhere else
in DNS (back to the Cloudflare redirect rules, proxied), or it answers 400.
nginx and the certificate can keep the extra names.

## Deploy Flow

Deploys have been manual since the 2026-10-30 GitHub incident. GitHub Actions
was disabled for the repository, and [PR #227](https://github.com/CoverCensus/worldcovers/pull/227)
removed the workflow files on 2026-11-02. A maintainer runs the steps below
after the PR has merged. Restoring automatic deploys requires new workflow
files, new deploy keys, and a required-status-check rule on `main` and
`staging`.

Before deploying, run the verification checks locally on the exact commit
that merged: the fingerprint scan, dependency audits, lint, type checks,
tests, and build for the frontend; the tools pytest suite, Django system
checks, and the `common` test suite for the backend. Use MariaDB `12.3` when
checking a `staging` deploy and `10.11` for production. See
[BUILD.md](BUILD.md#verification) for the commands. Deploy only if every
check passes.

Deploy `staging` to `woco.dev` (APMC) and `uk.woco.dev` (BPMC) for testing,
and `main` to `hellowoco.app` for regular catalog and Editor work. Run one
deployment at a time. Verify `GET /api/v2/site/`:

- `woco.dev`: `role="staging"`, `site_code="apmc"`, `production_url="https://hellowoco.app"`.
- `uk.woco.dev`: `role="staging"`, `site_code="bpmc"`, `production_url=""`.
- `hellowoco.app`: `role="production"`, `site_code="apmc"`, `production_url="https://hellowoco.app"`.

APMC staging deploy over SSH as `apmc` on `woco.dev`:

```sh
git -C /srv/apmc fetch origin
git -C /srv/apmc reset --hard origin/staging
git -C /srv/apmc clean -fd backend/common/migrations
sudo -n /bin/systemctl stop worldcovers-apmc
cd /srv/apmc && ./deploy/deploy.sh
sudo -n /bin/systemctl start worldcovers-apmc
```

BPMC staging deploy over SSH as `bpmc` on `woco.dev`:

```sh
git -C /srv/bpmc fetch origin
git -C /srv/bpmc reset --hard origin/staging
git -C /srv/bpmc clean -fd backend/common/migrations
sudo -n /bin/systemctl stop worldcovers-bpmc
cd /srv/bpmc && ./deploy/deploy.sh
sudo -n /bin/systemctl start worldcovers-bpmc
```

Production deploy over SSH as `wocod` on `hellowoco.app`:

```sh
git -C /srv/woco fetch origin
git -C /srv/woco reset --hard origin/main
git -C /srv/woco clean -fd backend/common/migrations
diff -q /srv/woco/deploy/worldcovers.service /etc/systemd/system/worldcovers.service
sudo -n /bin/systemctl stop worldcovers
cd /srv/woco && ./deploy/deploy.sh
sudo -n /bin/systemctl start worldcovers
```

Run the commands in order and stop at the first failure. If the production
unit files differ, leave the service running while a root operator reviews
the difference. If a step fails after the service stops, the operator must
resolve the failure, start the service, and check `systemctl is-active
worldcovers`. Recovery of code or database migrations is manual.

## What deploy/deploy.sh Does

Run from repo root on the server:

```sh
./deploy/deploy.sh
```

`./woco setup prod` is a thin alias for this same script, for symmetry with
`./woco setup dev`. It runs the build steps only, never provisioning -- see
[Provisioning vs Deploying](#provisioning-vs-deploying) above.

Expected exit code: `0`.

Steps:

1. Source `frontend/.env` if present, exporting its variables for the
   frontend build (Vite build-time settings; optional, not in git).
2. `uv sync --no-dev --frozen`
3. `uv run python backend/manage.py migrate --noinput`
4. `uv run python backend/manage.py createcachetable`
5. `cd frontend && npm ci && npm run build`
6. `uv run python backend/manage.py collectstatic --noinput`

The account rate limits use `account_rate_cache` in MariaDB so all workers
share limits. Create the cache table before starting the new code. The
nginx -> Gunicorn topology trusts one proxy hop; keep Gunicorn bound to
loopback and preserve nginx's appended client address. Do not add another
proxy without reviewing this setting.

Django development access logs omit query strings. The nginx template also
omits query strings and Referer from access logs so reset
and verification links do not expose their tokens. An existing host needs
this nginx change applied and checked with `nginx -t`; `deploy.sh` does not
replace live nginx configuration. Keep the safe format in its HTTPS server
block too. Account responses include `X-Request-ID`, which links a reported
error to the account log. These logs record operation, outcome, status, and
duration without credentials or email addresses. SMTP has a five-second
socket timeout; the frontend HTTP timeout is ten seconds.

The script does not stop, start, or restart systemd. The caller owns service
lifecycle.

For the manual (non-CI) deploy sequence, see
[RUNBOOK.md](RUNBOOK.md#manual-deploy).

## Sudoers

Production (`hellowoco.app`) allows only service stop and start:

```text
wocod ALL=(ALL) NOPASSWD: /bin/systemctl stop worldcovers
wocod ALL=(ALL) NOPASSWD: /bin/systemctl start worldcovers
```

Staging (`woco.dev`) isolates each instance to its own unit in
`/etc/sudoers.d/apmc-deploy` and `/etc/sudoers.d/bpmc-deploy`:

```text
apmc ALL=(ALL) NOPASSWD: /bin/systemctl stop worldcovers-apmc
apmc ALL=(ALL) NOPASSWD: /bin/systemctl start worldcovers-apmc

bpmc ALL=(ALL) NOPASSWD: /bin/systemctl stop worldcovers-bpmc
bpmc ALL=(ALL) NOPASSWD: /bin/systemctl start worldcovers-bpmc
```

Do not grant direct deploy sudo access to `/usr/bin/install`,
`/bin/systemctl daemon-reload`, or another instance's service unit.

## Staging Unit Helper

Install or refresh the helper as root on `woco.dev`:

```sh
cd /srv/woco
install -o root -g root -m 0755 deploy/worldcovers-apply-unit.sh /usr/local/sbin/worldcovers-apply-unit
visudo -cf /etc/sudoers.d/wocod-deploy
```

Expected exit code: `0`.

The helper validates `/srv/woco/deploy/worldcovers.service`, runs
`systemd-analyze verify`, installs to `/etc/systemd/system/worldcovers.service`,
and runs `systemctl daemon-reload`.

The helper is staging-only. It is intentionally not part of the production
sudoers policy.

## Production Manual Unit Apply

When production deploy blocks because the unit changed, review the diff and run
as root on `hellowoco.app`:

```sh
diff -u /etc/systemd/system/worldcovers.service /srv/woco/deploy/worldcovers.service
systemd-analyze verify /srv/woco/deploy/worldcovers.service
install -m 644 /srv/woco/deploy/worldcovers.service /etc/systemd/system/worldcovers.service
systemctl daemon-reload
systemctl restart worldcovers
systemctl status worldcovers
```

Expected exit code: `0`.

## Deploy Key Rotation

Generate separate keys for the two deploy boundaries:

```sh
ssh-keygen -t ed25519 -C worldcovers-actions-staging -f worldcovers-actions-staging
ssh-keygen -t ed25519 -C worldcovers-actions-prod -f worldcovers-actions-prod
```

Install only `worldcovers-actions-staging.pub` for
`wocod@woco.dev`. Install only `worldcovers-actions-prod.pub` for
`wocod@hellowoco.app`.

These key pairs are only needed if automatic deploys are restored; while
deploys are manual, each maintainer uses their own SSH key as `wocod`. If
Actions is restored, store the private keys as repository secrets
(`STAGING_DEPLOY_SSH_KEY`, `PROD_DEPLOY_SSH_KEY`) and, after both new deploys
succeed, remove every older automation public key from all server
`authorized_keys` files, including root on staging if one was added there.

## SSH Policy

Production should set:

```text
PermitRootLogin no
```

Staging should set `PermitRootLogin no` after `wocod` deploys work. Use
`PermitRootLogin prohibit-password` only while recovering or provisioning the
host.

## Review Checklist For Deploy PRs

Use this checklist on any PR that changes workflows, SSH users, hosts, sudoers,
deploy keys, branch routing, or systemd files:

- Separate deploy keys per host and privilege boundary.
- Never promote a CI key from service-account access to root access.
- Avoid shared secrets across environments.
- Treat systemd unit updates as privileged infrastructure changes.
- Make production fail closed before stopping the service.
- Keep the repo and generated text ASCII-only.

## Troubleshooting

Check service state:

```sh
sudo systemctl status worldcovers
sudo journalctl -u worldcovers -f
```

Check deploy prerequisites:

```sh
cd /srv/woco
uv --version
node --version
npm --version
test -f mysql.cnf
test -f backend/.env
```

If a page returns 502, inspect the systemd journal first. Look for gunicorn
worker timeouts, Python tracebacks, missing environment values, or failed
database connections.
