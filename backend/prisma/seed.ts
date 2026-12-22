import 'dotenv/config';
import { createHash } from 'crypto';
import bcrypt from 'bcrypt';
import { PrismaClient, type Environment, type IncidentSource, type IncidentStatus, type Severity, type UserRole } from '@prisma/client';
import { DEFAULT_SLA_POLICIES, computeDeadlines } from '../src/modules/sla/logic';
import { buildReportSnapshot } from '../src/modules/reports/generator';

const prisma = new PrismaClient();
export const DEMO_WEBHOOK_TOKEN = 'ixw_demo_alpha_soc_alert_token_2026';
const MIN = 60_000;

const users: Array<{ email: string; name: string; role: UserRole; password: string }> = [
  { email: 'admin@incidentx.local', name: 'Elena Vasquez', role: 'ADMIN', password: 'Admin@12345!' },
  { email: 'manager1@incidentx.local', name: 'Marcus Chen', role: 'SOC_MANAGER', password: 'Manager@12345!' },
  { email: 'manager2@incidentx.local', name: 'Priya Nair', role: 'SOC_MANAGER', password: 'Manager@12345!' },
  { email: 'analyst1@incidentx.local', name: 'Daniel Okafor', role: 'ANALYST', password: 'Analyst@12345!' },
  { email: 'analyst2@incidentx.local', name: 'Sofia Almeida', role: 'ANALYST', password: 'Analyst@12345!' },
  { email: 'analyst3@incidentx.local', name: 'Liam O’Connor', role: 'ANALYST', password: 'Analyst@12345!' },
  { email: 'analyst4@incidentx.local', name: 'Hana Sato', role: 'ANALYST', password: 'Analyst@12345!' },
  { email: 'analyst5@incidentx.local', name: 'Noah Williams', role: 'ANALYST', password: 'Analyst@12345!' },
];

const clients = [
  {
    code: 'ALPHA',
    name: 'Alpha Financial Group',
    industry: 'Financial Services',
    description: 'Retail and commercial banking services with 24/7 online banking operations.',
    contactPerson: 'Rachel Morgan',
    contactEmail: 'rachel.morgan@alpha-financial.example',
    contactPhone: '+1-555-0101',
  },
  {
    code: 'BETA',
    name: 'Beta Health Systems',
    industry: 'Healthcare',
    description: 'Regional hospital network operating patient portals and clinical integration systems.',
    contactPerson: 'Dr. Samuel Reed',
    contactEmail: 'samuel.reed@betahealth.example',
    contactPhone: '+1-555-0102',
  },
  {
    code: 'GAMMA',
    name: 'Gamma Retail Holdings',
    industry: 'Retail',
    description: 'Omnichannel retailer with high-volume e-commerce checkout and payment systems.',
    contactPerson: 'Nadia Petrova',
    contactEmail: 'nadia.petrova@gammaretail.example',
    contactPhone: '+1-555-0103',
  },
  {
    code: 'DELTA',
    name: 'Delta Logistics',
    industry: 'Transportation & Logistics',
    description: 'Freight and fleet operator with real-time tracking and warehouse scanning systems.',
    contactPerson: 'Owen Brooks',
    contactEmail: 'owen.brooks@deltalogistics.example',
    contactPhone: '+1-555-0104',
  },
  {
    code: 'EPSILON',
    name: 'Epsilon Energy',
    industry: 'Energy & Utilities',
    description: 'Regional utility managing grid telemetry, SCADA gateways, and customer billing.',
    contactPerson: 'Aisha Rahman',
    contactEmail: 'aisha.rahman@epsilonenergy.example',
    contactPhone: '+1-555-0105',
  },
];

const systems: Array<{ clientCode: string; name: string; type: string; environment: Environment; description: string; active?: boolean }> = [
  { clientCode: 'ALPHA', name: 'Authentication Server', type: 'Identity Service', environment: 'PRODUCTION', description: 'Primary customer and employee SSO authentication cluster.' },
  { clientCode: 'ALPHA', name: 'Online Banking API', type: 'API Gateway', environment: 'PRODUCTION', description: 'Public API serving mobile and web banking clients.' },
  { clientCode: 'ALPHA', name: 'Customer Data Warehouse', type: 'Data Platform', environment: 'PRODUCTION', description: 'Analytics warehouse loaded by nightly ETL jobs.' },
  { clientCode: 'BETA', name: 'Patient Portal', type: 'Web Application', environment: 'PRODUCTION', description: 'Patient-facing appointment and records portal.' },
  { clientCode: 'BETA', name: 'EHR Integration Engine', type: 'Integration Service', environment: 'PRODUCTION', description: 'HL7 and FHIR interface engine connecting clinical systems.' },
  { clientCode: 'BETA', name: 'Lab Results Service', type: 'Application Service', environment: 'PRODUCTION', description: 'Processes and distributes laboratory results.' },
  { clientCode: 'GAMMA', name: 'Checkout Platform', type: 'Web Application', environment: 'PRODUCTION', description: 'Customer checkout and order creation flow.' },
  { clientCode: 'GAMMA', name: 'Payment Gateway', type: 'Payment Service', environment: 'PRODUCTION', description: 'Card authorization and payment capture integration.' },
  { clientCode: 'GAMMA', name: 'Legacy Billing Portal', type: 'Web Application', environment: 'PRODUCTION', description: 'Retired billing portal retained for historical reference only.', active: false },
  { clientCode: 'DELTA', name: 'Fleet Tracking Service', type: 'IoT Platform', environment: 'PRODUCTION', description: 'Ingests GPS telemetry from commercial fleet vehicles.' },
  { clientCode: 'DELTA', name: 'Route Planning API', type: 'API Service', environment: 'PRODUCTION', description: 'Optimizes delivery routes for dispatch teams.' },
  { clientCode: 'DELTA', name: 'Warehouse Scanner Gateway', type: 'Edge Gateway', environment: 'STAGING', description: 'Connects handheld inventory scanners to warehouse systems.' },
  { clientCode: 'EPSILON', name: 'SCADA Gateway', type: 'Industrial Control', environment: 'PRODUCTION', description: 'Secure gateway between substation controls and the SOC.' },
  { clientCode: 'EPSILON', name: 'Customer Billing Portal', type: 'Web Application', environment: 'PRODUCTION', description: 'Customer account and invoice management portal.' },
  { clientCode: 'EPSILON', name: 'Grid Telemetry Collector', type: 'Data Collector', environment: 'PRODUCTION', description: 'Collects and normalizes grid sensor telemetry.' },
];

