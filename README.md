# IncidentX — Real-Time SOC Incident Management Platform

**Version 1.0.0** · Next.js · Express · TypeScript · PostgreSQL · Prisma · Socket.IO · Docker

IncidentX is a centralized incident management platform for Security Operations Center (SOC) teams serving multiple clients. It replaces disconnected spreadsheets, chat threads, and manual timers with one operational workspace: a live Kanban board, persistent acknowledgement and resolution SLA timers, authenticated alert intake, attributed timelines, attachments, in-app and email notifications, printable post-incident reports, analytics, and administration.

The application runs completely on a local machine. No paid APIs, external AI services, or cloud credentials are required.

---

## 1. Problem statement

SOC teams coordinating incidents across messages, spreadsheets, and disconnected channels suffer from missed SLA deadlines, unclear ownership, duplicate work, no real-time visibility, incomplete histories, manual reporting, and poor workload measurement. IncidentX solves these problems with one secure, real-time system of record.

## 2. Features

- **Dashboard** with database-derived totals, active/open/critical/unassigned incidents, SLA breaches and upcoming breaches, MTTA, MTTR, SLA compliance, online team, creation/resolution trends, severity distribution, client distribution, analyst workload, recent timeline activity, and recent notifications.
- **Live Incident Board** with five columns, dnd-kit drag-and-drop, accessible “Move to” controls, validated transitions, optimistic updates with rollback, filters, SLA countdowns, and live viewer presence.
- **Complete incident lifecycle** — Open → Acknowledged → Investigating → Resolved → Closed — with ownership required before progression, backend transition validation, version-based concurrency protection, complete notes/attachments, edit rules, and append-only timeline.
- **Persistent SLA engine** — independent acknowledgement and resolution timers, global and client-specific policies, 80% warning threshold, exhaustive breach recording, restart recovery, and duplicate prevention.
- **Real-time updates** over authenticated Socket.IO with per-client rooms, presence across tabs, reconnection, full query resynchronization after reconnect, and live permission revocation: password changes, role changes, deactivation, and client-membership edits close the affected user's sockets with `session:revoked`, so reconnection re-checks permissions and recomputes rooms.
- **Authenticated webhook intake** with hashed bearer tokens, rotation/revocation/expiry, client scoping, duplicate alert prevention, validation, rate limiting, and admin activity view.
- **Secure attachments** with type/size/content validation, randomized storage, permission-checked downloads, and safe preview for supported formats.
- **In-app and email notifications** with unread counts, mark-read actions, deep links, persistent outbox, bounded retries, and Mailpit delivery.
- **Versioned post-incident reports** generated automatically on resolution from persisted records, printable with browser Save as PDF; optional missing narrative fields display “Not recorded”.
- **Analytics** with MTTA, MTTR, acknowledgement/resolution/overall SLA compliance, trends, distributions, workload, breach history, and average resolution time by severity with explicit denominators.
- **Administration** for users, roles, client membership, systems, SLA policies, webhook tokens, profile/password, and system health.

## 3. Architecture

Modular monolith. Next.js serves the browser UI and proxies `/api/*` to the backend; Socket.IO connects directly to the backend on port 5000 using the HTTP-only auth cookie.

```text
                         ┌─────────────────────────────────────────────┐
  Browser (SOC user) ───▶│ Next.js App Router · Tailwind · shadcn/ui  │ :3000
                         │ TanStack Query · RHF + Zod · dnd-kit        │
                         │ Recharts · Socket.IO client                 │
                         └───────────────┬─────────────────────────────┘
                                /api/*   │   WebSocket (authenticated cookie)
                                         ▼
                         ┌─────────────────────────────────────────────┐
                         │ Express + TypeScript (modular monolith)     │ :5000
                         │ auth · users · clients · incidents · sla    │
                         │ timeline · webhooks · notifications         │
                         │ reports · analytics · health                │
                         │ Socket.IO gateway · Pino logs · Helmet      │
                         │ SLA worker · notification + email workers   │
                         └───────┬──────────────────────┬──────────────┘
                                 │ Prisma               │ Nodemailer SMTP
                                 ▼                      ▼
                      ┌────────────────────┐   ┌──────────────────┐
                      │ PostgreSQL 16      │   │ Mailpit          │ :8025 UI
                      │ persistent volume  │   │ SMTP :1025 (web) │
                      └────────────────────┘   └──────────────────┘
                         uploads volume (local files, not publicly served)
```

