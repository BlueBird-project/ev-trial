# BlueBird BC7 / EWH — EV Charging Trial: Installation & Deployment Guide

This is the single reference document for installing, configuring and deploying this application.
It is written for whoever operates the server (Jorit / EWH or anyone they delegate to).

## 1. What this application is

A Node.js/Express + React (Vite) web application that runs the EV charging trial survey flow,
reads real-time OCPP charging events from the EWH MQTT sandbox, correlates them (conservatively)
with driver surveys, sends optional email notifications to drivers, and provides an admin panel to
manage hotels/chargers, QR codes, email templates and monitor the integration.

All services run as Docker containers orchestrated by Docker Compose. No service needs to be
installed manually outside of Docker.

## 2. Requirements

- A Linux/Windows server with Docker Engine + Docker Compose v2+ installed.
- Outbound network access to `sndbx.ewhindelang.de:8883` (TLS) to receive real OCPP events from EWH.
- Free ports on the host (adjust as needed for your network/firewall policy):
  - `5173` — frontend (web app and admin panel)
  - `3001` — backend API
  - `3307` — MySQL (only needed if you require external DB access; not required otherwise)
  - `5672` / `15672` — RabbitMQ (only needed if you require external access; not required otherwise)
- A real public domain if you want the QR codes to work on drivers' phones (see section 7).

## 3. Get the code

```bash
git clone https://github.com/BlueBird-project/ev-trial.git
cd ev-trial
git checkout develop
```

## 4. Required secrets

Create every file below (none of them are committed to git) before starting the stack. Each has a
`*.txt.example` sibling under `backend/secrets/` or `mqtt-bridge/secrets/` showing the expected
format — copy it and fill in a real value, or generate a random one (e.g. `openssl rand -hex 32`
for tokens, any strong unique password for the others).

```bash
mkdir -p mqtt-bridge/secrets backend/secrets

# EWH MQTT sandbox password (the only secret that must come FROM Jorit/EWH; all others below are
# generated locally by you, the operator).
nano mqtt-bridge/secrets/mqtt_sandbox_password.txt

# Internal infrastructure secrets (generate strong random values yourself):
nano backend/secrets/db_root_password.txt          # MySQL root password
nano backend/secrets/rabbitmq_password.txt          # internal RabbitMQ password (our own broker, not EWH)
nano backend/secrets/admin_api_token.txt            # token for script/automation access to /api/admin/*
nano backend/secrets/internal_service_token.txt     # shared secret between backend and email-notifications
nano backend/secrets/admin_bootstrap_password.txt   # password for the FIRST admin account (see section 6.1)
```

All of these are mounted as Docker Secrets (`/run/secrets/...`) — they are never baked into the
images and never appear in `docker compose config` output or container environment listings.

## 5. Start the application

```bash
docker compose up -d --build
```

This starts: `db` (MySQL), `rabbitmq`, `backend`, `consumer` (legacy queue, unchanged), `frontend`,
`mqtt-bridge` (pointed at the real EWH sandbox, TLS mandatory), `ocpp-consumer` and
`email-notifications`.

On a clean server, MySQL starts with an empty volume, so `init.sql` and **all** files in
`backend/migrations/` run automatically, in order, the first time the `db` container starts. No
manual migration step is required for a fresh install.

Check everything is healthy:

```bash
docker compose ps
```

All services should show `Up` (and `healthy` where a health check is defined).

## 6. Access the application

- Public driver-facing app: `http://<your-server>:5173/`
- Admin panel: `http://<your-server>:5173/admin`

### 6.1 Admin access (important)

The admin panel now has a real sign-in form (username + password) — there is no more "token only,
no browser login" limitation.

- The `admin_users` table starts **empty**. The first time the backend starts with an empty table,
  it creates exactly one administrator account from `ADMIN_BOOTSTRAP_USERNAME` (plain env var,
  default `admin`) and `ADMIN_BOOTSTRAP_PASSWORD_FILE` (the secret file from section 4). This only
  ever happens once — it never overwrites an existing account, and if the table is already empty
  AND the bootstrap variables are unset, there is simply no way to log in until you set them and
  restart the backend.
- Open `http://<your-server>:5173/admin/integration-monitor` (or any other admin page) and sign in
  with that username/password. Sessions are HttpOnly cookies with a CSRF token checked on every
  change you make (nothing extra to configure — the frontend handles this automatically).
- `ADMIN_API_TOKEN` (also in section 4) remains available as a **separate** way to call
  `/api/admin/*` from scripts/automation (header `x-admin-token`), without going through the login
  form. Keep it secret; rotate it if you suspect it leaked.
