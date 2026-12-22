import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { asyncHandler, ok, paginationMeta, parsePagination } from '../../utils/http';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  unprocessable,
} from '../../utils/errors';
import { requireAuth, requireRoles } from '../../middleware/auth';
import type { AuthUser } from '../../middleware/auth';
import { assertClientAccess, canAccessClient, getAccessibleClientIds } from '../auth/access';
import { getActivePolicy } from '../sla/service';
import { computeDeadlines, computeWarningAt } from '../sla/logic';
import {
  RESOLUTION_MIN_LENGTH,
  canRoleTransition,
  requiresOwner,
  transitionError,
} from '../sla/status-machine';
import { INCIDENT_INCLUDE, serializeIncident } from './serializer';
import { addTimelineEvent } from '../timeline/events';
import {
  assertValidAffectedSystems,
  assertValidAssignee,
  createIncidentCore,
} from './service';
import {
  emitNotifications,
  getIncidentRecipientIds,
  notifyUsers,
} from '../notifications/notification.service';
import { generatePostIncidentReport } from '../reports/generator';
import { emitToClient } from '../../utils/realtime';
import { processIncidentSla } from '../../workers/sla.worker';
import {
  PREVIEWABLE_MIMES,
  persistUpload,
  removeStoredUpload,
  sendAttachment,
  upload,
  validateFileContent,
} from './attachments';

export const router = Router();
router.use(requireAuth);

const severityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);
const statusEnum = z.enum(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED']);
const sourceEnum = z.enum(['MANUAL', 'WEBHOOK']);
const uuid = z.string().uuid();

const createSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(10_000),
  clientId: uuid,
  severity: severityEnum,
  category: z.string().trim().min(2).max(80),
  impact: z.string().trim().max(5000).optional().nullable(),
  affectedSystemIds: z.array(uuid).max(50).optional().default([]),
  assigneeId: uuid.optional().nullable(),
});

const updateSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(5).max(10_000).optional(),
    category: z.string().trim().min(2).max(80).optional(),
    impact: z.string().trim().max(5000).optional().nullable(),
    severity: severityEnum.optional(),
    affectedSystemIds: z.array(uuid).max(50).optional(),
    rootCause: z.string().trim().max(5000).optional().nullable(),
    preventiveActions: z.string().trim().max(5000).optional().nullable(),
    resolutionSummary: z.string().trim().max(5000).optional().nullable(),
    version: z.number().int().positive().optional(),
  })
  .refine((data) => Object.keys(data).some((key) => key !== 'version'), 'At least one field is required');

const transitionSchema = z.object({
  status: statusEnum,
  resolutionSummary: z.string().trim().max(5000).optional(),
  rootCause: z.string().trim().max(5000).optional().nullable(),
  preventiveActions: z.string().trim().max(5000).optional().nullable(),
  version: z.number().int().positive().optional(),
});

const assignSchema = z.object({
  assigneeId: uuid.nullable(),
  version: z.number().int().positive().optional(),
});

const noteSchema = z.object({ message: z.string().trim().min(1).max(5000) });

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  clientId: uuid.optional(),
  severity: severityEnum.optional(),
  status: statusEnum.optional(),
  assigneeId: z.union([uuid, z.literal('me'), z.literal('unassigned')]).optional(),
  slaStatus: z.enum(['BREACHED', 'AT_RISK', 'ON_TRACK', 'MET', 'MISSED']).optional(),
  source: sourceEnum.optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  sortBy: z.enum(['createdAt', 'updatedAt', 'severity', 'status', 'ackDueAt', 'resolveDueAt', 'number']).optional().default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
  page: z.string().optional(),
  pageSize: z.string().optional(),
});

const NARRATIVE_FIELDS = new Set(['rootCause', 'preventiveActions', 'resolutionSummary']);

function nullableText(value: string | null | undefined): string | null {
  if (value === undefined) return undefined as unknown as null;
  return value && value.trim() ? value.trim() : null;
}