Key backend modules live under `backend/src/modules/*` with routes, services, pure SLA logic, status machine, and analytics calculations separated. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 4. Technology stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 App Router, React 19, TypeScript strict, Tailwind CSS 3, shadcn-style Radix UI components, Lucide React, TanStack Query 5, React Hook Form, Zod, dnd-kit, Recharts, Socket.IO client, Sonner |
| Backend | Node.js 22, Express 5, TypeScript strict, Prisma 6, PostgreSQL 16, Socket.IO 4, JWT (jsonwebtoken) in HTTP-only cookies, bcrypt, Zod, Multer, Nodemailer, Pino, Helmet, express-rate-limit |
| Testing / tooling | Vitest, Supertest, Playwright, ESLint, Prettier, Docker, Docker Compose, Git |
| Local mail | Mailpit (`http://127.0.0.1:8025`) |

Dependency versions are pinned in `backend/package.json`, `frontend/package.json`, and their committed `package-lock.json` files.

## 5. Prerequisites

- Docker Desktop / Docker Engine with Docker Compose v2 (tested with Docker 29.5.3 and Compose v5.1.4)
- ~4 GB free RAM and ~4 GB free disk for images, database, and build cache
- Ports `3000`, `5000`, `8025`, and `55432` available on localhost (override in `.env`). PostgreSQL uses host port 55432 by default to avoid collisions with a local PostgreSQL or Windows excluded port ranges.
- Node.js 20+ only for optional local development or running scripts outside Docker

## 6. Installation (Docker Compose)

```bash
# from the IncidentX project root
docker compose up --build -d
```

No manual database commands are needed. On startup the backend container waits for PostgreSQL and Mailpit health checks, applies committed Prisma migrations, runs the idempotent seed, and starts the API, Socket.IO gateway, and background workers. The frontend starts after the backend is healthy.

Check status and logs:

```bash
docker compose ps
docker compose logs -f backend
```

Run the live smoke test:

```bash
node scripts/smoke-test.js
```

The first clean image build downloads base images and npm packages; on a normal development laptop it takes several minutes. Subsequent starts are fast. Actual measured timings for the verification run are recorded in [docs/FINAL_SUMMARY.md](docs/FINAL_SUMMARY.md).

