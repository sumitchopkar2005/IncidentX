import { Prisma, type SLAEventType } from '@prisma/client';
import { prisma } from '../config/prisma';
import { logger } from '../config/logger';
import { computeWarningAt, evaluateSla } from '../modules/sla/logic';
import {
  emitNotifications,
  getIncidentRecipientIds,
  notifyUsers,
} from '../modules/notifications/notification.service';
import { INCIDENT_INCLUDE, serializeIncident } from '../modules/incidents/serializer';
import { emitToClient } from '../utils/realtime';
import { slaWorkerState } from './state';

interface PendingAction {
  kind: 'ACK_WARNING' | 'RESOLVE_WARNING' | 'ACK_BREACH' | 'RESOLVE_BREACH';
  eventType: SLAEventType;
  at: Date;
}

/**
 * Evaluate one active incident and persist warning/breach state inside a
 * transaction. The optimistic version check makes concurrent worker runs safe.
 */
export async function processIncidentSla(incidentId: string, now: Date = new Date()): Promise<boolean> {
  const outcome = await prisma.$transaction(async (tx) => {
    const incident = await tx.incident.findUnique({
      where: { id: incidentId },
      include: { client: { select: { id: true, name: true } } },
    });
    if (!incident || incident.status === 'RESOLVED' || incident.status === 'CLOSED') {
      return { changed: false as const };
    }

    const actions: PendingAction[] = [];
    const data: Prisma.IncidentUpdateManyMutationInput = {};

    if (!incident.acknowledgedAt) {
      const warningAt = computeWarningAt(incident.createdAt, incident.ackDueAt);
      if (!incident.ackBreachedAt && now.getTime() >= incident.ackDueAt.getTime()) {
        data.ackBreachedAt = now;
        if (!incident.ackWarnedAt) data.ackWarnedAt = now;
        actions.push({ kind: 'ACK_BREACH', eventType: 'ACK_BREACH', at: now });
      } else if (!incident.ackWarnedAt && now.getTime() >= warningAt.getTime() && now.getTime() < incident.ackDueAt.getTime()) {
        data.ackWarnedAt = now;
        actions.push({ kind: 'ACK_WARNING', eventType: 'ACK_WARNING', at: now });
      }
    }

    if (!incident.resolvedAt) {
      const warningAt = computeWarningAt(incident.createdAt, incident.resolveDueAt);
      if (!incident.resolveBreachedAt && now.getTime() >= incident.resolveDueAt.getTime()) {
        data.resolveBreachedAt = now;
        if (!incident.resolveWarnedAt) data.resolveWarnedAt = now;
        actions.push({ kind: 'RESOLVE_BREACH', eventType: 'RESOLVE_BREACH', at: now });
      } else if (
        !incident.resolveWarnedAt &&
        now.getTime() >= warningAt.getTime() &&
        now.getTime() < incident.resolveDueAt.getTime()
      ) {
        data.resolveWarnedAt = now;
        actions.push({ kind: 'RESOLVE_WARNING', eventType: 'RESOLVE_WARNING', at: now });
      }
    }

    if (actions.length === 0) return { changed: false as const };

    const updated = await tx.incident.updateMany({
      where: { id: incident.id, version: incident.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (updated.count === 0) return { changed: false as const, conflict: true as const };

    const recipientIds = await getIncidentRecipientIds(tx, incident);
    const notifications = [];

    for (const action of actions) {
      await tx.sLAEvent.create({
        data: {
          incidentId: incident.id,
          type: action.eventType,
          createdAt: now,
          metadata: {
            ackDueAt: incident.ackDueAt.toISOString(),
            resolveDueAt: incident.resolveDueAt.toISOString(),
            severity: incident.severity,
          },
        },
      });

      const isBreach = action.kind === 'ACK_BREACH' || action.kind === 'RESOLVE_BREACH';
      const isAck = action.kind === 'ACK_WARNING' || action.kind === 'ACK_BREACH';
      const timerName = isAck ? 'acknowledgement' : 'resolution';
      const title = isBreach
        ? `${isAck ? 'Acknowledgement' : 'Resolution'} SLA breached: ${incident.number}`
        : `${isAck ? 'Acknowledgement' : 'Resolution'} SLA near breach: ${incident.number}`;
      const dueAt = isAck ? incident.ackDueAt : incident.resolveDueAt;
      const message = isBreach
        ? `${incident.number} — ${incident.title} passed its ${timerName} deadline at ${dueAt.toISOString()}.`
        : `${incident.number} — ${incident.title} has used 80% of its ${timerName} SLA. Deadline: ${dueAt.toISOString()}.`;
      const created = await notifyUsers(tx, recipientIds, {
        incidentId: incident.id,
        type: isBreach ? 'SLA_BREACH' : 'SLA_WARNING',
        category: 'SLA',
        title,
        message,
        dedupeKey: `sla:${action.kind.toLowerCase()}:${incident.id}`,
        incidentNumber: incident.number,
        severity: incident.severity,
        clientName: incident.client.name,
      });
      notifications.push(...created);

      await tx.incidentEvent.create({
        data: {
          incidentId: incident.id,
          type: action.eventType,
          actorName: 'SLA Engine',
          message: isBreach
            ? `${isAck ? 'Acknowledgement' : 'Resolution'} SLA breached. Deadline was ${dueAt.toISOString()}.`
            : `${isAck ? 'Acknowledgement' : 'Resolution'} SLA reached 80% of allowed time. Deadline is ${dueAt.toISOString()}.`,
          metadata: { dueAt: dueAt.toISOString(), severity: incident.severity, automated: true },
          createdAt: now,
        },
      });
    }

    return { changed: true as const, notifications, actions };
  });

  if (!outcome.changed) return false;

  const full = await prisma.incident.findUnique({ where: { id: incidentId }, include: INCIDENT_INCLUDE });
  if (full) emitToClient(full.clientId, 'incident:updated', serializeIncident(full));
  for (const action of outcome.actions) {
    const eventName = action.kind.endsWith('BREACH') ? 'sla:breached' : 'sla:warning';
    emitToClient(full?.clientId ?? '', eventName, {
      incidentId,
      incidentNumber: full?.number,
      type: action.kind,
      at: action.at.toISOString(),
    });
  }
  emitNotifications(outcome.notifications);
  logger.info({ incidentId, actions: outcome.actions.map((action) => action.kind) }, 'SLA state updated');
  return true;
}

/** One worker pass: recover any missed deadlines and detect new warnings/breaches. */
export async function runSlaWorkerPass(now: Date = new Date()): Promise<number> {
  const started = Date.now();
  slaWorkerState.lastRunAt = new Date().toISOString();
  try {
    const candidates = await prisma.incident.findMany({
      where: {
        status: { notIn: ['RESOLVED', 'CLOSED'] },
        OR: [
          { acknowledgedAt: null, ackBreachedAt: null },
          { acknowledgedAt: null, ackWarnedAt: null },
          { resolvedAt: null, resolveBreachedAt: null },
          { resolvedAt: null, resolveWarnedAt: null },
        ],
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });

    let processed = 0;
    for (const candidate of candidates) {
      try {
        if (await processIncidentSla(candidate.id, now)) processed += 1;
      } catch (error) {
        logger.error({ err: error, incidentId: candidate.id }, 'SLA evaluation failed for incident');
      }
    }
    slaWorkerState.lastSuccessAt = new Date().toISOString();
    slaWorkerState.lastError = null;
    slaWorkerState.lastProcessed = processed;
    return processed;
  } catch (error) {
    slaWorkerState.lastError = error instanceof Error ? error.message : 'SLA worker failed';
    logger.error({ err: error }, 'SLA worker pass failed');
    throw error;
  } finally {
    slaWorkerState.lastDurationMs = Date.now() - started;
  }
}

let timer: NodeJS.Timeout | null = null;
let passInProgress = false;

export function startSlaWorker(intervalMs: number) {
  if (timer) return;
  slaWorkerState.running = true;
  const tick = async () => {
    if (passInProgress) return;
    passInProgress = true;
    try {
      await runSlaWorkerPass();
    } catch {
      // Error is recorded in worker state and logs. The next tick retries.
    } finally {
      passInProgress = false;
    }
  };
  void tick();
  timer = setInterval(() => void tick(), intervalMs);
}

export function stopSlaWorker() {
  if (timer) clearInterval(timer);
  timer = null;
  slaWorkerState.running = false;
}

export { evaluateSla };
