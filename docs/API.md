# IncidentX API

Base URL (direct): `http://127.0.0.1:5000/api`
Base URL (through the frontend proxy): `http://127.0.0.1:3000/api`

All endpoints except `/api/health/live`, `/api/health/ready`, `/api/auth/csrf`, `/api/auth/login`, and `/api/webhooks/incidents` require the auth cookie.

## Conventions

Success response:

```json
{ "success": true, "data": {}, "meta": { "page": 1, "pageSize": 20, "total": 30, "totalPages": 2 } }
```

Error response:

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [] } }
```

Common status codes: 400 invalid request, 401 not authenticated, 403 role or client access denied, 404 not found, 409 conflict or stale version, 422 validation or invalid state transition, 429 rate limited, 500 server error.

Auth details:

- Login sets `incidentx_token` (HTTP-only) and `incidentx_csrf` (readable) cookies.
- State-changing requests (POST, PATCH, PUT, DELETE) with cookie auth must send `X-CSRF-Token` equal to the `incidentx_csrf` cookie. Fetch it from `GET /api/auth/csrf`.
- Pagination query: `page`, `pageSize`.

## Health

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health/live` | Public | Liveness, 200 |
| GET | `/health/ready` | Public | Database check, 200 or 503 |
| GET | `/health` | ADMIN, SOC_MANAGER | Version, uptime, DB/SMTP/WebSocket/worker/outbox status; no secrets |

## Auth

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/auth/csrf` | Public | Returns `{csrfToken}`; sets CSRF cookie |
| POST | `/auth/login` | Public + CSRF | `{email, password}`; sets cookies; returns user |
| POST | `/auth/logout` | Public + CSRF | Clears cookies |
| GET | `/auth/me` | Any | Current user and client memberships |
| PATCH | `/auth/profile` | Any | Update own name/email |
| PATCH | `/auth/password` | Any | `{currentPassword, newPassword}`; increments token version and disconnects live sockets (`session:revoked`) |

## Users

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/users/assignable?clientId=` | Any with client access | Active users assignable to the client |
| GET | `/users/analysts` | Any | Lightweight active user list, scoped to users who share an authorized client with the caller (plus admins); admins see all active users |
| GET | `/users` | ADMIN, SOC_MANAGER | All users |
| POST | `/users` | ADMIN | Create user with role and client memberships |
| GET | `/users/:id` | ADMIN, SOC_MANAGER | User detail |
| PATCH | `/users/:id` | ADMIN | Update name, role, active, memberships, password reset. Credential, role, active-state, or membership changes disconnect that user's live sockets (`session:revoked`) |

## Clients, membership, systems

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/clients` | Any | Only authorized clients; filters `search`, `active`; paginated |
| POST | `/clients` | ADMIN, SOC_MANAGER | Create client; unique `code` |
| GET | `/clients/:id` | Any with access | Detail with members, systems, policies, recent incidents |
| PATCH | `/clients/:id` | ADMIN, SOC_MANAGER | Update client; only ADMIN changes `code` |
| POST | `/clients/:id/members` | ADMIN, SOC_MANAGER | `{userId}`; disconnects the user's live sockets to recompute client rooms |
| DELETE | `/clients/:id/members/:userId` | ADMIN, SOC_MANAGER | Remove membership; disconnects the user's live sockets immediately |
| POST | `/clients/:id/systems` | ADMIN, SOC_MANAGER | Create system for client |
| GET | `/systems?clientId=` | Any with client access | Systems of one client |
| PATCH | `/systems/:id` | ADMIN, SOC_MANAGER | Update system, including `active` |

## Incidents

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/incidents` | Any | Authorized clients only. Filters: `clientId`, `severity`, `status`, `source`, `slaStatus`, `assigneeId` (`me`, `unassigned`, uuid), `search`, `from`, `to`, `sortBy`, `sortDir` |
| POST | `/incidents` | Any | Create manual incident. Analysts are auto-assigned to self. Returns 201 |
| GET | `/incidents/:id` | Any with access | Detail with attachments and reports |
| PATCH | `/incidents/:id` | Any with access | Update fields; send `version`. Resolved incidents allow only root cause, resolution summary, preventive actions. Analysts only edit their own incidents and cannot change severity. Closed incidents are rejected |
| PATCH | `/incidents/:id/status` | Any with access | `{status, version, resolutionSummary?, rootCause?, preventiveActions?}`. Enforces lifecycle, assignment, role (only managers/admins close), and resolution summary ≥ 10 characters |
| PATCH | `/incidents/:id/assign` | Any with access | `{assigneeId, version?}`. Assignee must be active and authorized for the client |
| GET | `/incidents/:id/timeline` | Any with access | Append-only events |
| POST | `/incidents/:id/notes` | Any with access | `{message}`; adds a timeline note |
| POST | `/incidents/:id/attachments` | Any with access | `multipart/form-data` field `file`; max 10 MB; allowed PNG, JPG, WEBP, GIF, PDF, TXT, LOG, CSV |
| GET | `/incidents/:id/attachments/:attachmentId` | Any with access | Download or inline preview; permission checked |
| POST | `/incidents/:id/report` | Any with access | Regenerate report after narrative revision; creates a new version |

