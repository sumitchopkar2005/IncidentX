import type { IncidentSource, Prisma, Severity, UserRole } from '@prisma/client';
import { badRequest, notFound } from '../../utils/errors';
import { canOwnClient } from '../auth/access';
import { getActivePolicy } from '../sla/service';
import { computeDeadlines } from '../sla/logic';
import { addTimelineEvent } from '../timeline/events';
import { notifyUsers } from '../notifications/notification.service';
import { INCIDENT_INCLUDE } from './serializer';

export interface IncidentActor {
  id: string | null;
  name: string;
  role?: UserRole;
}

export interface CreateIncidentInput {
  title: string;
  description: string;
  clientId: string;
  severity: Severity;
  category: string;
  impact?: string | null;
  affectedSystemIds?: string[];
  assigneeId?: string | null;
  source?: IncidentSource;
  webhookTokenId?: string | null;
  externalAlertId?: string | null;
  createdAt?: Date;
}

export async function nextIncidentNumber(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("key", "value") VALUES ('incident', 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Counter"."value" + 1
    RETURNING "value"
  `;
  const value = rows[0]?.value ?? 1;
  return `INC-${String(value).padStart(6, '0')}`;
}

export async function assertClientActive(tx: Prisma.TransactionClient, clientId: string) {
  const client = await tx.client.findUnique({ where: { id: clientId } });
  if (!client) throw notFound('Client not found');
  if (!client.active) throw badRequest('New incidents cannot be created for an inactive client');
  return client;
}

export async function assertValidAffectedSystems(
  tx: Prisma.TransactionClient,
  clientId: string,
  systemIds: string[],
): Promise<void> {
  const unique = [...new Set(systemIds)];
  if (unique.length === 0) return;
  const systems = await tx.system.findMany({ where: { id: { in: unique } } });
  if (systems.length !== unique.length) throw badRequest('One or more affected systems do not exist');
  for (const system of systems) {
    if (system.clientId !== clientId) throw badRequest('All affected systems must belong to the incident client');
    if (!system.active) throw badRequest(`System "${system.name}" is inactive and cannot be added to an incident`);
  }
}

export async function assertValidAssignee(
  tx: Prisma.TransactionClient,
  clientId: string,
  assigneeId: string,
): Promise<{ id: string; name: string }> {
  const user = await tx.user.findUnique({ where: { id: assigneeId } });
  if (!user) throw badRequest('Assignee does not exist');
  if (!(await canOwnClient(user, clientId, tx))) {
    throw badRequest('Assignee must be an active team member with access to this client');
  }
  return user;
}

/**
 * Create an incident inside an existing transaction. Used by both manual
 * creation and authenticated webhook intake so both paths share SLA setup,
 * ID generation, timeline entries, and assignment notifications.
 */
export async function createIncidentCore(
  tx: Prisma.TransactionClient,
  input: CreateIncidentInput,
  actor: IncidentActor,
): Promise<{ incident: any; notifications: any[] }> {
  const createdAt = input.createdAt ?? new Date();
  const client = await assertClientActive(tx, input.clientId);
  const affectedSystemIds = [...new Set(input.affectedSystemIds ?? [])];
  await assertValidAffectedSystems(tx, input.clientId, affectedSystemIds);

  let assignee: { id: string; name: string } | null = null;
  if (input.assigneeId) assignee = await assertValidAssignee(tx, input.clientId, input.assigneeId);

  const policy = await getActivePolicy(tx, input.clientId, input.severity);
  const { ackDueAt, resolveDueAt } = computeDeadlines(createdAt, policy.ackMinutes, policy.resolveMinutes);
  const number = await nextIncidentNumber(tx);

  const incident = await tx.incident.create({
    data: {
      number,
      title: input.title,
      description: input.description,
      category: input.category,
      impact: input.impact ?? null,
      severity: input.severity,
      status: 'OPEN',
      clientId: input.clientId,
      assigneeId: assignee?.id ?? null,
      createdById: actor.id,
      source: input.source ?? 'MANUAL',
      webhookTokenId: input.webhookTokenId ?? null,
      externalAlertId: input.externalAlertId ?? null,
      createdAt,
      ackDueAt,
      resolveDueAt,
      ackSlaMinutes: policy.ackMinutes,
      resolveSlaMinutes: policy.resolveMinutes,
      systems: affectedSystemIds.length
        ? { create: affectedSystemIds.map((systemId) => ({ systemId })) }
        : undefined,
    },
    include: { systems: true },
  });

  await addTimelineEvent(tx, {
    incidentId: incident.id,
    type: input.source === 'WEBHOOK' ? 'WEBHOOK_RECEIVED' : 'CREATED',
    actorId: actor.id,
    actorName: actor.name,
    message:
      input.source === 'WEBHOOK'
        ? `Incident created from authenticated webhook alert${input.externalAlertId ? ` ${input.externalAlertId}` : ''}.`
        : `Incident created with ${input.severity} severity for ${client.name}.`,
    metadata: {
      number,
      severity: input.severity,
      source: input.source ?? 'MANUAL',
      externalAlertId: input.externalAlertId ?? null,
      ackDueAt: ackDueAt.toISOString(),
      resolveDueAt: resolveDueAt.toISOString(),
      policy: policy.name,
    },
    createdAt,
  });

  if (assignee) {
    await addTimelineEvent(tx, {
      incidentId: incident.id,
      type: 'ASSIGNED',
      actorId: actor.id,
      actorName: actor.name,
      message: `Assigned to ${assignee.name}.`,
      metadata: { assigneeId: assignee.id, assigneeName: assignee.name },
      createdAt,
    });
  }

  const notifications = [];
  if (assignee && assignee.id !== actor.id) {
    const assigned = await notifyUsers(tx, [assignee.id], {
      incidentId: incident.id,
      type: 'INCIDENT_ASSIGNED',
      category: 'ASSIGNMENT',
      title: `Incident assigned to you: ${number}`,
      message: `${number} — ${input.title} (${input.severity}, ${client.name}) has been assigned to you.`,
      incidentNumber: number,
      severity: input.severity,
      clientName: client.name,
    });
    notifications.push(...assigned);
  }

  const full = await tx.incident.findUniqueOrThrow({ where: { id: incident.id }, include: INCIDENT_INCLUDE });
  return { incident: full, notifications };
}
