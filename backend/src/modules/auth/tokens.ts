import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../../config/env';
import type { UserRole } from '@prisma/client';

export const AUTH_COOKIE = 'incidentx_token';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  ver: number;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: 'incidentx',
    audience: 'incidentx-web',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    issuer: 'incidentx',
    audience: 'incidentx-web',
  });
  if (typeof decoded === 'string' || !decoded.sub || !decoded.role) {
    throw new Error('Invalid access token');
  }
  return decoded as unknown as AccessTokenPayload;
}

function durationToMs(value: string): number {
  const match = /^(\d+)\s*([smhd])$/.exec(value.trim());
  if (!match) return 8 * 60 * 60 * 1000;
  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return amount * (multipliers[unit ?? 'h'] ?? 3_600_000);
}

export const sessionMaxAgeMs = durationToMs(env.JWT_EXPIRES_IN);
