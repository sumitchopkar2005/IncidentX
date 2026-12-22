# Testing IncidentX

Four layers of checks: backend unit/integration tests (Vitest + Supertest), a live smoke test, Playwright browser end-to-end tests, and a Docker restart persistence check.

## 1. Prerequisites

- Docker stack running: `docker compose up --build -d`
- Host Node.js 20+ (used for scripts and Playwright)
- Root dependencies installed: `npm install && npx playwright install chromium`

Unit tests need no services at all. `npm run test:unit` uses `backend/vitest.unit.config.ts`, which does not load `tests/global-setup.ts` and does not connect to PostgreSQL.

Integration tests run on the host against the Compose PostgreSQL (`127.0.0.1:55432`) and Mailpit (`127.0.0.1:1025`). They create and migrate a separate `incidentx_test` database. They do not modify the `incidentx` demo database. Start the dependencies first:

```bash
docker compose up -d postgres mailpit
```

## 2. Backend tests

```bash
cd backend
npm test               # unit + integration, sequential
npm run test:unit      # pure logic only, no services
npm run test:integration
npm run typecheck
```

- `tests/unit.test.ts` — SLA deadlines, 80% near-breach boundary, timer completion, breach persistence, severity recalculation, status machine, MTTA/MTTR, compliance, trend buckets, and WebSocket permission revocation (`disconnectUserSockets` closes only the target user's sockets and emits `session:revoked`).
- `tests/integration.test.ts` — real PostgreSQL persistence through the Express app with Supertest: auth and CSRF, RBAC and client isolation, scoped `/users/analysts` directory, lifecycle, late-completion timestamp rules, SLA worker idempotency, policy snapshot stability, webhook auth/duplicates, attachment permissions, notifications, SMTP delivery to Mailpit, analytics, and report isolation.

Verified result on 2026-12-22:

- With PostgreSQL stopped: `npm run test:unit` — **23 passed (23)**, exit code 0, 831 ms.
- With PostgreSQL and Mailpit running: `npm test` — **2 files passed, 46 tests passed** (23 unit, 23 integration), exit code 0, 20.34 s.
- Backend `tsc -p tsconfig.json --noEmit` exit code 0. Frontend `tsc --noEmit` exit code 0. Backend and frontend `npm run lint` exit code 0 (no errors or warnings).

## 3. Live smoke test

Requires the full Docker stack. Run from the project root:

```bash
node scripts/smoke-test.js
```

Checks (20): backend liveness and readiness, login page, Mailpit API, CSRF rejection, admin login, `/auth/me`, anonymous rejection, analyst login, RBAC denial, admin health and no secret leakage, webhook 401, webhook create 201, duplicate 200, `WEBHOOK_RECEIVED` timeline, SLA deadlines, manual incident creation, dashboard analytics, seeded clients.

Verified result on 2026-12-22: **20 checks passed, 0 failed**, exit code 0.

The smoke test and E2E tests create extra incidents in the demo database. To restore the pristine seed, run `docker compose down -v && docker compose up --build -d` (destructive).

## 4. Playwright end-to-end tests

Requires the running stack and Chromium.

```bash
npx playwright test
```

`e2e/incidentx.spec.ts` contains five tests:

1. Login as manager and load the dashboard.
2. Two browser sessions on the live board: real-time card creation, presence, accessible status control.
3. Full lifecycle: acknowledge, investigate, add note, upload attachment, resolve, report generated, close, report page, analytics.
4. Webhook authentication and duplicate handling through the frontend proxy.
5. Analyst restrictions: access denied on admin pages.

Stability changes made on 2026-12-22:

- API-mutating steps wait for the actual PATCH response (`waitForResponse`) and then a persistent UI state, instead of toast-only or wall-clock assertions.
- The report-page check was scoped to the report `article`, because the page header and report heading can briefly both read "Post-Incident Report" during loading. That strict-mode collision caused one failure in an earlier run.

Verified result on 2026-12-22 after those changes: **3 consecutive runs passed, 5/5 tests each** (20.1 s, 19.6 s, 15.0 s), exit code 0.

## 5. SLA restart persistence check (manual)

```bash
docker compose exec -T postgres psql -U incidentx -d incidentx -c \
  'SELECT number, "ackDueAt", "resolveDueAt", "ackWarnedAt", "ackBreachedAt", "resolveWarnedAt", "resolveBreachedAt" FROM "Incident" WHERE number IN (\x27INC-000001\x27, \x27INC-000009\x27) ORDER BY number;'
docker compose restart backend
# wait for readiness
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5000/api/health/ready
# repeat the SELECT and compare
```

Verified on 2026-12-22: readiness returned 200 after restart, and all deadline, warning, and breach columns for `INC-000001` and `INC-000009` were unchanged (`diff` empty).

Seed idempotency was also checked on 2026-12-22 by running `node dist/prisma/seed.js` in the backend container twice. Row counts before and after were identical: 8 users, 5 clients, 53 incidents, 334 timeline events, 22 reports, 282 notifications, 278 email jobs. Both runs reported `53 incidents (0 new)`.

Live socket revocation was checked on 2026-12-22 with a temporary script (removed after use): connected as manager2, sent a no-op membership update from admin, observed `session:revoked` with `{reason: "membership-changed"}`, observed `disconnect` with `io server disconnect`, confirmed the socket closed, then reconnected successfully.

## 6. Clean Docker install timing

On 2026-12-22, containers and locally built images were removed with `docker compose down --rmi local` while the PostgreSQL and upload volumes were kept. Then `docker compose up --build -d` was run and timed until `backend`, `frontend`, `mailpit`, and `postgres` reported healthy.

- The successful run took **693 seconds (11 min 33 s)**, finishing at 22:27:25 local time, exit code 0.
- Two earlier attempts failed with npm `ECONNRESET` network errors (566 s and 1278 s) while downloading packages. The successful retry reused Docker build-cache layers for dependencies that had already completed.
- Because of that cache reuse and the slow/flaky network, 693 s is the measured successful install time, not a from-zero cold-build time. A cold base-image pull alone took 238 s on this machine.

## 7. Builds

Verified on 2026-12-22: backend `npm run build` exit code 0; frontend `npm run build` exit code 0 (20 app pages generated, including static and dynamic routes).

## 8. What is not covered by automated tests

- Demo video recording and submission are manual.
- Multi-replica behavior and shared presence are not covered (single-instance in-memory presence).
- Playwright tests use Chromium only.
- Live socket revocation was verified once with a temporary manual script, not added as a browser E2E test; the close helper is covered by a unit test.
