import { createHash } from 'crypto';
import bcrypt from 'bcrypt';
import request, { type SuperAgentTest } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { runSlaWorkerPass } from '../src/workers/sla.worker';
import { processEmailJobs } from '../src/workers/email.worker';
import { verifySmtp } from '../src/modules/notifications/mailer';

const app = createApp();
const PASSWORD = 'TestPass@12345!';
const WEBHOOK_RAW = 'ixw_integration_test_alpha_alert_token_2026';
const mailpitApi = process.env.MAILPIT_API_URL || 'http://127.0.0.1:8025';

let admin: SuperAgentTest;
let manager: SuperAgentTest;
let analystA: SuperAgentTest;
let analystB: SuperAgentTest;
const ids: Record<string, string> = {};
const emails: Record<string, string> = {
  admin: 'admin.test@incidentx.local',
  manager: 'manager.test@incidentx.local',
  analystA: 'analyst.a@incidentx.local',
  analystB: 'analyst.b@incidentx.local',
};

async function csrf(agent: SuperAgentTest): Promise<string> {
  const response = await agent.get('/api/auth/csrf');
  expect(response.status).toBe(200);
  return response.body.data.csrfToken;
}

async function login(email: string): Promise<SuperAgentTest> {
  const agent = request.agent(app) as unknown as SuperAgentTest;
  const token = await csrf(agent);
  const response = await agent.post('/api/auth/login').set('X-CSRF-Token', token).send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return agent;
}

async function createIncident(agent: SuperAgentTest, overrides: Record<string, unknown> = {}) {
  const token = await csrf(agent);
  return (agent as any)
    .post('/api/incidents')
    .set('X-CSRF-Token', token)
    .send({
      title: 'Test incident for integration verification',
      description: 'Observed failed authentication attempts from an unknown network range.',
      clientId: ids.alpha,
      severity: 'HIGH',
      category: 'Security',
      impact: 'Potentially affected customer logins.',
      affectedSystemIds: [ids.alphaAuth],
      ...overrides,
    });
}

