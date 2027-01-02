#!/usr/bin/env bash
# Sets up and updates the EdScript Academy CRM (crm.edscriptacademy.com) on the server that already runs the
# Lab of Future CRM. It is a separate copy with its own code, database, logins and secrets, on its own port and pm2
# process. The Lab of Future CRMs (/opt/lof-crm on 8787 = lof-crm, ~/lof-crm-uat on 8788 = lof-crm-uat) are never
# touched. Run as the app user (lofcrm), not root. Safe to run again: data, logins and secrets are kept.
#
#   bash edscript-setup.sh [commit-sha]
#
# Env: ADMIN_EMAIL (first run: the first System Administrator; asks for the password if ADMIN_PASSWORD is unset),
#      ADMIN_NAME, DATA=masters|demo (first run only), DOMAIN (default crm.edscriptacademy.com),
#      LOF_PORT (default 8789), REPO_URL (default https://github.com/laboffuture/CRM_EDUSCRIPT.git)
# Then, once, as root, for the HTTPS certificate and the OpenLiteSpeed proxy (see DEPLOY-CYBERPANEL.md):
#   DOMAIN=crm.edscriptacademy.com LETSENCRYPT_EMAIL=you@example.com LOF_ENV_FILE=/home/lofcrm/edscript-crm-data/env \
#     LOF_PORT=8789 LOF_PROXY=edscriptcrm LOF_NAME=edscript-crm bash /home/lofcrm/edscript-crm/deploy/vps/ssl-certbot.sh
set -euo pipefail
{ # parsed in full before it runs, so updating the checkout can safely replace this file

REF="${1:-}"
DOMAIN="${DOMAIN:-crm.edscriptacademy.com}"
REPO_URL="${REPO_URL:-https://github.com/laboffuture/CRM_EDUSCRIPT.git}"
APP_DIR="$HOME/edscript-crm"
DATA_DIR="$HOME/edscript-crm-data"
STATE_DIR="$DATA_DIR/state"
ENV_FILE="$DATA_DIR/env"
PORT="${LOF_PORT:-8789}"
NAME=edscript-crm
DATA="${DATA:-masters}"
export LOF_APP_DIR="$APP_DIR" LOF_STATE_DIR="$STATE_DIR" LOF_ENV_FILE="$ENV_FILE" LOF_PORT="$PORT" LOF_NAME="$NAME" LOF_BRANCH=main
step() { echo; echo "▶ $*"; }
rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "${1:-40}"; }
db() { (cd "$APP_DIR" && npx wrangler d1 execute lof_crm --local --persist-to "$STATE_DIR" "$@"); }

[ "$(id -u)" != 0 ] || { echo "Run as the app user, e.g.: sudo -u lofcrm -H bash $0"; exit 1; }
command -v pm2 >/dev/null || { echo "pm2 is missing – this script expects the server prepared by server-setup.sh"; exit 1; }

if [ ! -d "$APP_DIR/.git" ]; then
  step "EdScript CRM: first setup"
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    echo "  Port $PORT is already used by another program – run again with LOF_PORT=<free port>"; exit 1
  fi
  git clone --quiet --branch main "$REPO_URL" "$APP_DIR"
  echo "  cloned $REPO_URL (main) into $APP_DIR"
else
  # never deploy another repository's code into this copy
  got=$(git -C "$APP_DIR" remote get-url origin)
  [ "${got%.git}" = "${REPO_URL%.git}" ] || { echo "  $APP_DIR comes from $got, not $REPO_URL – stopping"; exit 1; }
fi

install -d -m 700 "$DATA_DIR" "$STATE_DIR"
if [ ! -f "$ENV_FILE" ]; then
  step "EdScript CRM: settings and secrets ($ENV_FILE)"
  # Own secrets, so sign-ins and two-step codes never carry over between this CRM and the Lab of Future ones
  umask 077
  cat > "$ENV_FILE" <<EOF
