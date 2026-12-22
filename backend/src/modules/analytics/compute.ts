import type { IncidentStatus, Severity } from '@prisma/client';
import { evaluateSla, isActiveStatus } from '../sla/logic';
import {
  SEVERITY_ORDER,
  STATUS_ORDER,
  computeSummary,
  type MetricIncident,
} from '../sla/metrics';

export interface AnalyticsIncident extends MetricIncident {
  id: string;
  number: string;
  title: string;
  assignee: { id: string; name: string; role: string } | null;
  client: { id: string; name: string; code: string };
}

export interface TrendBucket {
  key: string;
  label: string;
  created: number;
  resolved: number;
}

const DAY = 86_400_000;

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfUtcWeek(date: Date): Date {
  const day = startOfUtcDay(date);
  const weekday = day.getUTCDay(); // 0 Sunday ... 6 Saturday
  const offset = weekday === 0 ? -6 : 1 - weekday; // Monday start
  return new Date(day.getTime() + offset * DAY);
}

function endOfUtcDay(date: Date): Date {
  return new Date(startOfUtcDay(date).getTime() + DAY - 1);
}

export function buildTrends(
  incidents: Array<{ createdAt: Date; resolvedAt: Date | null }>,
  options: { from?: Date; to?: Date; granularity: 'daily' | 'weekly'; now?: Date },
): TrendBucket[] {
  const now = options.now ?? new Date();
  const granularity = options.granularity;
  const end = options.to ? endOfUtcDay(options.to) : now;
  let start: Date;
  if (options.from) start = granularity === 'weekly' ? startOfUtcWeek(options.from) : startOfUtcDay(options.from);
  else if (granularity === 'weekly') start = startOfUtcWeek(new Date(now.getTime() - 11 * 7 * DAY));
  else start = startOfUtcDay(new Date(now.getTime() - 13 * DAY));

  // Cap the number of generated buckets so a very old start date cannot create oversized responses.
  const maxBuckets = granularity === 'weekly' ? 104 : 180;
  const stepMs = granularity === 'weekly' ? 7 * DAY : DAY;
  let bucketStart = start;
  if (bucketStart.getTime() + (maxBuckets - 1) * stepMs < startOfUtcDay(end).getTime()) {
    bucketStart = new Date(startOfUtcDay(end).getTime() - (maxBuckets - 1) * stepMs);
    if (granularity === 'weekly') bucketStart = startOfUtcWeek(bucketStart);
  }

  const buckets: Array<{ start: number; end: number; bucket: TrendBucket }> = [];
  for (let i = 0; i < maxBuckets * 2; i += 1) {
    const cursorStart = new Date(bucketStart.getTime() + i * stepMs);
    if (cursorStart.getTime() > end.getTime()) break;
    const cursorEnd = new Date(cursorStart.getTime() + stepMs);
    const label =
      granularity === 'weekly'
        ? `Week of ${cursorStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`
        : cursorStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    buckets.push({
      start: cursorStart.getTime(),
      end: cursorEnd.getTime(),
      bucket: {
        key: cursorStart.toISOString().slice(0, 10),
        label,
        created: 0,
        resolved: 0,
      },
    });
  }

  for (const incident of incidents) {
    const created = incident.createdAt.getTime();
    const createdBucket = buckets.find((entry) => created >= entry.start && created < entry.end);
    if (createdBucket) createdBucket.bucket.created += 1;
    if (incident.resolvedAt) {
      const resolved = incident.resolvedAt.getTime();
      const resolvedBucket = buckets.find((entry) => resolved >= entry.start && resolved < entry.end);
      if (resolvedBucket) resolvedBucket.bucket.resolved += 1;
    }
  }
  return buckets.map((entry) => entry.bucket);
}

