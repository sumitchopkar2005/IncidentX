import { createHash, randomBytes } from 'crypto';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import { asyncHandler, ok, paginationMeta, parsePagination } from '../../utils/http';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../utils/errors';
import { requireAuth, requireRoles } from '../../middleware/auth';
import { createIncidentCore } from '../incidents/service';
import { INCIDENT_INCLUDE, serializeIncident } from '../incidents/serializer';
import { emitToClient } from '../../utils/realtime';

export const router = Router();

const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');
const generateToken = () => `ixw_${randomBytes(32).toString('base64url')}`;

const tokenCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  clientId: z.string().uuid().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const tokenRotateSchema = z.object({
  expiresAt: z.string().datetime().nullable().optional(),
});

const webhookPayloadSchema = z.object({
  externalAlertId: z.string().trim().min(1).max(128),
  clientCode: z.string().trim().min(2).max(20).transform((value) => value.toUpperCase()),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(5).max(10_000),
  severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  category: z.string().trim().min(2).max(80).optional().default('Security'),
  impact: z.string().trim().max(5000).optional(),
  affectedSystems: z.array(z.string().trim().min(1).max(120)).max(50).optional().default([]),
});

const webhookRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Webhook rate limit exceeded. Retry shortly.' },
    });
  },
});

function tokenResponse(token: { id: string; name: string; tokenPrefix: string; clientId: string | null; expiresAt: Date | null; createdAt: Date }) {
  return {
    id: token.id,
    name: token.name,
    tokenPrefix: token.tokenPrefix,
    clientId: token.clientId,
    expiresAt: token.expiresAt,
    createdAt: token.createdAt,
  };
}

// ----- Public authenticated intake -----
router.post(
  '/incidents',
  webhookRateLimit,
  asyncHandler(async (req, res) => {
    const authorization = req.headers.authorization ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(authorization);
    if (!match?.[1]) throw unauthorized('Missing bearer token');

    const rawToken = match[1];
    const token = await prisma.webhookToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      include: { client: { select: { id: true, code: true, name: true, active: true } } },
    });
    if (!token || token.revokedAt) throw unauthorized('Invalid or revoked webhook token');
    if (token.expiresAt && token.expiresAt.getTime() <= Date.now()) throw unauthorized('Webhook token has expired');

    const payload = webhookPayloadSchema.parse(req.body);
    const client = await prisma.client.findUnique({ where: { code: payload.clientCode } });
    if (!client) {
      return res.status(422).json({
        success: false,
        error: { code: 'UNKNOWN_CLIENT', message: `Client code ${payload.clientCode} does not exist`, requestId: req.id },
      });
    }
    if (token.clientId && token.clientId !== client.id) throw forbidden('Webhook token is not authorized for this client');
    if (!client.active) {
      return res.status(422).json({
        success: false,
        error: { code: 'CLIENT_INACTIVE', message: `Client ${client.code} is inactive and cannot receive new incidents`, requestId: req.id },
      });
    }

    // Duplicate check is idempotent per integration identity + external alert ID.
    const duplicateIncident = await prisma.incident.findUnique({
      where: { webhookTokenId_externalAlertId: { webhookTokenId: token.id, externalAlertId: payload.externalAlertId } },
      include: INCIDENT_INCLUDE,
    });
    if (duplicateIncident) {
      await prisma.webhookToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } });
      logger.info({ tokenId: token.id, incidentId: duplicateIncident.id, externalAlertId: payload.externalAlertId }, 'Duplicate webhook alert ignored');
      return ok(res, { incident: serializeIncident(duplicateIncident), duplicate: true }, 200);
    }

    const systems = payload.affectedSystems.length
      ? await prisma.system.findMany({ where: { clientId: client.id, name: { in: payload.affectedSystems } } })
      : [];
    const foundNames = new Set(systems.map((system) => system.name));
    const missing = payload.affectedSystems.filter((name) => !foundNames.has(name));
    if (missing.length) {
      return res.status(422).json({
        success: false,
        error: {
          code: 'UNKNOWN_AFFECTED_SYSTEM',
          message: `These affected systems do not exist for client ${client.code}: ${missing.join(', ')}`,
          details: { missing },
          requestId: req.id,
        },
      });
    }
    const inactive = systems.filter((system) => !system.active);
    if (inactive.length) {
      return res.status(422).json({
        success: false,
        error: {
          code: 'INACTIVE_AFFECTED_SYSTEM',
          message: `These affected systems are inactive: ${inactive.map((system) => system.name).join(', ')}`,
          details: { inactive: inactive.map((system) => system.name) },
          requestId: req.id,
        },
      });
    }

    try {
      const result = await prisma.$transaction(async (tx) => {
        const created = await createIncidentCore(
          tx,
          {
            title: payload.title,
            description: payload.description,
            clientId: client.id,
            severity: payload.severity,
            category: payload.category,
            impact: payload.impact ?? null,
            affectedSystemIds: systems.map((system) => system.id),
            assigneeId: null,
            source: 'WEBHOOK',
            webhookTokenId: token.id,
            externalAlertId: payload.externalAlertId,
          },
          { id: null, name: `Webhook: ${token.name}` },
        );
        await tx.webhookToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } });
        return created;
      });

      const dto = serializeIncident(result.incident);
      emitToClient(dto.clientId, 'incident:created', dto);
      logger.info(
        { tokenId: token.id, incidentId: dto.id, incidentNumber: dto.number, externalAlertId: payload.externalAlertId, clientId: client.id },
        'Webhook alert created incident',
      );
      return ok(res, { incident: dto, duplicate: false }, 201);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await prisma.incident.findUnique({
          where: { webhookTokenId_externalAlertId: { webhookTokenId: token.id, externalAlertId: payload.externalAlertId } },
          include: INCIDENT_INCLUDE,
        });
        if (existing) {
          logger.info({ tokenId: token.id, incidentId: existing.id, externalAlertId: payload.externalAlertId }, 'Concurrent duplicate webhook alert ignored');
          return ok(res, { incident: serializeIncident(existing), duplicate: true }, 200);
        }
      }
      throw error;
    }
  }),
);

