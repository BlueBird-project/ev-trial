# EV Trial Demo — BlueBird Smart Charging Experiment

Web application for the EWH electric vehicle charging trial. It guides users through a behavioural experiment (framing messages, flexibility options) and records their decisions.

> **Looking to deploy this for real use (EWH/Jorit)?** See [DEPLOYMENT.md](DEPLOYMENT.md) for the
> installation/deployment guide, admin-access hardening, public URL/HTTPS setup and a security
> checklist. This README covers local development instead.

## Prerequisites

- **Docker Desktop** installed and **running** (you must start it before anything else)
- **Docker Compose** (v2+, included with Docker Desktop)
- **Git**
- Ports available: `5173` (frontend), `3001` (backend API). `3307` (MySQL) and `5672`/`15672` (RabbitMQ) are only needed if you want to inspect them directly from your own machine — they are bound to `127.0.0.1` only (not reachable from other machines on your network).

## Quick Start (Windows — recommended)

> **Important:** Open Docker Desktop first and wait until it shows "Engine running" in the bottom-left corner. If Docker Desktop is not running, the script will fail.

```
1. Open Docker Desktop and wait for it to be ready.
2. Double-click start-docker.bat
3. Wait ~15 seconds for all services to build and start.
4. The browser will open automatically at http://localhost:5173
```

`start-docker.bat` does the following automatically:
1. Verifies Docker Desktop is running (exits with an error message if not).
2. Runs `docker compose up -d --build` to build and start all containers.
3. Waits 15 seconds for services to become healthy.
4. Opens http://localhost:5173 in your default browser.

To stop the application afterwards:
```bash
docker compose down
```

## Quick Start (Manual / Linux / macOS)

```bash
# 1. Clone the repository
git clone https://github.com/BlueBird-project/ev-trial.git
cd ev-trial

# 2. Build and start all services
docker compose up -d --build

# 3. Verify everything is running
docker compose ps
```

After a few seconds all containers should be `Up` / `Healthy`:

> **Credentials:** the command above runs entirely with built-in local development defaults (MySQL/RabbitMQ passwords, admin tokens) — no `.env` file is required just to try it out. You only need a `.env` (copy `.env.example`) if you want real SMTP sending (Mode B/C, see below) or HTTPS. Before using this anywhere other than your own machine, see "Security checklist before any shared/public deployment" further down.

| Service | Container | URL |
|---------|-----------|-----|
| Frontend (Vite dev) | ev_trial_frontend | http://localhost:5173 |
| Backend API | ev_trial_backend | http://localhost:3001/api |
| MySQL 8 | ev_trial_mysql | localhost:3307 |
| RabbitMQ | ev_trial_rabbitmq | http://localhost:15672 (guest/guest) |
| Consumer | ev_trial_consumer | — |

## Architecture

```
Browser ─── :5173 (Vite + React) ──proxy /api──► :3001 (Express) ──► MySQL
                                                       │
                                                       └──► RabbitMQ ──► Consumer
```

- **Frontend**: React 19 + TypeScript + Tailwind CSS 4 + Vite 7, served with HMR inside Docker.
- **Backend**: Express + TypeScript, compiled to JS in a multi-stage Docker build, runs as plain Node in production.
- **Database**: MySQL 8, initialised automatically from `backend/init.sql`.
- **Consumer**: Processes charging events from the RabbitMQ queue.

## Project Structure

```
ev-trial-demo/
├── docker-compose.yml          # Orchestrates all services
├── Dockerfile                  # Frontend container (Vite dev server)
├── vite.config.ts              # Vite config with /api proxy to backend
├── src/
│   ├── lib/api.ts              # Centralised API URL resolver
│   └── pages/
│       ├── GeneralInformationPage.tsx   # Landing (Step 1)
│       ├── IdentityQuestionPage.tsx     # Identity type selection
│       ├── MessagePage.tsx              # Framing message + flexibility choice
│       ├── SocBatteryPage.tsx           # SOC & battery capacity input
│       ├── PaymentPage.tsx              # Payment confirmation
│       ├── ChargingSucessPage.tsx       # Charging started confirmation
│       └── AdminPage.tsx                # Internal dashboard
├── QR_CODE_GEN/
│   ├── generate-qr.js          # QR code generator script
│   ├── generate-qr.bat         # Windows launcher
│   ├── package.json
│   └── output/                 # Generated QR code PNGs
├── backend/
│   ├── Dockerfile              # Backend multi-stage build
│   ├── init.sql                # DB schema (auto-loaded on first run)
│   ├── package.json
│   ├── tsconfig.json
│   └── src/server.ts           # Express API
└── consumer-service/           # RabbitMQ event consumer
```