async function loadIncident(id: string, user: AuthUser) {
  const incident = await prisma.incident.findUnique({ where: { id }, include: INCIDENT_INCLUDE });
  if (!incident) throw notFound('Incident not found');
  if (!(await canAccessClient(user, incident.clientId))) throw forbidden('You do not have access to this incident');
  return incident;
}

// ----- List / create -----
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listSchema.parse(req.query);
    const { page, pageSize } = parsePagination(req.query);
    const accessible = await getAccessibleClientIds(req.user!);
    if (query.clientId) await assertClientAccess(req.user!, query.clientId);

    const where: any = {};
    if (accessible) where.clientId = { in: accessible };
    if (query.clientId) where.clientId = query.clientId;
    if (query.severity) where.severity = query.severity;
    if (query.status) where.status = query.status;
    if (query.source) where.source = query.source;
    if (query.assigneeId === 'me') where.assigneeId = req.user!.id;
    else if (query.assigneeId === 'unassigned') where.assigneeId = null;
    else if (query.assigneeId) where.assigneeId = query.assigneeId;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    if (query.search) {
      where.OR = [
        { number: { contains: query.search, mode: 'insensitive' } },
        { title: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
        { category: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const rows = await prisma.incident.findMany({
      where,
      include: INCIDENT_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });
    let items = rows.map((row) => serializeIncident(row));
    if (query.slaStatus) items = items.filter((item) => item.sla.status === query.slaStatus);

    const severityRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    const statusRank: Record<string, number> = { OPEN: 0, ACKNOWLEDGED: 1, INVESTIGATING: 2, RESOLVED: 3, CLOSED: 4 };
    const direction = query.sortDir === 'asc' ? 1 : -1;
    items.sort((a: any, b: any) => {
      let result = 0;
      switch (query.sortBy) {
        case 'severity':
          result = severityRank[a.severity] - severityRank[b.severity];
          break;
        case 'status':
          result = statusRank[a.status] - statusRank[b.status];
          break;
        case 'number':
          result = a.number.localeCompare(b.number);
          break;
        case 'ackDueAt':
        case 'resolveDueAt':
        case 'updatedAt':
        case 'createdAt':
          result = new Date(a[query.sortBy]).getTime() - new Date(b[query.sortBy]).getTime();
          break;
      }
      if (result === 0) result = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      return result * direction;
    });

    const total = items.length;
    const paged = items.slice((page - 1) * pageSize, page * pageSize);
    ok(res, paged, 200, paginationMeta(total, page, pageSize));
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    await assertClientAccess(req.user!, data.clientId);

    let assigneeId = data.assigneeId ?? null;
    if (req.user!.role === 'ANALYST') {
      if (assigneeId && assigneeId !== req.user!.id) {
        throw forbidden('Analysts can only assign a new incident to themselves');
      }
      assigneeId = req.user!.id;
    }

    const result = await prisma.$transaction((tx) =>
      createIncidentCore(
        tx,
        {
          title: data.title,
          description: data.description,
          clientId: data.clientId,
          severity: data.severity,
          category: data.category,
          impact: nullableText(data.impact),
          affectedSystemIds: data.affectedSystemIds,
          assigneeId,
          source: 'MANUAL',
        },
        { id: req.user!.id, name: req.user!.name, role: req.user!.role },
      ),
    );

    const dto = serializeIncident(result.incident);
    emitToClient(result.incident.clientId, 'incident:created', dto);
    if (result.incident.assigneeId) {
      emitToClient(result.incident.clientId, 'incident:assigned', {
        incident: dto,
        previousAssigneeId: null,
        actorName: req.user!.name,
      });
    }
    emitNotifications(result.notifications);
    logger.info({ incidentId: dto.id, number: dto.number, actorId: req.user!.id }, 'Incident created');
    ok(res, dto, 201);
  }),
);

// ----- Detail / update -----
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const incident = await loadIncident(id, req.user!);
    const [attachments, reports] = await Promise.all([
      prisma.attachment.findMany({
        where: { incidentId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          size: true,
          uploadedByName: true,
          uploadedById: true,
          createdAt: true,
        },
      }),
      prisma.postIncidentReport.findMany({
        where: { incidentId: id },
        orderBy: { version: 'desc' },
        select: { id: true, version: true, generatedByName: true, createdAt: true },
      }),
    ]);
    ok(res, { ...serializeIncident(incident), attachments, reports });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const data = updateSchema.parse(req.body);
    const existing = await loadIncident(id, req.user!);
    if (existing.status === 'CLOSED') throw conflict('Closed incidents cannot be modified', 'INCIDENT_CLOSED');

    const keys = Object.keys(data).filter((key) => key !== 'version');
    const nonNarrative = keys.filter((key) => !NARRATIVE_FIELDS.has(key));
    if (existing.status === 'RESOLVED' && nonNarrative.length > 0) {
      throw conflict('Resolved incidents are locked. Only root cause, resolution summary, and preventive actions can be edited.', 'INCIDENT_LOCKED');
    }
    if (req.user!.role === 'ANALYST') {
      if (existing.assigneeId !== req.user!.id) throw forbidden('Only the assigned analyst can edit this incident');
      if (data.severity && data.severity !== existing.severity) throw forbidden('Only managers and administrators can change severity');
    }
    if (data.severity && data.severity !== existing.severity && existing.status === 'RESOLVED') {
      throw conflict('Severity cannot be changed after resolution', 'INCIDENT_LOCKED');
    }
    if (data.version && data.version !== existing.version) {
      throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');
    }
    if (data.resolutionSummary !== undefined && data.resolutionSummary !== null) {
      if (data.resolutionSummary.length > 0 && data.resolutionSummary.length < RESOLUTION_MIN_LENGTH) {
        throw unprocessable(`Resolution summary must be at least ${RESOLUTION_MIN_LENGTH} characters`, 'VALIDATION_ERROR');
      }
      if (existing.status === 'RESOLVED' && data.resolutionSummary.trim().length < RESOLUTION_MIN_LENGTH) {
        throw unprocessable('Resolved incidents require a meaningful resolution summary', 'VALIDATION_ERROR');
      }
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const current = await tx.incident.findUniqueOrThrow({ where: { id } });
      const updateData: any = {};
      const changed: string[] = [];

      for (const field of ['title', 'description', 'category', 'impact', 'rootCause', 'preventiveActions', 'resolutionSummary'] as const) {
        if (data[field] === undefined) continue;
        const value = field === 'title' || field === 'description' || field === 'category' ? data[field] : nullableText(data[field] as string | null);
        if (value !== (current as any)[field]) {
          updateData[field] = value;
          changed.push(field);
        }
      }

      let severityChanged: { from: string; to: string } | null = null;
      if (data.severity && data.severity !== current.severity) {
        const policy = await getActivePolicy(tx, current.clientId, data.severity);
        const deadlines = computeDeadlines(current.createdAt, policy.ackMinutes, policy.resolveMinutes);
        // Existing breach and warning markers are intentionally preserved.
        updateData.severity = data.severity;
        updateData.ackSlaMinutes = policy.ackMinutes;
        updateData.resolveSlaMinutes = policy.resolveMinutes;
        updateData.ackDueAt = deadlines.ackDueAt;
        updateData.resolveDueAt = deadlines.resolveDueAt;
        severityChanged = { from: current.severity, to: data.severity };
        changed.push('severity');
      }

      if (data.affectedSystemIds !== undefined) {
        await assertValidAffectedSystems(tx, current.clientId, data.affectedSystemIds);
        const nextIds = [...new Set(data.affectedSystemIds)].sort();
        const currentIds = (await tx.incidentSystem.findMany({ where: { incidentId: id }, select: { systemId: true } }))
          .map((row) => row.systemId)
          .sort();
        if (JSON.stringify(nextIds) !== JSON.stringify(currentIds)) {
          await tx.incidentSystem.deleteMany({ where: { incidentId: id } });
          if (nextIds.length) await tx.incidentSystem.createMany({ data: nextIds.map((systemId) => ({ incidentId: id, systemId })) });
          changed.push('affectedSystems');
        }
      }

      if (changed.length === 0) {
        return { incident: await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE }), changed: false, severityChanged };
      }

      const updated = await tx.incident.updateMany({
        where: { id, version: current.version },
        data: { ...updateData, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');

      if (severityChanged) {
        await addTimelineEvent(tx, {
          incidentId: id,
          type: 'SEVERITY_CHANGED',
          actorId: req.user!.id,
          actorName: req.user!.name,
          message: `Severity changed from ${severityChanged.from} to ${severityChanged.to}. SLA deadlines recalculated from the original creation time; existing breach history was preserved.`,
          metadata: {
            from: severityChanged.from,
            to: severityChanged.to,
            ackDueAt: updateData.ackDueAt.toISOString(),
            resolveDueAt: updateData.resolveDueAt.toISOString(),
            ackSlaMinutes: updateData.ackSlaMinutes,
            resolveSlaMinutes: updateData.resolveSlaMinutes,
            alsoChanged: changed.filter((field) => field !== 'severity'),
          },
        });
      } else {
        await addTimelineEvent(tx, {
          incidentId: id,
          type: 'UPDATED',
          actorId: req.user!.id,
          actorName: req.user!.name,
          message: `Updated ${changed.join(', ')}.`,
          metadata: { fields: changed },
        });
      }

      return { incident: await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE }), changed: true, severityChanged };
    });

    const dto = serializeIncident(outcome.incident);
    if (outcome.changed) {
      emitToClient(outcome.incident.clientId, 'incident:updated', dto);
      if (outcome.severityChanged) {
        processIncidentSla(id).catch((error) => logger.error({ err: error, incidentId: id }, 'Post-severity SLA evaluation failed'));
      }
    }
    ok(res, dto);
  }),
);

