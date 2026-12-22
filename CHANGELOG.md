# Changelog

All notable changes to IncidentX are documented in this file. The format follows Keep a Changelog and the project uses semantic versioning.

## [Unreleased] — 2026-12-22

### Fixed

- **SLA completion timestamps:** a late acknowledgement or resolution now records `ackBreachedAt` / `resolveBreachedAt` at the original deadline (`dueAt`), not at the time the action was taken. Warning timestamps (`ackWarnedAt` / `resolveWarnedAt`) are stored only when now is at or after the 80% warning threshold; on-time completions before the threshold leave them empty. The SLA worker, pure evaluator, and status route agree on these rules. Regression tests cover both cases.
- **Live socket permission revocation:** password change, admin password reset, role change, deactivation, and client-membership add/remove now call `disconnectUserSockets`, which emits `session:revoked` and closes that user's sockets. The frontend invalidates the auth query after an `unauthorized` handshake error, so reconnection uses fresh permissions and client rooms.
- **User directory isolation:** `GET /api/users/analysts` now returns only active users who share an authorized client with the caller, plus admins. Presence payloads no longer include email addresses.
- **Release archive:** `scripts/make-release.js` is now a pure Node.js ZIP writer (CRC32, deflate, UTF-8 entry names, forward slashes, Unix file modes, `docker-entrypoint.sh` 0755). It builds the same archive on Windows, macOS, and Linux and verifies required files and exclusions.
- **Lint and prompts:** all backend ESLint errors and frontend ESLint warnings are resolved. Next.js workspace-root detection sets `outputFileTracingRoot` safely for both local workspaces and Docker builds.

### Changed

- Backend unit tests use `backend/vitest.unit.config.ts` and no longer load the PostgreSQL global setup. `npm run test:unit` passes with PostgreSQL stopped.
- Playwright E2E tests wait for explicit API responses and persistent UI state instead of toast-only or wall-clock assertions, which removes timing flakes.

## [1.0.0] — 2026-12-15

### Added

- **Authentication and RBAC:** cookie-based JWT sessions (HTTP-only, SameSite=Lax), CSRF double-submit protection for cookie-authenticated state changes, bcrypt password hashing, login rate limiting, active/inactive accounts, session invalidation on password change, profile and password management.
- **Roles and client isolation:** ADMIN, SOC_MANAGER and ANALYST roles enforced on every REST endpoint, attachment download, analytics query and Socket.IO room; per-client membership authorization.
- **Incident management:** manual creation, unique human-readable IDs (`INC-000001`), strict lifecycle (OPEN → ACKNOWLEDGED → INVESTIGATING → RESOLVED → CLOSED), owner requirement before acknowledgement/resolution, assignment and reassignment, optimistically versioned updates, optimistic concurrency conflict handling, edit rules, resolution summary requirement, and append-only attributed timeline.
- **Persistent SLA engine:** separate acknowledgement and resolution timers, global and client-specific policies, 80% warning threshold, breach recording, severity-change deadline recalculation from the original creation timestamp that preserves breach history, snapshot stability when policies change, and a restart-safe background worker with duplicate prevention through unique constraints and persisted dedupe keys.
- **Real-time incident board:** five-column Kanban board using dnd-kit with accessible “Move to” controls, server-validated transitions, optimistic updates with rollback, client/severity/owner/status/SLA/search filters, SLA countdowns, and live viewer presence with multi-tab handling.
- **Socket.IO gateway:** authenticated handshake, per-client rooms, events for incident create/update/assignment/status, timeline events, notifications, SLA warning/breach, report availability and presence; client resynchronization on connect/reconnect and honest connection status indicator.
- **Authenticated webhook intake:** `POST /api/webhooks/incidents` with bearer tokens stored as SHA-256 hashes, token creation/rotation/revocation/expiry, optional client scoping, rate limiting, payload validation, affected-system verification, duplicate prevention per token and external alert ID, timeline/SLA setup, and admin integration activity view.
- **Notes and attachments:** attributed investigation notes, secure uploads (PNG, JPG, WEBP, GIF, PDF, TXT, LOG, CSV) with size limits, MIME/signature/text validation, randomized storage names, persistent Docker volume, permission-checked download and safe inline preview for supported formats.
- **Notifications and email:** persistent in-app notifications, unread count, mark read/mark all read, incident deep links, live delivery, email templates, and a persistent outbox with bounded retries delivering to Mailpit through Nodemailer.
- **Reports:** automatic deterministic post-incident report generation on resolution, versioned revisions, report listing and printable report page with Save as PDF support; missing narrative fields display “Not recorded”.
- **Analytics and dashboard:** database-derived KPIs, MTTA, MTTR, acknowledgement/resolution/overall SLA compliance with documented denominators, severity/client/status distributions, daily/weekly trends, workload, breach history and resolution time by severity.
- **Administration and observability:** user management, client membership, systems, SLA policies, webhook tokens, settings, liveness/readiness endpoints, detailed health view for admins/managers, structured Pino logs with request correlation IDs, graceful shutdown and worker health.
- **Delivery:** Docker Compose stack (PostgreSQL, Mailpit, backend, frontend), multi-stage Dockerfiles, migrations, idempotent demonstration seed with 8 users, 5 clients, 15 systems, 30 incidents, 120+ timeline events and completed reports, sample alert script, smoke test, backend unit/integration tests, Playwright specifications and release packaging script.

### Security notes

- Local demonstration defaults (database password, JWT secret, demo accounts, demo webhook token) are intentionally non-production and documented in the README.
- `COOKIE_SECURE=false` is used for local HTTP Docker runs; production deployments must serve over HTTPS and enable secure cookies, rotate secrets and replace demonstration accounts.
