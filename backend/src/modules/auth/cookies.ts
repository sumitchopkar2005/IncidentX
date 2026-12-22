import type { Response } from 'express';
import type { UserRole } from '@prisma/client';
import { env } from '../../config/env';
import { issueCsrfToken, CSRF_COOKIE } from '../../middleware/csrf';
import { AUTH_COOKIE, sessionMaxAgeMs, signAccessToken } from './tokens';

export function setAuthCookie(
  res: Response,
  user: { id: string; email: string; name: string; role: UserRole; tokenVersion: number },
) {
  const token = signAccessToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    ver: user.tokenVersion,
  });
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE,
    path: '/',
    maxAge: sessionMaxAgeMs,
  });
}

export function clearAuthCookies(res: Response) {
  const base = { httpOnly: true, sameSite: 'lax' as const, secure: env.COOKIE_SECURE, path: '/' };
  res.clearCookie(AUTH_COOKIE, base);
  res.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false });
}

export function rotateSession(res: Response, user: { id: string; email: string; name: string; role: UserRole; tokenVersion: number }) {
  setAuthCookie(res, user);
  issueCsrfToken(res);
}
