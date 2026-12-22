# IncidentX Demo Script (5 minutes)

Target length: **5:00**. Use two browser windows (one normal, one private) so presence and live updates are visible. Record the screen and microphone, then upload the video to the requested destination. The recording and upload are manual steps.

## Before recording

1. Start the stack from the project root: `docker compose up --build -d`
2. Confirm health: `docker compose ps` shows `backend`, `frontend`, `mailpit`, and `postgres` as healthy.
3. The demo database keeps data across restarts. To return to the pristine 30-incident seed, run `docker compose down -v && docker compose up --build -d` (destructive: deletes the database and uploaded files). Do this only if a clean dataset is required.
4. Open these tabs:
   - App: `http://127.0.0.1:3000`
   - Mailpit: `http://127.0.0.1:8025`
5. Use `127.0.0.1`, not `localhost`. On Windows, `localhost` can resolve to IPv6 while Docker listens on IPv4, which breaks the login cookie and socket connection.
6. Keep a terminal open in the project root for the webhook command in Scene 5.

Accounts:

- Manager: `manager1@incidentx.local` / `Manager@12345!`
- Analyst: `analyst1@incidentx.local` / `Analyst@12345!`
- Admin: `admin@incidentx.local` / `Admin@12345!`

## Opening line (0:00–0:10)

"IncidentX is a real-time SOC incident management platform for one team serving many clients. It covers the full lifecycle, persistent SLA timers, authenticated alert intake, live updates, notifications, reports, and analytics."

## Scene 1 — Login and overview (0:10–0:35)

- Sign in as `manager1@incidentx.local`.
- Show the Overview: total, active, open, critical, unassigned, SLA breaches, upcoming breaches, MTTA, MTTR, SLA compliance, online team, trends, distributions, and analyst workload.
- Point out the header shows **Live**.

Narration: "Every number comes from PostgreSQL. The header shows Live only while the authenticated WebSocket is connected."

## Scene 2 — Live board with two users (0:35–1:15)

- Open the private window and sign in as `analyst1@incidentx.local`.
- Put both windows on **Live Incident Board**. Show the presence bar with 2 viewers.
- In the manager window open **New incident**: client Alpha Financial Group, severity High, initial owner Daniel Okafor, system Authentication Server, title "Demo: suspicious login activity", description "Live demo incident for the recording."
- Click **Create incident**. Show that the card appears in the analyst's Open column without a refresh.
- Point out the SLA countdowns on both cards.

Narration: "Create and update events are delivered only to authorized client rooms. The board uses optimistic updates with rollback and resynchronizes on reconnect."

## Scene 3 — Lifecycle, notes, attachment, real-time sync (1:15–2:05)

- In the analyst window open the new incident.
- Click **Acknowledge incident**, then **Start investigation**. Show that the manager browser updates when the manager opens the same incident (or the board).
- Add a note: "Confirmed failed logins from an unknown range and started containment."
- Upload a small `.txt` or `.png` file as evidence. Show it in Notes & attachments and in the timeline.
- Try to close as the analyst: explain that the Close action is not offered, and the backend rejects it with HTTP 403.

Narration: "Every transition is validated on the server. Progress requires an owner. Notes, attachments, and status changes are attributed and appended to the timeline in the same transaction."

## Scene 4 — SLA timers and breach history (2:05–2:35)

- Return to the board or open seeded incident `INC-000001` (unassigned Critical, approaching or past its 15-minute acknowledgement SLA).
- Show warning/breach badges, persisted UTC deadlines, and SLA timeline events.
- Mention that the background worker records warnings at 80% and breaches at the deadline, recovers missed deadlines after a restart, and never duplicates SLA events.
- Mention that a late completion records the breach at the original deadline, not at the completion time.

Narration: "SLA state is stored as timestamps in the database, not as a client-side countdown. Reloads, logouts, and container restarts do not reset a timer."

## Scene 5 — Webhook intake and duplicate prevention (2:35–3:05)

- In the terminal run `node scripts/send-sample-alert.js`.
- Show that the new incident appears live on the board, unassigned, with source Webhook and an external alert ID.
- Run it again with the same alert ID: show the duplicate response and that no second incident is created.
- Optionally show that a bad token returns 401.

Narration: "The webhook uses a bearer token stored only as a SHA-256 hash. It is scoped to one client, validated, rate limited, and duplicate-safe."

## Scene 6 — Resolve, report, close (3:05–3:50)

- As the analyst, open the demo incident, click **Resolve incident**, enter a summary, and confirm.
- Show the status becomes Resolved and a post-incident report (v1) is generated automatically.
- Open **View report**, show the stored snapshot and timeline, and click **Print / Save as PDF** (browser print dialog).
- Switch to the manager, open the same incident, and click **Close incident**. Show that the record is read-only.
- Optionally show that revising the narrative and regenerating creates report version 2.

Narration: "Reports are deterministic templates built from stored records. No external AI service is used. Closing is restricted to managers and admins."

## Scene 7 — Notifications, email, and admin (3:50–4:35)

- Open the bell menu and show unread notifications; mark one as read.
- Switch to Mailpit at `http://127.0.0.1:8025` and show the assignment, resolution, and report emails.
- As `admin@incidentx.local`, show **Users**, **Clients**, **SLA Policies**, **Webhook Integrations** (token prefix only; plaintext shown once), and **System Health** (DB, SMTP, WebSocket, SLA worker, email worker, outbox).

Narration: "In-app and email notifications share a persistent outbox with retries. Admins get health and management without exposing secrets."

## Closing (4:35–5:00)

- Return to Analytics and point at MTTA, MTTR, and SLA compliance.
- State the stack and checks.

Narration: "IncidentX is one local Docker Compose stack: Next.js, Express, PostgreSQL, Socket.IO, and Mailpit. The backend tests, a 20-check live smoke test, and five Playwright browser tests verify the main flows."

## Commands used in the demo

```bash
docker compose ps
node scripts/send-sample-alert.js
EXTERNAL_ALERT_ID=ALERT-1001 node scripts/send-sample-alert.js
node scripts/smoke-test.js
```

## Manual steps still required

- Record the screen and microphone, then upload the video to Google Drive (or the requested destination).
- Submit the repository link and the release archive `IncidentX-v1.0.0.zip` with the video link.

These steps need the user's accounts and were not done by this work.
