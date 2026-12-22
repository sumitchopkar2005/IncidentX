import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok } from '../../utils/http';
import { AppError, badRequest, notFound } from '../../utils/errors';
import { requireAuth, requireRoles } from '../../middleware/auth';
import { assertClientAccess, getAccessibleClientIds } from '../auth/access';
import { disconnectUserSockets, emitGlobal } from '../../utils/realtime';

export const router = Router();

const roleEnum = z.enum(['ADMIN', 'SOC_MANAGER', 'ANALYST']);
const passwordSchema = z.string().min(10).max(128);
const clientIdsSchema = z.array(z.string().uuid()).max(100).optional();

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: passwordSchema,
  role: roleEnum,
  active: z.boolean().optional().default(true),
  clientIds: clientIdsSchema,
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()).optional(),
  password: passwordSchema.optional(),
  role: roleEnum.optional(),
  active: z.boolean().optional(),
  clientIds: clientIdsSchema,
});

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  memberships: {
    select: { clientId: true, client: { select: { id: true, name: true, code: true } } },
  },
};

/** Lightweight list for assignment dropdowns. Scoped to one authorized client. */
router.get(
  '/assignable',
  requireAuth,
  asyncHandler(async (req, res) => {
    const clientId = z.string().uuid().parse(req.query.clientId);
    await assertClientAccess(req.user!, clientId);
    const users = await prisma.user.findMany({
      where: {
        active: true,
        OR: [{ role: 'ADMIN' }, { memberships: { some: { clientId } } }],
      },
      select: { id: true, name: true, email: true, role: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    const roleOrder: Record<string, number> = { ADMIN: 0, SOC_MANAGER: 1, ANALYST: 2 };
    users.sort((a, b) => roleOrder[a.role]! - roleOrder[b.role]! || a.name.localeCompare(b.name));
    ok(res, users);
  }),
);

router.get(
  '/analysts',
  requireAuth,
  asyncHandler(async (req, res) => {
    const accessible = await getAccessibleClientIds(req.user!);
    const analysts = await prisma.user.findMany({
      where: {
        active: true,
        ...(accessible
          ? { OR: [{ role: 'ADMIN' }, { memberships: { some: { clientId: { in: accessible } } } }] }
          : {}),
      },
      select: { id: true, name: true, email: true, role: true },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    ok(res, analysts);
  }),
);

router.get(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'SOC_MANAGER'),
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({ select: userSelect, orderBy: [{ role: 'asc' }, { name: 'asc' }] });
    ok(res, users);
  }),
);

router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const data = createUserSchema.parse(req.body);
    const clientIds = [...new Set(data.clientIds ?? [])];
    if (clientIds.length > 0) {
      const count = await prisma.client.count({ where: { id: { in: clientIds } } });
      if (count !== clientIds.length) throw badRequest('One or more client IDs do not exist');
    }
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: data.name,
          email: data.email,
          passwordHash,
          role: data.role,
          active: data.active,
          memberships: clientIds.length
            ? { create: clientIds.map((clientId) => ({ clientId })) }
            : undefined,
        },
        select: userSelect,
      });
      return created;
    });
    emitGlobal('presence:updated', { reason: 'user-created' });
    ok(res, user, 201);
  }),
);

router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data = updateUserSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');

    if (id === req.user!.id && data.active === false) throw badRequest('You cannot deactivate your own account');
    if (id === req.user!.id && data.role && data.role !== 'ADMIN') {
      throw badRequest('You cannot remove your own administrator role');
    }
    const removesActiveAdmin =
      existing.role === 'ADMIN' && existing.active && (data.active === false || (data.role && data.role !== 'ADMIN'));
    if (removesActiveAdmin) {
      const otherAdmins = await prisma.user.count({
        where: { role: 'ADMIN', active: true, id: { not: id } },
      });
      if (otherAdmins === 0) throw badRequest('At least one active administrator is required');
    }

    const clientIds = data.clientIds ? [...new Set(data.clientIds)] : undefined;
    if (clientIds && clientIds.length > 0) {
      const count = await prisma.client.count({ where: { id: { in: clientIds } } });
      if (count !== clientIds.length) throw badRequest('One or more client IDs do not exist');
    }

    const passwordHash = data.password ? await bcrypt.hash(data.password, 12) : undefined;
    const credentialsChanged = Boolean(passwordHash) || data.active === false || (data.role !== undefined && data.role !== existing.role);
    const membershipChanged = clientIds !== undefined;
    const updated = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.email !== undefined ? { email: data.email } : {}),
          ...(data.role !== undefined ? { role: data.role } : {}),
          ...(data.active !== undefined ? { active: data.active } : {}),
          ...(passwordHash ? { passwordHash, tokenVersion: { increment: 1 } } : {}),
        },
      });
      if (clientIds) {
        await tx.clientMember.deleteMany({ where: { userId: id } });
        if (clientIds.length) {
          await tx.clientMember.createMany({ data: clientIds.map((clientId) => ({ userId: id, clientId })) });
        }
      }
      return tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });
    });
    if (credentialsChanged || membershipChanged) {
      // Force reconnect so handshake checks and authorized client rooms reflect the new permissions.
      disconnectUserSockets(id, credentialsChanged ? 'credentials-changed' : 'membership-changed');
    }
    ok(res, updated);
  }),
);

router.get(
  '/:id',
  requireAuth,
  requireRoles('ADMIN'),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const user = await prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!user) throw new AppError(404, 'NOT_FOUND', 'User not found');
    ok(res, user);
  }),
);
