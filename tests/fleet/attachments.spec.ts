import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('attachments list loads empty', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, '/en/fleet/attachment-management/attachments', '/fleet/attached_equipments');
  expect(data.meta.total).toBe(0);
});

test('link requests list loads empty', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, '/en/fleet/attachment-management/link-requests', '/fleet/equipment_attachments');
  expect(data.meta.total).toBe(0);
});
