#!/usr/bin/env bash
# Updates LOF CRM on the VPS to a commit of the GitHub repository. Run as the app user (default: lofcrm) –
# GitHub Actions calls it over SSH on every push to main; you can also run it by hand. Safe to run again:
# data, logins and secrets are kept, and only new migrations are applied. See DEPLOY-VPS.md.
# The database is copied to $LOF_STATE_DIR/backups before anything changes (the newest 10 copies are kept). If that
# copy cannot be made and checked, nothing is updated and the CRM starts again as it was.
#
#   bash deploy/vps/remote-deploy.sh [commit-sha] [--data masters|demo]
set -euo pipefail
{ # parsed in full before it runs, so the `git reset` below can safely replace this file

APP_DIR="${LOF_APP_DIR:-/opt/lof-crm}"
STATE_DIR="${LOF_STATE_DIR:-/var/lib/lof-crm/state}"
ENV_FILE="${LOF_ENV_FILE:-/etc/lof-crm/env}"
BRANCH="${LOF_BRANCH:-main}"
PORT="${LOF_PORT:-8787}"
BACKUP_DIR="${LOF_BACKUP_DIR:-$STATE_DIR/backups}"
BACKUP_KEEP=10
NAME="${LOF_NAME:-lof-crm}"   # pm2 process name – lof-crm-uat for the UAT copy
REF=""; DATA="masters"
while [ $# -gt 0 ]; do
  case "$1" in
    --data) DATA="$2"; shift 2 ;;
    *) REF="$1"; shift ;;
  esac
done
export LOF_STATE_DIR="$STATE_DIR" LOF_ENV_FILE="$ENV_FILE" LOF_PORT="$PORT" LOF_NAME="$NAME" WRANGLER_SEND_METRICS=false CI=1

cd "$APP_DIR"
step() { echo; echo "▶ $*"; }
[ -r "$ENV_FILE" ] || { echo "Missing $ENV_FILE – run deploy/vps/server-setup.sh first"; exit 1; }

# Copies one database file and checks the copy: it must be sound and hold the same number of records
backup_db() {
  node --experimental-sqlite --no-warnings - "$1" "$2" <<'JS'
const { DatabaseSync } = require('node:sqlite');
const [from, to] = process.argv.slice(2);
const count = (db) => (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='docs'").get() ? db.prepare('SELECT COUNT(*) n FROM docs').get().n : 0);
const live = new DatabaseSync(from);
live.exec('PRAGMA busy_timeout=10000');
live.prepare('VACUUM INTO ?').run(to); // includes changes still waiting in the -wal file
const copy = new DatabaseSync(to, { readOnly: true });
const check = copy.prepare('PRAGMA integrity_check').get().integrity_check;
if (check !== 'ok') throw new Error('the copy is damaged: ' + check);
if (count(live) !== count(copy)) throw new Error('the copy is incomplete');
console.log('  ' + to + ' (' + count(copy) + ' records)');
JS
}
backup_all() {
  local db out stamp
  stamp=$(date -u +%Y%m%d-%H%M%S)
  install -d -m 700 "$BACKUP_DIR" || return 1
  for db in "${DBS[@]}"; do
    out="$BACKUP_DIR/crm-$stamp-$(basename "$db" .sqlite | cut -c1-8).sqlite"
    (umask 077; backup_db "$db" "$out") || { rm -f "$out"; return 1; }
    BACKUPS+=("$out")
  done
}
on_error() {
  echo; echo "✘ The update failed and the CRM may be stopped."
  if [ "${#BACKUPS[@]}" -gt 0 ]; then
    echo "  Database copy from before the update: ${BACKUPS[*]}"
    echo "  To go back to it, see \"Restore the copy made before an update\" in DEPLOY-VPS.md"
  fi
}
DBS=(); BACKUPS=()

step "Checking for updates"
git fetch --quiet origin "$BRANCH"
PREVIOUS=$(git rev-parse HEAD)

step "Stopping the CRM"
pm2 stop "$NAME" >/dev/null 2>&1 && echo "  stopped" || echo "  not running yet"

step "Database copy"
if [ -d "$STATE_DIR/v3/d1" ]; then
  while IFS= read -r f; do DBS+=("$f"); done < <(find "$STATE_DIR/v3/d1" -name '*.sqlite' ! -name 'metadata*')
fi
if [ "${#DBS[@]}" = 0 ]; then
  echo "  no database yet"
elif ! backup_all; then
  echo "✘ The database could not be copied (enough disk space?) – nothing was updated"
  pm2 start "$NAME" >/dev/null && echo "  the CRM is running again as before" || echo "  start it with: pm2 start $NAME"
  exit 1
else
  ls -1t "$BACKUP_DIR"/crm-*.sqlite | tail -n +$((BACKUP_KEEP + 1)) | while IFS= read -r f; do rm -f "$f"; done
fi
trap on_error ERR

step "Code"
echo "  previous version: $PREVIOUS"
git reset --hard --quiet "${REF:-origin/$BRANCH}"
git clean -fdq -e node_modules -e .wrangler
git log -1 --format='  %h %s (%an, %ar)'

step "Dependencies"
npm ci --no-audit --no-fund --loglevel=error

step "Frontend"
node scripts/patch-frontend.mjs

step "Database"
mkdir -p "$STATE_DIR"
seeded=$(npx wrangler d1 execute lof_crm --local --persist-to "$STATE_DIR" --json \
  --command "SELECT COUNT(*) AS n FROM d1_migrations WHERE name='0002_seed.sql'" 2>/dev/null | grep -o '"n": *[0-9]*' | grep -o '[0-9]*$' || true)
if [ "${seeded:-0}" = 0 ]; then
  # First setup only: the committed seed holds demo logins with a published password, so it is always rebuilt.
  # masters = branches, programmes, fees, staff (random passwords) and settings; demo = the prototype's sample data.
  if [ "$DATA" = demo ]; then
    DEMO_PASSWORD="Lof-$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 12)7"
    DEMO_PASSWORD="$DEMO_PASSWORD" node scripts/build-seed.mjs
    echo "  demo staff password (shown once): $DEMO_PASSWORD"
  else
    node scripts/build-seed.mjs --masters-only
  fi
fi
npx wrangler d1 migrations apply lof_crm --local --persist-to "$STATE_DIR"
git checkout --quiet -- migrations   # keep the working tree identical to the commit

step "Starting the CRM"
pm2 startOrReload deploy/vps/ecosystem.config.cjs --update-env >/dev/null
pm2 save >/dev/null

step "Health check"
for _ in $(seq 1 30); do
  if body=$(curl -fsS "http://127.0.0.1:$PORT/health" 2>/dev/null); then echo "  $body"; echo; echo "✔ LOF CRM updated"; exit 0; fi
  sleep 2
done
echo "✘ /health did not answer – last log lines:"; pm2 logs "$NAME" --lines 40 --nostream || true
on_error
exit 1
}