## Environment Variables

Defined in `docker-compose.yml` — no `.env` file needed for local development, **except for the
secret files below** (needed even locally, since the base `docker-compose.yml` now uses Docker
Secrets instead of plaintext passwords/tokens):

```bash
mkdir -p backend/secrets
# Any value works for local development — these just need to exist. Generate random ones, e.g.:
for f in db_root_password rabbitmq_password admin_api_token internal_service_token admin_bootstrap_password; do
  openssl rand -hex 24 > backend/secrets/$f.txt
done
```

(See `backend/secrets/*.txt.example` for the expected format of each. These files are gitignored
and must be (re)created on every machine/checkout — they are never committed.)

| Variable | Service | Default |
|----------|---------|---------|
| `VITE_API_URL` | frontend | `/api` |
| `VITE_API_PROXY_TARGET` | frontend | `http://backend:3001` |
| `DB_HOST` | backend | `db` |
| `DB_USER` | backend | `root` |
| `DB_PASSWORD_FILE` | backend | `/run/secrets/db_root_password` (Docker secret, see above) |
| `DB_NAME` | backend | `ev_trial_demo` |
| `RABBITMQ_USER` / `RABBITMQ_PASSWORD_FILE` | backend/consumer/ocpp-consumer/email-notifications/mqtt-bridge | `appuser` / `/run/secrets/rabbitmq_password` (our own internal broker, never EWH's) |
| `ADMIN_BOOTSTRAP_USERNAME` / `ADMIN_BOOTSTRAP_PASSWORD_FILE` | backend | `admin` / `/run/secrets/admin_bootstrap_password` — creates the first admin account the first time `admin_users` is empty; never overwrites an existing one |
| `PUBLIC_BASE_URL` | backend | `http://localhost:5173` — **fallback default only**. The actual value used to build Charger Management QR codes/public links is stored in MySQL (`app_settings` table) and is editable live from the admin panel (Charger Management page) without restarting anything; this env var is only used the very first time, to seed that setting. See below. |

## Common Commands

```bash
# View logs (all services)
docker compose logs -f

# View logs (single service)
docker compose logs -f backend

# Rebuild after code changes
docker compose up -d --build

# Stop all services
docker compose down

# Stop and remove volumes (resets database)
docker compose down -v

# Access MySQL shell (password is in backend/secrets/db_root_password.txt)
docker exec -it ev_trial_mysql mysql -uroot -p$(cat backend/secrets/db_root_password.txt) ev_trial_demo
```

## Local Development (without Docker)

If you prefer running frontend/backend outside Docker:

```bash
# Terminal 1 — Backend
cd backend
npm install
npm run dev          # Starts with nodemon + ts-node on :3001

# Terminal 2 — Frontend
npm install
npm run dev          # Starts Vite on :5173

# You still need MySQL and RabbitMQ running (e.g. via Docker):
docker compose up -d db rabbitmq
```

## Admin Dashboard

Navigate to http://localhost:5173/admin for the original trial-sessions dashboard (filters/export,
see below), or use the nav bar there to reach the rest of the admin panel:

| Page | Route | Purpose |
|---|---|---|
| Admin Dashboard | `/admin` | Browse/filter/export recorded trial sessions |
| Integration Monitor | `/admin/integration-monitor` | Live view of MQTT/RabbitMQ/OCPP/email pipeline health, manual correlation reconciliation, demo controls |
| Charger Management | `/admin/charger-management` | Hotels, chargers, QR codes, Public Base URL setting (see below) |
| Email Templates | `/admin/email-templates` | Edit the HTML/text templates sent to drivers |
| Event Mappings | `/admin/event-mappings` | Configure which OCPP event triggers which email template |
| Send Test Email | `/admin/send-test-email` | Send a one-off test email using any template |
| SMTP Settings | `/admin/smtp-settings` | View current email mode/config and verify the SMTP connection |

All of the above require admin access — see [DEPLOYMENT.md](DEPLOYMENT.md) section 6.1 for how
admin authentication works and how to expose it safely outside of local development.