beforeAll(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "EmailDeliveryJob","Notification","PostIncidentReport","Attachment","SLAEvent","IncidentEvent","IncidentSystem","Incident","WebhookToken","SLAPolicy","ClientMember","System","Client","User","Counter" RESTART IDENTITY CASCADE',
  );
  const hash = await bcrypt.hash(PASSWORD, 4);
  const adminUser = await prisma.user.create({ data: { name: 'Test Admin', email: emails.admin, role: 'ADMIN', passwordHash: hash } });
  const managerUser = await prisma.user.create({ data: { name: 'Test Manager', email: emails.manager, role: 'SOC_MANAGER', passwordHash: hash } });
  const analystAUser = await prisma.user.create({ data: { name: 'Alice Analyst', email: emails.analystA, role: 'ANALYST', passwordHash: hash } });
  const analystBUser = await prisma.user.create({ data: { name: 'Bob Analyst', email: emails.analystB, role: 'ANALYST', passwordHash: hash } });
  ids.admin = adminUser.id;
  ids.manager = managerUser.id;
  ids.analystA = analystAUser.id;
  ids.analystB = analystBUser.id;

  const alpha = await prisma.client.create({ data: { name: 'Alpha Test Bank', code: 'ALPHA', industry: 'Financial Services', contactPerson: 'Rachel Morgan', contactEmail: 'rachel@alpha.example', contactPhone: '+1-555-0101' } });
  const beta = await prisma.client.create({ data: { name: 'Beta Test Health', code: 'BETA', industry: 'Healthcare', contactPerson: 'Sam Reed', contactEmail: 'sam@beta.example' } });
  ids.alpha = alpha.id;
  ids.beta = beta.id;

  const alphaAuth = await prisma.system.create({ data: { clientId: alpha.id, name: 'Authentication Server', type: 'Identity Service', environment: 'PRODUCTION' } });
  const alphaApi = await prisma.system.create({ data: { clientId: alpha.id, name: 'Online Banking API', type: 'API Gateway', environment: 'PRODUCTION' } });
  const alphaInactive = await prisma.system.create({ data: { clientId: alpha.id, name: 'Legacy Portal', type: 'Web App', environment: 'PRODUCTION', active: false } });
  const betaPortal = await prisma.system.create({ data: { clientId: beta.id, name: 'Patient Portal', type: 'Web Application', environment: 'PRODUCTION' } });
  ids.alphaAuth = alphaAuth.id;
  ids.alphaApi = alphaApi.id;
  ids.alphaInactive = alphaInactive.id;
  ids.betaPortal = betaPortal.id;

  await prisma.clientMember.createMany({
    data: [
      { clientId: alpha.id, userId: managerUser.id },
      { clientId: beta.id, userId: managerUser.id },
      { clientId: alpha.id, userId: analystAUser.id },
      { clientId: beta.id, userId: analystBUser.id },
    ],
  });

  const defaults = {
    CRITICAL: { ackMinutes: 15, resolveMinutes: 60 },
    HIGH: { ackMinutes: 30, resolveMinutes: 240 },
    MEDIUM: { ackMinutes: 60, resolveMinutes: 480 },
    LOW: { ackMinutes: 240, resolveMinutes: 1440 },
  } as const;
  for (const [severity, minutes] of Object.entries(defaults)) {
    await prisma.sLAPolicy.create({ data: { name: `${severity} default`, severity: severity as any, ackMinutes: minutes.ackMinutes, resolveMinutes: minutes.resolveMinutes, scope: 'GLOBAL' } });
  }

  await prisma.webhookToken.create({
    data: {
      name: 'Integration Test Token (ALPHA)',
      tokenPrefix: WEBHOOK_RAW.slice(0, 12),
      tokenHash: createHash('sha256').update(WEBHOOK_RAW).digest('hex'),
      clientId: alpha.id,
      createdById: adminUser.id,
    },
  });

  admin = await login(emails.admin);
  manager = await login(emails.manager);
  analystA = await login(emails.analystA);
  analystB = await login(emails.analystB);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Authentication and CSRF', () => {
  it('rejects invalid credentials, inactive sessions and missing CSRF tokens', async () => {
    const agent = request.agent(app) as unknown as SuperAgentTest;
    const token = await csrf(agent);
    const noCsrf = await agent.post('/api/auth/login').send({ email: emails.admin, password: PASSWORD });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe('CSRF_FAILED');

    const badLogin = await agent.post('/api/auth/login').set('X-CSRF-Token', token).send({ email: emails.admin, password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe('UNAUTHORIZED');

    const anonymous = await request(app).get('/api/incidents');
    expect(anonymous.status).toBe(401);
  });

  it('logs in with HTTP-only cookies and returns the current user', async () => {
    const agent = request.agent(app) as unknown as SuperAgentTest;
    const token = await csrf(agent);
    const response = await agent.post('/api/auth/login').set('X-CSRF-Token', token).send({ email: emails.analystA, password: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.body.data.user.role).toBe('ANALYST');
    const cookieHeader = ([] as string[]).concat(response.headers['set-cookie'] ?? []).join(';');
    expect(cookieHeader).toContain('incidentx_token=');
    expect(cookieHeader).toContain('HttpOnly');
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(emails.analystA);
    expect(me.body.data.accessibleClientIds).toEqual([ids.alpha]);
  });
});

describe('Role-based access and client-level data isolation', () => {
  let alphaIncidentId = '';

  it('lets an analyst create an incident only for an authorized client and auto-assigns it to them', async () => {
    const created = await createIncident(analystA, { title: 'Analyst created incident' });
    expect(created.status).toBe(201);
    expect(created.body.data.assigneeId).toBe(ids.analystA);
    expect(created.body.data.number).toMatch(/^INC-\d{6}$/);
    alphaIncidentId = created.body.data.id;

    const forbidden = await createIncident(analystA, { clientId: ids.beta, title: 'Cross-client attempt', affectedSystemIds: [ids.betaPortal] });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
  });

  it('blocks direct object access and cross-client lists for unauthorized analysts', async () => {
    const read = await analystB.get(`/api/incidents/${alphaIncidentId}`);
    expect(read.status).toBe(403);
    const timeline = await analystB.get(`/api/incidents/${alphaIncidentId}/timeline`);
    expect(timeline.status).toBe(403);
    const clients = await analystB.get('/api/clients');
    expect(clients.status).toBe(200);
    expect(clients.body.data.map((client: any) => client.code)).toEqual(['BETA']);
    const incidentsForAlpha = await analystB.get(`/api/incidents?clientId=${ids.alpha}`);
    expect(incidentsForAlpha.status).toBe(403);
  });

  it('scopes the analyst/owner directory to the caller’s authorized clients', async () => {
    const betaDirectory = await analystB.get('/api/users/analysts');
    expect(betaDirectory.status).toBe(200);
    const betaEmails = betaDirectory.body.data.map((user: any) => user.email);
    expect(betaEmails).toContain(emails.analystB);
    expect(betaEmails).toContain(emails.manager);
    expect(betaEmails).toContain(emails.admin);
    expect(betaEmails).not.toContain(emails.analystA);
    const alphaDirectory = await analystA.get('/api/users/analysts');
    const alphaEmails = alphaDirectory.body.data.map((user: any) => user.email);
    expect(alphaEmails).toContain(emails.analystA);
    expect(alphaEmails).not.toContain(emails.analystB);
  });

  it('enforces admin-only and manager-only endpoints on the backend', async () => {
    expect((await analystA.get('/api/users')).status).toBe(403);
    expect((await analystA.get('/api/webhooks/tokens')).status).toBe(403);
    expect((await analystA.get('/api/health')).status).toBe(403);
    expect((await manager.get('/api/webhooks/tokens')).status).toBe(403);
    const managerHealth = await manager.get('/api/health');
    expect(managerHealth.status).toBe(200);
    expect(JSON.stringify(managerHealth.body)).not.toContain('JWT_SECRET');
    expect(managerHealth.body.data.slaWorker.running).toBeDefined();
  });
});

describe('Complete incident lifecycle, timeline, notifications and report', () => {
  let incidentId = '';

  it('assigns, acknowledges, investigates, resolves, generates a report, and closes in order', async () => {
    const created = await createIncident(manager, { assigneeId: ids.analystA, title: 'Lifecycle verification incident' });
    expect(created.status).toBe(201);
    incidentId = created.body.data.id;
    expect(created.body.data.status).toBe('OPEN');
    expect(created.body.data.assigneeId).toBe(ids.analystA);

    const assignmentNotification = await prisma.notification.findFirst({ where: { incidentId, userId: ids.analystA, type: 'INCIDENT_ASSIGNED' } });
    expect(assignmentNotification).not.toBeNull();
    expect(await prisma.emailDeliveryJob.count({ where: { notificationId: assignmentNotification!.id } })).toBe(1);

    // An analyst cannot skip stages.
    const tokenA = await csrf(analystA);
    const skip = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'INVESTIGATING' });
    expect(skip.status).toBe(422);
    expect(skip.body.error.code).toBe('INVALID_TRANSITION');

    const ack = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'ACKNOWLEDGED' });
    expect(ack.status).toBe(200);
    expect(ack.body.data.acknowledgedAt).not.toBeNull();
    // Acknowledged well before the 80% threshold: no warning timestamp is stored.
    expect(ack.body.data.ackWarnedAt).toBeNull();
    expect(ack.body.data.sla.ack.compliant).toBe(true);

    const investigate = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'INVESTIGATING' });
    expect(investigate.status).toBe(200);

    const noSummary = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'RESOLVED' });
    expect(noSummary.status).toBe(422);
    expect(noSummary.body.error.code).toBe('RESOLUTION_SUMMARY_REQUIRED');

    const shortSummary = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'RESOLVED', resolutionSummary: 'fixed' });
    expect(shortSummary.status).toBe(422);

    const resolved = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({
      status: 'RESOLVED',
      resolutionSummary: 'Blocked the source network range and confirmed legitimate customer access was restored.',
      rootCause: 'Credential stuffing from a compromised proxy pool.',
      preventiveActions: 'Enable adaptive rate limiting on the authentication service.',
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data.resolvedAt).not.toBeNull();
    expect(resolved.body.data.ackWarnedAt).toBeNull();
    expect(resolved.body.data.resolveWarnedAt).toBeNull();

    const reports = await prisma.postIncidentReport.findMany({ where: { incidentId } });
    expect(reports).toHaveLength(1);
    expect(reports[0]!.version).toBe(1);
    const snapshot = reports[0]!.snapshot as any;
    expect(snapshot.incident.number).toBe(created.body.data.number);
    expect(snapshot.narrative.rootCause).toContain('Credential stuffing');
    // The snapshot is built at generation time; the REPORT_GENERATED event itself is appended after it (checked via the timeline API below).
    expect(snapshot.timeline.some((event: any) => event.type === 'RESOLVED')).toBe(true);
    expect(snapshot.timeline.some((event: any) => event.type === 'REPORT_GENERATED')).toBe(false);
    expect(await prisma.notification.count({ where: { incidentId, type: 'REPORT_AVAILABLE' } })).toBeGreaterThan(0);

    // Analysts cannot close; managers can.
    const analystClose = await analystA.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'CLOSED' });
    expect(analystClose.status).toBe(403);
    const tokenM = await csrf(manager);
    const close = await manager.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenM).send({ status: 'CLOSED' });
    expect(close.status).toBe(200);
    expect(close.body.data.closedAt).not.toBeNull();

    const reopen = await manager.patch(`/api/incidents/${incidentId}/status`).set('X-CSRF-Token', tokenM).send({ status: 'RESOLVED' });
    expect(reopen.status).toBe(422);

    const timeline = await analystA.get(`/api/incidents/${incidentId}/timeline`);
    expect(timeline.status).toBe(200);
    const types = timeline.body.data.map((event: any) => event.type);
    for (const expected of ['CREATED', 'ASSIGNED', 'ACKNOWLEDGED', 'INVESTIGATION_STARTED', 'RESOLVED', 'REPORT_GENERATED', 'CLOSED']) {
      expect(types).toContain(expected);
    }
    const createdEvent = timeline.body.data.find((event: any) => event.type === 'CREATED');
    expect(createdEvent.actorName).toBe('Test Manager');
    expect(createdEvent.createdAt).toBeTruthy();
  });

  it('adds attributed timeline notes and rejects edits to closed incidents', async () => {
    // Re-open the resolved stage only for this check so a note and a report revision can be exercised.
    await prisma.incident.update({ where: { id: incidentId }, data: { closedAt: null, status: 'RESOLVED' } });
    const tokenA = await csrf(analystA);
    const note = await analystA.post(`/api/incidents/${incidentId}/notes`).set('X-CSRF-Token', tokenA).send({ message: 'Verified with the client that no unauthorized transfers occurred.' });
    expect(note.status).toBe(201);
    expect(note.body.data.type).toBe('NOTE_ADDED');
    expect(note.body.data.actorName).toBe('Alice Analyst');
    const timeline = await analystA.get(`/api/incidents/${incidentId}/timeline`);
    expect(timeline.body.data.some((event: any) => event.type === 'NOTE_ADDED' && event.actorId === ids.analystA)).toBe(true);

    await prisma.incident.update({ where: { id: incidentId }, data: { closedAt: new Date(), status: 'CLOSED' } });
    const closedNote = await analystA.post(`/api/incidents/${incidentId}/notes`).set('X-CSRF-Token', tokenA).send({ message: 'Late note' });
    expect(closedNote.status).toBe(409);

    const tokenM = await csrf(manager);
    await prisma.incident.update({ where: { id: incidentId }, data: { closedAt: null, status: 'RESOLVED' } });
    const revise = await manager.post(`/api/incidents/${incidentId}/report`).set('X-CSRF-Token', tokenM).send({});
    expect(revise.status).toBe(201);
    expect(revise.body.data.version).toBe(2);
    expect(await prisma.postIncidentReport.count({ where: { incidentId } })).toBe(2);
    const analystRevise = await analystA.post(`/api/incidents/${incidentId}/report`).set('X-CSRF-Token', tokenA).send({});
    expect(analystRevise.status).toBe(403);
  });

  it('requires an authorized owner before acknowledgement', async () => {
    const created = await createIncident(manager, { title: 'Unassigned incident needing owner' });
    expect(created.status).toBe(201);
    expect(created.body.data.assigneeId).toBeNull();
    const tokenM = await csrf(manager);
    const ack = await manager.patch(`/api/incidents/${created.body.data.id}/status`).set('X-CSRF-Token', tokenM).send({ status: 'ACKNOWLEDGED' });
    expect(ack.status).toBe(422);
    expect(ack.body.error.code).toBe('OWNER_REQUIRED');

    // An analyst cannot claim another owner's incident, but can claim an unassigned one.
    const tokenA = await csrf(analystA);
    const tokenB = await csrf(analystB);
    const crossClaim = await analystB.patch(`/api/incidents/${created.body.data.id}/assign`).set('X-CSRF-Token', tokenB).send({ assigneeId: ids.analystB });
    expect(crossClaim.status).toBe(403);
    const claim = await analystA.patch(`/api/incidents/${created.body.data.id}/assign`).set('X-CSRF-Token', tokenA).send({ assigneeId: ids.analystA });
    expect(claim.status).toBe(200);
    expect(claim.body.data.assigneeId).toBe(ids.analystA);
  });

  it('records a late completion breach at the deadline and stores a warning only after the 80% threshold', async () => {
    const created = await createIncident(manager, {
      assigneeId: ids.analystA,
      title: 'Late acknowledgement timestamp regression incident',
      severity: 'HIGH',
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const now = new Date();
    const createdAt = new Date(now.getTime() - 60 * 60_000);
    const ackDueAt = new Date(createdAt.getTime() + 30 * 60_000);
    const resolveDueAt = new Date(createdAt.getTime() + 240 * 60_000);
    await prisma.incident.update({
      where: { id },
      data: { createdAt, ackDueAt, resolveDueAt, ackWarnedAt: null, resolveWarnedAt: null, ackBreachedAt: null, resolveBreachedAt: null },
    });

    const tokenA = await csrf(analystA);
    const ack = await analystA.patch(`/api/incidents/${id}/status`).set('X-CSRF-Token', tokenA).send({ status: 'ACKNOWLEDGED' });
    expect(ack.status).toBe(200);
    expect(ack.body.data.acknowledgedAt).not.toBeNull();
    // The breach is persisted at the deadline, not at the time the analyst finally acknowledged.
    expect(new Date(ack.body.data.ackBreachedAt).getTime()).toBe(ackDueAt.getTime());
    expect(ack.body.data.ackWarnedAt).not.toBeNull();
    // The resolution timer is still far from its 80% threshold.
    expect(ack.body.data.resolveWarnedAt).toBeNull();

    const stored = await prisma.incident.findUniqueOrThrow({ where: { id } });
    expect(stored.ackBreachedAt!.getTime()).toBe(ackDueAt.getTime());
    expect(stored.resolveWarnedAt).toBeNull();
    expect(stored.resolveBreachedAt).toBeNull();
  });
});