const memberships: Record<string, string[]> = {
  'manager1@incidentx.local': ['ALPHA', 'BETA', 'GAMMA'],
  'manager2@incidentx.local': ['GAMMA', 'DELTA', 'EPSILON'],
  'analyst1@incidentx.local': ['ALPHA', 'BETA', 'GAMMA'],
  'analyst2@incidentx.local': ['ALPHA', 'BETA'],
  'analyst3@incidentx.local': ['GAMMA', 'DELTA', 'EPSILON'],
  'analyst4@incidentx.local': ['DELTA', 'EPSILON'],
  'analyst5@incidentx.local': ['BETA', 'GAMMA', 'DELTA'],
};

interface SeedIncident {
  client: string;
  title: string;
  description: string;
  severity: Severity;
  status: IncidentStatus;
  assignee?: string | null;
  systems: string[];
  createdMinutesAgo: number;
  ackAfterMin?: number | null;
  resolveAfterMin?: number | null;
  closeAfterMin?: number | null;
  category: string;
  impact?: string;
  rootCause?: string;
  resolutionSummary?: string;
  preventiveActions?: string;
  source?: IncidentSource;
  externalAlertId?: string;
}

const INCIDENTS: SeedIncident[] = [
  { client: 'ALPHA', title: 'Suspicious login activity detected', description: 'Multiple failed login attempts followed by a successful login from an unfamiliar autonomous system number.', severity: 'CRITICAL', status: 'OPEN', systems: ['Authentication Server'], createdMinutesAgo: 13, category: 'Security', impact: 'Potential unauthorized access to customer authentication tier.', source: 'MANUAL' },
  { client: 'ALPHA', title: 'Payment API returning elevated 5xx error rate', description: 'Online Banking API error rate exceeded 8% for transfer endpoints over a five-minute window.', severity: 'CRITICAL', status: 'OPEN', assignee: 'analyst1@incidentx.local', systems: ['Online Banking API'], createdMinutesAgo: 22, category: 'Availability', impact: 'Customers cannot complete domestic transfers.' },
  { client: 'BETA', title: 'Repeated failed MFA prompts on patient portal', description: 'A group of patient accounts is receiving repeated MFA prompts after password spray attempts.', severity: 'HIGH', status: 'ACKNOWLEDGED', assignee: 'analyst1@incidentx.local', systems: ['Patient Portal'], createdMinutesAgo: 40, ackAfterMin: 8, category: 'Security', impact: 'Account lockout risk for affected patients.' },
  { client: 'ALPHA', title: 'Nightly ETL job delayed by two hours', description: 'The customer risk extract has not completed within its expected processing window.', severity: 'MEDIUM', status: 'INVESTIGATING', assignee: 'analyst2@incidentx.local', systems: ['Customer Data Warehouse'], createdMinutesAgo: 130, ackAfterMin: 20, category: 'Data Pipeline', impact: 'Downstream risk reports are stale as of 02:00 UTC.' },
  { client: 'GAMMA', title: 'Checkout latency spike during flash sale', description: 'p95 checkout latency rose from 420 ms to 3.8 seconds during the regional flash sale.', severity: 'HIGH', status: 'INVESTIGATING', assignee: 'analyst3@incidentx.local', systems: ['Checkout Platform', 'Payment Gateway'], createdMinutesAgo: 235, ackAfterMin: 10, category: 'Availability', impact: 'Cart abandonment is above baseline during the promotion.' },
  { client: 'DELTA', title: 'Telemetry ingestion backlog exceeds threshold', description: 'Fleet Tracking Service is processing vehicle position messages more than 20 minutes behind real time.', severity: 'CRITICAL', status: 'INVESTIGATING', assignee: 'analyst4@incidentx.local', systems: ['Fleet Tracking Service'], createdMinutesAgo: 50, ackAfterMin: 6, category: 'Availability', impact: 'Dispatch cannot see live vehicle locations for northern routes.' },
  { client: 'EPSILON', title: 'Intermittent invoice PDF rendering failure', description: 'A subset of customers receive an error when opening monthly invoice PDFs in the billing portal.', severity: 'LOW', status: 'OPEN', systems: ['Customer Billing Portal'], createdMinutesAgo: 200, category: 'Application', impact: 'Limited to customers with archived invoice templates.' },
  { client: 'BETA', title: 'Lab result exports missing physician identifiers', description: 'HL7 exports to three partner clinics are missing the ordering physician identifier field.', severity: 'MEDIUM', status: 'ACKNOWLEDGED', assignee: 'analyst5@incidentx.local', systems: ['Lab Results Service'], createdMinutesAgo: 50, ackAfterMin: 15, category: 'Data Integrity', impact: 'Partner clinics must reconcile results manually.' },
  { client: 'ALPHA', title: 'Credential stuffing pattern against retail banking login', description: 'Authentication Server recorded distributed low-rate login attempts against 1,200 customer accounts.', severity: 'HIGH', status: 'OPEN', assignee: 'analyst2@incidentx.local', systems: ['Online Banking API'], createdMinutesAgo: 185, category: 'Security', impact: 'Elevated account takeover risk for retail banking customers.' },
  { client: 'GAMMA', title: 'Payment gateway declines above baseline', description: 'Card authorization declines for a single issuer rose to 34% over the last 20 minutes.', severity: 'CRITICAL', status: 'ACKNOWLEDGED', assignee: 'analyst3@incidentx.local', systems: ['Payment Gateway'], createdMinutesAgo: 35, ackAfterMin: 9, category: 'Availability', impact: 'Checkout conversion is reduced for affected card issuer.' },
  { client: 'GAMMA', title: 'Search suggestions returning stale catalog data', description: 'Product search autocomplete is returning discontinued SKUs from a previous catalog snapshot.', severity: 'LOW', status: 'INVESTIGATING', assignee: 'analyst5@incidentx.local', systems: ['Checkout Platform'], createdMinutesAgo: 600, ackAfterMin: 30, category: 'Application', impact: 'Minor customer confusion; checkout remains functional.' },
  { client: 'GAMMA', title: 'Promo code validation service timeouts', description: 'Promo code validation calls are timing out after three seconds for approximately 6% of attempts.', severity: 'MEDIUM', status: 'OPEN', systems: ['Checkout Platform'], createdMinutesAgo: 25, category: 'Availability', impact: 'Some customers cannot apply promotional discounts.' },
  { client: 'DELTA', title: 'Route planning API authentication failures', description: 'Dispatch clients receive intermittent 401 responses from Route Planning API despite valid tokens.', severity: 'HIGH', status: 'INVESTIGATING', assignee: 'analyst4@incidentx.local', systems: ['Route Planning API', 'Warehouse Scanner Gateway'], createdMinutesAgo: 70, ackAfterMin: 12, category: 'Access', impact: 'Warehouse supervisors cannot regenerate routes from handheld devices.' },
  { client: 'ALPHA', title: 'Credential stuffing mitigated on authentication server', description: 'A distributed credential stuffing campaign targeted customer login endpoints over four hours.', severity: 'CRITICAL', status: 'RESOLVED', assignee: 'analyst1@incidentx.local', systems: ['Authentication Server'], createdMinutesAgo: 3 * 1440 + 600, ackAfterMin: 8, resolveAfterMin: 55, category: 'Security', impact: 'Approximately 0.4% of customer accounts were targeted; 38 were locked as a precaution.', rootCause: 'Attack traffic originated from a rotating residential proxy network using leaked credential pairs.', resolutionSummary: 'Applied targeted rate limiting and temporary geo-blocking to the proxy ranges, forced password resets for 38 locked accounts, and confirmed no unauthorized transactions.', preventiveActions: 'Enable device fingerprint risk scoring for login and add credential-stuffing detection to the authentication runbook.' },
  { client: 'BETA', title: 'HL7 message queue stalled after certificate expiry', description: 'The EHR Integration Engine stopped delivering outbound HL7 messages to partner clinics.', severity: 'HIGH', status: 'RESOLVED', assignee: 'analyst5@incidentx.local', systems: ['EHR Integration Engine'], createdMinutesAgo: 4 * 1440 + 500, ackAfterMin: 42, resolveAfterMin: 190, category: 'Integration', impact: 'Admissions and discharge messages to two partner clinics were delayed.', rootCause: 'The client certificate used by the outbound HL7 interface expired and was not included in the renewal automation.', resolutionSummary: 'Installed the renewed certificate, replayed 412 queued HL7 messages in order, and verified acknowledgements from both partner clinics.', preventiveActions: 'Add all integration certificates to the expiry monitoring dashboard with 30-day alerts.' },
  { client: 'GAMMA', title: 'Checkout error spike after inventory sync', description: 'Checkout returned intermittent 500 errors while the inventory synchronization job was running.', severity: 'MEDIUM', status: 'RESOLVED', assignee: 'analyst3@incidentx.local', systems: ['Checkout Platform'], createdMinutesAgo: 5 * 1440 + 300, ackAfterMin: 25, resolveAfterMin: 600, category: 'Availability', impact: 'An estimated 700 checkout attempts failed during the evening peak.', rootCause: 'A bulk inventory update locked a shared stock table for longer than the checkout query timeout.', resolutionSummary: 'Paused the bulk update, moved it to batched commits, and confirmed checkout error rates returned below 0.2%.', preventiveActions: undefined },
  { client: 'DELTA', title: 'Fleet telemetry outage caused by expired TLS certificate', description: 'GPS gateway connections failed after a certificate on the ingestion load balancer expired.', severity: 'CRITICAL', status: 'RESOLVED', assignee: 'analyst4@incidentx.local', systems: ['Fleet Tracking Service'], createdMinutesAgo: 6 * 1440 + 400, ackAfterMin: 20, resolveAfterMin: 75, category: 'Availability', impact: 'Live vehicle tracking was unavailable for 1,180 vehicles for 72 minutes.', rootCause: 'An expired TLS certificate on the ingestion load balancer prevented devices from establishing secure connections.', resolutionSummary: 'Deployed a renewed certificate, restarted the ingestion listeners, and verified telemetry from a sample of 50 vehicles.', preventiveActions: 'Automate certificate renewal and add synthetic TLS probes to the on-call alert suite.' },
  { client: 'EPSILON', title: 'Telemetry collector disk usage cleanup', description: 'Grid Telemetry Collector reached 91% disk utilization and triggered a capacity warning.', severity: 'LOW', status: 'RESOLVED', assignee: 'analyst4@incidentx.local', systems: ['Grid Telemetry Collector'], createdMinutesAgo: 7 * 1440 + 300, ackAfterMin: 45, resolveAfterMin: 1000, category: 'Capacity', impact: undefined, rootCause: undefined, resolutionSummary: 'Archived and compressed 60 days of raw telemetry, removed expired temporary files, and returned disk utilization to 54%.', preventiveActions: undefined },
  { client: 'ALPHA', title: 'Intermittent session timeout for online banking', description: 'Customers reported being signed out unexpectedly during bill payment sessions.', severity: 'HIGH', status: 'RESOLVED', assignee: 'analyst2@incidentx.local', systems: ['Online Banking API'], createdMinutesAgo: 8 * 1440 + 200, ackAfterMin: 12, resolveAfterMin: 150, category: 'Application', impact: 'Roughly 2% of active web sessions were terminated early.', rootCause: 'A canary deployment shortened the session cache TTL from 30 minutes to 5 minutes.', resolutionSummary: 'Rolled back the canary deployment and confirmed session durations returned to the expected 30-minute idle timeout.', preventiveActions: 'Add a configuration diff check for session settings to the canary release pipeline.' },
  { client: 'BETA', title: 'Patient portal login delays after cache misconfiguration', description: 'Average login time on the patient portal increased from 1.2 to 9.4 seconds.', severity: 'MEDIUM', status: 'RESOLVED', assignee: 'analyst5@incidentx.local', systems: ['Patient Portal'], createdMinutesAgo: 9 * 1440 + 250, ackAfterMin: 70, resolveAfterMin: 400, category: 'Performance', impact: 'Patients experienced slow logins during the morning appointment rush.', rootCause: 'A cache node was removed from the pool without updating the session affinity configuration.', resolutionSummary: 'Restored the cache node and recalculated session affinity, reducing login latency to 1.4 seconds.', preventiveActions: undefined },
  { client: 'GAMMA', title: 'Checkout service degradation during inventory sync', description: 'Checkout latency exceeded the 2-second alert threshold during a planned inventory synchronization.', severity: 'HIGH', status: 'RESOLVED', assignee: 'analyst3@incidentx.local', systems: ['Checkout Platform'], createdMinutesAgo: 10 * 1440 + 300, ackAfterMin: 18, resolveAfterMin: 300, category: 'Availability', impact: 'Checkout conversion dropped by 9% for 45 minutes.', rootCause: 'The inventory job saturated database write capacity and starved read queries from the checkout service.', resolutionSummary: 'Throttled the inventory job, increased read replica capacity, and confirmed checkout latency under 600 ms.', preventiveActions: 'Schedule inventory synchronization outside peak shopping hours.' },
  { client: 'EPSILON', title: 'SCADA gateway connectivity loss at substation', description: 'The primary SCADA gateway lost connectivity to a regional substation controller.', severity: 'CRITICAL', status: 'RESOLVED', assignee: 'analyst4@incidentx.local', systems: ['SCADA Gateway'], createdMinutesAgo: 11 * 1440 + 200, ackAfterMin: 10, resolveAfterMin: 52, category: 'Availability', impact: 'Operators relied on secondary telemetry for one substation for 48 minutes.', rootCause: 'A failed optical transceiver on the primary gateway link caused the redundant path to take over incorrectly.', resolutionSummary: 'Forced failover to the secondary link, replaced the optical transceiver, and confirmed stable primary telemetry for 30 minutes.', preventiveActions: 'Add transceiver signal diagnostics to substation health monitoring.' },
  { client: 'DELTA', title: 'Handheld scanner sync failures in warehouse B', description: 'Warehouse scanners in building B failed to upload inventory movements for two hours.', severity: 'LOW', status: 'RESOLVED', assignee: 'analyst4@incidentx.local', systems: ['Warehouse Scanner Gateway'], createdMinutesAgo: 12 * 1440 + 300, ackAfterMin: 60, resolveAfterMin: 700, category: 'Integration', impact: 'Inventory counts for one warehouse zone were delayed.', rootCause: 'A staging gateway configuration change introduced an invalid network route.', resolutionSummary: 'Restored the previous gateway route configuration and confirmed scanners synchronized queued events.', preventiveActions: undefined },
  { client: 'ALPHA', title: 'Authentication server certificate rotation failure', description: 'A planned certificate rotation left one authentication node unable to accept TLS connections.', severity: 'CRITICAL', status: 'CLOSED', assignee: 'analyst1@incidentx.local', systems: ['Authentication Server'], createdMinutesAgo: 13 * 1440 + 400, ackAfterMin: 6, resolveAfterMin: 45, closeAfterMin: 165, category: 'Availability', impact: 'A subset of API clients received TLS handshake errors for 18 minutes.', rootCause: 'The new certificate chain omitted an intermediate certificate required by legacy API clients.', resolutionSummary: 'Uploaded the complete certificate chain to the affected node and verified connections from all API client versions.', preventiveActions: 'Automate certificate chain validation before distributing certificates.' },
  { client: 'ALPHA', title: 'Unexpected data export detected from warehouse', description: 'A monitoring alert detected a 4.2 GB export from the Customer Data Warehouse to an unapproved cloud storage endpoint.', severity: 'HIGH', status: 'CLOSED', assignee: 'analyst2@incidentx.local', systems: ['Customer Data Warehouse'], createdMinutesAgo: 14 * 1440 + 600, ackAfterMin: 15, resolveAfterMin: 200, closeAfterMin: 1440, category: 'Security', impact: 'A de-identified analytics extract left the approved network boundary.', rootCause: 'A data engineering contractor used a personal cloud storage destination for an approved analytics export.', resolutionSummary: 'Confirmed the export contained only de-identified records, deleted the external copy, and revoked the contractor’s export credentials pending retraining.', preventiveActions: 'Restrict warehouse export destinations with an approved endpoint allow-list.', source: 'WEBHOOK', externalAlertId: 'ALERT-SEED-2501' },
  { client: 'ALPHA', title: 'API rate limit threshold exceeded by partner integration', description: 'A partner integration exceeded its agreed Online Banking API quota for three consecutive intervals.', severity: 'MEDIUM', status: 'CLOSED', assignee: 'analyst1@incidentx.local', systems: ['Online Banking API'], createdMinutesAgo: 15 * 1440 + 500, ackAfterMin: 72, resolveAfterMin: 300, closeAfterMin: 1200, category: 'Integration', impact: 'Other partner integrations experienced increased latency while quotas were saturated.', rootCause: 'A retry loop in the partner’s batch client ignored backoff responses after a transient timeout.', resolutionSummary: 'Applied a temporary quota exception while the partner deployed a corrected client, then confirmed normal request volume.', preventiveActions: 'Add automated backoff-compliance checks to partner integration onboarding.', source: 'WEBHOOK', externalAlertId: 'ALERT-SEED-2602' },
  { client: 'BETA', title: 'Patient portal session store failover', description: 'The patient portal session store failed over to its standby node after a memory exhaustion event.', severity: 'HIGH', status: 'CLOSED', assignee: 'analyst1@incidentx.local', systems: ['Patient Portal'], createdMinutesAgo: 16 * 1440 + 400, ackAfterMin: 25, resolveAfterMin: 260, closeAfterMin: 1300, category: 'Availability', impact: 'Some patients were asked to sign in again during the failover window.', rootCause: 'An unbounded background task accumulated session objects in memory until the active node restarted.', resolutionSummary: 'Failed over to the standby node, capped the background task queue, and verified session persistence for 24 hours.', preventiveActions: 'Add memory growth alerts for session store processes.' },
  { client: 'GAMMA', title: 'Payment gateway failover triggered by network partition', description: 'The primary payment gateway node became unreachable due to a rack-level network partition.', severity: 'CRITICAL', status: 'CLOSED', assignee: 'analyst3@incidentx.local', systems: ['Payment Gateway'], createdMinutesAgo: 17 * 1440 + 300, ackAfterMin: 12, resolveAfterMin: 58, closeAfterMin: 1500, category: 'Availability', impact: 'Card authorizations paused for four minutes while failover completed.', rootCause: 'A top-of-rack switch firmware defect caused a brief network partition affecting the primary payment node.', resolutionSummary: 'Confirmed automatic failover to the secondary node, validated authorization flows, and had the switch firmware upgraded.', preventiveActions: 'Include top-of-rack switch health in the payment platform synthetic monitoring.' },
  { client: 'DELTA', title: 'GPS ingestion gap in northern region', description: 'Telemetry ingestion dropped for vehicles operating in the northern logistics corridor for 25 minutes.', severity: 'MEDIUM', status: 'CLOSED', assignee: 'analyst4@incidentx.local', systems: ['Fleet Tracking Service'], createdMinutesAgo: 18 * 1440 + 400, ackAfterMin: 40, resolveAfterMin: 420, closeAfterMin: 1100, category: 'Availability', impact: 'Northern fleet locations were not visible to dispatch for 25 minutes.', rootCause: 'A carrier outage disrupted cellular connectivity for in-vehicle gateways in the northern region.', resolutionSummary: 'Confirmed carrier restoration, verified buffered telemetry was uploaded, and monitored for message loss.', preventiveActions: 'Add dual-carrier SIM failover for northern fleet gateways.' },
  { client: 'EPSILON', title: 'Substation sensor alerts delayed after firmware update', description: 'Threshold alerts from twelve substation sensors arrived more than 15 minutes late after a controller firmware rollout.', severity: 'HIGH', status: 'CLOSED', assignee: 'analyst4@incidentx.local', systems: ['SCADA Gateway'], createdMinutesAgo: 19 * 1440 + 500, ackAfterMin: 35, resolveAfterMin: 300, closeAfterMin: 1600, category: 'Availability', impact: 'Operators did not receive timely alerts for twelve sensors during the rollout window.', rootCause: 'A new firmware default limited the sensor event batch size, causing queue backpressure in the SCADA gateway.', resolutionSummary: 'Applied the vendor-recommended batch size override, restarted the gateway service, and confirmed alert delivery under 30 seconds.', preventiveActions: 'Pilot firmware updates on non-production substations before fleet rollout.' },
];

