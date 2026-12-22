import type { IncidentEvent, Prisma } from '@prisma/client';

export interface TimelineInput {
  incidentId: string;
  type: string;
  actorId?: string | null;
  actorName: string;
  message: string;
  metadata?: Prisma.InputJsonValue;
  createdAt?: Date;
}

/** Append-only timeline. There is intentionally no update or delete function. */
export async function addTimelineEvent(tx: Prisma.TransactionClient, input: TimelineInput): Promise<IncidentEvent> {
  return tx.incidentEvent.create({
    data: {
      incidentId: input.incidentId,
      type: input.type,
      actorId: input.actorId ?? null,
      actorName: input.actorName,
      message: input.message,
      metadata: input.metadata,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    },
  });
}
