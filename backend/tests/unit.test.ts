import { describe, expect, it } from 'vitest';
import type { IncidentStatus } from '@prisma/client';
import {
  DEFAULT_SLA_POLICIES,
  computeDeadlines,
  computeWarningAt,
  evaluateSla,
  isNearBreach,
  type SlaFields,
} from '../src/modules/sla/logic';
import {
  calculateCompliance,
  calculateMtta,
  calculateMttr,
  computeSummary,
  type MetricIncident,
} from '../src/modules/sla/metrics';
import {
  ALLOWED_TRANSITIONS,
  canRoleTransition,
  canTransition,
  nextStatuses,
  transitionError,
} from '../src/modules/sla/status-machine';
import { buildTrends } from '../src/modules/analytics/compute';
import { disconnectUserSockets, setRealtimeServer } from '../src/utils/realtime';

const MIN = 60_000;
const NOW = new Date('2026-12-15T12:00:00.000Z');

function incident(overrides: Partial<SlaFields & { clientId: string }> = {}): MetricIncident {
  const createdAt = new Date(NOW.getTime() - 10 * MIN);
  return {
    createdAt,
    ackDueAt: new Date(createdAt.getTime() + 15 * MIN),
    resolveDueAt: new Date(createdAt.getTime() + 60 * MIN),
    acknowledgedAt: null,
    resolvedAt: null,
    status: 'OPEN',
    severity: 'CRITICAL',
    assigneeId: 'analyst-1',
    clientId: 'client-alpha',
    ...overrides,
  };
}

describe('SLA deadline calculation', () => {
  it('uses the documented default demonstration policies', () => {
    expect(DEFAULT_SLA_POLICIES).toEqual({
      CRITICAL: { ackMinutes: 15, resolveMinutes: 60 },
      HIGH: { ackMinutes: 30, resolveMinutes: 240 },
      MEDIUM: { ackMinutes: 60, resolveMinutes: 480 },
      LOW: { ackMinutes: 240, resolveMinutes: 1440 },
    });
  });

  it('computes acknowledgement and resolution deadlines from creation time', () => {
    const created = new Date('2026-12-15T10:00:00.000Z');
    const { ackDueAt, resolveDueAt } = computeDeadlines(created, 15, 60);
    expect(ackDueAt.toISOString()).toBe('2026-12-15T10:15:00.000Z');
    expect(resolveDueAt.toISOString()).toBe('2026-12-15T11:00:00.000Z');
  });

  it('places the warning at exactly 80% of the allowed time', () => {
    const created = new Date('2026-12-15T10:00:00.000Z');
    const due = new Date('2026-12-15T10:30:00.000Z');
    expect(computeWarningAt(created, due).toISOString()).toBe('2026-12-15T10:24:00.000Z');
  });
});