// ----- Status lifecycle -----
router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = transitionSchema.parse(req.body);
    const existing = await loadIncident(id, req.user!);
    const invalid = transitionError(existing.status, body.status);
    if (invalid) throw unprocessable(invalid, 'INVALID_TRANSITION');
    if (!canRoleTransition(req.user!.role, body.status)) {
      throw forbidden('Analysts cannot close incidents. A manager or administrator must close it.');
    }
    if (requiresOwner(body.status) && !existing.assigneeId) {
      throw unprocessable('Assign an owner to this incident before changing its status.', 'OWNER_REQUIRED');
    }
    if (req.user!.role === 'ANALYST' && existing.assigneeId !== req.user!.id) {
      throw forbidden('Analysts can only update the status of incidents assigned to them');
    }
    if (body.version && body.version !== existing.version) {
      throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');
    }

    const now = new Date();
    const outcome = await prisma.$transaction(async (tx) => {
      const current = await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE });
      if (current.status !== existing.status || (body.version && current.version !== body.version)) {
        throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');
      }
      if (requiresOwner(body.status) && !current.assigneeId) {
        throw unprocessable('Assign an owner to this incident before changing its status.', 'OWNER_REQUIRED');
      }

      const updateData: any = { status: body.status };
      if (body.status === 'ACKNOWLEDGED') {
        updateData.acknowledgedAt = now;
        // A late completion records the breach at the deadline, not at completion time.
        if (now.getTime() >= current.ackDueAt.getTime() && !current.ackBreachedAt) updateData.ackBreachedAt = current.ackDueAt;
        // Only record a warning when the 80% threshold was actually reached.
        if (!current.ackWarnedAt && now.getTime() >= computeWarningAt(current.createdAt, current.ackDueAt).getTime()) {
          updateData.ackWarnedAt = now;
        }
      }
      if (body.status === 'RESOLVED') {
        const summary = body.resolutionSummary?.trim() ?? current.resolutionSummary?.trim() ?? '';
        if (summary.length < RESOLUTION_MIN_LENGTH) {
          throw unprocessable(`A resolution summary of at least ${RESOLUTION_MIN_LENGTH} characters is required to resolve an incident`, 'RESOLUTION_SUMMARY_REQUIRED');
        }
        updateData.resolutionSummary = summary;
        if (body.rootCause !== undefined) updateData.rootCause = nullableText(body.rootCause);
        if (body.preventiveActions !== undefined) updateData.preventiveActions = nullableText(body.preventiveActions);
        updateData.resolvedAt = now;
        // A late completion records the breach at the deadline, not at completion time.
        if (now.getTime() >= current.resolveDueAt.getTime() && !current.resolveBreachedAt) {
          updateData.resolveBreachedAt = current.resolveDueAt;
        }
        // Only record a warning when the 80% threshold was actually reached.
        if (!current.resolveWarnedAt && now.getTime() >= computeWarningAt(current.createdAt, current.resolveDueAt).getTime()) {
          updateData.resolveWarnedAt = now;
        }
      }
      if (body.status === 'CLOSED') updateData.closedAt = now;

      const updated = await tx.incident.updateMany({
        where: { id, version: current.version, status: current.status },
        data: { ...updateData, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');

      const eventType =
        body.status === 'ACKNOWLEDGED'
          ? 'ACKNOWLEDGED'
          : body.status === 'INVESTIGATING'
            ? 'INVESTIGATION_STARTED'
            : body.status === 'RESOLVED'
              ? 'RESOLVED'
              : body.status === 'CLOSED'
                ? 'CLOSED'
                : 'STATUS_CHANGED';
      await addTimelineEvent(tx, {
        incidentId: id,
        type: eventType,
        actorId: req.user!.id,
        actorName: req.user!.name,
        message: `Status changed from ${current.status} to ${body.status}.`,
        metadata: { from: current.status, to: body.status },
        createdAt: now,
      });

      const notifications = [];
      const recipientIds = (await getIncidentRecipientIds(tx, current)).filter((userId) => userId !== req.user!.id);

      const titleByStatus: Record<string, string> = {
        ACKNOWLEDGED: `Incident acknowledged: ${current.number}`,
        INVESTIGATING: `Investigation started: ${current.number}`,
        RESOLVED: `Incident resolved: ${current.number}`,
        CLOSED: `Incident closed: ${current.number}`,
      };
      const created = await notifyUsers(tx, recipientIds, {
        incidentId: id,
        type: `INCIDENT_${body.status}`,
        category: 'INCIDENT',
        title: titleByStatus[body.status] ?? `Incident status changed: ${current.number}`,
        message: `${current.number} — ${current.title} moved from ${current.status} to ${body.status} by ${req.user!.name}.`,
        dedupeKey: `status:${body.status.toLowerCase()}:${current.id}`,
        incidentNumber: current.number,
        severity: current.severity,
        clientName: current.client.name,
      });
      notifications.push(...created);

      let reportVersion: number | null = null;
      if (body.status === 'RESOLVED') {
        const reportNow = new Date(now.getTime() + 1);
        const generated = await generatePostIncidentReport(tx, id, null, reportNow);
        reportVersion = generated.version;
        notifications.push(...generated.notifications);
      }

      const full = await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE });
      return { incident: full, notifications, reportVersion, from: current.status };
    });

    const dto = serializeIncident(outcome.incident);
    emitToClient(dto.clientId, 'incident:status_changed', {
      incident: dto,
      from: outcome.from,
      to: body.status,
      actorId: req.user!.id,
      actorName: req.user!.name,
    });
    if (outcome.reportVersion) {
      emitToClient(dto.clientId, 'report:available', { incidentId: dto.id, version: outcome.reportVersion });
    }
    emitNotifications(outcome.notifications);
    logger.info({ incidentId: dto.id, from: outcome.from, to: body.status, actorId: req.user!.id }, 'Incident status changed');
    ok(res, dto);
  }),
);

