import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { asyncHandler, ok } from '../../utils/http';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors';
import { requireAuth } from '../../middleware/auth';
import { assertClientManage, getAccessibleClientIds } from '../auth/access';

export const router = Router();
router.use(requireAuth);

const severityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);

const createSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    severity: severityEnum,
    ackMinutes: z.number().int().min(1).max(43200),
    resolveMinutes: z.number().int().min(1).max(43200),
    clientId: z.string().uuid().nullable().optional(),
    active: z.boolean().optional().default(true),
  })
  .refine((data) => data.resolveMinutes >= data.ackMinutes, {
    message: 'Resolution SLA must be greater than or equal to acknowledgement SLA',
    path: ['resolveMinutes'],
  });

const updateSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    ackMinutes: z.number().int().min(1).max(43200).optional(),
    resolveMinutes: z.number().int().min(1).max(43200).optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, 'At least one field is required');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const accessible = await getAccessibleClientIds(req.user!);
    const policies = await prisma.sLAPolicy.findMany({
      where: accessible ? { OR: [{ clientId: null }, { clientId: { in: accessible } }] } : {},
      include: { client: { select: { id: true, name: true, code: true } } },
      orderBy: [{ scope: 'asc' }, { severity: 'asc' }],
    });
    const order: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    policies.sort((a, b) => Number(Boolean(a.clientId)) - Number(Boolean(b.clientId)) || order[a.severity]! - order[b.severity]! || a.name.localeCompare(b.name));
    ok(res, policies);
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    const clientId = data.clientId ?? null;
    if (!clientId && req.user!.role !== 'ADMIN') throw forbidden('Only administrators can create global SLA policies');
    if (clientId) {
      const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
      if (!client) throw badRequest('Client not found');
      await assertClientManage(req.user!, clientId);
    }
    const scope = clientId ?? 'GLOBAL';
    const existing = await prisma.sLAPolicy.findUnique({ where: { scope_severity: { scope, severity: data.severity } } });
    if (existing) throw conflict('An SLA policy already exists for this scope and severity. Edit the existing policy instead.', 'SLA_POLICY_EXISTS');
    const policy = await prisma.sLAPolicy.create({
      data: {
        name: data.name,
        severity: data.severity,
        ackMinutes: data.ackMinutes,
        resolveMinutes: data.resolveMinutes,
        clientId,
        scope,
        active: data.active,
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    logger.info({ policyId: policy.id, actorId: req.user!.id, scope, severity: policy.severity }, 'SLA policy created');
    ok(res, policy, 201);
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data = updateSchema.parse(req.body);
    const existing = await prisma.sLAPolicy.findUnique({ where: { id } });
    if (!existing) throw notFound('SLA policy not found');
    if (existing.clientId) await assertClientManage(req.user!, existing.clientId);
    else if (req.user!.role !== 'ADMIN') throw forbidden('Only administrators can edit global SLA policies');

    const ackMinutes = data.ackMinutes ?? existing.ackMinutes;
    const resolveMinutes = data.resolveMinutes ?? existing.resolveMinutes;
    if (resolveMinutes < ackMinutes) throw badRequest('Resolution SLA must be greater than or equal to acknowledgement SLA');

    const policy = await prisma.sLAPolicy.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.ackMinutes !== undefined ? { ackMinutes: data.ackMinutes } : {}),
        ...(data.resolveMinutes !== undefined ? { resolveMinutes: data.resolveMinutes } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    // Existing incidents keep their snapshotted SLA minutes and deadlines.
    logger.info({ policyId: id, actorId: req.user!.id }, 'SLA policy updated');
    ok(res, policy);
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const existing = await prisma.sLAPolicy.findUnique({ where: { id } });
    if (!existing) throw notFound('SLA policy not found');
    if (existing.clientId) await assertClientManage(req.user!, existing.clientId);
    else throw conflict('Global policies can be deactivated, not deleted. Built-in defaults apply only if no active global policy exists.', 'GLOBAL_POLICY_PROTECTED');
    await prisma.sLAPolicy.delete({ where: { id } });
    logger.info({ policyId: id, actorId: req.user!.id }, 'Client SLA override deleted');
    ok(res, { deleted: true });
  }),
);
