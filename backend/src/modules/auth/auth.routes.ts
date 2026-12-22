import { Router } from 'express';
import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { asyncHandler, ok } from '../../utils/http';
import { AppError, unauthorized } from '../../utils/errors';
import { requireAuth } from '../../middleware/auth';
import { issueCsrfToken, CSRF_COOKIE } from '../../middleware/csrf';
import { clearAuthCookies, rotateSession, setAuthCookie } from './cookies';
import { getAccessibleClientIds } from './access';
import { disconnectUserSockets } from '../../utils/realtime';

export const router = Router();

const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${req.ip ?? 'unknown'}:${String((req.body as { email?: string })?.email ?? '').toLowerCase()}`,
  handler: (_req, res) => {
    res.status(429).json({
      success: false,
      error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many failed login attempts. Try again in 15 minutes.' },
    });
  },
});

const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters');

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
});

function publicUser(user: { id: string; email: string; name: string; role: string; active: boolean }) {
  return { id: user.id, email: user.email, name: user.name, role: user.role, active: user.active };
}

router.get('/csrf', (req, res) => {
  const existing = req.cookies?.[CSRF_COOKIE];
  const token = typeof existing === 'string' && existing.length >= 32 ? existing : issueCsrfToken(res);
  ok(res, { csrfToken: token });
});

router.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email } });
    const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!user || !valid) throw unauthorized('Invalid email or password');
    if (!user.active) throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account is inactive. Contact an administrator.');

    setAuthCookie(res, user);
    issueCsrfToken(res);
    ok(res, { user: publicUser(user) });
  }),
);

router.post('/logout', (_req, res) => {
  clearAuthCookies(res);
  ok(res, { loggedOut: true });
});

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const clientIds = await getAccessibleClientIds(user);
    ok(res, { user: publicUser(user), accessibleClientIds: clientIds });
  }),
);

router.patch(
  '/password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = passwordChangeSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw unauthorized();
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect');
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new AppError(422, 'SAME_PASSWORD', 'New password must be different from the current password');
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    rotateSession(res, updated);
    // tokenVersion changed: close every socket issued under the old session.
    disconnectUserSockets(user.id, 'password-changed');
    ok(res, { passwordChanged: true });
  }),
);

router.patch(
  '/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = profileSchema.parse(req.body);
    try {
      const updated = await prisma.user.update({ where: { id: req.user!.id }, data });
      setAuthCookie(res, updated);
      ok(res, { user: publicUser(updated) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError(409, 'EMAIL_IN_USE', 'That email address is already in use');
      }
      throw error;
    }
  }),
);
