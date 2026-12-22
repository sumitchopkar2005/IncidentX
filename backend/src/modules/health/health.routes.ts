import { Router } from 'express';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { asyncHandler, ok } from '../../utils/http';
import { requireAuth, requireRoles } from '../../middleware/auth';
import { verifySmtp } from '../notifications/mailer';
import { getRealtimeServer } from '../../utils/realtime';
import { getPresenceSnapshot } from '../../sockets/presence';
import { emailWorkerState, slaWorkerState, startedAt } from '../../workers/state';

export const router = Router();

router.get('/live', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

router.get('/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ready', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'not_ready', timestamp: new Date().toISOString() });
  }
});

async function databaseCheck(): Promise<{ connected: boolean; latencyMs: number | null }> {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { connected: true, latencyMs: Date.now() - started };
  } catch {
    return { connected: false, latencyMs: null };
  }
}

router.get(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (_req, res) => {
    const [db, smtp, emailGroups, activeIncidents, openObligations] = await Promise.all([
      databaseCheck(),
      verifySmtp(),
      prisma.emailDeliveryJob.groupBy({
        by: ['status'],
        _count: { _all: true },
        where: { status: { in: ['PENDING', 'SENT', 'FAILED'] } },
      }),
      prisma.incident.count({ where: { status: { notIn: ['RESOLVED', 'CLOSED'] } } }),
      prisma.incident.count({
        where: {
          status: { notIn: ['RESOLVED', 'CLOSED'] },
          OR: [{ acknowledgedAt: null }, { resolvedAt: null }],
        },
      }),
    ]);

    const io = getRealtimeServer();
    const socketCount = io ? io.sockets.sockets.size : 0;
    const presence = getPresenceSnapshot();
    const emailOutbox = { pending: 0, sent: 0, failed: 0 };
    for (const group of emailGroups) {
      if (group.status === 'PENDING') emailOutbox.pending = group._count._all;
      if (group.status === 'SENT') emailOutbox.sent = group._count._all;
      if (group.status === 'FAILED') emailOutbox.failed = group._count._all;
    }

    const now = Date.now();
    const slaFresh = slaWorkerState.lastSuccessAt
      ? now - new Date(slaWorkerState.lastSuccessAt).getTime() <= env.SLA_WORKER_INTERVAL_MS * 4
      : false;
    const slaStatus = slaWorkerState.running && slaFresh ? 'operational' : slaWorkerState.running ? 'degraded' : 'unavailable';
    const services = {
      api: 'operational',
      database: db.connected ? 'operational' : 'unavailable',
      websocket: io ? 'operational' : 'unavailable',
      smtp: smtp.ok ? 'operational' : 'degraded',
      slaWorker: slaStatus,
      emailWorker: emailWorkerState.running ? 'operational' : 'unavailable',
    };
    const overall = Object.values(services).every((status) => status === 'operational') ? 'operational' : 'degraded';

    ok(res, {
      status: overall,
      version: env.APP_VERSION,
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      startedAt: startedAt.toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      services,
      database: { connected: db.connected, latencyMs: db.latencyMs },
      smtp: { connected: smtp.ok },
      websocket: {
        available: Boolean(io),
        activeSockets: socketCount,
        connectedUsers: presence.onlineCount,
        boardViewers: presence.boardViewerCount,
      },
      slaWorker: {
        running: slaWorkerState.running,
        intervalMs: env.SLA_WORKER_INTERVAL_MS,
        lastRunAt: slaWorkerState.lastRunAt,
        lastSuccessAt: slaWorkerState.lastSuccessAt,
        lastDurationMs: slaWorkerState.lastDurationMs,
        lastProcessed: slaWorkerState.lastProcessed,
        lastError: slaWorkerState.lastError ? 'Last run failed - see backend logs' : null,
        activeIncidents,
        openObligations,
      },
      emailWorker: {
        running: emailWorkerState.running,
        intervalMs: env.EMAIL_WORKER_INTERVAL_MS,
        lastRunAt: emailWorkerState.lastRunAt,
        lastSuccessAt: emailWorkerState.lastSuccessAt,
        lastProcessed: emailWorkerState.lastProcessed,
        lastError: emailWorkerState.lastError ? 'Last run failed - see backend logs' : null,
        outbox: emailOutbox,
      },
    });
  }),
);
