import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('fleet settings lists load with the verified counts', async ({ page }) => {
  test.setTimeout(300_000);
  const lists: [string, string, number][] = [
    ['/en/fleet/settings/classifications', '/fleet/fleet_classifications', 0],
    ['/en/fleet/settings/categories', '/fleet/fleet_categories', 1],
    ['/en/fleet/settings/brands', '/fleet/brands', 1],
    ['/en/fleet/settings/types', '/fleet/models', 1],
    ['/en/fleet/settings/spare-parts', '/fleet/pms', 0],
    ['/en/fleet/settings/special-fields', '/fleet/special_fields', 0],
  ];
  for (const [p, api, total] of lists) {
    const data = await openList(page, p, api);
    expect(data.meta.total, `${p} total`).toBe(total);
  }
});

test('additional items list loads empty (type=1 filter is part of its base request)', async ({ page }) => {
  test.setTimeout(180_000);
  const body = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return r.request().method() === 'GET' &&
      url.pathname === '/api/v1.0/additional_items' &&
      url.searchParams.get('type') === '1' &&
      url.searchParams.get('page') === '1';
  }).then(async (r) => { expect(r.ok(), `Additional items HTTP ${r.status()}`).toBeTruthy(); return (await r.json()).data; });
  await page.goto('/en/fleet/settings/additional-items', { waitUntil: 'domcontentloaded' });
  const data = await body;
  expect(data.meta.total).toBe(0);
});