The original Admin Dashboard (`/admin`) shows all recorded trial sessions including:
- **Charger #** — charger number extracted from the QR code (1–4)
- Experimental group assignment
- Identity type (growth / safety)
- Message shown (green / tech)
- Duration choice (nein / 12h / 24h)
- SOC % and battery capacity (kWh)

### Filters & Export

The dashboard includes **inline filters** for Group, Identity, Message Shown and Duration. Filters apply in real-time to the table and show a "Showing X of Y sessions" counter.

Click **📥 Export XLSX** to download the currently filtered sessions as an Excel file. The exported file includes a header section at the top with:
- Each active filter and its selected value (or "All")
- Export date/time
- Total number of exported records

## QR Code Generation

The `QR_CODE_GEN/` folder contains a script to generate QR codes for each charger (1–4). Each QR encodes a URL like `http://<BASE_URL>/qr/charger-N` that starts a new trial session when scanned.

### Quick generation (Windows)

```
Double-click QR_CODE_GEN/generate-qr.bat
```

The script will ask for the base URL (e.g. `http://192.168.1.50:5173`), install dependencies, and generate 4 PNG files in `QR_CODE_GEN/output/`.

### Manual generation

```bash
cd QR_CODE_GEN
npm install
node generate-qr.js http://192.168.1.50:5173
```

> **Note:** The URL must include the scheme (`http://` or `https://`). If omitted, the script adds `http://` automatically so that mobile QR scanners open the browser instead of showing plain text.

> **This static script is kept for the original 4 fixed demo chargers (`/qr/charger-1..4`) and local testing.** For anything beyond that — adding real hotels/chargers, generating QR codes without touching files, deactivating/archiving chargers — use **Charger Management** below instead.

## Charger Management (dynamic hotels, chargers & QR codes)

Eduardo/Jorit request (2026-11-26): Jorit needs to add new hotels and chargers for the whole duration of the project **without editing code or rebuilding Docker**. The **🔌 Charger Management** admin page (`/admin/charger-management`, same nav bar as Integration Monitor) covers this.

### Data model

- **Hotel / site**: just a name (e.g. "Prinz Luitpoldbad"). A hotel can have any number of chargers.
- **Charger**: belongs to one hotel, has a name, an optional free-text OCPP note (`ocppChargePointLabel` — documentational only, see below), an `is_active` flag, and a unique, persistent, randomly-generated **public identifier** (e.g. `ag5je3op1w`) used in its public URL.
- **Connector**: a charger has **one or more connectors**, each identified by a `connectorNumber` — this is the **same number** already used everywhere else in this app (`trial_sessions.charger_number`, `charging_sessions.connector_number`, `ocpp_events_log.connector_number`). A charger and an OCPP connector are **not assumed to be the same thing**: a charger with 2 connectors shows a connector picker to the driver before continuing.

> **Important, not a limitation of this code:** EWH's current OCPP sandbox only emits events for connector numbers 1–4 (`bluebird/plb/charging_sessions/ocpp_manager/+`, payload id `plb_cs_c[1-4]_session`). You can create chargers with other connector numbers right now (the schema/API have no 1–4 restriction), but they will only correlate with real/simulated OCPP `started`/`stopped` events once EWH's real deployment actually emits them for that connector. The 4 demo chargers seeded by the migration map 1:1 to the existing `charger-1..4`/`C1..C4` so today's demo keeps working exactly as before.

### Managing hotels and chargers

