import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall, rows, pickOption } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/components';
const endpoint = '/fleet/equipment_components';

// Components screen map (verified live 2026-12-07, fleet-components-probe*.log):
// Route /en/fleet/components, API /fleet/equipment_components, live total 0.
// Columns: Component name, Equipment name, Category, Brand, Type, Special
// fields, Capacity, Country of origin, Year of manufacture, Note, Action.
// Buttons: Create, Export, Filter, Optimize; pagination label "total/total".
// Filter drawer (order): 0 Type, 1 Brand, 2 Category, Capacity (text input),
// 3 Year of manufacture, 4 Country of origin — plus Submit / Reset and 7
// module-like checkboxes whose semantics are unclear (not tested).
// Create form: Component name / SKU / Serial are DISABLED auto fields — the
// name auto-composes "Category-Brand-Type-Serial" after the picks, SKU and
// serial are generated server-side (C0001 / QFL-QNL-QE25-C0001 pattern).
// Required: Year of manufacture, Country of origin, Category, Brand, Type.
// Row menu: Preview / Edit / Delete. Edit page has Update + Delete.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after the drawer/combo opens before clicking;
// BUG 34 lesson: options need a settle wait after becoming visible.

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('components list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  await expect(rows(page)).toHaveCount(data.collection.length);
  for (const record of data.collection) {
    const row = rows(page).filter({ hasText: '#' + record.sku });
    await expect(row).toHaveCount(1);
    await expect(row.first()).toContainText(record.name);
    if (record.category?.name) await expect(row.first()).toContainText(record.category.name);
    if (record.brand?.name) await expect(row.first()).toContainText(record.brand.name);
    if (record.model?.name) await expect(row.first()).toContainText(record.model.name);
  }
});

test('components list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  for (const header of ['Component name', 'Equipment name', 'Category', 'Brand', 'Type', 'Special fields', 'Capacity', 'Country of origin', 'Year of manufacture', 'Note', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  for (const button of ['Create', 'Export', 'Filter', 'Optimize']) {
    await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
});

test('create button opens the component form with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/fleet\/components\/create/);
  await page.waitForTimeout(4000);
  for (const label of [/year of manufacture/i, /country of origin/i, /category/i, /brand/i, /type/i]) {
    await expect(page.getByLabel(label).first()).toBeVisible();
  }
  // Name, SKU and Serial are auto fields: disabled by design.
  await expect(page.getByPlaceholder('Category - Brand - Type - Serial')).toBeDisabled();
  await expect(page.getByPlaceholder('C0001').first()).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Save$/i })).toBeVisible();
});