// ----- Token administration (ADMIN only) -----
router.use('/tokens', requireAuth, requireRoles('ADMIN'));
router.use('/activity', requireAuth, requireRoles('ADMIN'));

router.get(
  '/tokens',
  asyncHandler(async (_req, res) => {
    const tokens = await prisma.webhookToken.findMany({
      include: {
        client: { select: { id: true, name: true, code: true } },
        createdBy: { select: { id: true, name: true } },
        _count: { select: { incidents: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    ok(res, tokens);
  }),
);

router.post(
  '/tokens',
  asyncHandler(async (req, res) => {
    const data = tokenCreateSchema.parse(req.body);
    if (data.clientId) {
      const client = await prisma.client.findUnique({ where: { id: data.clientId }, select: { id: true } });
      if (!client) throw badRequest('Client not found');
    }
    const rawToken = generateToken();
    const created = await prisma.webhookToken.create({
      data: {
        name: data.name,
        tokenPrefix: rawToken.slice(0, 12),
        tokenHash: hashToken(rawToken),
        clientId: data.clientId ?? null,
        expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
        createdById: req.user!.id,
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    // The plaintext token is returned exactly once and never stored or logged.
    ok(res, { ...tokenResponse(created), client: created.client, token: rawToken }, 201);
  }),
);

router.post(
  '/tokens/:id/rotate',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const data = tokenRotateSchema.parse(req.body ?? {});
    const existing = await prisma.webhookToken.findUnique({ where: { id } });
    if (!existing) throw notFound('Webhook token not found');
    if (existing.revokedAt) throw conflict('Revoked tokens cannot be rotated. Create a new token instead.', 'TOKEN_REVOKED');
    const rawToken = generateToken();
    const updated = await prisma.webhookToken.update({
      where: { id },
      data: {
        tokenHash: hashToken(rawToken),
        tokenPrefix: rawToken.slice(0, 12),
        ...(data.expiresAt !== undefined ? { expiresAt: data.expiresAt ? new Date(data.expiresAt) : null } : {}),
      },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    ok(res, { ...tokenResponse(updated), client: updated.client, token: rawToken });
  }),
);

router.post(
  '/tokens/:id/revoke',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const existing = await prisma.webhookToken.findUnique({ where: { id } });
    if (!existing) throw notFound('Webhook token not found');
    if (existing.revokedAt) throw conflict('Token is already revoked', 'TOKEN_REVOKED');
    const updated = await prisma.webhookToken.update({
      where: { id },
      data: { revokedAt: new Date() },
      include: { client: { select: { id: true, name: true, code: true } } },
    });
    ok(res, { ...tokenResponse(updated), revokedAt: updated.revokedAt, client: updated.client });
  }),
);

router.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ tokenId: z.string().uuid().optional(), search: z.string().trim().max(100).optional() })
      .parse(req.query);
    const { page, pageSize, skip, take } = parsePagination(req.query);
    const where: any = { source: 'WEBHOOK' };
    if (query.tokenId) where.webhookTokenId = query.tokenId;
    if (query.search) {
      where.OR = [
        { number: { contains: query.search, mode: 'insensitive' } },
        { title: { contains: query.search, mode: 'insensitive' } },
        { externalAlertId: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const [rows, total] = await Promise.all([
      prisma.incident.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          client: { select: { id: true, name: true, code: true } },
          webhookToken: { select: { id: true, name: true, tokenPrefix: true } },
        },
      }),
      prisma.incident.count({ where }),
    ]);
    const items = rows.map((row) => ({
      id: row.id,
      number: row.number,
      title: row.title,
      severity: row.severity,
      status: row.status,
      externalAlertId: row.externalAlertId,
      createdAt: row.createdAt,
      client: row.client,
      token: row.webhookToken,
    }));
    ok(res, items, 200, paginationMeta(total, page, pageSize));
  }),
);
