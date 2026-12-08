import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { tenantCall } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('fleet dashboard figures match the list and summary APIs', async ({ page }) => {
  test.setTimeout(300_000);
  const summary = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1.0/reports/fleet_dashboard/summary', { timeout: 60_000 });
  await page.goto('/en/fleet/dashboard', { waitUntil: 'domcontentloaded' });
  const res = await summary;
  expect(res.ok(), `Fleet summary HTTP ${res.status()}`).toBeTruthy();
  const data = (await res.json()).data;
  const list = await tenantCall(page, 'get', '/fleet/equipments?limit=20&page=1');
  const total = (list.body as any)?.data?.meta?.total;
  expect(data.equipment.total_equipment).toBe(total);
  expect(data.equipment.total_in_project_status).toBe(0);
  expect(data.equipment.total_ready_for_work_status).toBe(1);
  expect(data.equipment.total_breakdown_status).toBe(0);
  await page.waitForTimeout(4000);
  const main = await page.locator('main').innerText();
  expect(main).toContain(String(total));
  // Service requests: dashboard UI says Open 2; summary labels them pending.
  expect(data.service_requests.total).toBe(2);
  expect(data.service_requests.pending).toBe(2);
  expect(main).toContain('Open');
});