// ----- Assignment -----
router.patch(
  '/:id/assign',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const body = assignSchema.parse(req.body);
    const existing = await loadIncident(id, req.user!);
    if (existing.status === 'CLOSED') throw conflict('Closed incidents cannot be reassigned', 'INCIDENT_CLOSED');

    if (req.user!.role === 'ANALYST') {
      if (body.assigneeId !== req.user!.id) throw forbidden('Analysts can only claim an incident for themselves');
      if (existing.assigneeId && existing.assigneeId !== req.user!.id) {
        throw forbidden('This incident is already owned by another analyst');
      }
    }
    if (!body.assigneeId && existing.status !== 'OPEN') {
      throw badRequest('An active incident cannot be left unassigned. Reassign it to another owner instead.', 'OWNER_REQUIRED');
    }
    if (body.version && body.version !== existing.version) {
      throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const current = await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE });
      if (current.assigneeId === body.assigneeId) {
        return { incident: current, notifications: [], previousAssigneeId: current.assigneeId, changed: false };
      }
      let assignee: { id: string; name: string } | null = null;
      if (body.assigneeId) assignee = await assertValidAssignee(tx, current.clientId, body.assigneeId);
      if (!body.assigneeId && current.status !== 'OPEN') {
        throw badRequest('An active incident cannot be left unassigned. Reassign it to another owner instead.', 'OWNER_REQUIRED');
      }

      const updated = await tx.incident.updateMany({
        where: { id, version: current.version },
        data: { assigneeId: assignee?.id ?? null, version: { increment: 1 } },
      });
      if (updated.count === 0) throw conflict('This incident was changed by another user. Reload and try again.', 'STALE_INCIDENT');

      await addTimelineEvent(tx, {
        incidentId: id,
        type: current.assigneeId ? 'REASSIGNED' : 'ASSIGNED',
        actorId: req.user!.id,
        actorName: req.user!.name,
        message: assignee
          ? current.assigneeId
            ? `Reassigned from ${current.assignee?.name ?? 'Unassigned'} to ${assignee.name}.`
            : `Assigned to ${assignee.name}.`
          : `Unassigned from ${current.assignee?.name ?? 'Unassigned'}.`,
        metadata: {
          fromAssigneeId: current.assigneeId,
          toAssigneeId: assignee?.id ?? null,
          fromAssigneeName: current.assignee?.name ?? null,
          toAssigneeName: assignee?.name ?? null,
        },
      });

      const notifications = [];
      if (assignee && assignee.id !== req.user!.id) {
        const created = await notifyUsers(tx, [assignee.id], {
          incidentId: id,
          type: current.assigneeId ? 'INCIDENT_REASSIGNED' : 'INCIDENT_ASSIGNED',
          category: 'ASSIGNMENT',
          title: `${current.assigneeId ? 'Incident reassigned to you' : 'Incident assigned to you'}: ${current.number}`,
          message: `${current.number} — ${current.title} (${current.severity}, ${current.client.name}) ${current.assigneeId ? 'has been reassigned' : 'has been assigned'} to you by ${req.user!.name}.`,
          incidentNumber: current.number,
          severity: current.severity,
          clientName: current.client.name,
        });
        notifications.push(...created);
      }

      const full = await tx.incident.findUniqueOrThrow({ where: { id }, include: INCIDENT_INCLUDE });
      return { incident: full, notifications, previousAssigneeId: current.assigneeId, changed: true };
    });

    const dto = serializeIncident(outcome.incident);
    if (outcome.changed) {
      emitToClient(dto.clientId, 'incident:assigned', {
        incident: dto,
        previousAssigneeId: outcome.previousAssigneeId,
        actorName: req.user!.name,
      });
      emitNotifications(outcome.notifications);
    }
    ok(res, dto);
  }),
);