- `ADMIN_LOCAL_AUTO_LOGIN` must stay `false` (the default everywhere; `docker-compose.prod.yml`
  forces it). It is an opt-in local-development shortcut only: even when enabled, it is refused for
  any request that carries reverse-proxy headers (`X-Forwarded-For`, `X-Real-IP`, `Forwarded`, …),
  that does not come from a private/loopback address, or whose page was not opened on `localhost`.
  **Never set it to `true` on a server.**

## 7. Configuring the public URL used for QR codes

Every charger gets a unique QR code/link in the form `{Public Base URL}/bluebird/{hash}`. The
Public Base URL is **one global setting** (not per-charger) and is editable directly from the admin
panel (Charger Management page) — no Docker rebuild or restart is needed to change it, and changing
it never alters any existing charger's QR hash.

- Default value: `http://localhost:5173` (suitable for local testing only).
- To go live, open Charger Management → Public Base URL → Edit, and set your real public domain,
  e.g. `https://laden.energiewendeinfrastruktur.de`.
- Only `http://` and `https://` schemes are accepted; the URL must not contain a path, query
  string, fragment, or embedded username/password — only `scheme://host[:port]`.
- Changing this setting only changes what is printed on QR codes/links. It does **not** configure
  DNS, obtain a TLS certificate, or make the domain reachable — that is a separate step (section 8).

## 8. Making the application reachable over HTTPS on a real domain (optional)

An optional Caddy-based reverse proxy is included for when you have a real domain pointing at the
server:

