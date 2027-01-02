# Hosting the CRM at crm.edscriptacademy.com (CyberPanel)

The EdScript Academy CRM runs on the CyberPanel server **82.112.227.203**, which also runs the Lab of Future CRM
(`crm.laboffuture.com` and `uat.crm.laboffuture.com`). It is a **separate copy** with its own code, database,
logins and secrets, so the two never share data or sign-ins:

| | Lab of Future (untouched) | EdScript Academy |
|---|---|---|
| Code | `/opt/lof-crm`, `~lofcrm/lof-crm-uat` | `/home/lofcrm/edscript-crm` (from github.com/laboffuture/CRM_EDUSCRIPT, `main`) |
| Database + settings | `/var/lib/lof-crm/state`, `/etc/lof-crm/env` | `/home/lofcrm/edscript-crm-data/state`, `/home/lofcrm/edscript-crm-data/env` |
| Port · pm2 process | 8787 `lof-crm` · 8788 `lof-crm-uat` | **8789 `edscript-crm`** |
| OpenLiteSpeed proxy name | `lofcrm` · `lofcrmuat` | `edscriptcrm` |

```
Browser ─▶ OpenLiteSpeed :443 (Let's Encrypt) ─▶ 127.0.0.1:8789 edscript-crm (pm2) ─▶ SQLite ~lofcrm/edscript-crm-data/state
```

> **Do not run `deploy/vps/server-setup.sh` or `remote-deploy.sh` without the variables below on this server** –
> their defaults are the Lab of Future CRM's folders and would redeploy that CRM.

## Already done

- DNS: `crm.edscriptacademy.com` → 82.112.227.203 (GoDaddy DNS).
- CyberPanel website `crm.edscriptacademy.com` created.

## 1. Install the CRM (SSH, about 3–5 minutes)

Log in to the server over SSH as root, then:

```bash
sudo -u lofcrm -H bash -c 'cd ~ && curl -fsSL https://raw.githubusercontent.com/laboffuture/CRM_EDUSCRIPT/main/deploy/vps/edscript-setup.sh -o edscript-setup.sh'
sudo -u lofcrm -H env ADMIN_EMAIL=admin@edscriptacademy.com ADMIN_NAME="System Administrator" bash /home/lofcrm/edscript-setup.sh
```

Use the real administrator's e-mail. It asks for the first password (hidden; 10+ characters with letters and
numbers; must be changed at first sign-in). The script clones the repo, writes fresh secrets, builds, creates
the database with master data only, starts `edscript-crm` under pm2 on port 8789, creates the administrator and
the 5-minute background-job cron. At the end it prints the command for step 2. Check:

```bash
sudo -u lofcrm pm2 status                 # lof-crm, lof-crm-uat and edscript-crm all "online"
curl -s http://127.0.0.1:8789/health      # {"ok":true,"db":"ok",...}
```

## 2. HTTPS certificate and proxy (as root, once)

CyberPanel issued a Let's Encrypt **staging** (test) certificate, which browsers do not trust. This replaces it
with a real one, connects the site to the CRM and sets up automatic renewal:

```bash
sudo DOMAIN=crm.edscriptacademy.com LETSENCRYPT_EMAIL=admin@edscriptacademy.com \
  LOF_ENV_FILE=/home/lofcrm/edscript-crm-data/env LOF_PORT=8789 LOF_PROXY=edscriptcrm LOF_NAME=edscript-crm \
  APP_USER=lofcrm bash /home/lofcrm/edscript-crm/deploy/vps/ssl-certbot.sh
```

It writes the site's rewrite rules and `extprocessor edscriptcrm` itself – nothing to paste in CyberPanel – and
backs up every file it changes. It restarts LiteSpeed twice (a few seconds; all sites on the server blink).
Don't press *Issue SSL* in CyberPanel afterwards – that would put CyberPanel's certificate back.

## 3. First sign-in

Open <https://crm.edscriptacademy.com/health> (`"ok":true`), then <https://crm.edscriptacademy.com>. Sign in, choose a
new password (two-step verification is optional; to require it for a role, list it in `MFA_REQUIRED_ROLES` in the env file). The master data comes from the Lab of Future template – adjust
*Settings → Organisation, Branches, Programmes, Fees, Discounts*, and replace the sample staff in
*Settings → Staff & user management* (they have random passwords and cannot sign in).

