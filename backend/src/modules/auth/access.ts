import type { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { prisma } from '../../config/prisma';
import { forbidden } from '../../utils/errors';
import type { AuthUser } from '../../middleware/auth';

type Db = PrismaClient | Prisma.TransactionClient;

/** Returns null for admins (all clients), otherwise the IDs of assigned clients. */
export async function getAccessibleClientIds(user: AuthUser, db: Db = prisma): Promise<string[] | null> {
  if (user.role === 'ADMIN') return null;
  const memberships = await db.clientMember.findMany({
    where: { userId: user.id },
    select: { clientId: true },
  });
  return memberships.map((membership) => membership.clientId);
}

export async function canAccessClient(user: AuthUser, clientId: string, db: Db = prisma): Promise<boolean> {
  if (user.role === 'ADMIN') return true;
  const membership = await db.clientMember.findUnique({
    where: { userId_clientId: { userId: user.id, clientId } },
    select: { id: true },
  });
  return Boolean(membership);
}

export async function assertClientAccess(user: AuthUser, clientId: string, db: Db = prisma): Promise<void> {
  if (!(await canAccessClient(user, clientId, db))) {
    throw forbidden('You do not have access to this client');
  }
}

export async function assertClientManage(user: AuthUser, clientId: string, db: Db = prisma): Promise<void> {
  if (user.role === 'ADMIN') return;
  if (user.role === 'SOC_MANAGER' && (await canAccessClient(user, clientId, db))) return;
  throw forbidden('You cannot manage this client');
}

/** A user can own an incident only if active and ADMIN or a member of the incident's client. */
export async function canOwnClient(
  user: { id: string; role: UserRole; active: boolean },
  clientId: string,
  db: Db = prisma,
): Promise<boolean> {
  if (!user.active) return false;
  if (user.role === 'ADMIN') return true;
  const membership = await db.clientMember.findUnique({
    where: { userId_clientId: { userId: user.id, clientId } },
    select: { id: true },
  });
  return Boolean(membership);
}
