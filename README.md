# EV Trial Demo — BlueBird Smart Charging Experiment

Web application for the EWH electric vehicle charging trial. It guides users through a behavioural experiment (framing messages, flexibility options) and records their decisions.

## Prerequisites

- **Docker Desktop** installed and **running** (you must start it before anything else)
- **Docker Compose** (v2+, included with Docker Desktop)
- **Git**
- Ports available: `5173` (frontend), `3001` (backend API), `3307` (MySQL), `5672` / `15672` (RabbitMQ)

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
# 1. Clone the repository and switch to develop
git clone https://github.com/BlueBird-project/user-interaction-tools.git
cd user-interaction-tools/gui/ev-trial-demo

# 2. Build and start all services
docker compose up -d --build

# 3. Verify everything is running
docker compose ps
```

After a few seconds all containers should be `Up` / `Healthy`:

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

Defined in `docker-compose.yml` — no `.env` file needed for local development:

| Variable | Service | Default |
|----------|---------|---------|
| `VITE_API_URL` | frontend | `/api` |
| `VITE_API_PROXY_TARGET` | frontend | `http://backend:3001` |
| `DB_HOST` | backend | `db` |
| `DB_USER` | backend | `root` |
| `DB_PASSWORD` | backend | `rootpassword123` |
| `DB_NAME` | backend | `ev_trial_demo` |
| `RABBITMQ_URL` | backend/consumer | `amqp://guest:guest@rabbitmq:5672` |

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

# Access MySQL shell
docker exec -it ev_trial_mysql mysql -uroot -prootpassword123 ev_trial_demo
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

Navigate to http://localhost:5173/admin to view all recorded trial sessions including:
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

## Troubleshooting

| Problem | Solution |
|---------|----------|
| Backend crash loop (TypeScript errors) | Run `docker compose up -d --build backend` to rebuild |
| "Network Error" on payment/decisions | Ensure backend is running: `docker compose ps` |
| Database not saving | Check column types: `docker exec ev_trial_mysql mysql -uroot -prootpassword123 ev_trial_demo -e "DESCRIBE trial_sessions;"` |
| Port already in use | Stop conflicting services or change ports in `docker-compose.yml` |
| Permission denied on `git push` | Verify credentials: `git remote -v` and re-authenticate |

