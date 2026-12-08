import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { rows } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('equipment requests list loads with both live records', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, '/en/requests/equipment-requests', '/fleet/prereservations');
  expect(data.meta.total).toBe(2);
  const ids = (data.collection as any[]).map((r) => r.id).sort();
  expect(ids).toEqual([1, 2]);
  await expect(rows(page)).toHaveCount(2);
});

test('equipment request row menu shows the workflow actions', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, '/en/requests/equipment-requests', '/fleet/prereservations');
  // #1 is Approved (Project III); target it by project name — '#1' as a
  // substring also matches '#121' in #2's row.
  const row = rows(page).filter({ hasText: 'TEST-BASEM-20261129 Project III' }).first();
  await row.getByRole('button', { name: 'more', exact: true }).first().click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  // No Delete by design (BUG 45 withdrawn 2026-12-07: requests are rejected
  // via Cancel, not deleted).
  expect(items).toEqual(['Preview', 'Make allocation request', 'Make preparation request', 'Make mobilization request', 'Cancel']);
});

test('rejected equipment request row menu shows Preview only', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, '/en/requests/equipment-requests', '/fleet/prereservations');
  // #2 was Cancelled 2026-12-07 (Approved → Rejected); its actions are gone.
  const row = rows(page).filter({ hasText: 'TEST-BASEM-20261129 Project II' }).first();
  await row.getByRole('button', { name: 'more', exact: true }).first().click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(items).toEqual(['Preview']);
});

test('allocation, preparation, mobilization, demobilization and receiving lists load empty', async ({ page }) => {
  test.setTimeout(300_000);
  const lists: [string, string][] = [
    ['/en/requests/reservations', '/fleet/reservations'],
    ['/en/requests/preparations', '/fleet/preparation_requests'],
    ['/en/requests/mobilizations', '/fleet/mobilizations'],
    ['/en/requests/demobilizations', '/fleet/demobilizations'],
    ['/en/requests/receiving-transfer', '/fleet/incoming_requests'],
  ];
  for (const [p, api] of lists) {
    const data = await openList(page, p, api);
    expect(data.meta.total, `${p} total`).toBe(0);
  }
});
