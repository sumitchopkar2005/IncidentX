import type { IncidentStatus, Severity } from '@prisma/client';
import { evaluateSla, isActiveStatus, type SlaFields } from './logic';

export interface MetricIncident extends SlaFields {
  clientId: string;
  category?: string;
}

export interface ComplianceResult {
  totalObligations: number;
  compliant: number;
  breached: number;
  pendingExcluded: number;
  compliancePct: number | null;
}

export interface MetricSummary {
  total: number;
  active: number;
  open: number;
  critical: number;
  resolved: number;
  unassigned: number;
  breached: number;
  upcomingBreaches: number;
  mttaMinutes: number | null;
  mttrMinutes: number | null;
  ackCompliance: ComplianceResult;
  resolveCompliance: ComplianceResult;
  overallCompliance: ComplianceResult;
  ackBreaches: number;
  resolveBreaches: number;
  resolvedCount: number;
  acknowledgedCount: number;
}

const avg = (values: number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * SLA compliance is calculated from completed obligations only:
 * - compliant: completed on or before the deadline
 * - breached: missed deadline (completed late or deadline passed while open)
 * Pending obligations that are neither complete nor breached are excluded.
 * If there are no completed obligations, compliance is null (displayed as N/A).
 */
export function calculateCompliance(incidents: MetricIncident[], now: Date = new Date()): ComplianceResult {
  let compliant = 0;
  let breached = 0;
  let pendingExcluded = 0;

  for (const incident of incidents) {
    const sla = evaluateSla(incident, now);
    for (const timer of [sla.ack, sla.resolve]) {
      if (timer.breached) breached += 1;
      else if (timer.compliant === true) compliant += 1;
      else pendingExcluded += 1;
    }
  }
  const totalObligations = compliant + breached;
  return {
    totalObligations,
    compliant,
    breached,
    pendingExcluded,
    compliancePct: totalObligations === 0 ? null : (compliant / totalObligations) * 100,
  };
}

export function calculateMtta(incidents: MetricIncident[]): number | null {
  const durations = incidents
    .filter((incident) => incident.acknowledgedAt !== null)
    .map((incident) => (incident.acknowledgedAt!.getTime() - incident.createdAt.getTime()) / 60_000);
  return avg(durations);
}

export function calculateMttr(incidents: MetricIncident[]): number | null {
  const durations = incidents
    .filter((incident) => incident.resolvedAt !== null)
    .map((incident) => (incident.resolvedAt!.getTime() - incident.createdAt.getTime()) / 60_000);
  return avg(durations);
}

export function computeSummary(incidents: MetricIncident[], now: Date = new Date()): MetricSummary {
  let active = 0;
  let open = 0;
  let critical = 0;
  let resolved = 0;
  let unassigned = 0;
  let breached = 0;
  let upcomingBreaches = 0;
  let ackBreaches = 0;
  let resolveBreaches = 0;

  for (const incident of incidents) {
    const sla = evaluateSla(incident, now);
    if (isActiveStatus(incident.status)) {
      active += 1;
      if (incident.status === 'OPEN') open += 1;
      if (incident.severity === 'CRITICAL') critical += 1;
      if (!incident.assigneeId) unassigned += 1;
      if (sla.nearBreach) upcomingBreaches += 1;
    }
    if (incident.resolvedAt) resolved += 1;
    if (sla.breached) breached += 1;
    if (sla.ack.breached) ackBreaches += 1;
    if (sla.resolve.breached) resolveBreaches += 1;
  }

  const ackCompliance = calculateComplianceForObligations(
    incidents
      .filter((incident) => incident.acknowledgedAt !== null || incident.ackBreachedAt || now >= incident.ackDueAt)
      .map((incident) => ({ incident, timer: evaluateSla(incident, now).ack })),
  );
  const resolveCompliance = calculateComplianceForObligations(
    incidents
      .filter((incident) => incident.resolvedAt !== null || incident.resolveBreachedAt || now >= incident.resolveDueAt)
      .map((incident) => ({ incident, timer: evaluateSla(incident, now).resolve })),
  );

  return {
    total: incidents.length,
    active,
    open,
    critical,
    resolved,
    unassigned,
    breached,
    upcomingBreaches,
    mttaMinutes: calculateMtta(incidents),
    mttrMinutes: calculateMttr(incidents),
    ackCompliance,
    resolveCompliance,
    overallCompliance: calculateCompliance(incidents, now),
    ackBreaches,
    resolveBreaches,
    resolvedCount: incidents.filter((incident) => incident.resolvedAt !== null).length,
    acknowledgedCount: incidents.filter((incident) => incident.acknowledgedAt !== null).length,
  };
}

function calculateComplianceForObligations(
  obligations: { incident: MetricIncident; timer: ReturnType<typeof evaluateSla>['ack'] }[],
): ComplianceResult {
  let compliant = 0;
  let breached = 0;
  for (const { timer } of obligations) {
    if (timer.breached) breached += 1;
    else compliant += 1;
  }
  const totalObligations = compliant + breached;
  return {
    totalObligations,
    compliant,
    breached,
    pendingExcluded: 0,
    compliancePct: totalObligations === 0 ? null : (compliant / totalObligations) * 100,
  };
}

export interface DistributionBucket<T extends string> {
  key: T;
  count: number;
}

export const SEVERITY_ORDER: Severity[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
export const STATUS_ORDER: IncidentStatus[] = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'];

export function severityDistribution(incidents: MetricIncident[]): DistributionBucket<Severity>[] {
  return SEVERITY_ORDER.map((key) => ({ key, count: incidents.filter((incident) => incident.severity === key).length }));
}

export function statusDistribution(incidents: MetricIncident[]): DistributionBucket<IncidentStatus>[] {
  return STATUS_ORDER.map((key) => ({ key, count: incidents.filter((incident) => incident.status === key).length }));
}
