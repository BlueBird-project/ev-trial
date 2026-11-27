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

## 4. Required secret: EWH MQTT sandbox password

This is the only secret strictly required to connect to the real OCPP event stream.

```bash
mkdir -p mqtt-bridge/secrets
nano mqtt-bridge/secrets/mqtt_sandbox_password.txt
# Paste the real MQTT password provided by Jorit/EWH, a single line, no quotes, then save.
```

This file is intentionally excluded from git (`.gitignore`) and must be created manually on every
server where the application is deployed.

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

By default (this base `docker-compose.yml`), `ADMIN_LOCAL_AUTO_LOGIN=false` and admin API calls
require the `ADMIN_API_TOKEN` header (`x-admin-token`) — there is currently **no login form** in
the browser UI to enter this token manually. This means:

- Out of the box, the admin panel (Charger Management, Integration Monitor, Email Templates, etc.)
  is **not reachable from a normal browser** in this configuration — only scripts/API calls with
  the token header work.
- To use the admin panel from a browser on a real deployment, you must put it behind a trusted
  network boundary you control (VPN, SSH tunnel, or a firewall rule limiting access to known admin
  IPs), and only then set `ADMIN_LOCAL_AUTO_LOGIN=true` for the `backend` service in
  `docker-compose.yml`. Do **not** set `ADMIN_LOCAL_AUTO_LOGIN=true` on a server reachable by the
  public internet without such a boundary in place.
- Also change `ADMIN_API_TOKEN` and `INTERNAL_SERVICE_TOKEN` (both in `docker-compose.yml`, backend
  and email-notifications services) away from their default demo values before any real deployment.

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

## 11. Important limitation: OCPP correlation (read before relying on multiple chargers)

The confirmed EWH MQTT contract (`bluebird/plb/charging_sessions/ocpp_manager/+`, payload
`id: "plb_cs_c<1-4>_session"`) identifies a **connector number only**, for a single fixed site
(`plb`) — it does not include any charge-point/station identifier. Because of this:

- The application can never safely tell apart two different physical chargers that are both
  actively using the same connector number — an incoming OCPP event for "connector 1" would be
  indistinguishable between them.
- The admin panel therefore blocks activating more than one charger at a time per connector number.
  This is a limitation of the current EWH MQTT contract, not of this application's logic.
- To support more chargers safely sharing connector numbers across different physical locations in
  the future, the OCPP contract would need to include a charge-point/station identifier alongside
  the connector number. This should be raised with Jorit/EWH if more than 4 physical chargers (or
  more than one site) are planned.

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
- [ ] Admin panel only reachable through a trusted network boundary (VPN/tunnel/firewall), not the
      open internet, before enabling `ADMIN_LOCAL_AUTO_LOGIN=true`.
- [ ] MySQL/RabbitMQ ports not published beyond `127.0.0.1` unless you specifically need external
      access (already the default in this repo's `docker-compose.yml`).
- [ ] Public Base URL set to your real domain, served over HTTPS.
- [ ] SMTP credentials stored as Docker Secrets or a local untracked file, never committed to git.
- [ ] `mqtt-bridge/secrets/mqtt_sandbox_password.txt` created locally on the server and never committed.
