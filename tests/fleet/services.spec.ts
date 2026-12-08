import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { rows } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

// Service requests list lives in the Services module, not the Fleet sidebar.
const path = '/en/service/service-requests';
const endpoint = '/fleet/service_requests';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('service requests list loads with the remaining live record', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  // Service request #2 was deleted 2026-12-07 (Preview → Cancel; Basem's
  // note — actor unconfirmed, not by automation); only #1 remains.
  expect(data.meta.total).toBe(1);
  const ids = (data.collection as any[]).map((r) => r.id).sort();
  expect(ids).toEqual([1]);
  await expect(rows(page)).toHaveCount(1);
});

test('service request row menu shows Preview Edit Change service center', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const row = rows(page).first();
  await row.getByRole('button', { name: 'more', exact: true }).first().click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  // No Delete by design (BUG 45 withdrawn 2026-12-07: requests are rejected
  // via Cancel, not deleted).
  expect(items).toEqual(['Preview', 'Edit', 'Change service center']);
});
