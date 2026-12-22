import { test, expect, type BrowserContext, type Page } from '@playwright/test';

const PASSWORD = {
  admin: 'Admin@12345!',
  manager: 'Manager@12345!',
  analyst: 'Analyst@12345!',
};
const EMAIL = {
  admin: 'admin@incidentx.local',
  manager: 'manager1@incidentx.local',
  analyst: 'analyst1@incidentx.local',
};

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
  await expect(page.getByTestId('connection-status')).toContainText('Live', { timeout: 15_000 });
}

async function newSession(context: BrowserContext, email: string, password: string) {
  const page = await context.newPage();
  await loginAs(page, email, password);
  return page;
}

test.describe.serial('IncidentX end-to-end workflows', () => {
  test('login and overview display real database metrics', async ({ page }) => {
    await loginAs(page, EMAIL.manager, PASSWORD.manager);
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page.getByText('Total incidents')).toBeVisible();
    await expect(page.getByText('SLA compliance').first()).toBeVisible();
    await expect(page.locator('svg.recharts-surface').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Analyst workload')).toBeVisible();
  });

  test('incident appears in a second browser within two seconds, presence works, and accessible status controls sync', async ({ browser }) => {
    const managerContext = await browser.newContext();
    const analystContext = await browser.newContext();
    const manager = await newSession(managerContext, EMAIL.manager, PASSWORD.manager);
    const analyst = await newSession(analystContext, EMAIL.analyst, PASSWORD.analyst);

    await manager.goto('/incidents/board');
    await analyst.goto('/incidents/board');
    await expect(manager.getByTestId('board-viewer-count')).toContainText(/[2-9] viewing/, { timeout: 10_000 });
    await expect(analyst.getByTestId('board-viewer-count')).toContainText(/[2-9] viewing/);

    const title = `E2E realtime incident ${Date.now()}`;
    await manager.goto('/incidents/new');
    await manager.getByLabel('Title').fill(title);
    await manager.getByLabel('Client').selectOption({ label: 'Alpha Financial Group (ALPHA)' });
    await manager.getByLabel('Severity').selectOption('HIGH');
    await manager.getByLabel('Initial owner').selectOption({ label: 'Daniel Okafor — Security Analyst' });
    await manager.getByLabel('Description').fill('Automated end-to-end verification of real-time board synchronization, presence, and SLA countdowns.');
    await manager.getByRole('button', { name: 'Create incident' }).click();
    await expect(manager).toHaveURL(/\/incidents\/[0-9a-f-]+$/);

    await manager.goto('/incidents/board');
    // The live card must appear on the second browser within two seconds.
    await expect(analyst.getByTestId('board-column-OPEN').getByText(title)).toBeVisible({ timeout: 2000 });

    const analystCard = analyst.locator('[data-testid^="board-card-"]').filter({ hasText: title });
    await analystCard.getByLabel(/Move .* to another status/).selectOption('ACKNOWLEDGED');
    await expect(manager.locator('[data-testid="board-column-ACKNOWLEDGED"]').getByText(title)).toBeVisible({ timeout: 2000 });

    await analystCard.getByLabel(/Move .* to another status/).selectOption('INVESTIGATING');
    await expect(manager.locator('[data-testid="board-column-INVESTIGATING"]').getByText(title)).toBeVisible({ timeout: 2000 });

    await managerContext.close();
    await analystContext.close();
  });

  test('analyst resolves an assigned incident with notes and an attachment, report auto-generates, manager closes it', async ({ browser }) => {
    const managerContext = await browser.newContext();
    const analystContext = await browser.newContext();
    const manager = await newSession(managerContext, EMAIL.manager, PASSWORD.manager);
    const analyst = await newSession(analystContext, EMAIL.analyst, PASSWORD.analyst);

    const title = `E2E lifecycle incident ${Date.now()}`;
    await manager.goto('/incidents/new');
    await manager.getByLabel('Title').fill(title);
    await manager.getByLabel('Client').selectOption({ label: 'Alpha Financial Group (ALPHA)' });
    await manager.getByLabel('Severity').selectOption('CRITICAL');
    await manager.getByLabel('Initial owner').selectOption({ label: 'Daniel Okafor — Security Analyst' });
    await manager.getByLabel('Description').fill('End-to-end verification of acknowledgement, investigation, notes, attachment upload, resolution, report generation, and closure.');
    await manager.getByLabel('Business impact').fill('Test impact statement recorded for the post-incident report.');
    await manager.getByRole('button', { name: 'Create incident' }).click();
    await expect(manager).toHaveURL(/\/incidents\/[0-9a-f-]+$/);
    const incidentUrl = manager.url();
    const incidentId = incidentUrl.split('/').pop()!;

    await analyst.goto(`/incidents/${incidentId}`);
    await expect(analyst.getByRole('heading', { name: title })).toBeVisible();

    const statusUrl = `/api/incidents/${incidentId}/status`;
    const ackResponse = analyst.waitForResponse((response) => response.url().includes(statusUrl) && response.request().method() === 'PATCH' && response.status() === 200);
    await analyst.getByRole('button', { name: 'Acknowledge incident' }).click();
    await ackResponse;
    const investigateButton = analyst.getByRole('button', { name: 'Start investigation' });
    await expect(investigateButton).toBeEnabled({ timeout: 10_000 });
    const investigateResponse = analyst.waitForResponse((response) => response.url().includes(statusUrl) && response.request().method() === 'PATCH' && response.status() === 200);
    await investigateButton.click();
    await investigateResponse;
    await expect(analyst.getByRole('button', { name: 'Resolve incident' })).toBeEnabled({ timeout: 10_000 });

    await analyst.getByLabel('Add investigation note').fill('Analyst confirmed the alert was triggered by a synthetic probe and began containment.');
    await analyst.getByRole('button', { name: 'Add note' }).click();
    await expect(analyst.getByText('Analyst confirmed the alert was triggered by a synthetic probe and began containment.')).toBeVisible({ timeout: 10_000 });

    await analyst.getByLabel('Upload attachment').setInputFiles({ name: 'e2e-evidence.txt', mimeType: 'text/plain', buffer: Buffer.from('E2E evidence log line\n') });
    await expect(analyst.getByText('e2e-evidence.txt', { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    await analyst.getByRole('button', { name: 'Resolve incident' }).click();
    await analyst.getByLabel('Resolution summary').fill('Contained the synthetic probe source, verified authentication logs, and confirmed no customer impact.');
    await analyst.getByLabel('Root cause (optional)').fill('A scheduled security test used an outdated source range.');
    const resolveResponse = analyst.waitForResponse((response) => response.url().includes(statusUrl) && response.request().method() === 'PATCH' && response.status() === 200);
    await analyst.getByRole('button', { name: 'Resolve & generate report' }).click();
    await resolveResponse;
    await expect(analyst.getByRole('link', { name: /View report \(v1\)/ })).toBeVisible({ timeout: 10_000 });

    await manager.goto(incidentUrl);
    await expect(manager.getByRole('button', { name: 'Close incident' })).toBeVisible({ timeout: 10_000 });
    await manager.getByRole('button', { name: 'Close incident' }).click();
    const closeResponse = manager.waitForResponse((response) => response.url().includes(statusUrl) && response.request().method() === 'PATCH' && response.status() === 200);
    await manager.getByRole('dialog').getByRole('button', { name: 'Close incident' }).click();
    await closeResponse;
    await expect(manager.getByText('This incident is closed and its record is final.')).toBeVisible({ timeout: 10_000 });

    await manager.goto(`/incidents/${incidentId}/report`);
    const reportArticle = manager.getByRole('article');
    await expect(reportArticle.getByRole('heading', { name: 'Post-Incident Report' })).toBeVisible({ timeout: 10_000 });
    await expect(reportArticle.getByText(title).first()).toBeVisible();
    await expect(reportArticle.getByText('Contained the synthetic probe source, verified authentication logs, and confirmed no customer impact.').first()).toBeVisible();
    await expect(reportArticle.getByText('e2e-evidence.txt').first()).toBeVisible();
    await expect(manager.getByRole('button', { name: /Print \/ Save as PDF/ })).toBeVisible();

    await manager.goto('/analytics');
    await expect(manager.getByRole('heading', { name: 'Analytics', exact: true })).toBeVisible();
    await expect(manager.getByTestId('metric-definitions')).toContainText('Pending, non-breached');
    await expect(manager.locator('svg.recharts-surface').first()).toBeVisible({ timeout: 15_000 });

    await managerContext.close();
    await analystContext.close();
  });

  test('webhook authentication, validation and duplicate prevention work against the running API', async ({ request }) => {
    const token = process.env.WEBHOOK_TOKEN || 'ixw_demo_alpha_soc_alert_token_2026';
    const payload = {
      externalAlertId: `ALERT-E2E-${Date.now()}`,
      clientCode: 'ALPHA',
      title: 'E2E webhook: suspicious login activity detected',
      description: 'End-to-end webhook intake verification payload.',
      severity: 'HIGH',
      category: 'Security',
      affectedSystems: ['Authentication Server'],
    };
    const invalid = await request.post('/api/webhooks/incidents', { data: payload, headers: { Authorization: 'Bearer invalid-token' } });
    expect(invalid.status()).toBe(401);
    const valid = await request.post('/api/webhooks/incidents', { data: payload, headers: { Authorization: `Bearer ${token}` } });
    expect(valid.status()).toBe(201);
    const created = (await valid.json()).data;
    expect(created.duplicate).toBe(false);
    const duplicate = await request.post('/api/webhooks/incidents', { data: payload, headers: { Authorization: `Bearer ${token}` } });
    expect(duplicate.status()).toBe(200);
    const duplicateBody = (await duplicate.json()).data;
    expect(duplicateBody.duplicate).toBe(true);
    expect(duplicateBody.incident.id).toBe(created.incident.id);
  });

  test('authorization restricts settings pages for analysts', async ({ browser }) => {
    const analystContext = await browser.newContext();
    const analyst = await newSession(analystContext, EMAIL.analyst, PASSWORD.analyst);
    await analyst.goto('/settings/webhooks');
    await expect(analyst.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    await analyst.goto('/users');
    await expect(analyst.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    await analyst.goto('/settings/sla');
    await expect(analyst.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    await analystContext.close();
  });
});