// ----- Post-incident report revision -----
router.post(
  '/:id/report',
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const existing = await loadIncident(id, req.user!);
    if (existing.status !== 'RESOLVED' && existing.status !== 'CLOSED') {
      throw conflict('A post-incident report can only be generated after the incident is resolved', 'INCIDENT_NOT_RESOLVED');
    }
    const now = new Date();
    const outcome = await prisma.$transaction((tx) =>
      generatePostIncidentReport(tx, id, { id: req.user!.id, name: req.user!.name }, now),
    );
    emitToClient(existing.clientId, 'report:available', { incidentId: id, version: outcome.version });
    emitNotifications(outcome.notifications);
    logger.info({ incidentId: id, version: outcome.version, actorId: req.user!.id }, 'Post-incident report generated');
    ok(res, outcome.report, 201);
  }),
);

// ----- Timeline, notes, attachments -----
router.get(
  '/:id/timeline',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    await loadIncident(id, req.user!);
    const events = await prisma.incidentEvent.findMany({
      where: { incidentId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    ok(res, events);
  }),
);

router.post(
  '/:id/notes',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const { message } = noteSchema.parse(req.body);
    const incident = await loadIncident(id, req.user!);
    if (incident.status === 'CLOSED') throw conflict('Closed incidents cannot receive new notes', 'INCIDENT_CLOSED');

    const event = await addTimelineEvent(prisma, {
      incidentId: id,
      type: 'NOTE_ADDED',
      actorId: req.user!.id,
      actorName: req.user!.name,
      message,
      metadata: { note: true },
    });
    emitToClient(incident.clientId, 'timeline:created', { incidentId: id, event });
    ok(res, event, 201);
  }),
);

