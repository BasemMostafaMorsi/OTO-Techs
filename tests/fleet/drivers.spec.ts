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

test('drivers list loads empty (driver #123 from 2026-11-29 is gone)', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, '/en/fleet/driver-management/drivers', '/fleet/drivers');
  expect(data.meta.total).toBe(0);
  await expect(rows(page)).toHaveCount(0);
});

test('driver links, accidents and traffic violations lists load empty', async ({ page }) => {
  test.setTimeout(300_000);
  const lists: [string, string][] = [
    ['/en/fleet/driver-management/driver-links', '/fleet/driver_links'],
    ['/en/fleet/driver-management/accidents', '/fleet/driver_accidents'],
    ['/en/fleet/driver-management/traffic-violations', '/fleet/driver_traffic_violations'],
  ];
  for (const [p, api] of lists) {
    const data = await openList(page, p, api);
    expect(data.meta.total, `${p} total`).toBe(0);
  }
});
