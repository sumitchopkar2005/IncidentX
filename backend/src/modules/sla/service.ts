import type { Prisma, Severity } from '@prisma/client';
import { DEFAULT_SLA_POLICIES, evaluateSla } from './logic';

type Db = Prisma.TransactionClient | { sLAPolicy: Prisma.TransactionClient['sLAPolicy'] };

/** Client-specific active override first, then the global policy, then built-in defaults. */
export async function getActivePolicy(db: Db, clientId: string, severity: Severity) {
  const clientPolicy = await db.sLAPolicy.findUnique({
    where: { scope_severity: { scope: clientId, severity } },
  });
  if (clientPolicy && clientPolicy.active) return clientPolicy;

  const globalPolicy = await db.sLAPolicy.findUnique({
    where: { scope_severity: { scope: 'GLOBAL', severity } },
  });
  if (globalPolicy && globalPolicy.active) return globalPolicy;

  const defaults = DEFAULT_SLA_POLICIES[severity];
  return {
    id: null,
    name: 'Built-in default',
    severity,
    ackMinutes: defaults.ackMinutes,
    resolveMinutes: defaults.resolveMinutes,
    clientId: null,
    scope: 'GLOBAL',
    active: true,
  };
}

export function toSlaView(
  incident: Parameters<typeof evaluateSla>[0],
  now: Date = new Date(),
): ReturnType<typeof evaluateSla> {
  return evaluateSla(incident, now);
}