function ago(now: Date, minutes: number) {
  return new Date(now.getTime() - minutes * MIN);
}

async function seedUsers() {
  const map = new Map<string, { id: string; name: string; email: string; role: UserRole }>();
  for (const user of users) {
    const passwordHash = await bcrypt.hash(user.password, 10);
    const existing = await prisma.user.findUnique({ where: { email: user.email } });
    const record = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: { name: user.name, role: user.role, active: true },
        })
      : await prisma.user.create({
          data: { name: user.name, email: user.email, role: user.role, passwordHash, active: true },
        });
    map.set(user.email, { id: record.id, name: record.name, email: record.email, role: record.role });
  }
  return map;
}

async function main() {
  const started = Date.now();
  const now = new Date();
  console.log('Seeding IncidentX demonstration data...');

  const userMap = await seedUsers();

  const clientMap = new Map<string, { id: string; name: string; code: string }>();
  for (const client of clients) {
    const record = await prisma.client.upsert({
      where: { code: client.code },
      update: {
        name: client.name,
        industry: client.industry,
        description: client.description,
        contactPerson: client.contactPerson,
        contactEmail: client.contactEmail,
        contactPhone: client.contactPhone,
        active: true,
      },
      create: { ...client, active: true },
    });
    clientMap.set(client.code, { id: record.id, name: record.name, code: record.code });
  }

  const systemMap = new Map<string, { id: string; name: string }>();
  for (const system of systems) {
    const client = clientMap.get(system.clientCode)!;
    const record = await prisma.system.upsert({
      where: { clientId_name: { clientId: client.id, name: system.name } },
      update: {
        type: system.type,
        environment: system.environment,
        description: system.description,
        active: system.active ?? true,
      },
      create: {
        clientId: client.id,
        name: system.name,
        type: system.type,
        environment: system.environment,
        description: system.description,
        active: system.active ?? true,
      },
    });
    systemMap.set(`${system.clientCode}:${system.name}`, { id: record.id, name: record.name });
  }

  for (const [email, codes] of Object.entries(memberships)) {
    const user = userMap.get(email)!;
    for (const code of codes) {
      const client = clientMap.get(code)!;
      await prisma.clientMember.upsert({
        where: { userId_clientId: { userId: user.id, clientId: client.id } },
        update: {},
        create: { userId: user.id, clientId: client.id },
      });
    }
  }

  const policyDefs: Record<Severity, { name: string; ackMinutes: number; resolveMinutes: number }> = {
    CRITICAL: { name: 'Critical Response', ...DEFAULT_SLA_POLICIES.CRITICAL },
    HIGH: { name: 'High Response', ...DEFAULT_SLA_POLICIES.HIGH },
    MEDIUM: { name: 'Medium Response', ...DEFAULT_SLA_POLICIES.MEDIUM },
    LOW: { name: 'Low Response', ...DEFAULT_SLA_POLICIES.LOW },
  };
  for (const severity of Object.keys(policyDefs) as Severity[]) {
    const def = policyDefs[severity];
    await prisma.sLAPolicy.upsert({
      where: { scope_severity: { scope: 'GLOBAL', severity } },
      update: {},
      create: {
        name: def.name,
        severity,
        ackMinutes: def.ackMinutes,
        resolveMinutes: def.resolveMinutes,
        clientId: null,
        scope: 'GLOBAL',
        active: true,
      },
    });
  }
  const alpha = clientMap.get('ALPHA')!;
  await prisma.sLAPolicy.upsert({
    where: { scope_severity: { scope: alpha.id, severity: 'HIGH' } },
    update: {},
    create: {
      name: 'Alpha Financial HIGH Override',
      severity: 'HIGH',
      ackMinutes: 20,
      resolveMinutes: 180,
      clientId: alpha.id,
      scope: alpha.id,
      active: true,
    },
  });

  const admin = userMap.get('admin@incidentx.local')!;
  const demoTokenHash = createHash('sha256').update(DEMO_WEBHOOK_TOKEN).digest('hex');
  let webhookToken = await prisma.webhookToken.findUnique({ where: { tokenHash: demoTokenHash } });
  if (!webhookToken) {
    webhookToken = await prisma.webhookToken.create({
      data: {
        name: 'Demo SOC Monitoring (ALPHA scope)',
        tokenPrefix: DEMO_WEBHOOK_TOKEN.slice(0, 12),
        tokenHash: demoTokenHash,
        clientId: alpha.id,
        createdById: admin.id,
      },
    });
  }

  const existingIncidentCount = await prisma.incident.count();
  let createdIncidents = 0;

  if (existingIncidentCount === 0) {
    for (let index = 0; index < INCIDENTS.length; index += 1) {
      const item = INCIDENTS[index]!;
      const number = `INC-${String(index + 1).padStart(6, '0')}`;
      const client = clientMap.get(item.client)!;
      const created = ago(now, item.createdMinutesAgo);
      const override = item.client === 'ALPHA' && item.severity === 'HIGH';
      const ackMinutes = override ? 20 : DEFAULT_SLA_POLICIES[item.severity].ackMinutes;
      const resolveMinutes = override ? 180 : DEFAULT_SLA_POLICIES[item.severity].resolveMinutes;
      const deadlines = computeDeadlines(created, ackMinutes, resolveMinutes);
      const ackAt = item.ackAfterMin != null ? new Date(created.getTime() + item.ackAfterMin * MIN) : null;
      const resolvedAt = item.resolveAfterMin != null ? new Date(created.getTime() + item.resolveAfterMin * MIN) : null;
      const closedAt = item.closeAfterMin != null ? new Date(created.getTime() + item.closeAfterMin * MIN) : null;
      const ackBreachedAt = ackAt && ackAt.getTime() > deadlines.ackDueAt.getTime() ? deadlines.ackDueAt : null;
      const resolveBreachedAt =
        resolvedAt && resolvedAt.getTime() > deadlines.resolveDueAt.getTime() ? deadlines.resolveDueAt : null;
      const assignee = item.assignee ? userMap.get(item.assignee)! : null;
      const systemIds = item.systems.map((name) => systemMap.get(`${item.client}:${name}`)!.id);

      const incident = await prisma.incident.create({
        data: {
          number,
          title: item.title,
          description: item.description,
          category: item.category,
          impact: item.impact ?? null,
          severity: item.severity,
          status: item.status,
          clientId: client.id,
          assigneeId: assignee?.id ?? null,
          createdById: item.source === 'WEBHOOK' ? null : admin.id,
          source: item.source ?? 'MANUAL',
          webhookTokenId: item.source === 'WEBHOOK' ? webhookToken.id : null,
          externalAlertId: item.source === 'WEBHOOK' ? item.externalAlertId : null,
          createdAt: created,
          updatedAt: closedAt ?? resolvedAt ?? ackAt ?? created,
          acknowledgedAt: ackAt,
          resolvedAt,
          closedAt,
          ackDueAt: deadlines.ackDueAt,
          resolveDueAt: deadlines.resolveDueAt,
          ackSlaMinutes: ackMinutes,
          resolveSlaMinutes: resolveMinutes,
          ackWarnedAt: item.status === 'ACKNOWLEDGED' || item.status === 'INVESTIGATING' ? ackAt : null,
          resolveWarnedAt: null,
          ackBreachedAt,
          resolveBreachedAt,
          rootCause: item.rootCause ?? null,
          resolutionSummary: item.resolutionSummary ?? null,
          preventiveActions: item.preventiveActions ?? null,
          systems: { create: systemIds.map((systemId) => ({ systemId })) },
        },
      });

      const events: Array<{ type: string; actorId?: string | null; actorName: string; message: string; metadata?: any; createdAt: Date }> = [];
      const actorName = item.source === 'WEBHOOK' ? 'Webhook: Demo SOC Monitoring (ALPHA scope)' : admin.name;
      events.push({
        type: item.source === 'WEBHOOK' ? 'WEBHOOK_RECEIVED' : 'CREATED',
        actorId: item.source === 'WEBHOOK' ? null : admin.id,
        actorName,
        message:
          item.source === 'WEBHOOK'
            ? `Incident created from authenticated webhook alert ${item.externalAlertId}.`
            : `Incident created with ${item.severity} severity for ${client.name}.`,
        metadata: { number, severity: item.severity, ackDueAt: deadlines.ackDueAt.toISOString(), resolveDueAt: deadlines.resolveDueAt.toISOString() },
        createdAt: created,
      });

      if (assignee) {
        events.push({
          type: 'ASSIGNED',
          actorId: admin.id,
          actorName: 'Marcus Chen',
          message: `Assigned to ${assignee.name}.`,
          createdAt: new Date(created.getTime() + MIN),
        });
      }
      if (ackBreachedAt) {
        events.push({
          type: 'ACK_BREACH',
          actorName: 'SLA Engine',
          message: `Acknowledgement SLA breached. Deadline was ${deadlines.ackDueAt.toISOString()}.`,
          createdAt: deadlines.ackDueAt,
        });
      }
      if (ackAt) {
        events.push({
          type: 'ACKNOWLEDGED',
          actorId: assignee?.id ?? admin.id,
          actorName: assignee?.name ?? admin.name,
          message: 'Status changed from OPEN to ACKNOWLEDGED.',
          createdAt: ackAt,
        });
      }
      if (item.status === 'INVESTIGATING' || item.status === 'RESOLVED' || item.status === 'CLOSED') {
        const investigationAt = new Date(Math.min(now.getTime() - 1 * MIN, (ackAt?.getTime() ?? created.getTime()) + 6 * MIN));
        events.push({
          type: 'INVESTIGATION_STARTED',
          actorId: assignee?.id ?? admin.id,
          actorName: assignee?.name ?? admin.name,
          message: 'Status changed from ACKNOWLEDGED to INVESTIGATING.',
          createdAt: investigationAt,
        });
        const noteAt = resolvedAt
          ? new Date(Math.max(investigationAt.getTime() + MIN, resolvedAt.getTime() - 15 * MIN))
          : new Date(now.getTime() - 4 * MIN);
        events.push({
          type: 'NOTE_ADDED',
          actorId: assignee?.id ?? admin.id,
          actorName: assignee?.name ?? admin.name,
          message: resolvedAt
            ? 'Collected diagnostic evidence and validated the working theory with the client contact.'
            : 'Reviewing correlated alerts and recent configuration changes. Next update due within 15 minutes.',
          metadata: { note: true },
          createdAt: noteAt,
        });
      }
      if (resolveBreachedAt) {
        events.push({
          type: 'RESOLVE_BREACH',
          actorName: 'SLA Engine',
          message: `Resolution SLA breached. Deadline was ${deadlines.resolveDueAt.toISOString()}.`,
          createdAt: deadlines.resolveDueAt,
        });
      }
      if (resolvedAt) {
        events.push({
          type: 'RESOLVED',
          actorId: assignee?.id ?? admin.id,
          actorName: assignee?.name ?? admin.name,
          message: 'Status changed from INVESTIGATING to RESOLVED.',
          createdAt: resolvedAt,
        });
        events.push({
          type: 'REPORT_GENERATED',
          actorName: 'System (automatic on resolution)',
          message: 'Post-incident report version 1 generated.',
          metadata: { version: 1 },
          createdAt: new Date(resolvedAt.getTime() + MIN),
        });
      }

      await prisma.incidentEvent.createMany({ data: events.map((event) => ({ ...event, incidentId: incident.id })) });

      if (resolvedAt) {
        const reportAt = new Date(resolvedAt.getTime() + MIN);
        const snapshot = await buildReportSnapshot(prisma as any, incident.id, reportAt);
        snapshot.reportVersion = 1;
        await prisma.postIncidentReport.create({
          data: {
            incidentId: incident.id,
            version: 1,
            generatedById: null,
            generatedByName: 'System (automatic on resolution)',
            snapshot,
            createdAt: reportAt,
          },
        });
      }

      if (closedAt) {
        await prisma.incidentEvent.create({
          data: {
            incidentId: incident.id,
            type: 'CLOSED',
            actorId: admin.id,
            actorName: 'Elena Vasquez',
            message: 'Status changed from RESOLVED to CLOSED.',
            createdAt: closedAt,
          },
        });
      }
      createdIncidents += 1;
    }
  }

  await prisma.$executeRaw`
    INSERT INTO "Counter" ("key", "value") VALUES ('incident', ${Math.max(30, existingIncidentCount + createdIncidents)})
    ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("Counter"."value", EXCLUDED."value")
  `;

  // Sample in-app notifications (deduplicated by fixed keys).
  const sampleNotifications: Array<{ email: string; number: string; type: string; category: string; title: string; message: string; key: string }> = [
    { email: 'admin@incidentx.local', number: 'INC-000001', type: 'INCIDENT_CREATED', category: 'INCIDENT', title: 'New critical incident: INC-000001', message: 'INC-000001 — Suspicious login activity detected was created for Alpha Financial Group.', key: 'seed:inc1:admin' },
    { email: 'manager1@incidentx.local', number: 'INC-000001', type: 'INCIDENT_CREATED', category: 'INCIDENT', title: 'New critical incident: INC-000001', message: 'INC-000001 — Suspicious login activity detected is unassigned and needs an owner.', key: 'seed:inc1:manager1' },
    { email: 'analyst1@incidentx.local', number: 'INC-000002', type: 'INCIDENT_ASSIGNED', category: 'ASSIGNMENT', title: 'Incident assigned to you: INC-000002', message: 'INC-000002 — Payment API returning elevated 5xx error rate has been assigned to you.', key: 'seed:inc2:analyst1' },
    { email: 'admin@incidentx.local', number: 'INC-000014', type: 'REPORT_AVAILABLE', category: 'REPORT', title: 'Post-incident report available: INC-000014', message: 'Report version 1 for INC-000014 is ready to view and print.', key: 'seed:inc14:admin' },
  ];
  for (const sample of sampleNotifications) {
    const user = userMap.get(sample.email);
    const incident = await prisma.incident.findUnique({ where: { number: sample.number }, select: { id: true } });
    if (!user || !incident) continue;
    await prisma.notification.upsert({
      where: { dedupeKey: sample.key },
      update: {},
      create: {
        userId: user.id,
        incidentId: incident.id,
        type: sample.type,
        category: sample.category,
        title: sample.title,
        message: sample.message,
        dedupeKey: sample.key,
        createdAt: new Date(now.getTime() - 2 * MIN),
      },
    });
  }

  const [userCount, clientCount, systemCount, incidentCount, eventCount, reportCount, policyCount] = await Promise.all([
    prisma.user.count(),
    prisma.client.count(),
    prisma.system.count(),
    prisma.incident.count(),
    prisma.incidentEvent.count(),
    prisma.postIncidentReport.count(),
    prisma.sLAPolicy.count(),
  ]);
  console.log(
    `Seed complete in ${Date.now() - started} ms: ${userCount} users, ${clientCount} clients, ${systemCount} systems, ${policyCount} SLA policies, ${incidentCount} incidents (${createdIncidents} new), ${eventCount} timeline events, ${reportCount} reports.`,
  );
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
