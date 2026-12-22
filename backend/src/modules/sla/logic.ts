import type { IncidentStatus, Severity } from '@prisma/client';

export type SlaStatus = 'BREACHED' | 'AT_RISK' | 'ON_TRACK' | 'MET' | 'MISSED';

export interface SlaFields {
  createdAt: Date;
  ackDueAt: Date;
  resolveDueAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  status: IncidentStatus;
  severity: Severity;
  assigneeId: string | null;
  ackWarnedAt?: Date | null;
  resolveWarnedAt?: Date | null;
  ackBreachedAt?: Date | null;
  resolveBreachedAt?: Date | null;
}

export interface TimerState {
  dueAt: Date;
  warningAt: Date;
  completedAt: Date | null;
  completed: boolean;
  compliant: boolean | null;
  breached: boolean;
  breachAt: Date | null;
  nearBreach: boolean;
  remainingMs: number;
  overdueMs: number;
  progress: number;
  status: SlaStatus;
}

export interface IncidentSlaState {
  ack: TimerState;
  resolve: TimerState;
  breached: boolean;
  nearBreach: boolean;
  status: SlaStatus;
}

export const DEFAULT_SLA_POLICIES: Record<Severity, { ackMinutes: number; resolveMinutes: number }> = {
  CRITICAL: { ackMinutes: 15, resolveMinutes: 60 },
  HIGH: { ackMinutes: 30, resolveMinutes: 240 },
  MEDIUM: { ackMinutes: 60, resolveMinutes: 480 },
  LOW: { ackMinutes: 240, resolveMinutes: 1440 },
};

export const SLA_WARNING_RATIO = 0.8;

export function computeDeadlines(
  createdAt: Date,
  ackMinutes: number,
  resolveMinutes: number,
): { ackDueAt: Date; resolveDueAt: Date } {
  return {
    ackDueAt: new Date(createdAt.getTime() + ackMinutes * 60_000),
    resolveDueAt: new Date(createdAt.getTime() + resolveMinutes * 60_000),
  };
}

/** Warning time is 80% of the way from creation to the deadline. */
export function computeWarningAt(createdAt: Date, dueAt: Date): Date {
  return new Date(createdAt.getTime() + (dueAt.getTime() - createdAt.getTime()) * SLA_WARNING_RATIO);
}

function evaluateTimer(params: {
  createdAt: Date;
  dueAt: Date;
  completedAt: Date | null;
  storedWarningAt: Date | null | undefined;
  storedBreachAt: Date | null | undefined;
  now: Date;
}): TimerState {
  const { createdAt, dueAt, completedAt, storedWarningAt, storedBreachAt, now } = params;
  const warningAt = computeWarningAt(createdAt, dueAt);
  const total = Math.max(1, dueAt.getTime() - createdAt.getTime());
  const completed = completedAt !== null;
  const lateCompletion = completedAt !== null && completedAt.getTime() > dueAt.getTime();
  const deadlineReachedWhileOpen = !completed && now.getTime() >= dueAt.getTime();
  const breached = Boolean(storedBreachAt) || lateCompletion || deadlineReachedWhileOpen;
  const breachAt = storedBreachAt ?? (lateCompletion || deadlineReachedWhileOpen ? dueAt : null);
  const nearBreach =
    !completed && !breached && now.getTime() >= warningAt.getTime() && now.getTime() < dueAt.getTime();
  const remainingMs = Math.max(0, dueAt.getTime() - now.getTime());
  const overdueMs = completedAt
    ? Math.max(0, completedAt.getTime() - dueAt.getTime())
    : breached
      ? Math.max(0, now.getTime() - dueAt.getTime())
      : 0;
  const progress = Math.min(1, Math.max(0, (now.getTime() - createdAt.getTime()) / total));

  let status: SlaStatus;
  if (breached) {
    status = completed ? 'MISSED' : 'BREACHED';
  } else if (completedAt !== null) {
    status = 'MET';
  } else if (nearBreach || storedWarningAt) {
    status = 'AT_RISK';
  } else {
    status = 'ON_TRACK';
  }

  return {
    dueAt,
    warningAt,
    completedAt,
    completed,
    compliant: breached ? false : completedAt !== null ? true : null,
    breached,
    breachAt,
    nearBreach,
    remainingMs,
    overdueMs,
    progress,
    status,
  };
}

export function evaluateSla(incident: SlaFields, now: Date = new Date()): IncidentSlaState {
  // Acknowledgement timer completes at acknowledgedAt. A breach recorded at the
  // deadline remains non-compliant even if the incident is acknowledged later.
  const ack = evaluateTimer({
    createdAt: incident.createdAt,
    dueAt: incident.ackDueAt,
    completedAt: incident.acknowledgedAt,
    storedWarningAt: incident.ackWarnedAt,
    storedBreachAt: incident.ackBreachedAt,
    now,
  });

  // Resolution timer completes at resolvedAt and never re-opens.
  const resolve = evaluateTimer({
    createdAt: incident.createdAt,
    dueAt: incident.resolveDueAt,
    completedAt: incident.resolvedAt,
    storedWarningAt: incident.resolveWarnedAt,
    storedBreachAt: incident.resolveBreachedAt,
    now,
  });

  const status: SlaStatus =
    ack.breached || resolve.breached
      ? resolve.completed && ack.completed
        ? 'MISSED'
        : 'BREACHED'
      : resolve.completed && ack.completed
        ? 'MET'
        : ack.nearBreach || resolve.nearBreach
          ? 'AT_RISK'
          : 'ON_TRACK';

  return {
    ack,
    resolve,
    breached: ack.breached || resolve.breached,
    nearBreach: ack.nearBreach || resolve.nearBreach,
    status,
  };
}

export function isActiveStatus(status: IncidentStatus): boolean {
  return status !== 'RESOLVED' && status !== 'CLOSED';
}

export function isNearBreach(incident: SlaFields, now: Date = new Date()): boolean {
  return evaluateSla(incident, now).nearBreach;
}

export function isAckBreached(incident: SlaFields, now: Date = new Date()): boolean {
  return evaluateSla(incident, now).ack.breached;
}

export function isResolutionBreached(incident: SlaFields, now: Date = new Date()): boolean {
  return evaluateSla(incident, now).resolve.breached;
}
