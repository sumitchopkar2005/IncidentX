import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok } from '../../utils/http';
import { forbidden } from '../../utils/errors';
import { requireAuth } from '../../middleware/auth';
import { canAccessClient, getAccessibleClientIds } from '../auth/access';
import { buildAnalytics, buildTrends } from './compute';
import { getPresenceSnapshot } from '../../sockets/presence';

export const router = Router();
router.use(requireAuth);

const baseQuery = z.object({
  clientId: z.string().uuid().optional(),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).optional(),
  analystId: z.union([z.string().uuid(), z.literal('unassigned')]).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  granularity: z.enum(['daily', 'weekly']).optional().default('daily'),
});

const incidentAnalyticsSelect = {
  id: true,
  number: true,
  title: true,
  createdAt: true,
  ackDueAt: true,
  resolveDueAt: true,
  acknowledgedAt: true,
  resolvedAt: true,
  status: true,
  severity: true,
  assigneeId: true,
  clientId: true,
  category: true,
  ackWarnedAt: true,
  resolveWarnedAt: true,
  ackBreachedAt: true,
  resolveBreachedAt: true,
  assignee: { select: { id: true, name: true, role: true } },
  client: { select: { id: true, name: true, code: true } },
} as const;

function buildIncidentWhere(userId: string, role: string, accessible: string[] | null, query: z.infer<typeof baseQuery>) {
  const where: any = {};
  if (accessible) where.clientId = { in: accessible };
  if (query.clientId) where.clientId = query.clientId;
  if (query.severity) where.severity = query.severity;
  if (query.analystId === 'unassigned') where.assigneeId = null;
  else if (query.analystId) where.assigneeId = query.analystId;
  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    };
  }
  void userId;
  void role;
  return where;
}

router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const query = baseQuery.parse(req.query);
    if (query.clientId && !(await canAccessClient(req.user!, query.clientId))) {
      throw forbidden('You do not have access to this client');
    }
    const accessible = await getAccessibleClientIds(req.user!);
    const where = buildIncidentWhere(req.user!.id, req.user!.role, accessible, query);
    const incidents = await prisma.incident.findMany({ where, select: incidentAnalyticsSelect, orderBy: { createdAt: 'desc' } });
    const analytics = buildAnalytics(incidents as any);
    const now = new Date();
    const trends = buildTrends(incidents as any, {
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      granularity: 'daily',
      now,
    });

    const eventWhere: any = { incident: { ...where } };
    if (query.from || query.to) {
      eventWhere.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    const [recentActivity, recentNotifications] = await Promise.all([
      prisma.incidentEvent.findMany({
        where: eventWhere,
        orderBy: { createdAt: 'desc' },
        take: 12,
        include: {
          incident: {
            select: {
              id: true,
              number: true,
              title: true,
              severity: true,
              status: true,
              client: { select: { id: true, name: true, code: true } },
            },
          },
        },
      }),
      prisma.notification.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: 'desc' },
        take: 6,
        include: { incident: { select: { id: true, number: true, title: true } } },
      }),
    ]);

    const presence = getPresenceSnapshot();
    ok(res, {
      ...analytics,
      trends,
      recentActivity,
      recentNotifications,
      onlineTeam: presence.onlineUsers,
      onlineCount: presence.onlineCount,
      generatedAt: now.toISOString(),
      filters: { clientId: query.clientId ?? null, severity: query.severity ?? null, from: query.from ?? null, to: query.to ?? null },
      metricDefinitions: {
        mtta: 'Mean of (acknowledgedAt - createdAt) for acknowledged incidents matching the filters.',
        mttr: 'Mean of (resolvedAt - createdAt) for resolved incidents matching the filters.',
        compliance:
          'Compliant completed SLA obligations divided by (compliant + breached) obligations. Pending, non-breached obligations are excluded. Null means no completed obligations.',
      },
    });
  }),
);

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const query = baseQuery.parse(req.query);
    if (query.clientId && !(await canAccessClient(req.user!, query.clientId))) {
      throw forbidden('You do not have access to this client');
    }
    const accessible = await getAccessibleClientIds(req.user!);
    const where = buildIncidentWhere(req.user!.id, req.user!.role, accessible, query);
    const incidents = await prisma.incident.findMany({ where, select: incidentAnalyticsSelect, orderBy: { createdAt: 'desc' } });
    const now = new Date();
    const analytics = buildAnalytics(incidents as any, now);
    const trends = buildTrends(incidents as any, {
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      granularity: query.granularity,
      now,
    });
    ok(res, {
      ...analytics,
      trends,
      generatedAt: now.toISOString(),
      filters: {
        clientId: query.clientId ?? null,
        severity: query.severity ?? null,
        analystId: query.analystId ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
        granularity: query.granularity,
      },
      metricDefinitions: {
        mtta: 'Mean of (acknowledgedAt - createdAt) for acknowledged incidents matching the filters.',
        mttr: 'Mean of (resolvedAt - createdAt) for resolved incidents matching the filters.',
        ackCompliance:
          'Acknowledgement obligations that are acknowledged on time or breached (including deadlines passed while open). Pending obligations are excluded.',
        resolveCompliance:
          'Resolution obligations that are resolved on time or breached (including deadlines passed while unresolved). Pending obligations are excluded.',
        overallCompliance: 'Compliant obligations divided by (compliant + breached) across both timers. Pending obligations are excluded; N/A (null) when there are no completed obligations.',
      },
    });
  }),
);
