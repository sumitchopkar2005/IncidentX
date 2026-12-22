import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok, paginationMeta, parsePagination } from '../../utils/http';
import { badRequest, conflict, forbidden, notFound } from '../../utils/errors';
import { requireAuth, requireRoles } from '../../middleware/auth';
import { assertClientAccess, assertClientManage, getAccessibleClientIds } from '../auth/access';
import { disconnectUserSockets } from '../../utils/realtime';

export const clientsRouter = Router();
export const systemsRouter = Router();

const codeSchema = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z0-9][A-Z0-9_-]*$/.test(value), 'Code may contain only letters, numbers, hyphens and underscores');

const clientCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: codeSchema,
  industry: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).optional().nullable(),
  contactPerson: z.string().trim().min(2).max(120),
  contactEmail: z.string().trim().email().max(254),
  contactPhone: z.string().trim().max(40).optional().nullable(),
  active: z.boolean().optional().default(true),
});

const clientUpdateSchema = clientCreateSchema.partial();

const environmentEnum = z.enum(['PRODUCTION', 'STAGING', 'DEVELOPMENT']);

const systemCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).optional().nullable(),
  environment: environmentEnum.optional().default('PRODUCTION'),
  active: z.boolean().optional().default(true),
});

const systemUpdateSchema = systemCreateSchema.partial();

const memberSchema = z.object({ userId: z.string().uuid() });

const clientDetailInclude = {
  members: {
    include: { user: { select: { id: true, name: true, email: true, role: true, active: true } } },
    orderBy: { createdAt: 'asc' },
  },
  systems: { orderBy: [{ active: 'desc' }, { name: 'asc' }] },
  slaPolicies: { orderBy: { severity: 'asc' } },
  _count: { select: { incidents: true } },
} satisfies Prisma.ClientInclude;

function emptyToNull(value: string | null | undefined) {
  return value === '' || value === undefined ? undefined : value;
}

clientsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        search: z.string().trim().max(100).optional(),
        active: z.enum(['true', 'false']).optional(),
        page: z.string().optional(),
        pageSize: z.string().optional(),
      })
      .parse(req.query);
    const { page, pageSize, skip, take } = parsePagination(req.query);
    const accessible = await getAccessibleClientIds(req.user!);
    const search = query.search;
    const where = {
      ...(accessible ? { id: { in: accessible } } : {}),
      ...(query.active ? { active: query.active === 'true' } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { code: { contains: search, mode: 'insensitive' as const } },
              { industry: { contains: search, mode: 'insensitive' as const } },
              { contactPerson: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [clients, total] = await Promise.all([
      prisma.client.findMany({
        where,
        include: {
          _count: { select: { incidents: true, systems: true, members: true } },
          members: {
            take: 5,
            include: { user: { select: { id: true, name: true, role: true } } },
          },
        },
        orderBy: { name: 'asc' },
        skip,
        take,
      }),
      prisma.client.count({ where }),
    ]);
    ok(res, clients, 200, paginationMeta(total, page, pageSize));
  }),
);

clientsRouter.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const data = clientCreateSchema.parse(req.body);
    const existing = await prisma.client.findUnique({ where: { code: data.code }, select: { id: true } });
    if (existing) throw conflict(`Client code ${data.code} is already in use`, 'CLIENT_CODE_IN_USE');

    const client = await prisma.$transaction(async (tx) => {
      const created = await tx.client.create({
        data: {
          name: data.name,
          code: data.code,
          industry: data.industry,
          description: emptyToNull(data.description) ?? null,
          contactPerson: data.contactPerson,
          contactEmail: data.contactEmail.toLowerCase(),
          contactPhone: emptyToNull(data.contactPhone) ?? null,
          active: data.active,
        },
      });
      if (req.user!.role === 'SOC_MANAGER') {
        await tx.clientMember.create({ data: { clientId: created.id, userId: req.user!.id } });
      }
      return tx.client.findUniqueOrThrow({ where: { id: created.id }, include: clientDetailInclude });
    });
    ok(res, client, 201);
  }),
);

clientsRouter.get(
  '/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await assertClientAccess(req.user!, id);
    const client = await prisma.client.findUnique({ where: { id }, include: clientDetailInclude });
    if (!client) throw notFound('Client not found');
    const recentIncidents = await prisma.incident.findMany({
      where: { clientId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        number: true,
        title: true,
        severity: true,
        status: true,
        createdAt: true,
        ackDueAt: true,
        resolveDueAt: true,
        acknowledgedAt: true,
        resolvedAt: true,
        ackBreachedAt: true,
        resolveBreachedAt: true,
        ackWarnedAt: true,
        resolveWarnedAt: true,
        assigneeId: true,
        assignee: { select: { id: true, name: true } },
      },
    });
    ok(res, { ...client, recentIncidents });
  }),
);