> The default Compose configuration binds host ports to `127.0.0.1` and is intended for local demonstration. See [Security assumptions](#20-security-assumptions) before exposing it.

## 7. Environment configuration

Defaults work without any `.env` file. To customize, copy `.env.example` to `.env` and adjust:

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `incidentx_local_password` | PostgreSQL password (used by DB and backend URL) |
| `JWT_SECRET` | local demo secret | JWT signing key, minimum 32 characters |
| `FRONTEND_PORT` / `BACKEND_PORT` / `MAILPIT_PORT` / `SMTP_PORT` / `POSTGRES_PORT` | 3000 / 5000 / 8025 / 1025 / 55432 | Host ports |
| `APP_ORIGIN` | `http://127.0.0.1:3000` | Origin used in emails/links |
| `CORS_ORIGINS` | `http://127.0.0.1:3000` | Allowed browser origins (comma-separated) |
| `NEXT_PUBLIC_SOCKET_URL` | `http://127.0.0.1:5000` | Browser-reachable backend URL for Socket.IO (also a frontend build argument) |
| `SLA_WORKER_INTERVAL_MS` | `10000` | SLA worker pass interval |

If the app is opened from another hostname/port, set `APP_ORIGIN`, `CORS_ORIGINS`, and `NEXT_PUBLIC_SOCKET_URL` to the browser-reachable URLs and rebuild the frontend (`docker compose up --build -d`). Frontend files: `frontend/.env.example`; backend local-development file: `backend/.env.example`.

**Production separation:** production deployments must use HTTPS, `COOKIE_SECURE=true`, a strong random `JWT_SECRET`, a dedicated database password, no seeded demo credentials, restricted network access, and secret management outside Git. `docker-compose.yml` is a local demonstration configuration.

## 8. URLs

| Service | URL |
|---|---|
| IncidentX application | http://127.0.0.1:3000 |
| Backend API | http://127.0.0.1:5000 |
| API liveness / readiness | http://127.0.0.1:5000/api/health/live · `/api/health/ready` |
| Mailpit web UI | http://127.0.0.1:8025 |
| PostgreSQL | `localhost:55432` (database `incidentx`, user `incidentx`) |

## 9. Demo credentials

Demonstration accounts are seeded only in this local environment. All accounts are active.

| Role | Name | Email | Password |
|---|---|---|---|
| ADMIN | Elena Vasquez | `admin@incidentx.local` | `Admin@12345!` |
| SOC_MANAGER | Marcus Chen | `manager1@incidentx.local` | `Manager@12345!` |
| SOC_MANAGER | Priya Nair | `manager2@incidentx.local` | `Manager@12345!` |
| ANALYST | Daniel Okafor | `analyst1@incidentx.local` | `Analyst@12345!` |
| ANALYST | Sofia Almeida | `analyst2@incidentx.local` | `Analyst@12345!` |
| ANALYST | Liam O’Connor | `analyst3@incidentx.local` | `Analyst@12345!` |
| ANALYST | Hana Sato | `analyst4@incidentx.local` | `Analyst@12345!` |
| ANALYST | Noah Williams | `analyst5@incidentx.local` | `Analyst@12345!` |

Client membership (admin always has access to all clients):

| User | Authorized clients |
|---|---|
| Marcus Chen (manager) | ALPHA, BETA, GAMMA |
| Priya Nair (manager) | GAMMA, DELTA, EPSILON |
| Daniel Okafor (analyst) | ALPHA, BETA, GAMMA |
| Sofia Almeida (analyst) | ALPHA, BETA |
| Liam O’Connor (analyst) | GAMMA, DELTA, EPSILON |
| Hana Sato (analyst) | DELTA, EPSILON |
| Noah Williams (analyst) | BETA, GAMMA, DELTA |

Demo webhook token (local only, scoped to `ALPHA`): `ixw_demo_alpha_soc_alert_token_2026`. It is stored in the database only as a SHA-256 hash and is documented here so the sample script works without setup. Revoke or rotate it from **Webhook Integrations** for any shared environment.

## 10. Roles and authorization

- **ADMIN** — all users, clients, systems, incidents, SLA policies (global and overrides), webhook tokens, reports, analytics, health, settings.
- **SOC_MANAGER** — authorized clients/systems; create and assign incidents; change severity; create/edit client SLA overrides; close incidents; workload and operational health. Cannot manage users, global policies, or webhook tokens.
- **ANALYST** — view incidents for authorized clients; create incidents (auto-assigned to self); claim unassigned incidents; acknowledge, investigate, and resolve only their assigned incidents; add notes/attachments; view reports and analytics for authorized clients. Cannot close incidents, change severity, edit unassigned incidents, or access admin pages.

Authorization is enforced on the backend for every REST endpoint, attachment download, analytics query, and Socket.IO room. Hiding a navigation item is never the only control.

## 11. Seed data

The idempotent seed creates: 1 administrator, 2 SOC managers, 5 analysts, 5 clients (ALPHA Financial Group, Beta Health Systems, Gamma Retail Holdings, Delta Logistics, Epsilon Energy), 15 systems (one inactive for historical-reference demonstration), global default SLA policies plus one ALPHA HIGH override (20/180 min), 30 incidents (`INC-000001`–`INC-000030`) in all lifecycle stages, 120+ timeline events, 17 resolved/closed incidents with completed reports, sample notifications, multiple active SLA warnings, and more than five breached incidents. Re-running the seed does not duplicate users, clients, policies, incidents, or reports; the incident counter is preserved above 30.

To reset all data and volumes (destructive):

```bash
docker compose down -v
docker compose up --build -d
```

## 12. Guided demonstration workflow

1. **Login** as `manager1@incidentx.local` at http://127.0.0.1:3000/login. The Overview shows real metrics from the seed; the header shows **Live** and online users.
2. **Open two browsers** (or a normal + private window): manager in one, `analyst1@incidentx.local` in the other. Both open **Live Incident Board**. The presence bar shows 2 viewers.
3. **Create an incident** in the manager browser: *New incident* → choose Alpha Financial Group, severity High, owner Daniel Okafor, system Authentication Server. Within two seconds the card appears in the analyst’s Open column.
4. **Progress it** from the analyst browser using drag-and-drop or the accessible *Move to…* control: Open → Acknowledged → Investigating. Each change appears in the manager browser within two seconds. Assignment/reassignment sends in-app notifications and email.
5. **SLA warnings and breaches:** seeded incident `INC-000001` (unassigned Critical, 13 minutes old at seed time) is at ~87% of its 15-minute acknowledgement SLA and gets a warning on the first worker pass; it breaches about 2 minutes after seeding if left unacknowledged. `INC-000005`, `INC-000006`, `INC-000007`, and `INC-000009` demonstrate resolution warnings/breaches and the ALPHA client override. The worker runs every 10 seconds; persisted deadlines survive reloads, logouts, and container restarts.
6. **Webhook:** run `node scripts/send-sample-alert.js` (or use the curl example below). The new incident appears live on the board, unassigned, with source Webhook and external alert ID. Run the same command with the same `EXTERNAL_ALERT_ID` to see idempotent duplicate handling.
7. **Notes and attachments:** on the incident page add a note and upload a PNG/PDF/TXT/LOG/CSV. Preview safe formats or download; unauthorized client members receive HTTP 403.
8. **Resolve with report:** analyst chooses *Resolve incident*, enters a summary (minimum 10 chars), and confirms. Status moves to Resolved, a post-incident report (v1) and timeline event are generated automatically, and the assignee/creator/managers receive in-app + report notifications. Open **View report**, then **Print / Save as PDF**.
9. **Close:** manager opens the incident and chooses *Close incident*. The record becomes read-only.
10. **Mailpit:** open http://127.0.0.1:8025 to inspect assignment, reassignment, SLA warning/breach, lifecycle, and report emails.
11. **Analytics and health:** check **Analytics** for MTTA/MTTR/compliance, **Reports** for report versions, and **System Health** (admin/manager) for DB, SMTP, WebSocket, SLA worker, email worker, and outbox state.

## 13. Incident lifecycle, SLA rules, and reports

- **Lifecycle:** `OPEN → ACKNOWLEDGED → INVESTIGATING → RESOLVED → CLOSED`. Skipping stages, reopening, or changing a closed incident is rejected with HTTP 422/409. Only managers and admins can close.
- **Ownership:** incidents may start unassigned, but acknowledgement or later stages require an assignee who is active and authorized for that client. Unassigning is only allowed while OPEN.
- **Resolution:** requires a resolution summary of at least 10 characters. On resolution the incident is locked except root cause, resolution summary, and preventive actions; revising them and regenerating the report creates a new version.
- **SLA defaults:** Critical 15 / 60 min, High 30 / 240 min, Medium 60 / 480 min, Low 240 / 1440 min (acknowledge / resolve). Client overrides take priority.
- **Persistence:** each incident stores its applicable SLA minutes and UTC deadlines. Editing a policy does not change existing incidents. A severity change recalculates both deadlines from the **original** `createdAt` using the new severity’s effective policy and never clears existing warning/breach timestamps.
- **Warnings/breaches:** warning at 80% of allowed time; breach at the deadline. Breaches are distinguished as acknowledgement or resolution breaches, persist after later acknowledgement/resolution, and are protected by unique `(incidentId, type)` SLA events and notification dedupe keys. The worker recovers missed deadlines after restarts.
- **Metrics:** MTTA = mean(`acknowledgedAt − createdAt`); MTTR = mean(`resolvedAt − createdAt`). Compliance = compliant ÷ (compliant + breached) completed obligations; pending non-breached obligations are excluded; no completed obligations displays N/A. See **Analytics** for in-app definitions.
- **Reports:** generated deterministically from persisted incident and timeline data (no LLM). Missing optional fields display **“Not recorded.”** Each generation/revision is stored with a version.

## 14. Webhook integration

**Endpoint:** `POST /api/webhooks/incidents` (browser-proxied `http://127.0.0.1:3000/api/webhooks/incidents`; backend direct `http://127.0.0.1:5000/api/webhooks/incidents`)

**Authentication:** `Authorization: Bearer <WEBHOOK_TOKEN>` (no cookies/CSRF). Tokens are shown once at creation/rotation, stored only as SHA-256 hashes, and can be scoped to one client and optionally expire.

```bash
curl -X POST http://127.0.0.1:3000/api/webhooks/incidents \
  -H "Authorization: Bearer ixw_demo_alpha_soc_alert_token_2026" \
  -H "Content-Type: application/json" \
  -d '{
    "externalAlertId": "ALERT-1001",
    "clientCode": "ALPHA",
    "title": "Suspicious login activity detected",
    "description": "Multiple failed login attempts detected by SOC monitoring.",
    "severity": "HIGH",
    "category": "Security",
    "affectedSystems": ["Authentication Server"]
  }'
```

Sample script (no dependencies):

```bash
node scripts/send-sample-alert.js
# Custom fields:
EXTERNAL_ALERT_ID=ALERT-1001 SEVERITY=CRITICAL node scripts/send-sample-alert.js
# Re-send the same alert ID to observe duplicate prevention:
EXTERNAL_ALERT_ID=ALERT-1001 node scripts/send-sample-alert.js
```

Responses: `201 {duplicate:false, incident}` created · `200 {duplicate:true, incident}` same token + externalAlertId already exists · `400/422` invalid JSON/payload, unknown client, unknown or inactive affected system, inactive client · `401` missing, invalid, revoked, or expired token · `403` token scoped to a different client · `429` rate limit (120 requests/minute per IP). Affected systems are matched by **exact name** within the client. New incidents are unassigned, OPEN, with SLA timers started and a `WEBHOOK_RECEIVED` timeline event attributed to `Webhook: <token name>`. Admin token management is at **Settings → Webhook Integrations**.

## 15. Local development (without the app containers)

Prerequisites: PostgreSQL, Mailpit, Node.js 20+ (Docker can provide just the dependencies):

```bash
docker compose up -d postgres mailpit
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
npm run install:all
npm --prefix backend run prisma:generate
npm --prefix backend exec prisma migrate deploy
npm --prefix backend run seed
# terminal 1
npm run dev:backend
# terminal 2
npm run dev:frontend
```

Backend dev server runs on `127.0.0.1:5000`; frontend on `127.0.0.1:3000` with `/api` rewrites to the backend.

## 16. Testing

```bash
# Backend unit tests (no services required)
npm --prefix backend run test:unit

# Full backend suite: unit + integration. Requires PostgreSQL and Mailpit from docker compose
# (integration tests create/migrate the incidentx_test database using TEST_DATABASE_URL or defaults)
npm --prefix backend test

# Playwright E2E (requires running app, root dev dependency, and Chromium)
npm install
npx playwright install chromium
npm run test:e2e

# Live end-to-end smoke test against Docker
npm run smoke
```

Unit tests use `backend/vitest.unit.config.ts`, which skips the PostgreSQL global setup; `npm --prefix backend run test:unit` passes with no database or other service running. They cover SLA deadlines, boundaries, 80% near-breach, timer completion, breach persistence, late-completion breach-at-deadline and warning-threshold rules, transitions, MTTA/MTTR, compliance, trend buckets, and socket permission revocation. Integration tests exercise real PostgreSQL persistence, authentication/CSRF, RBAC/client isolation, directory scoping, incident lifecycle, SLA worker idempotency, webhook auth/duplicates, attachment permissions, policy stability, notifications, SMTP delivery to Mailpit, analytics, and report versioning. See [docs/TESTING.md](docs/TESTING.md) and actual results in [docs/FINAL_SUMMARY.md](docs/FINAL_SUMMARY.md).

## 17. Mailpit

Mailpit catches all outgoing SMTP on the internal Docker network (`mailpit:1025`); no host SMTP credentials are needed. Open http://127.0.0.1:8025 to view messages by subject, recipient, and HTML content. Email jobs are persisted in `EmailDeliveryJob`; the email worker claims pending jobs, retries up to 3 attempts with bounded backoff, and records `SENT`/`FAILED` state. Health shows pending/sent/failed counts.

## 18. Logging, health, and observability

- Backend logs are structured JSON via Pino (pretty in local dev) with a request correlation ID returned as `X-Request-Id`, request method/path/status, and sensitive fields redacted. Tokens, cookies, passwords, and authorization headers are never logged.
- `GET /api/health/live` — liveness; `GET /api/health/ready` — database readiness (503 when unavailable).
- `GET /api/health` (ADMIN/SOC_MANAGER) — version, environment, uptime, service statuses, DB latency, SMTP connectivity, WebSocket sockets/users, SLA worker last run/success/duration/processed/error, email worker and outbox counts. It exposes no credentials, connection strings, or stack traces.
- **System Health** page polls every 10 seconds and shows degraded/unavailable states honestly.
- Graceful shutdown stops workers, closes Socket.IO and HTTP connections, disconnects Prisma; Compose uses `restart: unless-stopped` and health checks.
- Real-time state: the header shows **Live** only while the socket is connected; otherwise **Reconnecting**/ **Offline**, and pages fall back to periodic polling or show a paused-updates notice.

## 19. Troubleshooting

| Symptom | Resolution |
|---|---|
| `docker compose up` says port already in use | Change `FRONTEND_PORT`, `BACKEND_PORT`, `MAILPIT_PORT`, `POSTGRES_PORT` in `.env`; also set `APP_ORIGIN`, `CORS_ORIGINS`, `NEXT_PUBLIC_SOCKET_URL` to match and rebuild. |
| Header shows “Offline/Reconnecting” | Ensure `NEXT_PUBLIC_SOCKET_URL` is reachable from the browser (default `http://127.0.0.1:5000`) and `CORS_ORIGINS` includes the app origin. Rebuild frontend after changing it. |
| No emails in Mailpit | Check **System Health** SMTP status and outbox counts; `docker compose logs backend`; ensure `mailpit` is healthy. |
| Login returns 403 CSRF | Cookies must be enabled. The frontend fetches `/api/auth/csrf` and sends `X-CSRF-Token`. Direct API writes need the CSRF cookie + header. |
| Integration tests fail connecting to DB/Mailpit | Start dependencies first: `docker compose up -d postgres mailpit`; wait for healthy; then run tests. |
| Want a clean database | `docker compose down -v && docker compose up --build -d` (destroys volumes, uploads, and mail). |
| Webhook 401 | Token missing, invalid, revoked, expired, or you are using a token for a rotated secret. Create/rotate in Webhook Integrations. |
| Webhook 422 | Check `clientCode`, required fields, severity, exact active system names for that client. |

## 20. Security assumptions

- Local demonstration credentials and secrets are public and must never be used in production.
- Cookies: `HttpOnly`, `SameSite=Lax`, `Path=/`; `Secure` is controlled by `COOKIE_SECURE` (false in local HTTP Docker, must be true behind HTTPS). There is no `Domain` attribute.
- CSRF: double-submit cookie (`incidentx_csrf`, readable) must match `X-CSRF-Token` for all state-changing cookie-authenticated requests; webhook intake uses bearer auth and is exempt.
- JWT: HS256 with issuer/audience, 8-hour expiry, `tokenVersion` for invalidation on password change; active status and token version are re-checked from the database on every request and socket handshake.
- Login brute-force protection: 20 failed attempts per 15 minutes per IP + email key; general API limiter 3000/15 min/IP; webhook 120/min/IP.
- CORS: allowlist of configured origins with credentials; Helmet security headers; JSON body limit 1 MB; `x-powered-by` disabled.
- File uploads: maximum 10 MB; only PNG/JPG/WEBP/GIF/PDF/TXT/LOG/CSV; extension ↔ declared MIME consistency; magic-byte checks for binary formats; UTF-8/no-NUL checks for text; random UUID storage names; files stored outside the web root and served only through an authorized route with `X-Content-Type-Options: nosniff`, CSP sandbox for non-PDF previews, `Content-Disposition`, and `Cache-Control: private, no-store`. HTML, SVG, and executables are rejected.
- Webhook tokens: 256 bits of randomness, shown once, stored only as SHA-256 hash, prefix stored for identification; rotation invalidates the previous secret; revocation/expiry returns 401.
- Data access: all incident/report/attachment/analytics operations check client membership for non-admins; admins bypass client membership; unknown cross-client IDs return 403 after existence lookup.
- Reports are deterministic templates; no uploaded or incident content is executed. Email HTML escapes dynamic values.
- Docker Compose publishes host ports on `127.0.0.1` only; PostgreSQL and SMTP are not intended for public exposure.

## 21. Known limitations

- Single-instance presence is in-memory (ephemeral) and is reset on backend restart; stale sockets are cleaned by Socket.IO heartbeat/ping timeout. Multi-replica deployments would need shared presence state.
- Real-time delivery relies on Socket.IO rooms; there is no message broker (out of scope).
- No refresh-token rotation; sessions expire after 8 hours (configurable) and users sign in again.
- No password reset via email, MFA, or SSO; out of scope for this assessment.
- Notification preferences are not individually toggleable; all enabled notification types create in-app and email records.
- Docker Compose is a local demonstration topology, not a hardened production deployment (TLS termination, secret manager, backups, monitoring stack, and external SMTP are deployment responsibilities).
- Playwright E2E tests require the stack to be running and Chromium installed; the SLA-survives-restart acceptance is verified operationally via the documented Docker restart steps and backend persistence tests, not inside the default E2E spec.
- Analytics loads filtered incidents into memory for SLA evaluation; suitable for the seed scale and moderate datasets, but very large installations would push SLA compliance aggregation into SQL.

## 22. Data reset and uninstallation

```bash
docker compose down            # stop containers, keep data volumes
docker compose down -v         # stop and delete PostgreSQL data and uploaded attachments
docker compose down --rmi all  # also remove built images
```

Local non-Docker artifacts can be cleaned with `rm -rf backend/uploads backend/tests/.tmp-uploads backend/dist frontend/.next frontend/node_modules backend/node_modules` (Windows: delete the same folders manually).

## 23. Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components, data model, SLA engine, real-time flow, security architecture.
- [docs/API.md](docs/API.md) — endpoints, payloads, status codes, error shape.
- [docs/TESTING.md](docs/TESTING.md) — test strategy, commands, coverage map.
- [docs/DEMO.md](docs/DEMO.md) — five-minute demo plan and walkthrough.
- [docs/SECURITY.md](docs/SECURITY.md) — controls, threat assumptions, production hardening.
- [docs/FINAL_SUMMARY.md](docs/FINAL_SUMMARY.md) — deliverables, actual verification results, limitations, submission checklist.
- [CHANGELOG.md](CHANGELOG.md) · [VERSION](VERSION)

## 24. Release archive

```bash
node scripts/make-release.js
```

Produces `IncidentX-v1.0.0.zip` in the project root, containing source, migrations, seed, Docker configuration, lockfiles, tests, scripts, and documentation — excluding `node_modules`, build caches, `.env` files, runtime uploads, and archives. The script is pure Node.js: it writes forward-slash entry names, UTF-8 names, and Unix file modes, so the archive works on Windows, macOS, and Linux. It verifies entry exclusions, required files, and forward-slash names.
