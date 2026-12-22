import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok, paginationMeta, parsePagination } from '../../utils/http';
import { forbidden, notFound } from '../../utils/errors';
import { requireAuth } from '../../middleware/auth';
import { canAccessClient, getAccessibleClientIds } from '../auth/access';

export const router = Router();
router.use(requireAuth);

const severityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        clientId: z.string().uuid().optional(),
        severity: severityEnum.optional(),
        search: z.string().trim().max(100).optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
      })
      .parse(req.query);
    const { page, pageSize, skip, take } = parsePagination(req.query);
    const accessible = await getAccessibleClientIds(req.user!);
    if (query.clientId && !(await canAccessClient(req.user!, query.clientId))) {
      throw forbidden('You do not have access to this client');
    }
    const incidentWhere: any = {};
    if (accessible) incidentWhere.clientId = { in: accessible };
    if (query.clientId) incidentWhere.clientId = query.clientId;
    if (query.severity) incidentWhere.severity = query.severity;
    if (query.search) {
      incidentWhere.OR = [
        { number: { contains: query.search, mode: 'insensitive' } },
        { title: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const where: any = { incident: incidentWhere };
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    const [items, total] = await Promise.all([
      prisma.postIncidentReport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          incidentId: true,
          version: true,
          generatedByName: true,
          generatedById: true,
          createdAt: true,
          incident: {
            select: {
              id: true,
              number: true,
              title: true,
              severity: true,
              status: true,
              client: { select: { id: true, name: true, code: true } },
              assignee: { select: { id: true, name: true } },
            },
          },
        },
      }),
      prisma.postIncidentReport.count({ where }),
    ]);
    const reports = items.map((report) => ({
      ...report,
      href: `/incidents/${report.incidentId}/report?version=${report.version}`,
    }));
    ok(res, reports, 200, paginationMeta(total, page, pageSize));
  }),
);

router.get(
  '/incident/:incidentId',
  asyncHandler(async (req, res) => {
    const incidentId = z.string().uuid().parse(req.params.incidentId);
    const incident = await prisma.incident.findUnique({
      where: { id: incidentId },
      select: { id: true, number: true, title: true, clientId: true },
    });
    if (!incident) throw notFound('Incident not found');
    if (!(await canAccessClient(req.user!, incident.clientId))) throw forbidden('You do not have access to this incident');
    const reports = await prisma.postIncidentReport.findMany({
      where: { incidentId },
      orderBy: { version: 'desc' },
    });
    ok(res, { incident, reports });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const report = await prisma.postIncidentReport.findUnique({
      where: { id },
      include: { incident: { select: { id: true, number: true, title: true, clientId: true, client: { select: { name: true, code: true } } } } },
    });
    if (!report) throw notFound('Report not found');
    if (!(await canAccessClient(req.user!, report.incident.clientId))) throw forbidden('You do not have access to this report');
    ok(res, report);
  }),
);