```bash
cp Caddyfile.example Caddyfile
# Edit Caddyfile if you want to hardcode the domain, or just set PUBLIC_DOMAIN in your .env file.
echo "PUBLIC_DOMAIN=laden.energiewendeinfrastruktur.de" >> .env
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

Requirements: the domain must resolve via DNS to this server, and ports 80/443 must be open (80 is
required for Let's Encrypt's automatic certificate validation). If EWH already operates its own
reverse proxy/TLS termination, this file can be skipped entirely — just forward HTTP traffic to
`frontend:5173` (web app) and `/api/*` to `backend:3001`.

### 8.1 Production frontend build (recommended for any real deployment)

By default, `docker-compose.yml` runs the frontend as a Vite **development** server (convenient
for local work with hot-reload, not intended for production). For a real deployment, add
`docker-compose.prod.yml`, which builds a real `vite build` and serves it as static files via
nginx instead:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.https.yml up -d --build
```

This replaces the dev server with nginx on port 8080 (or only reachable through Caddy, if you also
remove its direct port publication — see the comments inside `docker-compose.prod.yml`).

## 9. Creating hotels, chargers and QR codes

From the admin panel's Charger Management page:

1. Create a hotel/site (name only).
2. Click "+ New charger", pick the hotel, give it a name.
3. Connector number(s) are optional at creation time — leaving them empty creates the charger as a
   **draft** (registered, with a working QR code, but not yet linked to any real OCPP connector).
   Assign a connector number later, once you know the real OCPP connector number for that physical
   charger, to make it fully active.
4. The panel shows which connector numbers are already in use by other active chargers, and blocks
   (HTTP 409) any attempt to activate two different chargers on the same connector number at the
   same time — this protects against mixing up survey/email data between two physical chargers
   (see section 11 for why this matters).
5. Download the PNG/SVG QR code from the charger's detail panel and print it at the physical charger.

## 10. Testing the public QR flow

Scan (or manually open) `{Public Base URL}/bluebird/{hash}` for any charger. You should land on the
language selection screen and be able to go through the survey. If the charger has no connector
assigned yet (draft) or is deactivated, a clear "not available" message is shown instead of an error.

## 11. Multi-site support and correlation (read before relying on multiple chargers)

As of this version, the EWH MQTT contract is site-aware: topics follow
`bluebird/<site>/charging_sessions/ocpp_manager/<site>_cs_c<n>_session` and the outgoing
`user_events` use `bluebird/<site>/user_events/ui/<site>_cs_c<n>_ui_event`, where `<site>` is a
short lowercase code (e.g. `plb`, `ewh`) and `<n>` is the connector number (no fixed 1–4 cap).
Each hotel in Charger Management now has its own site code, and the application only ever treats
two chargers as colliding on the same connector number if they belong to the **same site** — two
chargers at different sites can both use "connector 1" at the same time without conflict.

Correlation between an OCPP `started` event and a driver survey now works as follows (per Jorit,
2026-12-09 meeting): when a `started` event arrives for a given site+connector, the system looks
for a survey submitted for that same site+connector within the preceding 5 minutes; if one or more
match, the most recent one is automatically pre-selected (status `suggested`), but a `user_event` is
**never generated or sent automatically** — an administrator must manually confirm the match in the
Integration Monitor (**Survey ↔ charging session correlations** → **Review & confirm**) before the
`user_event` is added to the outbox. Driver email notifications (Welcome/Finished) are sent based on the
`suggested` match and do not wait for that confirmation. If no survey matches within that window, no
association is created and the event is left for manual review.

## 12. Real publication of `user_events` to EWH

**One instance, one MQTT connection for all sites** (Jorit, 2026-12-11): a single deployment (one
domain, one admin area) serves every site (`plb`, `ewh`, …). `mqtt-bridge` is the **only** service
that connects to EWH's broker, with a single connection authenticated as `ui`. On that connection it
subscribes to `bluebird/+/charging_sessions/ocpp_manager/+` (every site) and publishes the confirmed
`user_events` to `bluebird/<site>/user_events/ui/<site>_cs_c<n>_ui_event` (QoS 1). `ocpp-consumer`
keeps the outbox and retries, but holds no broker credentials. It hands each event to
`mqtt-bridge` over the internal Docker network, authenticated with `INTERNAL_SERVICE_TOKEN`.

Publication is **disabled by default**. Enable it with a single switch in `.env`:
`USER_EVENTS_REAL_PUBLISH_ENABLED=true` (read by both `mqtt-bridge` and `ocpp-consumer`). Do not
enable it without explicit confirmation from Jorit/EWH that the sandbox (or production) broker is
ready to receive these messages — once enabled, every manually-confirmed correlation is published
automatically, with no further confirmation step.

**Depends on EWH (broker ACLs for `ui`):** subscribe on `bluebird/+/charging_sessions/ocpp_manager/+`
and publish on `bluebird/+/user_events/ui/+`. If the ACL does not allow the `+` site wildcard, set
`MQTT_TOPIC_SUBSCRIBE` (mqtt-bridge) to a comma-separated list with one topic per configured site,
e.g. `bluebird/plb/charging_sessions/ocpp_manager/+,bluebird/ewh/charging_sessions/ocpp_manager/+`.

## 12. Email notifications to drivers

- Disabled by default in this configuration (`EMAIL_MODE=ewh_production`, `EMAIL_DRY_RUN=true`):
  no real email is sent until SMTP credentials are provided and dry-run is explicitly disabled.
- To enable real sending, set real `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM` values for the
  `email-notifications` service in `docker-compose.yml` (or migrate them to Docker Secrets) and set
  `EMAIL_DRY_RUN=false`.
- Email addresses are only ever kept in the `email-notifications` process's memory (RAM) — never
  written to the database, logs, or any message queue — and are discarded automatically after each
  session or after an inactivity timeout.
- The "Verify SMTP connection" button in the admin panel's SMTP Settings page checks the connection
  without sending any email — use it to validate credentials before testing a real send.
- Which events trigger which email template is configured from the admin panel (Email Templates +
  Event Mappings pages); with no mapping configured, no automatic email is sent for any event.

## 13. Troubleshooting

- `docker compose logs mqtt-bridge` — look for "Connection established with the MQTT broker" to
  confirm the EWH sandbox connection succeeded; connection/auth errors are logged clearly in English.
- `docker compose logs ocpp-consumer` — shows every OCPP event received and persisted, and any
  correlation decisions made (and why).
- `docker compose logs email-notifications` — shows why an email was or wasn't sent for a given
  transaction (e.g. no confirmed survey link, no contact email, mapping not configured).
- The Integration Monitor page in the admin panel gives a live view of all of the above plus manual
  reconciliation tools, without needing to read raw container logs.

## 14. Differences between local development and this deployment

Local development additionally uses `docker-compose.mqtt-local.yml` (a local Mosquitto broker
instead of the real EWH sandbox, with simulated OCPP events) and Mailpit (a local fake SMTP server
with a web UI, instead of any real mail provider). Neither of these is used in this guide — this
guide describes the configuration that talks to the real EWH MQTT sandbox and (once configured) a
real SMTP provider.

## 15. Security checklist before accepting real users

- [ ] `ADMIN_API_TOKEN` and `INTERNAL_SERVICE_TOKEN` changed from their default demo values.
- [ ] `ADMIN_LOCAL_AUTO_LOGIN` is `false` (default; forced by `docker-compose.prod.yml`). Check with
      `docker exec ev_trial_backend printenv ADMIN_LOCAL_AUTO_LOGIN`.
- [ ] MySQL/RabbitMQ ports not published beyond `127.0.0.1` unless you specifically need external
      access (already the default in this repo's `docker-compose.yml`).
- [ ] Public Base URL set to your real domain, served over HTTPS.
- [ ] SMTP credentials stored as Docker Secrets or a local untracked file, never committed to git.
- [ ] `mqtt-bridge/secrets/mqtt_sandbox_password.txt` created locally on the server and never committed.
