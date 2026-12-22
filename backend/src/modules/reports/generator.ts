import type { Notification, Prisma } from '@prisma/client';
import type { AuthUser } from '../../middleware/auth';
import { evaluateSla } from '../sla/logic';
import { addTimelineEvent } from '../timeline/events';
import {
  getClientStaffIds,
  notifyUsers,
} from '../notifications/notification.service';

export const NOT_RECORDED = 'Not recorded';

export function minutesBetween(start: Date, end: Date): number {
  return Math.round(((end.getTime() - start.getTime()) / 60_000) * 100) / 100;
}

/**
 * Build the complete report snapshot from persisted records only. No LLM or
 * external service is used. Missing optional narrative fields are recorded as
 * "Not recorded" and are never invented.
 */
export async function buildReportSnapshot(tx: Prisma.TransactionClient, incidentId: string, generatedAt: Date) {
  const incident = await tx.incident.findUniqueOrThrow({
    where: { id: incidentId },
    include: {
      client: true,
      assignee: { select: { id: true, name: true, email: true, role: true } },
      createdBy: { select: { id: true, name: true, email: true, role: true } },
      systems: { include: { system: true }, orderBy: { system: { name: 'asc' } } },
      events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      attachments: { orderBy: { createdAt: 'asc' } },
    },
  });

  const sla = evaluateSla(incident, generatedAt);
  const acknowledgedAt = incident.acknowledgedAt;
  const resolvedAt = incident.resolvedAt;

  return {
    reportVersion: 0,
    generatedAt: generatedAt.toISOString(),
    incident: {
      id: incident.id,
      number: incident.number,
      title: incident.title,
      description: incident.description,
      category: incident.category,
      severity: incident.severity,
      status: incident.status,
      source: incident.source,
      externalAlertId: incident.externalAlertId ?? NOT_RECORDED,
      impact: incident.impact?.trim() ? incident.impact : NOT_RECORDED,
    },
    client: {
      id: incident.client.id,
      code: incident.client.code,
      name: incident.client.name,
      industry: incident.client.industry,
      contactPerson: incident.client.contactPerson,
      contactEmail: incident.client.contactEmail,
      contactPhone: incident.client.contactPhone ?? NOT_RECORDED,
    },
    personnel: {
      assignee: incident.assignee
        ? { id: incident.assignee.id, name: incident.assignee.name, email: incident.assignee.email, role: incident.assignee.role }
        : null,
      createdBy: incident.createdBy
        ? { id: incident.createdBy.id, name: incident.createdBy.name, email: incident.createdBy.email, role: incident.createdBy.role }
        : null,
      creatorLabel: incident.createdBy?.name ?? (incident.source === 'WEBHOOK' ? 'SOC Webhook Integration' : 'System'),
    },
    affectedSystems: incident.systems.map(({ system }) => ({
      id: system.id,
      name: system.name,
      type: system.type,
      environment: system.environment,
      active: system.active,
    })),
    timestamps: {
      createdAt: incident.createdAt.toISOString(),
      acknowledgedAt: acknowledgedAt ? acknowledgedAt.toISOString() : null,
      resolvedAt: resolvedAt ? resolvedAt.toISOString() : null,
      closedAt: incident.closedAt ? incident.closedAt.toISOString() : null,
      updatedAt: incident.updatedAt.toISOString(),
    },
    durations: {
      totalIncidentMinutes: resolvedAt
        ? minutesBetween(incident.createdAt, resolvedAt)
        : incident.closedAt
          ? minutesBetween(incident.createdAt, incident.closedAt)
          : null,
      timeToAcknowledgeMinutes: acknowledgedAt ? minutesBetween(incident.createdAt, acknowledgedAt) : null,
      timeToResolveMinutes: resolvedAt ? minutesBetween(incident.createdAt, resolvedAt) : null,
    },
    sla: {
      ack: {
        policyMinutes: incident.ackSlaMinutes,
        dueAt: incident.ackDueAt.toISOString(),
        completedAt: acknowledgedAt ? acknowledgedAt.toISOString() : null,
        breachedAt: incident.ackBreachedAt ? incident.ackBreachedAt.toISOString() : null,
        compliant: acknowledgedAt ? sla.ack.compliant : null,
        status: sla.ack.status,
      },
      resolve: {
        policyMinutes: incident.resolveSlaMinutes,
        dueAt: incident.resolveDueAt.toISOString(),
        completedAt: resolvedAt ? resolvedAt.toISOString() : null,
        breachedAt: incident.resolveBreachedAt ? incident.resolveBreachedAt.toISOString() : null,
        compliant: resolvedAt ? sla.resolve.compliant : null,
        status: sla.resolve.status,
      },
    },
    narrative: {
      rootCause: incident.rootCause?.trim() ? incident.rootCause : NOT_RECORDED,
      resolutionSummary: incident.resolutionSummary?.trim() ? incident.resolutionSummary : NOT_RECORDED,
      preventiveActions: incident.preventiveActions?.trim() ? incident.preventiveActions : NOT_RECORDED,
    },
    timeline: incident.events.map((event) => ({
      id: event.id,
      type: event.type,
      actorId: event.actorId,
      actorName: event.actorName,
      message: event.message,
      metadata: event.metadata ?? null,
      createdAt: event.createdAt.toISOString(),
    })),
    attachments: incident.attachments.map((attachment) => ({
      id: attachment.id,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      size: attachment.size,
      uploadedByName: attachment.uploadedByName,
      createdAt: attachment.createdAt.toISOString(),
    })),
  };
}

export async function generatePostIncidentReport(
  tx: Prisma.TransactionClient,
  incidentId: string,
  generatedBy: Pick<AuthUser, 'id' | 'name'> | null,
  now: Date = new Date(),
): Promise<{ report: any; notifications: Notification[]; version: number }> {
  const incident = await tx.incident.findUniqueOrThrow({
    where: { id: incidentId },
    include: { client: { select: { id: true, name: true } } },
  });
  const latest = await tx.postIncidentReport.findFirst({
    where: { incidentId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  const version = (latest?.version ?? 0) + 1;
  const generatedByName = generatedBy?.name ?? 'System (automatic on resolution)';
  const snapshot = await buildReportSnapshot(tx, incidentId, now);
  snapshot.reportVersion = version;
  snapshot.generatedAt = now.toISOString();

  const report = await tx.postIncidentReport.create({
    data: {
      incidentId,
      version,
      generatedById: generatedBy?.id ?? null,
      generatedByName,
      snapshot: snapshot as unknown as Prisma.InputJsonValue,
      createdAt: now,
    },
  });

  await addTimelineEvent(tx, {
    incidentId,
    type: 'REPORT_GENERATED',
    actorId: generatedBy?.id ?? null,
    actorName: generatedByName,
    message: `Post-incident report version ${version} generated.`,
    metadata: { reportId: report.id, version },
    createdAt: now,
  });

  const staffIds = await getClientStaffIds(tx, incident.clientId);
  const notifications = await notifyUsers(tx, staffIds, {
    incidentId,
    type: 'REPORT_AVAILABLE',
    category: 'REPORT',
    title: `Post-incident report available: ${incident.number}`,
    message: `Report version ${version} for ${incident.number} — ${incident.title} is ready to view and print.`,
    dedupeKey: `report:${incident.id}:v${version}`,
    incidentNumber: incident.number,
    severity: incident.severity,
    clientName: incident.client.name,
  });

  return { report, notifications, version };
}