1. Open **🔌 Charger Management**.
2. Add a hotel under "Hotels / Sites" (just a name).
3. Click **"+ New charger"**, pick the hotel, give it a name and an optional OCPP note. Connector numbers are **optional** at creation time — leaving them empty creates the charger as a **draft** (it still gets a working QR code, just no OCPP connector mapping yet; assign one later from the same panel). Click **Create charger** — a public identifier and URL are generated immediately. If the connector number you pick is already active on another charger, creation is rejected with a clear explanation (see "Correspondence with OCPP connectors" below) — deactivate the other charger first, or pick a different number.
4. Select the charger on the left to see its full detail: edit name/OCPP note/connectors, toggle **Active/Inactive**, see the **public identifier**, **public URL** (with a **Copy URL** button), a **QR preview**, and **Download PNG**/**Download SVG** buttons.
5. **Regenerate public identifier** is available as an explicit, separately-confirmed action — it shows a warning that any already-printed QR codes will stop working, because the old identifier is replaced, not kept as an alias.
6. **Archive** (not delete) is the normal way to retire a charger. True deletion (`DELETE /api/admin/chargers/:id`) is only allowed when the charger has **zero** historical survey/session references — otherwise the API returns `409` and tells you to archive instead. This matches the policy of never losing historical data.

### The public URL (`/bluebird/:hash`)

Opening `https://<PUBLIC_BASE_URL>/bluebird/<hash>` (or `http://localhost:5173/bluebird/<hash>` locally):

1. Looks up the charger by its public hash (`GET /api/chargers/public/:hash`, no login required — this must stay open for drivers).
2. If the hash doesn't exist, or the charger is archived/inactive, shows a clear "not available" message (no survey/payment flow is started).
3. If the charger has exactly one active connector, it continues automatically (same instant behaviour as scanning `/qr/charger-N` today).
4. If it has more than one active connector, the driver picks the correct one first.
5. From there on it reuses the **exact same session flow** as before (same `sessionStorage` keys written by the legacy `/qr/:chargePointId` handler) — no changes were made to the survey, payment, or success pages.

The old `/qr/charger-1..4` route is **unchanged and still works** — both routes can be used side by side.

### Configuring the public base URL

The base URL used to build both the QR image content and the "Copy URL" text is a **single global
setting**, editable live from the Charger Management page (no Docker rebuild/restart needed, and it
never changes any existing charger's hash). It is stored in MySQL (`app_settings` table) and falls
back to the `PUBLIC_BASE_URL` environment variable only the first time the setting is seeded:

- Local development (default): `http://localhost:5173`.
- Future EWH deployment: set it to `https://laden.energiewendeinfrastruktur.de` (Jorit's domain) from
  the admin panel. This must match exactly what the reverse proxy actually exposes — see
  [DEPLOYMENT.md](DEPLOYMENT.md) for setting up HTTPS with the included Caddy template.

Nothing is hardcoded in the frontend components — they only ever display the `publicUrl` field returned by the backend.

### Correspondence with OCPP connectors (important for Jorit)

A "charger" in this admin UI is a **QR/administrative concept**. It maps to one or more real OCPP **connector numbers** via `charger_connectors.connector_number` — the same number the rest of the pipeline (mqtt-bridge → ocpp-consumer → MySQL) already uses. Creating a charger here does **not** create anything on the OCPP/EWH side — it only tells this app "when connector number N starts/stops, treat it as belonging to this hotel/charger for QR/display purposes". The actual OCPP connector numbering is defined by EWH's real infrastructure and is outside this app's control.

**Three different identifiers, kept deliberately distinct (reviewed 26/11/2026):**

| Identifier | Where it lives | Used for real OCPP correlation? |
|---|---|---|
| Public QR hash (e.g. `ag5je3op1w`) | `chargers.public_hash`, travels as `trial_sessions.charge_point_id` | **No** — it's only an audit/origin label, read by nothing in `ocpp-consumer/src/correlation.js` |
| OCPP note (optional free text) | `chargers.ocpp_charge_point_label` | **No** — the current EWH contract has no charge-point/station field to match it against; this is a documentational placeholder for a future identifier EWH might provide |
| Connector number | `charger_connectors.connector_number` = `trial_sessions.charger_number` | **Yes — the only one used.** `attemptCorrelation` matches candidates purely by this number. |

**Important safety rule enforced by the backend:** because the current OCPP contract only carries a bare connector number (no charge-point ID), **two different chargers can never be active at the same time with the same connector number** — the API rejects creating/editing/activating a charger in that case (`409`, see `assertNoActiveConnectorCollision` in `backend/src/chargerRoutes.ts`). You can still *create* a charger reusing a connector number that belongs to another, currently-**inactive** charger — but only one of them can ever be live at once. This prevents two unrelated chargers from silently sharing/crossing survey sessions or emails. This is a limitation of EWH's current MQTT contract (no per-charge-point identifier), not of this application's logic — see [DEPLOYMENT.md](DEPLOYMENT.md) section 11 for what would need to change on EWH's side to lift it.

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Backend crash loop (TypeScript errors) | Run `docker compose up -d --build backend` to rebuild |
| "Network Error" on payment/decisions | Ensure backend is running: `docker compose ps` |
| Database not saving | Check column types: `docker exec ev_trial_mysql mysql -uroot -prootpassword123 ev_trial_demo -e "DESCRIBE trial_sessions;"` |
| Port already in use | Stop conflicting services or change ports in `docker-compose.yml` |
| Permission denied on `git push` | Verify credentials: `git remote -v` and re-authenticate |

## OCPP / MQTT Integration (BlueBird BC7 — EWH)

This repo also includes the integration with EWH's OCPP Manager sandbox (`mqtt-bridge`, `ocpp-consumer`), an automatic driver email notification service (`email-notifications`), an observability dashboard (**Integration Monitor**), and a local MQTT + SMTP test environment (`docker-compose.mqtt-local.yml` + Mailpit). See [DEPLOYMENT.md](DEPLOYMENT.md) for the real-deployment install/configuration steps, the MQTT subscribe/publish contract, and the current OCPP correlation limitation.

### How to demo this to Eduardo in 5 minutes

1. `docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml up -d` (first run builds everything, ~2–3 min; afterwards it's seconds).
2. Open the Integration Monitor: **http://localhost:5173/admin/integration-monitor** and sign in with username `admin` and the password in `backend/secrets/admin_bootstrap_password.txt`. Confirm the banner says **🟢 LOCAL DEMO**.
3. Open **🔗 Event Mappings** (top nav) and click **"🌱 Seed demo mapping (local only)"** once. This activates `started → Welcome (demo)` and `stopped → Finished (demo)`. Without this step **no automatic email is sent** — a fresh install always ships with zero active mappings by design (see "Admin panel: templates, event mappings, manual sending, SMTP settings" below).
4. Click **"📋 Create demo survey (C1)"** in the Integration Monitor header (it opens **http://localhost:5173/qr/charger-1**; any charger's public URL from **Charger Management** also works) → complete the survey (or use "Go directly to payment") → on the Payment page, enter a test email and check the consent box → confirm payment.
5. Back in Integration Monitor, within 5 minutes, select site **plb** and connector **C1** and click **▶ Simulate started**. A "Welcome" email appears within ~2 seconds, and the survey appears as `suggested` in **Survey ↔ charging session correlations**. Click **Review & confirm**, enter your name and confirm: only then is the `user_event` added to the outbox.
6. Open Mailpit: **http://localhost:8025** and show the email (bilingual DE/EN, HTML, variables substituted).
7. Click **⚠ Simulate issue** (test code already filled in) → with no `issue` mapping active, this is correctly skipped (`no_active_mapping`) — point this out as the safety behaviour. Click **■ Simulate stopped** → a "Charging finished" email appears and the contact is cleared from RAM (`Active` counter drops to 0 in the status card).
8. Point out: the OCPP Event Timeline, user_events outbox, and Email Notifications panel never show the driver's email address — only transaction IDs and statuses.
9. (Optional cleanup) Delete the two demo mappings from **Event Mappings** afterwards if you want the install to go back to its empty-by-default state.

## Admin panel: templates, event mappings, manual sending, SMTP settings

Six pages, all reachable from the top navigation bar on any admin screen (Integration Monitor included):

| Page | URL | What it's for |
|---|---|---|
| 📡 Integration Monitor | `/admin/integration-monitor` | Live pipeline status, demo controls, correlation "Resolve" |
| 🔌 Charger Management | `/admin/charger-management` | Hotels, chargers, connectors and public QR identifiers — see dedicated section above |
| ✉️ Email Templates | `/admin/email-templates` | Create/edit/duplicate/delete HTML email templates (rich-text editor), live preview with sample variables |
| 🔗 Event Mappings | `/admin/event-mappings` | Associate an OCPP event (`started` / `stopped` / `issue:CODE`) with a template, and activate/deactivate it |
| 📤 Send Test Email | `/admin/send-test-email` | Send a manual test email to any address, using any saved template, without creating a survey/session |
| ⚙️ SMTP Settings | `/admin/smtp-settings` | Read-only view of the active SMTP configuration (host/port/TLS/from) and a "Verify connection" button (never sends an email) |

All six require the same access as Integration Monitor (see "Admin access control" below).

### Creating and editing templates

1. Go to **✉️ Email Templates** → **+ New** (or click an existing template to edit it).
2. Fill in **Template name** (internal label, never shown to the driver) and **Subject**.
3. Write the body with the rich-text editor. Available variables: `{{connector_id}}`, `{{transaction_id}}`, `{{event_code}}`, `{{timestamp}}` — they get substituted automatically and HTML-escaped, both in **Preview** and in real sends.
4. Click **Save**. Templates are persisted immediately in MySQL (`email_templates` table) — they survive container restarts and `docker compose down` (as long as you don't also run `down -v`, which deletes the database volume).
5. **Duplicate** creates a copy you can safely edit; **Delete** asks for confirmation first. A template currently referenced by an active mapping cannot be deleted (the mapping must be removed/reassigned first).

### Associating a template to an event

1. Go to **🔗 Event Mappings**.
2. Pick an event type (`started`, `stopped`, or `issue` — which additionally requires an issue code, e.g. `CONNECTOR_FAULT`) and a template, then click **Create (inactive)**. New mappings are always created **inactive** on purpose.
3. Click the **Inactive** badge to flip it to **✓ Active**. Only one active mapping may exist per `(event, issue code)` pair.
4. **A fresh install (or a freshly migrated database) always starts with zero mappings** — no automatic email is ever sent until someone explicitly creates and activates one here. This is intentional so that a new EWH installation never auto-activates real notifications.
5. The **"🌱 Seed demo mapping (local only)"** shortcut button (creates `started → Welcome (demo)` and `stopped → Finished (demo)` in one click) is only available in LOCAL DEMO mode — it is rejected by the backend (HTTP 403) and hidden in the UI in any other mode.

### Sending a manual test email

Go to **📤 Send Test Email**, pick a saved template, type any recipient address, optionally tweak the sample variables, click **Preview** to check the rendered result, then **📤 Send Test Email**. This goes through the same SMTP configuration and rate limits as automatic notifications (so in LOCAL DEMO it lands in Mailpit, never on the real internet) — useful for showing a template to a reviewer without needing a survey, a payment, or a real OCPP event.

### Admin access control

Integration Monitor and the five pages above share the same backend authorization (`backend/src/adminRoutes.ts`):

- Real sign-in is the default everywhere, including the local demo (`docker-compose.mqtt-local.yml`). An optional passwordless local session exists for quick demos: start the stack with `ADMIN_LOCAL_AUTO_LOGIN=true` (in `.env` or the shell). Even then it is only granted to a browser opened on `localhost` on the same machine, never to requests that arrive through a reverse proxy, and **Sign out** always keeps you signed out. `docker-compose.prod.yml` forces it off.
- In the base `docker-compose.yml` (closer to an `ewh_production` deployment), `ADMIN_LOCAL_AUTO_LOGIN=false`. There is now a real sign-in form (username + password) shown automatically on every admin page when no session exists — backed by the `admin_users` table (bcrypt-hashed passwords, per-IP+username rate-limited login, CSRF-protected sessions). The first account is created once, automatically, from `ADMIN_BOOTSTRAP_USERNAME`/`ADMIN_BOOTSTRAP_PASSWORD_FILE` (see Environment Variables above) the first time the table is empty. `ADMIN_API_TOKEN` remains available as a separate way for scripts/automation to call `/api/admin/*` without logging in. See [DEPLOYMENT.md](DEPLOYMENT.md) section 6.1.



### Three email/SMTP modes (Priority 3)

| Mode | `EMAIL_MODE` | Broker | SMTP | Enabled by |
|---|---|---|---|---|
| **A — Local Demo** | `local_demo` | mosquitto-local | Mailpit (fake addresses) | `docker-compose.mqtt-local.yml` (default for local testing) |
| **B — Local Real SMTP Test** | `local_real_smtp_test` | mosquitto-local | Real SMTP (e.g. Gmail), **recipient allowlist enforced** | `docker-compose.local-real-smtp.yml` + your own `.env` + `ENABLE_REAL_SMTP_TEST=true` |
| **C — EWH Production** | `ewh_production` | EWH real sandbox | EWH's SMTP (pending credentials) | base `docker-compose.yml` only, disabled (`EMAIL_DRY_RUN=true`) until EWH provides credentials |

See `.env.example` and `email-notifications/secrets/real_smtp_password.txt.example` for how to configure Mode B (real Gmail test). See [DEPLOYMENT.md](DEPLOYMENT.md) section 12 for full SMTP configuration details, including the SMTP connection verify button in the admin panel (checks credentials without sending any email).

The **⚙️ SMTP Settings** admin page shows the real, mode-aware status instead of a confusing dry-run flag:

- LOCAL DEMO: *"Local SMTP testing — emails are captured by Mailpit and are not delivered externally."*
- LOCAL REAL SMTP TEST: *"Real SMTP delivery enabled — messages are sent through the configured provider."*
- EWH PRODUCTION: never claims the SMTP server is operational unless you click **"🔌 Verify SMTP Connection"** in that same session — before that it says *"configured — not yet verified"*.

### HTTPS (optional, for a shared/public deployment)

Local development always runs over plain HTTP (`http://localhost:5173` / `:3001`) — nothing changes here. For a shared deployment reachable from outside your machine, an optional [Caddy](https://caddyserver.com/) reverse-proxy override is provided:

1. Copy the template: `cp Caddyfile.example Caddyfile`.
2. Set `PUBLIC_DOMAIN=your-real-domain.example` in your `.env` — this **must** be a real domain you control, with DNS already pointing at this server, and ports 80/443 reachable (80 is required for Let's Encrypt's HTTP-01 challenge).
3. Start with the extra override: `docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml -f docker-compose.https.yml up -d`.

Caddy then obtains and renews a TLS certificate automatically and proxies `/api/*` to the backend and everything else to the frontend. Without `PUBLIC_DOMAIN` set, this override refuses to start (fails safely, does not fall back to an invalid/self-signed config). **What we still need from Jorit/EWH before this can be used for a real deployment:** the actual domain name to use, confirmation of DNS ownership, and whether EWH's own infrastructure already terminates TLS upstream (in which case this Caddy layer may not be needed at all — see [DEPLOYMENT.md](DEPLOYMENT.md) section 8).

> **Charger Management QR codes**: once HTTPS/the real domain is live, also set `PUBLIC_BASE_URL=https://laden.energiewendeinfrastruktur.de` (same value as `PUBLIC_DOMAIN`, but with the scheme) on the `backend` service in `docker-compose.yml` — otherwise newly generated QR codes will keep encoding `http://localhost:5173/bluebird/...` even though the real proxy serves a different domain over HTTPS. These are two separate settings (Caddy's `PUBLIC_DOMAIN` vs backend's `PUBLIC_BASE_URL`) that must be kept in sync manually; nothing inside the app does this automatically.

## Security checklist before any shared/public deployment

This repository is safe to publish as **source code** (see verification below). Secrets now live
exclusively in `backend/secrets/*.txt` / `mqtt-bridge/secrets/*.txt` / `email-notifications/secrets/*.txt`
(Docker Secrets, gitignored, never baked into images) instead of hardcoded in `docker-compose.yml` —
still double-check the following before any shared/public deployment:

- [ ] Make sure every file under `backend/secrets/*.txt` holds a real, strong, unique value (not the
      placeholder used for local development) — `db_root_password`, `rabbitmq_password`,
      `admin_api_token`, `internal_service_token`, `admin_bootstrap_password`.
- [ ] Change `ADMIN_BOOTSTRAP_USERNAME` (default `admin`) if you want a different first-admin username.
- [ ] Set up HTTPS (see above) if the deployment is reachable from outside a trusted/private network.
- [ ] Keep `.env`, `backend/secrets/*.txt`, `email-notifications/secrets/*.txt` and
      `mqtt-bridge/secrets/*.txt` **out of git** (already enforced by `.gitignore` — verified, nothing
      with real credentials is tracked as of this revision).

What's already safe by default: MySQL (`3307`) and RabbitMQ (`5672`/`15672`) are bound to `127.0.0.1` only; internal services (`mqtt-bridge`, `ocpp-consumer`, `email-notifications`) publish no ports to the host at all; driver email addresses are never persisted to MySQL/logs; a freshly migrated database always ships with zero active event mappings (no accidental real notifications); the admin panel requires either a logged-in session or a script token, never anonymous access.

### Privacy summary

Driver email addresses are **never** written to MySQL, log files, RabbitMQ, MQTT topics, or admin exports — they live exclusively in the RAM of the `email-notifications` process (two in-memory maps) and are deleted once the final "Charging finished" email is handled (or after a configurable, development-only TTL for abandoned sessions). A process restart loses all pending contacts by design. Mailpit (dev-only) itself may hold messages in its own temporary store while running — it is never used for a real EWH deployment.