router.post(
  '/:id/attachments',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const incident = await loadIncident(id, req.user!);
    if (incident.status === 'CLOSED') throw conflict('Closed incidents cannot receive new attachments', 'INCIDENT_CLOSED');
    if (!req.file) throw badRequest('A file is required in the "file" multipart field');
    const validated = validateFileContent(req.file.originalname, req.file.mimetype, req.file.buffer);
    const storageName = await persistUpload(req.file.buffer, validated.canonicalExt);

    try {
      const result = await prisma.$transaction(async (tx) => {
        const attachment = await tx.attachment.create({
          data: {
            incidentId: id,
            uploadedById: req.user!.id,
            uploadedByName: req.user!.name,
            originalName: validated.safeName,
            storageName,
            mimeType: validated.canonicalMime,
            size: req.file!.size,
          },
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            size: true,
            uploadedByName: true,
            uploadedById: true,
            createdAt: true,
          },
        });
        const event = await addTimelineEvent(tx, {
          incidentId: id,
          type: 'ATTACHMENT_ADDED',
          actorId: req.user!.id,
          actorName: req.user!.name,
          message: `Uploaded attachment ${validated.safeName} (${req.file!.size} bytes).`,
          metadata: { attachmentId: attachment.id, originalName: attachment.originalName, mimeType: attachment.mimeType, size: attachment.size },
        });
        return { attachment, event };
      });
      emitToClient(incident.clientId, 'timeline:created', { incidentId: id, event: result.event });
      ok(res, result.attachment, 201);
    } catch (error) {
      await removeStoredUpload(storageName);
      throw error;
    }
  }),
);

router.get(
  '/:id/attachments/:attachmentId',
  asyncHandler(async (req, res) => {
    const id = uuid.parse(req.params.id);
    const attachmentId = uuid.parse(req.params.attachmentId);
    const incident = await loadIncident(id, req.user!);
    const attachment = await prisma.attachment.findFirst({ where: { id: attachmentId, incidentId: id } });
    if (!attachment) throw notFound('Attachment not found');
    const wantsPreview = req.query.preview === '1' && PREVIEWABLE_MIMES.has(attachment.mimeType);
    logger.info({ attachmentId, incidentId: id, userId: req.user!.id, clientId: incident.clientId }, 'Attachment accessed');
    return sendAttachment(res, attachment, wantsPreview ? 'inline' : 'attachment');
  }),
);
