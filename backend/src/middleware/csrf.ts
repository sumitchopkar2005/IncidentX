import { randomBytes, timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors';

export const CSRF_COOKIE = 'incidentx_csrf';
export const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function issueCsrfToken(res: Response): string {
  const token = randomBytes(32).toString('hex');
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 8 * 60 * 60 * 1000,
  });
  return token;
}

/**
 * Double-submit CSRF protection. The browser must echo the readable CSRF cookie
 * in the X-CSRF-Token header for every state-changing cookie-authenticated call.
 * The webhook intake endpoint uses bearer authentication and is mounted before
 * this middleware, so it is intentionally exempt.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  // The webhook intake uses a bearer token instead of cookies and is exempt by design.
  // Inside the mounted middleware baseUrl is '/api' and path is '/webhooks/incidents'.
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`.replace(/\/+$/, '') || '/'; 
  if (req.method === 'POST' && fullPath === '/api/webhooks/incidents') return next();

  const cookieToken = req.cookies?.[CSRF_COOKIE];
  const headerToken = req.headers[CSRF_HEADER];
  if (typeof cookieToken !== 'string' || typeof headerToken !== 'string' || !cookieToken || !headerToken) {
    return next(new AppError(403, 'CSRF_FAILED', 'A valid CSRF token is required for this request'));
  }
  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return next(new AppError(403, 'CSRF_FAILED', 'A valid CSRF token is required for this request'));
  }
  next();
}