export function buildAnalytics(incidents: AnalyticsIncident[], now: Date = new Date()) {
  const summary = computeSummary(incidents, now);

  const severity = SEVERITY_ORDER.map((key) => ({
    key,
    count: incidents.filter((incident) => incident.severity === key).length,
  }));

  const status = STATUS_ORDER.map((key) => ({
    key,
    count: incidents.filter((incident) => incident.status === key).length,
  }));

  const clientMap = new Map<
    string,
    { clientId: string; name: string; code: string; total: number; active: number; resolved: number; breached: number }
  >();
  for (const incident of incidents) {
    let entry = clientMap.get(incident.client.id);
    if (!entry) {
      entry = {
        clientId: incident.client.id,
        name: incident.client.name,
        code: incident.client.code,
        total: 0,
        active: 0,
        resolved: 0,
        breached: 0,
      };
      clientMap.set(incident.client.id, entry);
    }
    entry.total += 1;
    if (isActiveStatus(incident.status)) entry.active += 1;
    if (incident.resolvedAt) entry.resolved += 1;
    if (evaluateSla(incident, now).breached) entry.breached += 1;
  }
  const clientDistribution = [...clientMap.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const workloadMap = new Map<
    string,
    { assigneeId: string | null; name: string; role: string | null; total: number; active: number; resolved: number; breached: number }
  >();
  for (const incident of incidents) {
    const key = incident.assignee?.id ?? 'unassigned';
    let entry = workloadMap.get(key);
    if (!entry) {
      entry = {
        assigneeId: incident.assignee?.id ?? null,
        name: incident.assignee?.name ?? 'Unassigned',
        role: incident.assignee?.role ?? null,
        total: 0,
        active: 0,
        resolved: 0,
        breached: 0,
      };
      workloadMap.set(key, entry);
    }
    entry.total += 1;
    if (isActiveStatus(incident.status)) entry.active += 1;
    if (incident.resolvedAt) entry.resolved += 1;
    if (evaluateSla(incident, now).breached) entry.breached += 1;
  }
  const workload = [...workloadMap.values()].sort((a, b) => {
    if (a.assigneeId === null) return 1;
    if (b.assigneeId === null) return -1;
    return b.total - a.total || a.name.localeCompare(b.name);
  });

  const breachHistory: Array<{
    incidentId: string;
    number: string;
    title: string;
    clientName: string;
    severity: Severity;
    status: IncidentStatus;
    type: 'ACK' | 'RESOLVE';
    breachedAt: Date;
    dueAt: Date;
  }> = [];
  for (const incident of incidents) {
    const sla = evaluateSla(incident, now);
    if (sla.ack.breached && sla.ack.breachAt) {
      breachHistory.push({
        incidentId: incident.id,
        number: incident.number,
        title: incident.title,
        clientName: incident.client.name,
        severity: incident.severity,
        status: incident.status,
        type: 'ACK',
        breachedAt: sla.ack.breachAt,
        dueAt: incident.ackDueAt,
      });
    }
    if (sla.resolve.breached && sla.resolve.breachAt) {
      breachHistory.push({
        incidentId: incident.id,
        number: incident.number,
        title: incident.title,
        clientName: incident.client.name,
        severity: incident.severity,
        status: incident.status,
        type: 'RESOLVE',
        breachedAt: sla.resolve.breachAt,
        dueAt: incident.resolveDueAt,
      });
    }
  }
  breachHistory.sort((a, b) => b.breachedAt.getTime() - a.breachedAt.getTime());

  const avgResolutionBySeverity = SEVERITY_ORDER.map((key) => {
    const durations = incidents
      .filter((incident) => incident.severity === key && incident.resolvedAt)
      .map((incident) => (incident.resolvedAt!.getTime() - incident.createdAt.getTime()) / 60_000);
    return {
      severity: key,
      count: durations.length,
      avgMinutes: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    };
  });

  return {
    summary,
    severityDistribution: severity,
    statusDistribution: status,
    clientDistribution,
    workload,
    breachHistory,
    avgResolutionBySeverity,
  };
}

export { startOfUtcDay };
