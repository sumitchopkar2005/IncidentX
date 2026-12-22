import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError, forbidden, unauthorized } from '../utils/errors';
import { verifyAccessToken } from '../modules/auth/tokens';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.incidentx_token as string | undefined;
    if (!token) throw unauthorized();
    const payload = verifyAccessToken(token);

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, role: true, active: true, tokenVersion: true },
    });
    if (!user || !user.active || user.tokenVersion !== payload.ver) {
      throw unauthorized('Your session is invalid or has expired');
    }
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role, active: user.active };
    next();
  } catch (error) {
    next(error instanceof AppError ? error : unauthorized('Your session is invalid or has expired'));
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(forbidden('Your role does not permit this action'));
    }
    next();
  };
}