## 4. Automatic updates from GitHub (optional)

Every push to `main` of CRM_EDUSCRIPT runs *Deploy to VPS* ([deploy-vps.yml](.github/workflows/deploy-vps.yml)):
type check, frontend check and tests, then it runs `edscript-setup.sh` on the server over SSH. It only ever updates
the EdScript copy. In the repo → *Settings → Secrets and variables → Actions* add:

| Secret | Value |
|---|---|
| `SSH_HOST` | `82.112.227.203` |
| `SSH_USER` | `lofcrm` |
| `SSH_PRIVATE_KEY` | a private key whose public half is in `/home/lofcrm/.ssh/authorized_keys` – make one with `ssh-keygen -t ed25519 -N '' -f edscript_deploy`, append `edscript_deploy.pub` to that file, paste `edscript_deploy` here, then delete both files |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 82.112.227.203` |
| `SSH_PORT` | only if SSH is not on port 22 |

Also create *Settings → Environments → production*. Until `SSH_HOST` is set the workflow only runs the checks.
Manual update on the server: `sudo -u lofcrm -H bash /home/lofcrm/edscript-crm/deploy/vps/edscript-setup.sh`.

## 5. Backups (day one)

Nightly copy of the EdScript database (`sudo crontab -e`):

```
30 2 * * * mkdir -p /var/backups/edscript-crm; f=$(find /home/lofcrm/edscript-crm-data/state/v3/d1 -name '*.sqlite' ! -name 'metadata*' | head -1); sqlite3 "$f" ".backup '/var/backups/edscript-crm/crm-$(date +\%F).sqlite'"; find /var/backups/edscript-crm -name 'crm-*.sqlite' -mtime +30 -delete
```

Copy backups off the server too, and keep a safe copy of `/home/lofcrm/edscript-crm-data/env`. **Never change
`JWT_SECRET`** once people use the CRM.

### Restore the copy made before an update

Every update first copies the database to `/home/lofcrm/edscript-crm-data/state/backups/` (newest 10 kept; if the copy fails, nothing is
updated). **Restoring loses everything entered since that copy.** Use the file and the "previous version" shown in the
deployment log:

```bash
sudo -u lofcrm -H bash
pm2 stop edscript-crm
copy=/home/lofcrm/edscript-crm-data/state/backups/crm-<date>-<id>.sqlite
db=$(find /home/lofcrm/edscript-crm-data/state/v3/d1 -name '*.sqlite' ! -name 'metadata*')   # must be exactly one file
mkdir -p ~/before-restore && mv "$db"* ~/before-restore/           # keeps the current database, just in case
cp "$copy" "$db"
cd /home/lofcrm/edscript-crm && git reset --hard <previous version> && npm ci && node scripts/patch-frontend.mjs
pm2 start edscript-crm
```

These copies are on the same disk as the CRM: they protect against a bad update, not against losing the server.

## 6. Integrations

Edit `sudo -u lofcrm nano /home/lofcrm/edscript-crm-data/env`, then `sudo -u lofcrm pm2 restart edscript-crm`.
An integration runs live only when enabled in *Settings → Integrations* **and** its secrets are set. Webhook URLs:
`https://crm.edscriptacademy.com/webhooks/…`. Use EdScript's own provider accounts, not Lab of Future's.

## Day to day

```bash
sudo -u lofcrm pm2 logs edscript-crm --lines 100     # logs
sudo -u lofcrm pm2 restart edscript-crm              # restart
```

| Symptom | Fix |
|---|---|
| 503 / 502 | `sudo -u lofcrm pm2 status`; `sudo -u lofcrm pm2 restart edscript-crm`; check the logs |
| CyberPanel placeholder page still shows | Step 2 not run or failed – run it again |
| Browser certificate warning | Step 2 not done, or *Issue SSL* was pressed in CyberPanel afterwards – run step 2 again |
| *Sign-in from another site is not allowed* | `APP_BASE_URL` in the env file must be exactly `https://crm.edscriptacademy.com`, then restart |
| Setup says port 8789 is in use | run step 1 again with `LOF_PORT=8790` (and use the same port in step 2) |
