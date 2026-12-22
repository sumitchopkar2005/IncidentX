import type { IncidentStatus, UserRole } from '@prisma/client';

export const INCIDENT_STATUSES: IncidentStatus[] = [
  'OPEN',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'RESOLVED',
  'CLOSED',
];

/** Strict forward-only lifecycle. No skipping stages and no reopening. */
export const ALLOWED_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  OPEN: ['ACKNOWLEDGED'],
  ACKNOWLEDGED: ['INVESTIGATING'],
  INVESTIGATING: ['RESOLVED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
};

export function canTransition(from: IncidentStatus, to: IncidentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function nextStatuses(from: IncidentStatus): IncidentStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

export function transitionError(from: IncidentStatus, to: IncidentStatus): string | null {
  if (from === to) return `Incident is already ${to}`;
  if (canTransition(from, to)) return null;
  return `Invalid status transition from ${from} to ${to}. Allowed next status: ${
    ALLOWED_TRANSITIONS[from].join(', ') || 'none (incident is closed)'
  }`;
}

/** Who may move an incident into a given status. Analysts cannot close incidents. */
export function canRoleTransition(role: UserRole, to: IncidentStatus): boolean {
  if (role === 'ADMIN' || role === 'SOC_MANAGER') return true;
  return to === 'ACKNOWLEDGED' || to === 'INVESTIGATING' || to === 'RESOLVED';
}

export function requiresOwner(to: IncidentStatus): boolean {
  return to !== 'OPEN';
}

export const RESOLUTION_MIN_LENGTH = 10;
