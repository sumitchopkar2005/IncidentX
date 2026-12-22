# IncidentX Security

IncidentX v1.0.0 is built for local demonstration and evaluation. This document lists the controls that are implemented, the assumptions behind them, and what a production deployment must change.

## 1. Authentication

- Passwords are hashed with bcrypt. Plaintext passwords are never stored or logged.
- Login issues a JWT (HS256, issuer and audience set, 8-hour expiry) in a cookie named `incidentx_token`: `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`. `Secure` is controlled by `COOKIE_SECURE` (false in local HTTP Docker; must be true behind HTTPS).
- Every authenticated request re-checks the user in the database: account must be active and the token's `tokenVersion` must match. Password change or admin reset increments `tokenVersion`, so old sessions stop working.
- Socket.IO handshakes verify the same cookie and database state.
- Live socket permission revocation: a password change, admin password reset, role change, deactivation, or client membership add/remove emits `session:revoked` to that user's sockets and closes them. Reconnection re-runs the handshake checks and recomputes authorized client rooms from the database.
- Login rate limit: 20 failed attempts per 15 minutes per IP + email key. General API limit: 3000 requests per 15 minutes per IP. Webhook limit: 120 requests per minute per IP.
- No refresh-token rotation, password reset by email, MFA, or SSO in v1.0.0.

## 2. CSRF

- Double-submit cookie: a readable `incidentx_csrf` cookie must match the `X-CSRF-Token` header on every state-changing request that uses cookie auth.
- The webhook intake `POST /api/webhooks/incidents` uses bearer auth and is exempt by exact path.
- CORS uses an allowlist of configured origins with credentials. Requests from unknown origins can still send cookies only if the browser allows it; the CSRF token blocks the state change.

## 3. Authorization and client isolation

- Roles: `ADMIN` (all), `SOC_MANAGER` (authorized clients; create/assign/change severity/close; client SLA overrides), `ANALYST` (authorized clients; create and work on own incidents; no close, no severity change, no admin pages).
- Membership is checked in the backend for: incident list/detail/update/status/assign/notes/attachments/timeline/report, report reads, analytics queries, client and SLA policy reads, the `/users/analysts` directory, and Socket.IO rooms.
- Admin bypasses client membership. Cross-client access returns 403 after an existence lookup.
- `/api/users/analysts` returns only active users who share an authorized client with the caller, plus admins; admins see all active users. This prevents cross-client user enumeration.
- Presence payloads expose user id, name, role, and board-viewing state only; email addresses are not broadcast.
- Hidden UI controls are never the only control.

## 4. Webhook tokens

- 256 bits of randomness. Shown once at creation or rotation. Stored only as a SHA-256 hash plus a 12-character prefix for identification.
- Optional client scope and expiry. Rotation replaces the hash, so the old secret stops working. Revocation or expiry returns 401.
- Duplicate prevention: the same token + `externalAlertId` returns the existing incident with 200 and `{duplicate: true}`. A different token may create its own incident.
- Raw tokens are never logged or returned by list endpoints.

## 5. Input validation and errors

- Every request body and query is validated with Zod. Invalid input returns 400 or 422 with a structured error.
- JSON body limit is 1 MB. `x-powered-by` is disabled. Helmet sets security headers.
- Database errors are mapped to safe responses. Stack traces and SQL details are not returned to clients.

## 6. Uploads and previews

- Maximum size 10 MB. Allowed: PNG, JPG, WEBP, GIF, PDF, TXT, LOG, CSV.
- Extension and declared MIME type must match. Binary formats are checked by magic bytes. Text formats must be valid UTF-8 without NUL bytes. HTML, SVG, and executables are rejected.
- Files are stored under random UUID names outside the web root and served only through an authorized route that checks incident access.
- Download responses set `X-Content-Type-Options: nosniff`, `Content-Disposition`, and `Cache-Control: private, no-store`. Non-PDF inline previews add a CSP sandbox.

## 7. Logging and health

- Pino logs redact cookies, authorization headers, tokens, passwords, and secrets.
- `GET /api/health` (ADMIN/SOC_MANAGER) returns version, uptime, service statuses, DB latency, SMTP reachability, socket counts, worker state, and outbox counts. It contains no credentials, connection strings, or stack traces.
- `/api/health/live` and `/api/health/ready` are public and return minimal status.

## 8. Reports and emails

- Reports are deterministic templates from stored data; no LLM or external service. Missing fields show "Not recorded".
- Email HTML escapes dynamic values. Emails go only to Mailpit in the local stack.

## 9. Local demonstration assumptions

- The Compose file publishes ports on `127.0.0.1` only. PostgreSQL and SMTP are not meant for public exposure.
- Demo accounts, the demo webhook token, the database password, and `JWT_SECRET` in `.env.example` are public and local-only.
- `COOKIE_SECURE=false` because local Docker uses HTTP.
- The database is reachable on host port 55432 to support host-run integration tests.

## 10. Production hardening checklist

- Serve behind HTTPS with HSTS. Set `COOKIE_SECURE=true`.
- Set a strong random `JWT_SECRET` and a dedicated database password. Manage secrets outside Git.
- Remove or disable demonstration accounts and revoke the demo webhook token.
- Restrict network access to backend and database. Do not publish PostgreSQL or Mailpit publicly. Replace Mailpit with a real SMTP provider.
- Add backups, monitoring, log shipping, and an image scanning process.
- Use multiple backend replicas only with shared presence and session-invalidation strategy (for example Redis).
- Add MFA, password reset, and session management if required.
