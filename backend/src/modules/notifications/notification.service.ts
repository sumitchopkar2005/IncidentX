import type { Notification, Prisma } from '@prisma/client';
import { emitToUser } from '../../utils/realtime';
import { renderNotificationEmail } from './templates';
import { logger } from '../../config/logger';

export interface CreateNotificationInput {
  userId: string;
  incidentId?: string | null;
  type: string;
  category: string;
  title: string;
  message: string;
  dedupeKey?: string | null;
  incidentNumber?: string | null;
  severity?: string | null;
  clientName?: string | null;
  sendEmail?: boolean;
}

/**
 * Persist a notification and (by default) a pending email delivery job inside
 * the caller's transaction. Deduplication uses a unique key; duplicates are
 * silently ignored and no second email job is queued.
 */
export async function createNotification(
  tx: Prisma.TransactionClient,
  input: CreateNotificationInput,
): Promise<{ notification: Notification; created: boolean } | null> {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, name: true, active: true },
  });
  if (!user || !user.active) return null;

  const dedupeKey = input.dedupeKey ? `${input.dedupeKey}:${user.id}` : null;
  if (dedupeKey) {
    const existing = await tx.notification.findUnique({ where: { dedupeKey } });
    if (existing) return { notification: existing, created: false };
  }

  const notification = await tx.notification.create({
    data: {
      userId: user.id,
      incidentId: input.incidentId ?? null,
      type: input.type,
      category: input.category,
      title: input.title,
      message: input.message,
      dedupeKey,
    },
  });

  if (input.sendEmail !== false) {
    const email = renderNotificationEmail({
      recipientName: user.name,
      title: input.title,
      message: input.message,
      incidentId: input.incidentId,
      incidentNumber: input.incidentNumber,
      severity: input.severity,
      clientName: input.clientName,
    });
    await tx.emailDeliveryJob.create({
      data: {
        notificationId: notification.id,
        toEmail: user.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
      },
    });
  }

  return { notification, created: true };
}

export async function notifyUsers(
  tx: Prisma.TransactionClient,
  userIds: string[],
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<Notification[]> {
  const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
  const created: Notification[] = [];
  for (const userId of uniqueUserIds) {
    const result = await createNotification(tx, { ...input, userId });
    if (result?.created) created.push(result.notification);
  }
  return created;
}

/** Emit only after the database transaction has committed. */
export function emitNotifications(notifications: Notification[]) {
  for (const notification of notifications) {
    emitToUser(notification.userId, 'notification:created', notification);
  }
}

/**
 * Resolve the relevant recipient set for an incident: the current assignee,
 * active admins, and active SOC managers assigned to the incident's client.
 */
export async function getIncidentRecipientIds(
  tx: Prisma.TransactionClient,
  incident: { clientId: string; assigneeId: string | null; createdById?: string | null },
): Promise<string[]> {
  const users = await tx.user.findMany({
    where: {
      active: true,
      OR: [
        { id: incident.assigneeId ?? '__none__' },
        { role: 'ADMIN' },
        {
          role: 'SOC_MANAGER',
          memberships: { some: { clientId: incident.clientId } },
        },
      ],
    },
    select: { id: true },
  });
  const ids = new Set(users.map((user) => user.id));
  if (incident.createdById) {
    const creator = await tx.user.findUnique({ where: { id: incident.createdById }, select: { active: true } });
    if (creator?.active) ids.add(incident.createdById);
  }
  return [...ids];
}

export async function getClientStaffIds(tx: Prisma.TransactionClient, clientId: string): Promise<string[]> {
  const users = await tx.user.findMany({
    where: {
      active: true,
      OR: [{ role: 'ADMIN' }, { memberships: { some: { clientId } } }],
    },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

export async function safeNotify(
  tx: Prisma.TransactionClient,
  userIds: string[],
  input: Omit<CreateNotificationInput, 'userId'>,
): Promise<Notification[]> {
  try {
    return await notifyUsers(tx, userIds, input);
  } catch (error) {
    logger.error({ err: error, type: input.type }, 'Failed to create notifications');
    return [];
  }
}