Status values: `OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `RESOLVED`, `CLOSED`. Severity values: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`.

SLA timestamps: a late acknowledgement or resolution records `ackBreachedAt` / `resolveBreachedAt` at the original deadline (`ackDueAt` / `resolveDueAt`), not at completion time. `ackWarnedAt` / `resolveWarnedAt` are set only when completion occurs at or after the 80% warning threshold; on-time completions before that threshold leave them `null`.

## SLA policies

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/sla-policies` | Any | Global policies plus overrides for authorized clients |
| POST | `/sla-policies` | ADMIN (global); ADMIN or SOC_MANAGER (client override) | `{name, severity, ackMinutes, resolveMinutes, clientId?, active?}`; unique scope + severity |
| PATCH | `/sla-policies/:id` | Same as create | Editing does not change existing incidents |
| DELETE | `/sla-policies/:id` | ADMIN or SOC_MANAGER for client override | Global policies cannot be deleted; deactivate instead |

## Webhooks

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/webhooks/incidents` | `Authorization: Bearer <token>` | No cookie or CSRF. See payload below |
| GET | `/webhooks/tokens` | ADMIN | Token metadata only (prefix, scope, expiry, revocation) |
| POST | `/webhooks/tokens` | ADMIN | Create token; returns plaintext `token` once |
| POST | `/webhooks/tokens/:id/rotate` | ADMIN | New secret shown once; old secret stops working |
| POST | `/webhooks/tokens/:id/revoke` | ADMIN | Revokes token |
| GET | `/webhooks/activity` | ADMIN | Webhook-sourced incidents, paginated |

Webhook payload:

```json
{
  "externalAlertId": "ALERT-1001",
  "clientCode": "ALPHA",
  "title": "Suspicious login activity detected",
  "description": "Multiple failed login attempts detected.",
  "severity": "HIGH",
  "category": "Security",
  "affectedSystems": ["Authentication Server"]
}
```

Responses: 201 `{duplicate: false, incident}` created; 200 `{duplicate: true, incident}` duplicate for the same token and `externalAlertId`; 400 invalid JSON; 401 missing, invalid, revoked, or expired token; 403 token scoped to another client; 422 invalid payload, unknown client, inactive client, unknown or inactive system; 429 rate limited (120/min/IP).

## Notifications

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/notifications` | Any | Own notifications |
| GET | `/notifications/unread-count` | Any | Unread count |
| PATCH | `/notifications/:id/read` | Any | Mark one as read |
| POST | `/notifications/read-all` | Any | Mark all as read |

## Reports

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/reports` | Any | Reports for authorized clients, paginated |
| GET | `/reports/incident/:incidentId` | Any with access | Report versions for one incident |
| GET | `/reports/:id` | Any with access | Report detail and snapshot |

## Analytics

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/analytics/dashboard` | Any | Summary totals, SLA counts, MTTA, MTTR, compliance, trends, distributions, workload, recent activity |
| GET | `/analytics/summary` | Any | Filtered analytics: MTTA, MTTR, acknowledgement/resolution/overall compliance, trends, distributions, workload, breach history, average resolution by severity |

Non-admin users receive only authorized clients. Compliance = compliant ÷ (compliant + breached) completed obligations; pending obligations are excluded; result is `null` (N/A) when there are no completed obligations.

## Socket.IO

URL: `http://127.0.0.1:5000` with credentials. The handshake uses the auth cookie. The server joins each socket to rooms for authorized clients and emits events such as `incident:created`, `incident:updated`, `incident:assigned`, `incident:status`, `timeline:event`, `notification:new`, `sla:warning`, `sla:breach`, `report:generated`, and `presence:updated`.

Permission revocation: after a password change or admin reset, role change, deactivation, or client membership add/remove, the affected user's sockets receive `session:revoked` with `{reason}` and are closed. The client reconnects and the handshake recomputes rooms and permissions from the database. Presence payloads include user id, name, role, and viewing-board flag only; they do not include email.