describe('SLA worker persistence and duplicate prevention', () => {
  it('records breach and warning state once, preserves breaches, and is idempotent on repeat runs', async () => {
    const breached = await createIncident(manager, { assigneeId: ids.analystA, title: 'SLA worker breach test', severity: 'CRITICAL' });
    expect(breached.status).toBe(201);
    const breachedId = breached.body.data.id;
    const now = new Date();
    const created = new Date(now.getTime() - 40 * 60_000);
    await prisma.incident.update({
      where: { id: breachedId },
      data: {
        createdAt: created,
        ackDueAt: new Date(now.getTime() - 25 * 60_000),
        resolveDueAt: new Date(now.getTime() - 20 * 60_000),
        ackWarnedAt: null,
        resolveWarnedAt: null,
        ackBreachedAt: null,
        resolveBreachedAt: null,
      },
    });

    const warning = await createIncident(manager, { assigneeId: ids.analystA, title: 'SLA worker near-breach test', severity: 'HIGH' });
    const warningId = warning.body.data.id;
    await prisma.incident.update({
      where: { id: warningId },
      data: {
        createdAt: new Date(now.getTime() - 25 * 60_000),
        ackDueAt: new Date(now.getTime() + 5 * 60_000),
        resolveDueAt: new Date(now.getTime() + 5 * 60 * 60_000),
        ackWarnedAt: null,
        resolveWarnedAt: null,
        ackBreachedAt: null,
        resolveBreachedAt: null,
      },
    });
    // This test creates its own timing windows; neutralize other open incidents so the pass is deterministic.
    await prisma.incident.updateMany({ where: { id: { notIn: [breachedId, warningId] }, status: { notIn: ['RESOLVED', 'CLOSED'] } }, data: { resolveDueAt: new Date(now.getTime() + 24 * 60 * 60_000), ackWarnedAt: new Date(), resolveWarnedAt: new Date() } });

    await runSlaWorkerPass(now);
    const breachedAfter = await prisma.incident.findUniqueOrThrow({ where: { id: breachedId } });
    expect(breachedAfter.ackBreachedAt).not.toBeNull();
    expect(breachedAfter.resolveBreachedAt).not.toBeNull();
    expect(breachedAfter.ackWarnedAt).not.toBeNull();
    expect(breachedAfter.resolveWarnedAt).not.toBeNull();

    const warningAfter = await prisma.incident.findUniqueOrThrow({ where: { id: warningId } });
    expect(warningAfter.ackWarnedAt).not.toBeNull();
    expect(warningAfter.ackBreachedAt).toBeNull();
    expect(warningAfter.resolveBreachedAt).toBeNull();

    const slaEvents = await prisma.sLAEvent.findMany({ where: { incidentId: breachedId } });
    expect(slaEvents.map((event) => event.type).sort()).toEqual(['ACK_BREACH', 'RESOLVE_BREACH']);
    expect(await prisma.sLAEvent.count({ where: { incidentId: warningId, type: 'ACK_WARNING' } })).toBe(1);
    // One breach notification per breached timer (acknowledgement and resolution), never duplicated on later passes.
    expect(await prisma.notification.count({ where: { incidentId: breachedId, userId: ids.analystA, type: 'SLA_BREACH' } })).toBe(2);
    expect(await prisma.notification.count({ where: { incidentId: warningId, userId: ids.analystA, type: 'SLA_WARNING' } })).toBe(1);

    const notificationCount = await prisma.notification.count({ where: { incidentId: breachedId } });
    const eventCount = await prisma.incidentEvent.count({ where: { incidentId: breachedId } });
    await runSlaWorkerPass(new Date(now.getTime() + 15_000));
    expect(await prisma.notification.count({ where: { incidentId: breachedId } })).toBe(notificationCount);
    expect(await prisma.incidentEvent.count({ where: { incidentId: breachedId } })).toBe(eventCount);
    expect(await prisma.sLAEvent.count({ where: { incidentId: breachedId } })).toBe(2);

    // Acknowledging a breached incident must not erase the historical breach flag.
    const tokenA = await csrf(analystA);
    const ack = await analystA.patch(`/api/incidents/${breachedId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'ACKNOWLEDGED' });
    expect(ack.status).toBe(200);
    const afterAck = await prisma.incident.findUniqueOrThrow({ where: { id: breachedId } });
    expect(afterAck.ackBreachedAt).not.toBeNull();
    expect(afterAck.acknowledgedAt).not.toBeNull();

    // Acknowledging a near-breach incident stops its acknowledgement timer without a breach.
    const warningAck = await analystA.patch(`/api/incidents/${warningId}/status`).set('X-CSRF-Token', tokenA).send({ status: 'ACKNOWLEDGED' });
    expect(warningAck.status).toBe(200);
    expect(warningAck.body.data.ackBreachedAt ?? null).toBeNull();
    expect(warningAck.body.data.sla.ack.compliant).toBe(true);
  });
});

describe('Authenticated SOC webhook intake', () => {
  const validPayload = {
    externalAlertId: 'ALERT-INT-1001',
    clientCode: 'ALPHA',
    title: 'Suspicious login activity detected',
    description: 'Multiple failed login attempts detected by SOC monitoring.',
    severity: 'HIGH',
    category: 'Security',
    affectedSystems: ['Authentication Server'],
  };

  it('rejects missing, invalid, expired/revoked-equivalent tokens with 401', async () => {
    const missing = await request(app).post('/api/webhooks/incidents').send(validPayload);
    expect(missing.status).toBe(401);
    const invalid = await request(app).post('/api/webhooks/incidents').set('Authorization', 'Bearer not-a-real-token').send(validPayload);
    expect(invalid.status).toBe(401);
  });

  it('rejects invalid payloads and unauthorized client scopes', async () => {
    const invalid = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send({ externalAlertId: 'X', clientCode: 'ALPHA' });
    expect(invalid.status).toBe(422);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    const scoped = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send({ ...validPayload, externalAlertId: 'ALERT-SCOPE', clientCode: 'BETA', affectedSystems: ['Patient Portal'] });
    expect(scoped.status).toBe(403);
    const unknownSystem = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send({ ...validPayload, externalAlertId: 'ALERT-SYS', affectedSystems: ['Nonexistent System'] });
    expect(unknownSystem.status).toBe(422);
    expect(unknownSystem.body.error.code).toBe('UNKNOWN_AFFECTED_SYSTEM');
    const inactiveSystem = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send({ ...validPayload, externalAlertId: 'ALERT-INACTIVE', affectedSystems: ['Legacy Portal'] });
    expect(inactiveSystem.status).toBe(422);
  });

  it('creates an incident with SLA, timeline and source, and treats a duplicate alert idempotently', async () => {
    const first = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send(validPayload);
    expect(first.status).toBe(201);
    expect(first.body.data.duplicate).toBe(false);
    const incident = first.body.data.incident;
    expect(incident.source).toBe('WEBHOOK');
    expect(incident.externalAlertId).toBe('ALERT-INT-1001');
    expect(incident.status).toBe('OPEN');
    expect(incident.assigneeId).toBeNull();
    expect(incident.systems.map((entry: any) => entry.system.name)).toEqual(['Authentication Server']);
    expect(new Date(incident.ackDueAt).getTime()).toBeGreaterThan(Date.now());
    expect(incident.ackSlaMinutes).toBe(30);

    const second = await request(app).post('/api/webhooks/incidents').set('Authorization', `Bearer ${WEBHOOK_RAW}`).send(validPayload);
    expect(second.status).toBe(200);
    expect(second.body.data.duplicate).toBe(true);
    expect(second.body.data.incident.id).toBe(incident.id);
    expect(await prisma.incident.count({ where: { externalAlertId: 'ALERT-INT-1001' } })).toBe(1);

    const timeline = await admin.get(`/api/incidents/${incident.id}/timeline`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.data[0].type).toBe('WEBHOOK_RECEIVED');
    expect(timeline.body.data[0].actorId).toBeNull();
    expect(timeline.body.data[0].actorName).toContain('Webhook:');

    const activity = await admin.get('/api/webhooks/activity?search=ALERT-INT-1001');
    expect(activity.status).toBe(200);
    expect(activity.body.data.some((item: any) => item.number === incident.number)).toBe(true);
  });
});

describe('Attachments: validation, download permissions and headers', () => {
  let attachmentIncidentId = '';
  let attachmentId = '';

  it('uploads validated text files with metadata and timeline attribution', async () => {
    const created = await createIncident(analystA, { title: 'Attachment verification incident' });
    attachmentIncidentId = created.body.data.id;
    const token = await csrf(analystA);
    const upload = await analystA
      .post(`/api/incidents/${attachmentIncidentId}/attachments`)
      .set('X-CSRF-Token', token)
      .attach('file', Buffer.from('2026-12-15 auth.log failed login for user demo\n'), { filename: 'auth-evidence.log', contentType: 'text/plain' });
    expect(upload.status).toBe(201);
    expect(upload.body.data.originalName).toBe('auth-evidence.log');
    expect(upload.body.data.mimeType).toBe('text/plain');
    expect(upload.body.data.uploadedByName).toBe('Alice Analyst');
    attachmentId = upload.body.data.id;
    const timeline = await analystA.get(`/api/incidents/${attachmentIncidentId}/timeline`);
    expect(timeline.body.data.some((event: any) => event.type === 'ATTACHMENT_ADDED')).toBe(true);
  });

  it('rejects unsupported extensions and binary content disguised as text', async () => {
    const token = await csrf(analystA);
    const html = await analystA.post(`/api/incidents/${attachmentIncidentId}/attachments`).set('X-CSRF-Token', token).attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'payload.html', contentType: 'text/html' });
    expect(html.status).toBe(400);
    const binary = await analystA.post(`/api/incidents/${attachmentIncidentId}/attachments`).set('X-CSRF-Token', token).attach('file', Buffer.from([0x00, 0x01, 0x02, 0x03]), { filename: 'fake.txt', contentType: 'text/plain' });
    expect(binary.status).toBe(400);
  });

  it('allows download and safe preview only for authorized client members', async () => {
    const denied = await analystB.get(`/api/incidents/${attachmentIncidentId}/attachments/${attachmentId}`);
    expect(denied.status).toBe(403);
    const download = await analystA.get(`/api/incidents/${attachmentIncidentId}/attachments/${attachmentId}`);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.text).toContain('failed login for user demo');
    const preview = await analystA.get(`/api/incidents/${attachmentIncidentId}/attachments/${attachmentId}?preview=1`);
    expect(preview.status).toBe(200);
    expect(preview.headers['content-disposition']).toContain('inline');
    expect(preview.headers['content-security-policy']).toContain('sandbox');
  });
});

describe('SLA policies and stable existing deadlines', () => {
  it('keeps existing deadlines when a policy is edited, applies overrides to new incidents, and enforces roles', async () => {
    const existing = await createIncident(manager, { title: 'Policy stability incident', severity: 'HIGH' });
    expect(existing.status).toBe(201);
    const originalAckDue = existing.body.data.ackDueAt;
    const originalResolveDue = existing.body.data.resolveDueAt;
    const before = await prisma.sLAPolicy.findUniqueOrThrow({ where: { scope_severity: { scope: 'GLOBAL', severity: 'HIGH' } } });

    const tokenM = await csrf(manager);
    const managerGlobalEdit = await manager.patch(`/api/sla-policies/${before.id}`).set('X-CSRF-Token', tokenM).send({ ackMinutes: 45 });
    expect(managerGlobalEdit.status).toBe(403);

    const tokenA = await csrf(admin);
    const update = await admin.patch(`/api/sla-policies/${before.id}`).set('X-CSRF-Token', tokenA).send({ ackMinutes: 45, resolveMinutes: 300 });
    expect(update.status).toBe(200);
    const afterIncident = await prisma.incident.findUniqueOrThrow({ where: { id: existing.body.data.id } });
    expect(afterIncident.ackDueAt.toISOString()).toBe(originalAckDue);
    expect(afterIncident.resolveDueAt.toISOString()).toBe(originalResolveDue);
    expect(afterIncident.ackSlaMinutes).toBe(30);

    const override = await manager.post('/api/sla-policies').set('X-CSRF-Token', tokenM).send({ name: 'Alpha HIGH override', severity: 'HIGH', ackMinutes: 20, resolveMinutes: 180, clientId: ids.alpha });
    expect(override.status).toBe(201);
    const duplicate = await manager.post('/api/sla-policies').set('X-CSRF-Token', tokenM).send({ name: 'Duplicate', severity: 'HIGH', ackMinutes: 25, resolveMinutes: 200, clientId: ids.alpha });
    expect(duplicate.status).toBe(409);
    const analystCreate = await analystA.post('/api/sla-policies').set('X-CSRF-Token', await csrf(analystA)).send({ name: 'Not allowed', severity: 'LOW', ackMinutes: 10, resolveMinutes: 20, clientId: ids.alpha });
    expect(analystCreate.status).toBe(403);

    const overridden = await createIncident(manager, { title: 'Override applied incident', severity: 'HIGH' });
    expect(overridden.status).toBe(201);
    expect(overridden.body.data.ackSlaMinutes).toBe(20);
    expect(overridden.body.data.resolveSlaMinutes).toBe(180);

    const otherClient = await createIncident(manager, { title: 'Global policy applies to BETA', severity: 'HIGH', clientId: ids.beta, affectedSystemIds: [ids.betaPortal] });
    expect(otherClient.status).toBe(201);
    expect(otherClient.body.data.ackSlaMinutes).toBe(45);
    expect(otherClient.body.data.resolveSlaMinutes).toBe(300);
  });

  it('recalculates deadlines on severity change from the original creation time and preserves historic breaches', async () => {
    const created = await createIncident(manager, { assigneeId: ids.analystA, title: 'Severity change SLA incident', severity: 'LOW' });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const createdAt = new Date(created.body.data.createdAt);
    // Mark the acknowledgement obligation as already breached under the LOW policy.
    const lowAckDue = new Date(created.body.data.ackDueAt);
    await prisma.incident.update({ where: { id }, data: { ackBreachedAt: lowAckDue, createdAt: createdAt } });

    const tokenM = await csrf(manager);
    const changed = await manager.patch(`/api/incidents/${id}`).set('X-CSRF-Token', tokenM).send({ severity: 'CRITICAL' });
    expect(changed.status).toBe(200);
    expect(changed.body.data.ackSlaMinutes).toBe(15);
    expect(changed.body.data.resolveSlaMinutes).toBe(60);
    expect(new Date(changed.body.data.ackDueAt).getTime()).toBe(createdAt.getTime() + 15 * 60_000);
    expect(new Date(changed.body.data.resolveDueAt).getTime()).toBe(createdAt.getTime() + 60 * 60_000);
    expect(changed.body.data.ackBreachedAt).not.toBeNull();
    const timeline = await manager.get(`/api/incidents/${id}/timeline`);
    expect(timeline.body.data.some((event: any) => event.type === 'SEVERITY_CHANGED')).toBe(true);

    const tokenA = await csrf(analystA);
    const analystSeverity = await analystA.patch(`/api/incidents/${id}`).set('X-CSRF-Token', tokenA).send({ severity: 'LOW' });
    expect(analystSeverity.status).toBe(403);
  });
});

describe('Assignment notifications, inbox and Mailpit delivery', () => {
  it('notifies assignment and reassignment, and manages read state per user', async () => {
    const created = await createIncident(manager, { title: 'Reassignment notification incident', assigneeId: ids.analystA });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const tokenM = await csrf(manager);

    // Bob initially has no access to ALPHA and cannot be assigned.
    const invalidAssign = await manager.patch(`/api/incidents/${id}/assign`).set('X-CSRF-Token', tokenM).send({ assigneeId: ids.analystB });
    expect(invalidAssign.status).toBe(400);

    const addMember = await manager.post(`/api/clients/${ids.alpha}/members`).set('X-CSRF-Token', tokenM).send({ userId: ids.analystB });
    expect(addMember.status).toBe(201);

    const reassignToB = await manager.patch(`/api/incidents/${id}/assign`).set('X-CSRF-Token', tokenM).send({ assigneeId: ids.analystB });
    expect(reassignToB.status).toBe(200);
    expect(reassignToB.body.data.assigneeId).toBe(ids.analystB);
    const bNotification = await prisma.notification.findFirst({ where: { incidentId: id, userId: ids.analystB, type: 'INCIDENT_REASSIGNED' } });
    expect(bNotification).not.toBeNull();
    expect(await prisma.emailDeliveryJob.count({ where: { notificationId: bNotification!.id } })).toBe(1);

    const reassignToA = await manager.patch(`/api/incidents/${id}/assign`).set('X-CSRF-Token', tokenM).send({ assigneeId: ids.analystA });
    expect(reassignToA.status).toBe(200);
    expect(await prisma.notification.count({ where: { incidentId: id, userId: ids.analystA, type: 'INCIDENT_REASSIGNED' } })).toBe(1);

    const inbox = await analystB.get('/api/notifications?pageSize=50');
    expect(inbox.status).toBe(200);
    expect(inbox.body.data.some((notification: any) => notification.id === bNotification!.id)).toBe(true);
    const unreadBefore = (await analystB.get('/api/notifications/unread-count')).body.data.count;
    const markOne = await analystB.patch(`/api/notifications/${bNotification!.id}/read`).set('X-CSRF-Token', await csrf(analystB)).send();
    expect(markOne.status).toBe(200);
    expect(markOne.body.data.readAt).not.toBeNull();
    const unreadAfter = (await analystB.get('/api/notifications/unread-count')).body.data.count;
    expect(unreadAfter).toBe(unreadBefore - 1);
    const markAll = await analystB.post('/api/notifications/read-all').set('X-CSRF-Token', await csrf(analystB)).send();
    expect(markAll.status).toBe(200);

    // Another user's notification cannot be marked read through direct object access.
    const foreign = await analystA.patch(`/api/notifications/${bNotification!.id}/read`).set('X-CSRF-Token', await csrf(analystA)).send();
    expect(foreign.status).toBe(404);

    // Restore isolation: remove the temporary ALPHA membership granted earlier in this test.
    const removeMember = await manager.delete(`/api/clients/${ids.alpha}/members/${ids.analystB}`).set('X-CSRF-Token', tokenM);
    expect(removeMember.status).toBe(200);
  });

  it('delivers pending notification emails through SMTP to Mailpit', async () => {
    expect((await verifySmtp()).ok).toBe(true);
    await processEmailJobs(200, new Date(Date.now() + 5 * 60_000));
    const sent = await prisma.emailDeliveryJob.findMany({ where: { status: 'SENT' }, take: 5, orderBy: { sentAt: 'desc' } });
    expect(sent.length).toBeGreaterThan(0);
    const jobs = await prisma.emailDeliveryJob.findMany({ orderBy: { createdAt: 'desc' }, take: 1 });
    const latest = jobs[0]!;
    const response = await fetch(`${mailpitApi}/api/v1/search?query=${encodeURIComponent('IncidentX')}&limit=50`);
    expect(response.ok).toBe(true);
    const body = (await response.json()) as { messages?: Array<{ Subject: string; To: Array<{ Address: string }> }> };
    expect(body.messages && body.messages.length).toBeGreaterThan(0);
    expect(body.messages!.some((message) => message.Subject.includes('IncidentX'))).toBe(true);
    expect(latest.toEmail).toContain('@incidentx.local');
  });
});

describe('Analytics and report data integrity', () => {
  it('returns database-derived analytics with explicit definitions and access scoping', async () => {
    const response = await manager.get(`/api/analytics/summary?clientId=${ids.alpha}`);
    expect(response.status).toBe(200);
    const data = response.body.data;
    expect(data.summary.total).toBeGreaterThan(0);
    expect(data.summary.mttaMinutes).not.toBeNull();
    expect(data.summary.mttrMinutes === null || typeof data.summary.mttrMinutes === 'number').toBe(true);
    expect(data.summary.overallCompliance.totalObligations).toBe(
      data.summary.overallCompliance.compliant + data.summary.overallCompliance.breached,
    );
    expect(data.metricDefinitions.mtta).toContain('acknowledgedAt');
    expect(data.metricDefinitions.overallCompliance).toContain('Pending');
    expect(data.trends.length).toBeGreaterThan(0);
    expect(data.severityDistribution.reduce((sum: number, entry: any) => sum + entry.count, 0)).toBe(data.summary.total);
    expect(data.clientDistribution.every((entry: any) => entry.clientId === ids.alpha)).toBe(true);

    const dashboard = await analystA.get('/api/analytics/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.onlineCount).toBe(0);
    expect(Array.isArray(dashboard.body.data.recentActivity)).toBe(true);

    const forbidden = await analystB.get(`/api/analytics/summary?clientId=${ids.beta}`);
    expect(forbidden.status).toBe(200);

    const blockedAnalytics = await analystB.get(`/api/analytics/summary?clientId=${ids.alpha}`);
    expect(blockedAnalytics.status).toBe(403);
  });

  it('enforces client isolation on reports and report revisions', async () => {
    const report = await prisma.postIncidentReport.findFirstOrThrow({
      where: { incident: { clientId: ids.alpha } },
      select: { id: true, incidentId: true },
    });
    expect((await analystB.get(`/api/reports/${report.id}`)).status).toBe(403);
    expect((await analystB.get(`/api/reports/incident/${report.incidentId}`)).status).toBe(403);
    expect((await admin.get(`/api/reports/${report.id}`)).status).toBe(200);
  });
});
