export type Role = 'ADMIN' | 'SOC_MANAGER' | 'ANALYST';
export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'RESOLVED' | 'CLOSED';
export type SlaStatus = 'BREACHED' | 'AT_RISK' | 'ON_TRACK' | 'MET' | 'MISSED';
export type Environment = 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';

export interface ApiMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  unreadCount?: number;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  meta?: ApiMeta;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
  memberships?: Array<{ clientId: string; client: { id: string; name: string; code: string } }>;
}

export interface AuthMe {
  user: Pick<User, 'id' | 'name' | 'email' | 'role' | 'active'>;
  accessibleClientIds: string[] | null;
}

export interface SlaTimer {
  dueAt: string;
  warningAt: string;
  completedAt: string | null;
  completed: boolean;
  compliant: boolean | null;
  breached: boolean;
  breachAt: string | null;
  nearBreach: boolean;
  remainingMs: number;
  overdueMs: number;
  progress: number;
  status: SlaStatus;
}

export interface IncidentSla {
  ack: SlaTimer;
  resolve: SlaTimer;
  breached: boolean;
  nearBreach: boolean;
  status: SlaStatus;
}

export interface IncidentSystem {
  system: { id: string; name: string; environment: Environment; active: boolean };
}

export interface Incident {
  id: string;
  number: string;
  title: string;
  description: string;
  category: string;
  impact: string | null;
  severity: Severity;
  status: IncidentStatus;
  clientId: string;
  assigneeId: string | null;
  createdById: string | null;
  source: 'MANUAL' | 'WEBHOOK';
  externalAlertId: string | null;
  createdAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  ackDueAt: string;
  resolveDueAt: string;
  ackSlaMinutes: number;
  resolveSlaMinutes: number;
  ackWarnedAt?: string | null;
  resolveWarnedAt?: string | null;
  ackBreachedAt?: string | null;
  resolveBreachedAt?: string | null;
  rootCause: string | null;
  resolutionSummary: string | null;
  preventiveActions: string | null;
  version: number;
  unassigned: boolean;
  sla: IncidentSla;
  client: { id: string; name: string; code: string };
  assignee: { id: string; name: string; email: string; role: Role } | null;
  createdBy: { id: string; name: string; email: string; role: Role } | null;
  systems: IncidentSystem[];
}

export interface Attachment {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  uploadedByName: string;
  uploadedById?: string | null;
  createdAt: string;
}

export interface ReportSummary {
  id: string;
  version: number;
  generatedByName: string;
  createdAt: string;
}

export interface IncidentDetail extends Incident {
  attachments: Attachment[];
  reports: ReportSummary[];
}