# EdScript Academy CRM ($DOMAIN). Read by wrangler (--env-file). Overrides [vars] in wrangler.toml.
# After editing: pm2 restart $NAME   (as $(id -un))
APP_ENV=production
APP_BASE_URL=https://$DOMAIN
INTEGRATION_MODE=auto
ALLOW_IMPERSONATION=false
# Roles that must use two-step sign-in, comma-separated (e.g. "System Administrator,Management"); empty = optional
MFA_REQUIRED_ROLES=
SESSION_IDLE_MINUTES=60
# Never change JWT_SECRET once in use – it signs everyone out and breaks two-step codes
JWT_SECRET=$(rand 64)
WEBSITE_FORM_SECRET=$(rand)
META_VERIFY_TOKEN=$(rand 24)
WHATSAPP_VERIFY_TOKEN=$(rand 24)
EXOTEL_WEBHOOK_TOKEN=$(rand 32)
EOF
  echo "  created with fresh random secrets"
fi

# Code, dependencies, database migrations, (re)start under pm2 and health check – the same steps as the live CRM
# Use the deploy script of the version being installed, not the older one in the checkout, so that its
# safety steps (database copy) already apply to this update
git -C "$APP_DIR" fetch --quiet origin main
DEPLOY_SCRIPT=$(mktemp)
trap 'rm -f "$DEPLOY_SCRIPT"' EXIT
git -C "$APP_DIR" show "${REF:-origin/main}:deploy/vps/remote-deploy.sh" > "$DEPLOY_SCRIPT"
bash "$DEPLOY_SCRIPT" ${REF:+"$REF"} --data "$DATA"

if [ -n "${ADMIN_EMAIL:-}" ]; then
  step "EdScript CRM: administrator $ADMIN_EMAIL"
  email=$(printf '%s' "$ADMIN_EMAIL" | tr 'A-Z' 'a-z' | sed "s/'/''/g")
  found=$(db --json --command "SELECT COUNT(*) AS n FROM staff_auth WHERE email='$email'" 2>/dev/null | grep -o '"n": *[0-9]*' | grep -o '[0-9]*$' || echo 0)
  if [ "${found:-0}" != 0 ]; then
    echo "  exists – left unchanged (reset passwords from the CRM)"
  else
    if [ -z "${ADMIN_PASSWORD:-}" ]; then read -rsp "  Password (10+ characters, letters and numbers; changed at first sign-in): " ADMIN_PASSWORD; echo; fi
    tmp=$(mktemp)
    (cd "$APP_DIR" && ADMIN_PASSWORD="$ADMIN_PASSWORD" node scripts/create-admin.mjs --email "$ADMIN_EMAIL" --name "${ADMIN_NAME:-System Administrator}" --must-change) > "$tmp"
    pm2 stop "$NAME" >/dev/null
    db --file "$tmp" >/dev/null
    rm -f "$tmp"
    pm2 start "$NAME" >/dev/null
    pm2 save >/dev/null
    echo "  created – change the password at first sign-in"
  fi
fi

step "EdScript CRM: background jobs (every 5 minutes)"
CRON_LINE="*/5 * * * * curl -fsS -o /dev/null 'http://127.0.0.1:$PORT/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*'"
( crontab -l 2>/dev/null | grep -vF "127.0.0.1:$PORT/cdn-cgi/handler/scheduled" || true; echo "$CRON_LINE" ) | crontab -
echo "  installed (the Lab of Future CRMs' jobs are kept)"

for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/health" 2>/dev/null && break; sleep 2; done
echo
echo "✔ EdScript CRM is running on 127.0.0.1:$PORT (pm2: $NAME)"
echo "  Next, once, as root – HTTPS certificate and OpenLiteSpeed proxy for https://$DOMAIN:"
echo "  DOMAIN=$DOMAIN LETSENCRYPT_EMAIL=<your e-mail> LOF_ENV_FILE=$ENV_FILE LOF_PORT=$PORT LOF_PROXY=edscriptcrm LOF_NAME=$NAME APP_USER=$(id -un) bash $APP_DIR/deploy/vps/ssl-certbot.sh"
exit 0
}
