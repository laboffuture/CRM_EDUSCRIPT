# Hosting the CRM at crm.edscriptacademy.com (CyberPanel)

The CRM runs on the server as a Node process (`wrangler`/`workerd` under **pm2**) on `127.0.0.1:8787`.
CyberPanel's **OpenLiteSpeed** keeps ports 80/443, handles HTTPS and forwards the site to the CRM.
Code comes from <https://github.com/laboffuture/CRM_EDUSCRIPT> (branch `main`). The general reference is
[DEPLOY-VPS.md](DEPLOY-VPS.md); this page is the exact sequence for this domain.

```
Browser ─▶ OpenLiteSpeed :443 (CyberPanel SSL) ─▶ 127.0.0.1:8787 CRM (pm2) ─▶ SQLite /var/lib/lof-crm/state
```

## Before you start

| Check | How |
|---|---|
| DNS | An **A record** `crm` → your server's IP in the `edscriptacademy.com` DNS zone. `ping crm.edscriptacademy.com` must show that IP |
| OS | **Ubuntu 22.04/24.04 or Debian 12** (the script uses `apt`). Check: `cat /etc/os-release`. AlmaLinux/Rocky CyberPanel servers are not supported by the script |
| Access | SSH as `root` (or a sudo user) |
| RAM | At least 1 GB free |
| Nothing else on the CRM paths | `ls /opt/lof-crm` must say *No such file*, and `ss -ltn \| grep 8787` must print nothing. If either exists, another copy of the CRM is already on this server – stop and sort that out first |

## 1. Create the website in CyberPanel

1. **Websites → Create Website**: Domain `crm.edscriptacademy.com`, any package/owner, any PHP version, e-mail
   your admin address. Leave *DKIM/Mail* off if you don't need mail for this domain.
2. **SSL → Manage SSL** → choose `crm.edscriptacademy.com` → **Issue SSL**. Wait until it succeeds
   (DNS must already point at the server). Do this **before** step 3 – the rewrite rules below force HTTPS.

## 2. Install the CRM (SSH, as root)

```bash
curl -fsSL https://raw.githubusercontent.com/laboffuture/CRM_EDUSCRIPT/main/deploy/vps/server-setup.sh -o setup.sh
sudo DOMAIN=crm.edscriptacademy.com ADMIN_EMAIL=admin@edscriptacademy.com ADMIN_NAME="System Administrator" bash setup.sh
```

Replace `admin@edscriptacademy.com` with the real administrator's e-mail. The script asks for the administrator's
first password (hidden; 10+ characters with letters and numbers – it must be changed at first sign-in), then:

- installs Node.js 22, pm2, git, sqlite3 (it detects CyberPanel and does **not** install nginx),
- creates the `lofcrm` user, clones the repo into `/opt/lof-crm`,
- writes `/etc/lof-crm/env` with `APP_BASE_URL=https://crm.edscriptacademy.com` and fresh random secrets,
- builds, creates the database with master data only (no demo logins), starts the CRM under pm2 (also on reboot),
- creates the administrator and the 5-minute background-job cron,
- prints the two OpenLiteSpeed blocks for step 3 and the GitHub secrets for step 5.

It is safe to run again; data, secrets and logins are kept. Check it is running:

```bash
sudo -u lofcrm pm2 status
curl -s http://127.0.0.1:8787/health      # {"ok":true,"db":"ok",...}
```

## 3. Connect OpenLiteSpeed to the CRM

CyberPanel → **Websites → List Websites → Manage** (`crm.edscriptacademy.com`):

**vHost Conf** – add at the very end, then **Save**:

```
extprocessor lofcrm {
  type                    proxy
  address                 127.0.0.1:8787
  maxConns                100
  pcKeepAliveTimeout      60
  initTimeout             60
  retryTimeout            0
  respBuffer              0
}
```

**Rewrite Rules** – replace everything with, then **Save**:

```
RewriteEngine On
# wrangler's scheduled-event trigger and data explorer must never be public
RewriteRule ^/?(cdn-cgi/|__scheduled) - [F,L]
# Let's Encrypt validation stays on this server
RewriteCond %{REQUEST_URI} !^/\.well-known/
RewriteCond %{HTTPS} !=on
RewriteRule ^(.*)$ https://%{HTTP_HOST}/$1 [R=301,L]
RewriteCond %{REQUEST_URI} !^/\.well-known/
RewriteRule ^(.*)$ http://lofcrm/$1 [P,L]
```

