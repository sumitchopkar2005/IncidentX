import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok, paginationMeta, parsePagination } from '../../utils/http';
import { notFound } from '../../utils/errors';
import { requireAuth } from '../../middleware/auth';

export const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        unreadOnly: z.enum(['true', 'false']).optional(),
        category: z.string().trim().max(40).optional(),
      })
      .parse(req.query);
    const { page, pageSize, skip, take } = parsePagination(req.query);
    const where = {
      userId: req.user!.id,
      ...(query.unreadOnly === 'true' ? { readAt: null } : {}),
      ...(query.category ? { category: query.category } : {}),
    };
    const [items, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          incident: { select: { id: true, number: true, title: true, severity: true, status: true } },
        },
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId: req.user!.id, readAt: null } }),
    ]);
    ok(res, items, 200, { ...paginationMeta(total, page, pageSize), unreadCount });
  }),
);

router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const count = await prisma.notification.count({ where: { userId: req.user!.id, readAt: null } });
    ok(res, { count });
  }),
);

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const existing = await prisma.notification.findFirst({ where: { id, userId: req.user!.id } });
    if (!existing) throw notFound('Notification not found');
    const notification = await prisma.notification.update({
      where: { id },
      data: { readAt: existing.readAt ?? new Date() },
    });
    ok(res, notification);
  }),
);

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const result = await prisma.notification.updateMany({
      where: { userId: req.user!.id, readAt: null },
      data: { readAt: new Date() },
    });
    ok(res, { updated: result.count });
  }),
);