export interface TimelineEvent {
  id: string;
  incidentId: string;
  type: string;
  actorId: string | null;
  actorName: string;
  message: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface Notification {
  id: string;
  userId: string;
  incidentId: string | null;
  type: string;
  category: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
  incident?: { id: string; number: string; title: string; severity?: Severity; status?: IncidentStatus } | null;
}

export interface Client {
  id: string;
  code: string;
  name: string;
  industry: string;
  description: string | null;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  _count: { incidents: number; systems: number; members: number };
  members?: Array<{ user: { id: string; name: string; role: Role } }>;
}

export interface SystemRecord {
  id: string;
  clientId: string;
  name: string;
  type: string;
  description: string | null;
  environment: Environment;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientDetail extends Omit<Client, '_count' | 'members'> {
  _count: { incidents: number };
  members: Array<{ id: string; userId: string; clientId: string; createdAt: string; user: User }>;
  systems: SystemRecord[];
  slaPolicies: SLAPolicy[];
  recentIncidents: Array<
    Pick<
      Incident,
      | 'id'
      | 'number'
      | 'title'
      | 'severity'
      | 'status'
      | 'createdAt'
      | 'ackDueAt'
      | 'resolveDueAt'
      | 'acknowledgedAt'
      | 'resolvedAt'
      | 'ackWarnedAt'
      | 'resolveWarnedAt'
      | 'ackBreachedAt'
      | 'resolveBreachedAt'
      | 'assigneeId'
    > & { assignee: { id: string; name: string } | null }
  >;
}

export interface SLAPolicy {
  id: string;
  name: string;
  severity: Severity;
  ackMinutes: number;
  resolveMinutes: number;
  clientId: string | null;
  scope: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  client?: { id: string; name: string; code: string } | null;
}

export interface WebhookToken {
  id: string;
  name: string;
  tokenPrefix: string;
  clientId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  client: { id: string; name: string; code: string } | null;
  createdBy?: { id: string; name: string };
  _count?: { incidents: number };
  token?: string;
}

export interface WebhookActivity {
  id: string;
  number: string;
  title: string;
  severity: Severity;
  status: IncidentStatus;
  externalAlertId: string | null;
  createdAt: string;
  client: { id: string; name: string; code: string };
  token: { id: string; name: string; tokenPrefix: string } | null;
}

export interface ReportRecord {
  id: string;
  incidentId: string;
  version: number;
  generatedById: string | null;
  generatedByName: string;
  createdAt: string;
  snapshot: ReportSnapshot;
}

export interface ReportSnapshot {
  reportVersion: number;
  generatedAt: string;
  incident: {
    id: string;
    number: string;
    title: string;
    description: string;
    category: string;
    severity: Severity;
    status: IncidentStatus;
    source: string;
    externalAlertId: string;
    impact: string;
  };
  client: { id: string; code: string; name: string; industry: string; contactPerson: string; contactEmail: string; contactPhone: string };
  personnel: {
    assignee: { id: string; name: string; email: string; role: string } | null;
    createdBy: { id: string; name: string; email: string; role: string } | null;
    creatorLabel: string;
  };
  affectedSystems: Array<{ id: string; name: string; type: string; environment: string; active: boolean }>;
  timestamps: { createdAt: string; acknowledgedAt: string | null; resolvedAt: string | null; closedAt: string | null; updatedAt: string };
  durations: { totalIncidentMinutes: number | null; timeToAcknowledgeMinutes: number | null; timeToResolveMinutes: number | null };
  sla: {
    ack: { policyMinutes: number; dueAt: string; completedAt: string | null; breachedAt: string | null; compliant: boolean | null; status: SlaStatus };
    resolve: { policyMinutes: number; dueAt: string; completedAt: string | null; breachedAt: string | null; compliant: boolean | null; status: SlaStatus };
  };
  narrative: { rootCause: string; resolutionSummary: string; preventiveActions: string };
  timeline: Array<{ id: string; type: string; actorId: string | null; actorName: string; message: string; createdAt: string }>;
  attachments: Array<{ id: string; originalName: string; mimeType: string; size: number; uploadedByName: string; createdAt: string }>;
}

export interface ReportListItem {
  id: string;
  incidentId: string;
  version: number;
  generatedByName: string;
  createdAt: string;
  href: string;
  incident: {
    id: string;
    number: string;
    title: string;
    severity: Severity;
    status: IncidentStatus;
    client: { id: string; name: string; code: string };
    assignee: { id: string; name: string } | null;
  };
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

export interface CountBucket {
  key: string;
  count: number;
}

export interface TrendBucket {
  key: string;
  label: string;
  created: number;
  resolved: number;
}

export interface ClientDistributionBucket {
  clientId: string;
  name: string;
  code: string;
  total: number;
  active: number;
  resolved: number;
  breached: number;
}

export interface WorkloadBucket {
  assigneeId: string | null;
  name: string;
  role: string | null;
  total: number;
  active: number;
  resolved: number;
  breached: number;
}

export interface BreachHistoryItem {
  incidentId: string;
  number: string;
  title: string;
  clientName: string;
  severity: Severity;
  status: IncidentStatus;
  type: 'ACK' | 'RESOLVE';
  breachedAt: string;
  dueAt: string;
}

export interface SeverityResolution {
  severity: Severity;
  count: number;
  avgMinutes: number | null;
}

export interface AnalyticsBase {
  summary: MetricSummary;
  severityDistribution: CountBucket[];
  statusDistribution: CountBucket[];
  clientDistribution: ClientDistributionBucket[];
  workload: WorkloadBucket[];
  breachHistory: BreachHistoryItem[];
  avgResolutionBySeverity: SeverityResolution[];
  trends: TrendBucket[];
  generatedAt: string;
  metricDefinitions: Record<string, string>;
}

export interface DashboardData extends AnalyticsBase {
  recentActivity: Array<TimelineEvent & { incident: { id: string; number: string; title: string; severity: Severity; status: IncidentStatus; client: { id: string; name: string; code: string } } }>;
  recentNotifications: Notification[];
  onlineTeam: Array<{ userId: string; name: string; role: Role; viewingBoard: boolean }>;
  onlineCount: number;
}

export interface PresenceSnapshot {
  onlineUsers: Array<{ userId: string; name: string; role: Role; viewingBoard: boolean }>;
  boardViewers: Array<{ userId: string; name: string; role: Role }>;
  onlineCount: number;
  boardViewerCount: number;
  updatedAt: string;
}

export interface HealthData {
  status: 'operational' | 'degraded';
  version: string;
  environment: string;
  timestamp: string;
  startedAt: string;
  uptimeSeconds: number;
  services: Record<string, string>;
  database: { connected: boolean; latencyMs: number | null };
  smtp: { connected: boolean };
  websocket: { available: boolean; activeSockets: number; connectedUsers: number; boardViewers: number };
  slaWorker: {
    running: boolean;
    intervalMs: number;
    lastRunAt: string | null;
    lastSuccessAt: string | null;
    lastDurationMs: number | null;
    lastProcessed: number;
    lastError: string | null;
    activeIncidents: number;
    openObligations: number;
  };
  emailWorker: {
    running: boolean;
    intervalMs: number;
    lastRunAt: string | null;
    lastSuccessAt: string | null;
    lastProcessed: number;
    lastError: string | null;
    outbox: { pending: number; sent: number; failed: number };
  };
}