Saving restarts LiteSpeed gracefully. If the site doesn't change, run `systemctl restart lsws`.

**Do not** open port 8787 in CyberPanel's firewall (or CSF/ufw) – only OpenLiteSpeed may reach it.

## 4. First sign-in

Open <https://crm.edscriptacademy.com/health> (should show `"ok":true`), then <https://crm.edscriptacademy.com>.
Sign in with the administrator e-mail and password, choose a new password and set up two-step verification
(an authenticator app). Then: *Settings → Organisation / Branches / Programmes / Fees*, and create staff in
*Settings → Staff & user management*.

## 5. Automatic updates from GitHub (recommended)

In <https://github.com/laboffuture/CRM_EDUSCRIPT> → *Settings → Secrets and variables → Actions → New repository
secret*:

| Secret | Value |
|---|---|
| `SSH_HOST` | `crm.edscriptacademy.com` (or the server IP) |
| `SSH_USER` | `lofcrm` |
| `SSH_PRIVATE_KEY` | full output of `sudo cat /home/lofcrm/.ssh/github_actions` (with the BEGIN/END lines) |
| `SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 crm.edscriptacademy.com` |
| `SSH_PORT` | only if SSH is not on port 22 |

Then remove the private key from the server: `sudo rm /home/lofcrm/.ssh/github_actions`.
In *Settings → Environments* create an environment named **production** if it doesn't exist.

From now on every push to `main` runs the *Deploy to VPS* workflow: type check, then SSH to the server,
pull, apply new migrations and restart (about 10–30 s downtime). Manual redeploy on the server:

```bash
sudo -u lofcrm bash /opt/lof-crm/deploy/vps/remote-deploy.sh
```

## 6. Backups (do this on day one)

The database is one SQLite file under `/var/lib/lof-crm/state`. Add a nightly backup (`sudo crontab -e`):

```
0 2 * * * mkdir -p /var/backups/lof-crm; f=$(find /var/lib/lof-crm/state/v3/d1 -name '*.sqlite' ! -name 'metadata*' | head -1); sqlite3 "$f" ".backup '/var/backups/lof-crm/crm-$(date +\%F).sqlite'"; find /var/backups/lof-crm -name 'crm-*.sqlite' -mtime +30 -delete
```

Copy `/var/backups/lof-crm` off the server regularly too. Also keep a copy of `/etc/lof-crm/env` somewhere safe –
**never change `JWT_SECRET`** in it once people use the CRM (it signs everyone out and breaks two-step codes).

## 7. Integrations

Edit `sudo nano /etc/lof-crm/env`, fill in a provider's values, then `sudo -u lofcrm pm2 restart lof-crm`.
An integration runs live only when it is enabled in *Settings → Integrations* **and** its secrets are set;
otherwise it stays in mock mode. Webhook URLs to register with providers start with
`https://crm.edscriptacademy.com/webhooks/…` (Easebuzz: `/webhooks/easebuzz`, return `/webhooks/easebuzz/return`).
E-mail: *Settings → Email Outgoing → SMTP*. See the go-live table in [README.md](README.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| 503 / 502 from the site | CRM not running: `sudo -u lofcrm pm2 status`, `sudo -u lofcrm pm2 logs lof-crm --lines 100`, `sudo -u lofcrm pm2 restart lof-crm` |
| CyberPanel's default page shows instead of the CRM | Rewrite Rules not saved, or LiteSpeed not restarted: `systemctl restart lsws` |
| Redirect loop or SSL error | SSL not issued for the domain (step 1.2) |
| *Sign-in from another site is not allowed* | `APP_BASE_URL` in `/etc/lof-crm/env` must be exactly `https://crm.edscriptacademy.com`, then restart |
| Script fails on `apt-get` | Server is not Ubuntu/Debian |
| GitHub Action: `Permission denied (publickey)` | `SSH_PRIVATE_KEY`/`SSH_USER` wrong |
| GitHub Action: `Host key verification failed` | Re-create `SSH_KNOWN_HOSTS` with `ssh-keyscan` |
