import { evaluateSla } from '../sla/logic';

/** Adds a server-time SLA evaluation to a persisted incident without changing stored fields. */
export function serializeIncident<T extends Record<string, any>>(incident: T, now: Date = new Date()) {
  const sla = evaluateSla(incident as any, now);
  return {
    ...incident,
    unassigned: !incident.assigneeId,
    sla,
  };
}

export const INCIDENT_INCLUDE = {
  client: { select: { id: true, name: true, code: true } },
  assignee: { select: { id: true, name: true, email: true, role: true } },
  createdBy: { select: { id: true, name: true, email: true, role: true } },
  systems: { include: { system: { select: { id: true, name: true, environment: true, active: true } } } },
} as const;
