#!/usr/bin/env node
/**
 * IncidentX live smoke test. Requires the Docker stack to be running.
 * Exercises readiness, authentication, CSRF, RBAC, webhook auth/duplicate handling,
 * incident creation, analytics, and Mailpit reachability through the public URLs.
 */
const APP = process.env.APP_URL || 'http://127.0.0.1:3000';
const API = process.env.API_URL || `${APP}/api`;
const DIRECT_API = process.env.DIRECT_API_URL || 'http://127.0.0.1:5000/api';
const MAILPIT = process.env.MAILPIT_URL || 'http://127.0.0.1:8025';
const DEMO_TOKEN = process.env.WEBHOOK_TOKEN || 'ixw_demo_alpha_soc_alert_token_2026';

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

class Session {
  constructor() { this.cookies = new Map(); }
  cookieHeader() { return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; '); }
  absorb(response) {
    const list = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const idx = pair.indexOf('=');
      if (idx > 0) this.cookies.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
  }
  async request(path, { method = 'GET', body, headers = {}, base = API } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(this.cookieHeader() ? { Cookie: this.cookieHeader() } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    this.absorb(response);
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: response.status, json, text };
  }
  async csrf() { return (await this.request('/auth/csrf')).json.data.csrfToken; }
  async mutate(path, method, body, base = API) { const token = await this.csrf(); return this.request(path, { method, body, headers: { 'X-CSRF-Token': token }, base }); }
}

async function main() {
  console.log(`IncidentX smoke test against ${APP}\n`);
  const live = await fetch(`${DIRECT_API}/health/live`).catch(() => null);
  check('Backend liveness responds 200', live?.status === 200);
  const ready = await fetch(`${DIRECT_API}/health/ready`).catch(() => null);
  check('Backend readiness responds 200 (database connected)', ready?.status === 200);
  const loginPage = await fetch(`${APP}/login`).catch(() => null);
  check('Frontend login page responds 200', loginPage?.status === 200);
  const mailpit = await fetch(`${MAILPIT}/api/v1/messages?limit=1`).catch(() => null);
  check('Mailpit API responds 200', mailpit?.status === 200);

  const admin = new Session();
  const csrf = await admin.csrf();
  const noCsrf = await admin.request('/auth/login', { method: 'POST', body: { email: 'admin@incidentx.local', password: 'Admin@12345!' } });
  check('Login without CSRF header is rejected (403)', noCsrf.status === 403);
  const login = await admin.request('/auth/login', { method: 'POST', body: { email: 'admin@incidentx.local', password: 'Admin@12345!' }, headers: { 'X-CSRF-Token': csrf } });
  check('Admin demo login succeeds', login.status === 200 && login.json?.data?.user?.role === 'ADMIN');
  const me = await admin.request('/auth/me');
  check('Authenticated /auth/me succeeds', me.status === 200);
  const anonymous = await new Session().request('/incidents');
  check('Anonymous incident list is rejected (401)', anonymous.status === 401);

  const analyst = new Session();
  const analystCsrf = await analyst.csrf();
  const analystLogin = await analyst.request('/auth/login', { method: 'POST', body: { email: 'analyst1@incidentx.local', password: 'Analyst@12345!' }, headers: { 'X-CSRF-Token': analystCsrf } });
  check('Analyst demo login succeeds', analystLogin.status === 200);
  const usersForbidden = await analyst.request('/users');
  check('Analyst cannot access admin user list (403)', usersForbidden.status === 403);

  const health = await admin.request('/health');
  check('Admin health endpoint returns worker state', health.status === 200 && typeof health.json?.data?.slaWorker?.running === 'boolean');
  check('Health response does not expose secrets', !health.text.includes('JWT_SECRET') && !health.text.includes('DATABASE_URL'));

  const invalidWebhook = await new Session().request('/webhooks/incidents', { method: 'POST', body: { externalAlertId: 'x', clientCode: 'ALPHA', title: 'Invalid', description: 'Invalid token test', severity: 'HIGH' }, headers: { Authorization: 'Bearer invalid-token' } });
  check('Webhook with invalid token is rejected (401)', invalidWebhook.status === 401);

  const externalAlertId = `ALERT-SMOKE-${Date.now()}`;
  const payload = {
    externalAlertId,
    clientCode: 'ALPHA',
    title: 'Smoke test: suspicious login activity detected',
    description: 'Sample alert created by scripts/smoke-test.js to verify authenticated webhook intake end to end.',
    severity: 'HIGH',
    category: 'Security',
    affectedSystems: ['Authentication Server'],
  };
  const webhook = await new Session().request('/webhooks/incidents', { method: 'POST', body: payload, headers: { Authorization: `Bearer ${DEMO_TOKEN}` } });
  check('Valid webhook creates incident (201)', webhook.status === 201 && webhook.json?.data?.duplicate === false, `status ${webhook.status}`);
  const duplicate = await new Session().request('/webhooks/incidents', { method: 'POST', body: payload, headers: { Authorization: `Bearer ${DEMO_TOKEN}` } });
  check('Duplicate webhook returns original incident (200, duplicate=true)', duplicate.status === 200 && duplicate.json?.data?.duplicate === true && duplicate.json?.data?.incident?.id === webhook.json?.data?.incident?.id);
  const incidentId = webhook.json?.data?.incident?.id;
  if (incidentId) {
    const timeline = await admin.request(`/incidents/${incidentId}/timeline`);
    check('Webhook incident has WEBHOOK_RECEIVED timeline event', timeline.status === 200 && timeline.json.data.some((event) => event.type === 'WEBHOOK_RECEIVED'));
    const detail = await admin.request(`/incidents/${incidentId}`);
    check('Webhook incident has persisted SLA deadlines', detail.status === 200 && Boolean(detail.json.data.ackDueAt) && Boolean(detail.json.data.resolveDueAt));
  }

  const created = await admin.mutate('/incidents', 'POST', {
    title: 'Smoke test manual incident',
    description: 'Created by scripts/smoke-test.js to verify manual incident creation and initial SLA setup.',
    clientId: (await admin.request('/clients?search=Alpha')).json.data[0].id,
    severity: 'MEDIUM',
    category: 'Application',
    affectedSystemIds: [],
    assigneeId: null,
  });
  check('Manual incident creation succeeds (201)', created.status === 201 && created.json?.data?.status === 'OPEN', `status ${created.status}`);

  const dashboard = await admin.request('/analytics/dashboard');
  check('Dashboard analytics returns database-derived summary', dashboard.status === 200 && dashboard.json?.data?.summary?.total >= 30 && Array.isArray(dashboard.json.data.trends));

  const clients = await admin.request('/clients?pageSize=100');
  check('At least 5 seeded clients are present', clients.status === 200 && clients.json?.data?.length >= 5);

  console.log(`\n${passed} checks passed, ${failures.length} failed.`);
  if (failures.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Smoke test crashed:', error.message);
  process.exitCode = 1;
});