describe('SLA timer evaluation and boundaries', () => {
  it('is on track before the warning threshold', () => {
    const row = incident({ createdAt: new Date(NOW.getTime() - 5 * MIN), ackDueAt: new Date(NOW.getTime() + 10 * MIN) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.status).toBe('ON_TRACK');
    expect(state.nearBreach).toBe(false);
    expect(state.breached).toBe(false);
  });

  it('is near breach at 80% and strictly before the deadline', () => {
    const row = incident({ createdAt: new Date(NOW.getTime() - 12 * MIN), ackDueAt: new Date(NOW.getTime() + 3 * MIN) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.nearBreach).toBe(true);
    expect(state.ack.status).toBe('AT_RISK');
    expect(state.breached).toBe(false);
    expect(isNearBreach(row, NOW)).toBe(true);
  });

  it('does not warn at 79.99% of the allowed time', () => {
    const created = new Date(NOW.getTime() - 100 * MIN);
    const due = new Date(created.getTime() + 125 * MIN + 1000); // warning at NOW + 800ms
    const row = incident({ createdAt: created, ackDueAt: due });
    expect(evaluateSla(row, NOW).ack.nearBreach).toBe(false);
  });

  it('treats the exact deadline instant as breached, not near breach', () => {
    const row = incident({ ackDueAt: NOW });
    const state = evaluateSla(row, NOW);
    expect(state.ack.breached).toBe(true);
    expect(state.ack.nearBreach).toBe(false);
    expect(state.ack.status).toBe('BREACHED');
    expect(state.ack.breachAt?.toISOString()).toBe(NOW.toISOString());
  });

  it('marks one millisecond before the deadline as near breach', () => {
    const row = incident({ createdAt: new Date(NOW.getTime() - 29 * MIN), ackDueAt: new Date(NOW.getTime() + 1) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.nearBreach).toBe(true);
    expect(state.ack.breached).toBe(false);
  });

  it('stops the acknowledgement timer when acknowledged on time', () => {
    const row = incident({ createdAt: new Date(NOW.getTime() - 60 * MIN), ackDueAt: new Date(NOW.getTime() - 45 * MIN), acknowledgedAt: new Date(NOW.getTime() - 50 * MIN) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.completed).toBe(true);
    expect(state.ack.compliant).toBe(true);
    expect(state.ack.status).toBe('MET');
    expect(state.ack.nearBreach).toBe(false);
    expect(state.ack.breached).toBe(false);
  });

  it('records an acknowledgement completed after the deadline as missed', () => {
    const createdAt = new Date(NOW.getTime() - 60 * MIN);
    const due = new Date(createdAt.getTime() + 15 * MIN);
    const row = incident({ createdAt, ackDueAt: due, acknowledgedAt: new Date(due.getTime() + 1000) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.breached).toBe(true);
    expect(state.ack.status).toBe('MISSED');
    expect(state.ack.breachAt?.getTime()).toBe(due.getTime());
    expect(state.ack.overdueMs).toBe(1000);
  });

  it('keeps a persisted breach even after later acknowledgement', () => {
    const createdAt = new Date(NOW.getTime() - 60 * MIN);
    const due = new Date(createdAt.getTime() + 15 * MIN);
    const row = incident({ ackDueAt: due, ackBreachedAt: due, acknowledgedAt: new Date(createdAt.getTime() + 5 * MIN) });
    const state = evaluateSla(row, NOW);
    expect(state.ack.breached).toBe(true);
    expect(state.ack.compliant).toBe(false);
    expect(state.ack.status).toBe('MISSED');
  });

  it('completes the resolution timer at resolvedAt and never re-opens it', () => {
    const createdAt = new Date(NOW.getTime() - 180 * MIN);
    const row = incident({
      createdAt,
      ackDueAt: new Date(createdAt.getTime() + 15 * MIN),
      resolveDueAt: new Date(createdAt.getTime() + 60 * MIN),
      acknowledgedAt: new Date(createdAt.getTime() + 5 * MIN),
      resolvedAt: new Date(createdAt.getTime() + 50 * MIN),
      status: 'RESOLVED',
    });
    const state = evaluateSla(row, new Date(NOW.getTime() + 10 * 24 * 60 * MIN));
    expect(state.resolve.completed).toBe(true);
    expect(state.resolve.compliant).toBe(true);
    expect(state.resolve.breached).toBe(false);
    expect(state.status).toBe('MET');
  });

  it('records a late resolution as a resolution breach', () => {
    const createdAt = new Date(NOW.getTime() - 120 * MIN);
    const due = new Date(createdAt.getTime() + 60 * MIN);
    const row = incident({
      createdAt,
      ackDueAt: new Date(createdAt.getTime() + 15 * MIN),
      resolveDueAt: due,
      acknowledgedAt: new Date(createdAt.getTime() + 5 * MIN),
      resolvedAt: new Date(due.getTime() + 5 * MIN),
      status: 'RESOLVED',
    });
    const state = evaluateSla(row, NOW);
    expect(state.resolve.breached).toBe(true);
    expect(state.resolve.compliant).toBe(false);
    expect(state.resolve.status).toBe('MISSED');
    expect(state.ack.status).toBe('MET');
  });

  it('preserves acknowledgement and resolution breach history independently', () => {
    const createdAt = new Date(NOW.getTime() - 200 * MIN);
    const ackDue = new Date(createdAt.getTime() + 15 * MIN);
    const resolveDue = new Date(createdAt.getTime() + 60 * MIN);
    const row = incident({
      createdAt,
      ackDueAt: ackDue,
      resolveDueAt: resolveDue,
      ackBreachedAt: ackDue,
      resolveBreachedAt: resolveDue,
      acknowledgedAt: new Date(ackDue.getTime() + 10 * MIN),
      resolvedAt: new Date(resolveDue.getTime() + 30 * MIN),
      status: 'CLOSED',
    });
    const state = evaluateSla(row, NOW);
    expect(state.ack.breached).toBe(true);
    expect(state.resolve.breached).toBe(true);
    expect(state.ack.breachAt?.getTime()).toBe(ackDue.getTime());
    expect(state.resolve.breachAt?.getTime()).toBe(resolveDue.getTime());
    expect(state.status).toBe('MISSED');
  });
});

describe('Incident status transitions', () => {
  it('allows only the next stage in the lifecycle', () => {
    expect(canTransition('OPEN', 'ACKNOWLEDGED')).toBe(true);
    expect(canTransition('ACKNOWLEDGED', 'INVESTIGATING')).toBe(true);
    expect(canTransition('INVESTIGATING', 'RESOLVED')).toBe(true);
    expect(canTransition('RESOLVED', 'CLOSED')).toBe(true);
    expect(canTransition('OPEN', 'INVESTIGATING')).toBe(false);
    expect(canTransition('OPEN', 'RESOLVED')).toBe(false);
    expect(canTransition('RESOLVED', 'OPEN')).toBe(false);
    expect(canTransition('CLOSED', 'OPEN')).toBe(false);
  });

  it('has no transitions out of CLOSED and rejects skipping stages with a clear message', () => {
    expect(ALLOWED_TRANSITIONS.CLOSED).toEqual([]);
    expect(nextStatuses('OPEN')).toEqual(['ACKNOWLEDGED']);
    expect(transitionError('OPEN', 'RESOLVED')).toContain('Invalid status transition');
    expect(transitionError('OPEN', 'OPEN')).toContain('already');
    expect(transitionError('OPEN', 'ACKNOWLEDGED')).toBeNull();
  });

  it('lets analysts acknowledge, investigate and resolve, but only managers and admins close', () => {
    const statuses: IncidentStatus[] = ['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'CLOSED'];
    expect(statuses.filter((status) => canRoleTransition('ANALYST', status))).toEqual(['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED']);
    expect(statuses.every((status) => canRoleTransition('SOC_MANAGER', status))).toBe(true);
    expect(statuses.every((status) => canRoleTransition('ADMIN', status))).toBe(true);
  });
});

describe('MTTA, MTTR and SLA compliance calculations', () => {
  const base = new Date('2026-12-10T10:00:00.000Z');
  const rows: MetricIncident[] = [
    // ACK compliant (5m), resolve compliant (50m)
    incident({ clientId: 'c1', createdAt: base, ackDueAt: new Date(base.getTime() + 15 * MIN), resolveDueAt: new Date(base.getTime() + 60 * MIN), acknowledgedAt: new Date(base.getTime() + 5 * MIN), resolvedAt: new Date(base.getTime() + 50 * MIN), status: 'RESOLVED', severity: 'CRITICAL' }),
    // ACK compliant (10m), resolve compliant (40m)
    incident({ clientId: 'c1', createdAt: base, ackDueAt: new Date(base.getTime() + 30 * MIN), resolveDueAt: new Date(base.getTime() + 240 * MIN), acknowledgedAt: new Date(base.getTime() + 10 * MIN), resolvedAt: new Date(base.getTime() + 40 * MIN), status: 'RESOLVED', severity: 'HIGH' }),
    // ACK breached stored, resolve breached stored
    incident({ clientId: 'c2', createdAt: base, ackDueAt: new Date(base.getTime() + 15 * MIN), resolveDueAt: new Date(base.getTime() + 60 * MIN), ackBreachedAt: new Date(base.getTime() + 15 * MIN), resolveBreachedAt: new Date(base.getTime() + 60 * MIN), acknowledgedAt: new Date(base.getTime() + 20 * MIN), resolvedAt: new Date(base.getTime() + 70 * MIN), status: 'CLOSED', severity: 'CRITICAL' }),
    // OPEN, pending both obligations (not yet warned, not breached) — must be excluded from compliance denominators
    incident({ clientId: 'c2', createdAt: new Date(NOW.getTime() - 5 * MIN), ackDueAt: new Date(NOW.getTime() + 10 * MIN), resolveDueAt: new Date(NOW.getTime() + 55 * MIN), status: 'OPEN', severity: 'CRITICAL' }),
  ];

  it('computes MTTA and MTTR from acknowledged and resolved incidents only', () => {
    expect(calculateMtta(rows)).toBeCloseTo((5 + 10 + 20) / 3, 6);
    expect(calculateMttr(rows)).toBeCloseTo((50 + 40 + 70) / 3, 6);
    expect(calculateMtta([rows[3]!])).toBeNull();
    expect(calculateMttr([rows[3]!])).toBeNull();
  });

  it('calculates compliance excluding pending non-breached obligations', () => {
    const compliance = calculateCompliance(rows, NOW);
    // completed: ack 2 compliant + 1 breached, resolve 2 compliant + 1 breached
    expect(compliance.compliant).toBe(4);
    expect(compliance.breached).toBe(2);
    expect(compliance.totalObligations).toBe(6);
    expect(compliance.pendingExcluded).toBe(2);
    expect(compliance.compliancePct).toBeCloseTo((4 / 6) * 100, 6);
  });

  it('returns null compliance when no obligations are completed', () => {
    const pending = [incident({ ackDueAt: new Date(NOW.getTime() + 10 * MIN), resolveDueAt: new Date(NOW.getTime() + 50 * MIN) })];
    const compliance = calculateCompliance(pending, NOW);
    expect(compliance.totalObligations).toBe(0);
    expect(compliance.compliancePct).toBeNull();
  });

  it('produces consistent summary counts for active, unassigned, near-breach and breached incidents', () => {
    const summary = computeSummary(rows, NOW);
    expect(summary.total).toBe(4);
    expect(summary.active).toBe(1);
    expect(summary.open).toBe(1);
    expect(summary.resolved).toBe(3);
    expect(summary.breached).toBe(1);
    expect(summary.ackCompliance.compliant).toBe(2);
    expect(summary.ackCompliance.breached).toBe(1);
    expect(summary.resolveCompliance.compliant).toBe(2);
    expect(summary.resolveCompliance.breached).toBe(1);
    expect(summary.overallCompliance.compliancePct).toBeCloseTo((4 / 6) * 100, 6);
  });
});

describe('WebSocket permission revocation', () => {
  it('disconnects only the targeted user sockets and asks them to reconnect', () => {
    const closed: string[] = [];
    const emitted: Array<{ id: string; event: string; payload: unknown }> = [];
    const makeSocket = (id: string) => ({
      data: { user: { id } },
      emit: (event: string, payload: unknown) => emitted.push({ id, event, payload }),
      disconnect: (close: boolean) => {
        if (close) closed.push(id);
      },
    });
    const fakeServer = {
      sockets: {
        sockets: new Map([
          ['socket-a', makeSocket('user-a')],
          ['socket-b', makeSocket('user-b')],
        ]),
      },
    };
    setRealtimeServer(fakeServer as never);
    try {
      disconnectUserSockets('user-a', 'membership-removed');
      expect(closed).toEqual(['user-a']);
      expect(emitted).toEqual([
        { id: 'user-a', event: 'session:revoked', payload: { reason: 'membership-removed' } },
      ]);
    } finally {
      setRealtimeServer(null);
    }
  });
});

describe('Incident analytics trends', () => {
  it('buckets incidents by UTC day and counts resolutions in the day they occurred', () => {
    const day1 = new Date('2026-12-10T10:00:00.000Z');
    const day2 = new Date('2026-12-11T09:00:00.000Z');
    const items = [
      { createdAt: day1, resolvedAt: day2 },
      { createdAt: day1, resolvedAt: null },
      { createdAt: day2, resolvedAt: day2 },
    ];
    const buckets = buildTrends(items, { from: new Date('2026-12-10T00:00:00.000Z'), to: new Date('2026-12-11T23:59:59.000Z'), granularity: 'daily', now: day2 });
    expect(buckets.map((bucket) => bucket.key)).toEqual(['2026-12-10', '2026-12-11']);
    expect(buckets[0]).toMatchObject({ created: 2, resolved: 0 });
    expect(buckets[1]).toMatchObject({ created: 1, resolved: 2 });
  });
});