test('component create edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await tenantCall(page, 'get', '/fleet/equipment_components?limit=10&page=1');
  const baselineTotal = (before.body as any)?.data?.meta?.total;
  const ts = Date.now().toString().slice(-8);
  await page.goto('/en/fleet/components/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const boxes = page.getByRole('combobox');
  await pickOption(page, boxes.nth(0), '2024');
  await pickOption(page, boxes.nth(1), 'Saudi Arabia');
  await pickOption(page, boxes.nth(2), 'QA Forklift');
  await pickOption(page, boxes.nth(3), 'QA Northline');
  await pickOption(page, boxes.nth(4), 'QA Electric 2.5T');
  // Name auto-composes from the picks.
  await expect(page.getByPlaceholder('Category - Brand - Type - Serial')).toHaveValue('QA Forklift-QA Northline-QA Electric 2.5T');
  await page.getByPlaceholder('00000..').fill('REF-' + ts);
  await page.getByPlaceholder('Capacity').fill('100');
  await page.locator('textarea[name="notes"]').fill('TEST note ' + ts);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_components', { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Save$/i }).click();
  const res = await create;
  expect(res, 'Component create produced no POST').not.toBeNull();
  expect(res!.ok(), `Component create POST HTTP ${res!.status()}`).toBeTruthy();
  await page.waitForTimeout(5000);
  const list = await tenantCall(page, 'get', '/fleet/equipment_components?limit=10&page=1');
  const created = ((list.body as any)?.data?.collection ?? []).find((r: any) => (r.ref_number ?? '') === 'REF-' + ts);
  expect(created, 'created component must be listed by the API').toBeTruthy();
  // Serial suffix is a server sequence (C0001, C0002, ...) that does NOT
  // reset when a record is deleted — assert the pattern, not an exact value.
  expect(created.name).toMatch(/^QA Forklift-QA Northline-QA Electric 2\.5T-C\d+$/);
  expect(created.sku).toMatch(/^QFL-QNL-QE25-C\d+$/);
  expect(created.capacity).toBe('100');
  expect(String(created.year_of_manufacture)).toBe('2024');
  expect(created.category_id).toBe(1);
  expect(created.brand_id).toBe(1);
  expect(created.model_id).toBe(1);
  // Row visible with the created record; row menu items.
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const row = rows(page).filter({ hasText: '#' + created.sku }).first();
  await expect(row, 'created row visible').toBeVisible({ timeout: 15000 });
  await expect(row).toContainText(created.name);
  await row.getByRole('button', { name: 'more', exact: true }).first().click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(items).toEqual(['Preview', 'Edit', 'Delete']);
  await page.keyboard.press('Escape');
  // Edit: change capacity + notes, Update PUT, verify via API.
  await page.goto(`/en/fleet/components/edit/${created.id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await expect(page.getByPlaceholder('Category - Brand - Type - Serial')).toHaveValue(created.name);
  await page.getByPlaceholder('Capacity').fill('200');
  await page.locator('textarea[name="notes"]').fill('TEST note EDIT-' + ts);
  const update = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipment_components/${created.id}`, { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Update$/i }).click();
  const upd = await update;
  expect(upd, 'Component edit produced no PUT').not.toBeNull();
  expect(upd!.ok(), `Component edit PUT HTTP ${upd!.status()}`).toBeTruthy();
  const afterEdit = await tenantCall(page, 'get', `/fleet/equipment_components/${created.id}`);
  expect((afterEdit.body as any)?.data?.capacity).toBe('200');
  // Delete via UI, fallback API.
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const delRow = rows(page).filter({ hasText: '#' + created.sku }).first();
  const menuBtn = delRow.getByRole('button', { name: 'more', exact: true }).first();
  let uiDeleted = false;
  if (await menuBtn.count()) {
    await menuBtn.click();
    await page.waitForTimeout(2000);
    const delItem = page.getByRole('menuitem', { name: /delete/i }).first();
    if (await delItem.count()) {
      const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipment_components/${created.id}`, { timeout: 60_000 }).catch(() => null);
      await delItem.click();
      await page.waitForTimeout(1500);
      const confirm = page.getByRole('button', { name: /^Delete$/i }).first();
      if (await confirm.count()) await confirm.click();
      const dres = await del;
      uiDeleted = !!dres && dres.ok();
    }
  }
  if (!uiDeleted) {
    const apiDel = await tenantCall(page, 'delete', `/fleet/equipment_components/${created.id}`);
    expect(apiDel.status, `API DELETE HTTP ${apiDel.status}`).toBeLessThan(300);
  }
  const final = await tenantCall(page, 'get', '/fleet/equipment_components?limit=10&page=1');
  expect((final.body as any)?.data?.meta?.total).toBe(baselineTotal);
});

const listResponse = (page: Page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_components' && r.request().method() === 'GET');

async function openFilter(page: Page) {
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const drawer = page.locator('.MuiDrawer-modal');
  await expect(drawer.getByRole('button', { name: 'Submit', exact: true })).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(2000);
  return drawer;
}

async function applyDrawerFilter(page: Page, comboIndex: number, pickText?: string) {
  const drawer = await openFilter(page);
  const combo = drawer.getByRole('combobox').nth(comboIndex);
  await combo.click();
  await page.waitForTimeout(2000);
  const options = page.getByRole('option');
  await expect(options.first(), `filter combo ${comboIndex} must offer options`).toBeVisible({ timeout: 15000 });
  let picked: string;
  if (pickText) { await options.filter({ hasText: pickText }).first().click(); picked = pickText; }
  else { picked = (await options.first().textContent()) ?? ''; await options.first().click(); }
  const pending = listResponse(page);
  await drawer.getByRole('button', { name: 'Submit', exact: true }).click();
  const result = await pending;
  expect(result.ok(), `Filter submit HTTP ${result.status()}`).toBeTruthy();
  return { result, picked, data: (await result.json()).data };
}

async function applyCapacityFilter(page: Page, value: string) {
  const drawer = await openFilter(page);
  await drawer.getByPlaceholder('Capacity').fill(value);
  const pending = listResponse(page);
  await drawer.getByRole('button', { name: 'Submit', exact: true }).click();
  const result = await pending;
  expect(result.ok(), `Capacity filter submit HTTP ${result.status()}`).toBeTruthy();
  return (await result.json()).data;
}

async function resetFilter(page: Page) {
  const drawer = await openFilter(page);
  const pending = listResponse(page);
  await drawer.getByRole('button', { name: 'Reset', exact: true }).click();
  const restored = await pending;
  expect(restored.ok(), `Filter reset HTTP ${restored.status()}`).toBeTruthy();
  return (await restored.json()).data;
}

async function matchFilter(page: Page, data: any, expected: any[]) {
  expect(data.meta.total).toBe(expected.length);
  expect(data.collection.map((r: any) => r.id).sort()).toEqual(expected.map((r: any) => r.id).sort());
  await expect(rows(page)).toHaveCount(expected.length);
  for (const record of data.collection) {
    await expect(rows(page).filter({ hasText: '#' + record.sku })).toHaveCount(1);
  }
}

async function assertReset(page: Page, baseline: any) {
  const restored = await resetFilter(page);
  expect(restored.collection.map((r: any) => r.id).sort()).toEqual(baseline.collection.map((r: any) => r.id).sort());
  await expect(rows(page)).toHaveCount(baseline.collection.length);
}

test('filter Type offers a named option (BUG 47)', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(0).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(options, 'Type filter must offer a named option (BUG 47)').toEqual(expect.arrayContaining([expect.stringContaining('QA Electric 2.5T')]));
});

test('filter Brand offers a named option (BUG 47)', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(1).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(options, 'Brand filter must offer a named option (BUG 47)').toEqual(expect.arrayContaining([expect.stringContaining('QA Northline')]));
});

test('filter Category matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 2, 'QA Forklift');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.category?.name === 'QA Forklift'));
  await assertReset(page, baseline);
});

test('filter Capacity matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const data = await applyCapacityFilter(page, '100');
  await matchFilter(page, data, baseline.collection.filter((r: any) => String(r.capacity) === '100'));
  await assertReset(page, baseline);
});

test('filter Year matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 3, '2024');
  await matchFilter(page, data, baseline.collection.filter((r: any) => String(r.year_of_manufacture) === '2024'));
  await assertReset(page, baseline);
});

test('filter Country matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 4, 'Saudi Arabia');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.country_of_origin_model?.name === 'Saudi Arabia'));
  await assertReset(page, baseline);
});

test('search matches the component name', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QA Forklift');
  await page.waitForTimeout(3000);
  await expect(rows(page)).toHaveCount(baseline.collection.filter((r: any) => (r.name ?? '').includes('QA Forklift')).length);
  await search.fill('');
  await page.waitForTimeout(3000);
  await expect(rows(page)).toHaveCount(baseline.collection.length);
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(rows(page)).toHaveCount(baseline.collection.length);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0/fleet/equipment_components' && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    if (await rows(page).count()) {
      await rows(page).last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(4000);
    }
    expect(extraPages).toEqual([]);
    await expect(rows(page)).toHaveCount(baseline.collection.length);
  } finally {
    page.off('request', onRequest);
  }
});