clientsRouter.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await assertClientManage(req.user!, id);
    const data = clientUpdateSchema.parse(req.body);
    const existing = await prisma.client.findUnique({ where: { id } });
    if (!existing) throw notFound('Client not found');
    if (data.code && data.code !== existing.code) {
      if (req.user!.role !== 'ADMIN') throw forbidden('Only administrators can change a client code');
      const duplicate = await prisma.client.findUnique({ where: { code: data.code }, select: { id: true } });
      if (duplicate && duplicate.id !== id) throw conflict(`Client code ${data.code} is already in use`, 'CLIENT_CODE_IN_USE');
    }
    const updated = await prisma.client.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.code !== undefined ? { code: data.code } : {}),
        ...(data.industry !== undefined ? { industry: data.industry } : {}),
        ...(data.description !== undefined ? { description: emptyToNull(data.description) ?? null } : {}),
        ...(data.contactPerson !== undefined ? { contactPerson: data.contactPerson } : {}),
        ...(data.contactEmail !== undefined ? { contactEmail: data.contactEmail.toLowerCase() } : {}),
        ...(data.contactPhone !== undefined ? { contactPhone: emptyToNull(data.contactPhone) ?? null } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
      },
      include: clientDetailInclude,
    });
    ok(res, updated);
  }),
);

clientsRouter.post(
  '/:id/systems',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const clientId = z.string().uuid().parse(req.params.id);
    await assertClientManage(req.user!, clientId);
    const data = systemCreateSchema.parse(req.body);
    const duplicate = await prisma.system.findUnique({
      where: { clientId_name: { clientId, name: data.name } },
      select: { id: true },
    });
    if (duplicate) throw conflict('A system with this name already exists for the client', 'SYSTEM_NAME_IN_USE');
    const system = await prisma.system.create({
      data: {
        clientId,
        name: data.name,
        type: data.type,
        description: emptyToNull(data.description) ?? null,
        environment: data.environment,
        active: data.active,
      },
    });
    ok(res, system, 201);
  }),
);

clientsRouter.post(
  '/:id/members',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const clientId = z.string().uuid().parse(req.params.id);
    await assertClientManage(req.user!, clientId);
    const { userId } = memberSchema.parse(req.body);
    const [user, client] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }),
    ]);
    if (!client) throw notFound('Client not found');
    if (!user) throw notFound('User not found');
    if (!user.active) throw badRequest('Inactive users cannot be added to a client');
    const existing = await prisma.clientMember.findUnique({ where: { userId_clientId: { userId, clientId } } });
    if (existing) throw conflict('User is already a member of this client', 'ALREADY_MEMBER');
    const member = await prisma.clientMember.create({
      data: { clientId, userId },
      include: { user: { select: { id: true, name: true, email: true, role: true, active: true } } },
    });
    // Reconnect the affected user so their Socket.IO client rooms are recomputed.
    disconnectUserSockets(userId, 'membership-changed');
    ok(res, member, 201);
  }),
);

clientsRouter.delete(
  '/:id/members/:userId',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const clientId = z.string().uuid().parse(req.params.id);
    const userId = z.string().uuid().parse(req.params.userId);
    await assertClientManage(req.user!, clientId);
    const deleted = await prisma.clientMember.deleteMany({ where: { clientId, userId } });
    if (deleted.count === 0) throw notFound('Membership not found');
    // Remove live access immediately: reconnect drops the revoked client room.
    disconnectUserSockets(userId, 'membership-removed');
    ok(res, { removed: true });
  }),
);

// ----- Systems -----
systemsRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const clientId = z.string().uuid().parse(req.query.clientId);
    await assertClientAccess(req.user!, clientId);
    const systems = await prisma.system.findMany({
      where: { clientId },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    ok(res, systems);
  }),
);

systemsRouter.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const existing = await prisma.system.findUnique({ where: { id } });
    if (!existing) throw notFound('System not found');
    await assertClientManage(req.user!, existing.clientId);
    const data = systemUpdateSchema.parse(req.body);
    if (data.name && data.name !== existing.name) {
      const duplicate = await prisma.system.findUnique({
        where: { clientId_name: { clientId: existing.clientId, name: data.name } },
        select: { id: true },
      });
      if (duplicate && duplicate.id !== id) {
        throw conflict('A system with this name already exists for the client', 'SYSTEM_NAME_IN_USE');
      }
    }
    const system = await prisma.system.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.type !== undefined ? { type: data.type } : {}),
        ...(data.description !== undefined ? { description: emptyToNull(data.description) ?? null } : {}),
        ...(data.environment !== undefined ? { environment: data.environment } : {}),
        ...(data.active !== undefined ? { active: data.active } : {}),
      },
    });
    ok(res, system);
  }),
);
