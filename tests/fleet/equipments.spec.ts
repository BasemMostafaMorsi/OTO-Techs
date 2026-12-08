import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall, rows, pickOption, fillEquipmentForm } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/equipments';
const endpoint = '/fleet/equipments';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('fleet list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(1);
  const record = data.collection[0];
  expect(record.id).toBe(1);
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row).toContainText(record.name);
  await expect(row).toContainText('#' + record.sku);
  await expect(row).toContainText(record.reference_number);
  await expect(row).toContainText('QA Warehouse Handling');
  await expect(row).toContainText('QA Forklift');
  await expect(row).toContainText('QA Northline');
  await expect(row).toContainText('QA Electric 2.5T');
  await expect(row).toContainText('Ready for work');
  await expect(row).toContainText('2500');
  await expect(row).toContainText('2024');
});

test('fleet list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  for (const header of ['NAME', 'REF', 'CLASSIFICATION', 'CATEGORY', 'BRAND', 'TYPE', 'STATUS', 'CAPACITY', 'YEAR OF MANUFACTURE', 'LOCATION NAME']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  for (const button of ['Create', 'Export', 'Filter', 'Optimize']) {
    await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: '1/1' })).toBeVisible();
});

test('create button opens the equipment form with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/fleet\/equipments\/create/);
  await page.waitForTimeout(4000);
  for (const label of [/year of manufacture/i, /classification/i, /hour meter/i, /fuel type/i, /ownership type/i, /equipment serial no/i, /category/i, /brand/i, /type/i]) {
    await expect(page.getByLabel(label).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: /^Save$/i })).toBeVisible();
});

test('owned equipment create edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await tenantCall(page, 'get', '/fleet/equipments?limit=20&page=1');
  const baselineTotal = (before.body as any)?.data?.meta?.total;
  const ts = Date.now().toString().slice(-8);
  const serial = 'TEST-SERIAL-' + ts;
  await page.goto('/en/fleet/equipments/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const boxes = await fillEquipmentForm(page, serial);
  await pickOption(page, boxes.nth(4), 'Owned');
  await page.waitForTimeout(2000);
  // "Owner by" is a FREE-TEXT field (BUG 43 withdrawn 2026-12-07: typing a
  // name + Save creates the equipment; it offers no options by design).
  const ownerBy = page.getByLabel(/owner by/i).first();
  await expect(ownerBy, 'Owner by field must appear for Owned').toBeVisible();
  await ownerBy.fill('TEST-OWNER-' + ts);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipments', { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Save$/i }).click();
  const res = await create;
  expect(res, 'Equipment create produced no POST (Owner by cannot be satisfied — BUG 43)').not.toBeNull();
  expect(res!.ok(), `Equipment create POST HTTP ${res!.status()}`).toBeTruthy();
  await page.waitForTimeout(5000);
  const list = await tenantCall(page, 'get', '/fleet/equipments?limit=20&page=1');
  const created = ((list.body as any)?.data?.collection ?? []).find((r: any) => (r.serial_no ?? '') === serial);
  expect(created, 'created equipment must be listed by the API').toBeTruthy();
  // Edit: classification must be editable (BUG 44) and the serial must be the typed one.
  await page.goto(`/en/fleet/equipments/edit/${created.id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const editBoxes = page.getByRole('combobox');
  // Classification is LOCKED on the edit page by design (BUG 44 withdrawn
  // 2026-12-07: Basem confirmed it is intentional, like BUG 6 COA depth).
  expect(await editBoxes.nth(1).isDisabled(), 'Classification must be locked on the edit page by design (BUG 44 withdrawn)').toBe(true);
  expect(await page.getByLabel(/equipment serial no/i).inputValue()).toBe(serial);
  await page.getByLabel(/chassis no/i).fill('TEST-CHASSIS-EDIT-' + ts);
  const update = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipments/${created.id}`, { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Update$/i }).click();
  const upd = await update;
  expect(upd, 'Equipment edit produced no PUT').not.toBeNull();
  expect(upd!.ok(), `Equipment edit PUT HTTP ${upd!.status()}`).toBeTruthy();
  // Delete via UI, fallback API.
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const row = rows(page).filter({ hasText: created.name }).first();
  const menuBtn = row.getByRole('button', { name: 'more', exact: true }).first();
  let uiDeleted = false;
  if (await menuBtn.count()) {
    await menuBtn.click();
    await page.waitForTimeout(2000);
    const delItem = page.getByRole('menuitem', { name: /delete/i }).first();
    if (await delItem.count()) {
      const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipments/${created.id}`, { timeout: 60_000 }).catch(() => null);
      await delItem.click();
      await page.waitForTimeout(1500);
      const confirm = page.getByRole('button', { name: /^Delete$/i }).first();
      if (await confirm.count()) await confirm.click();
      const dres = await del;
      uiDeleted = !!dres && dres.ok();
    }
  }
  if (!uiDeleted) {
    const apiDel = await tenantCall(page, 'delete', `/fleet/equipments/${created.id}`);
    expect(apiDel.status, `API DELETE HTTP ${apiDel.status}`).toBeLessThan(300);
  }
  const final = await tenantCall(page, 'get', '/fleet/equipments?limit=20&page=1');
  expect((final.body as any)?.data?.meta?.total).toBe(baselineTotal);
});

test('search matches the equipment name', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QA Forklift');
  await page.waitForTimeout(3000);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('QA Forklift');
});

// --- Fleet List coverage added 2026-12-07 (filters / row menu / pagination) ---
// Filter drawer (verified live in fleet-coverage-probe*.log): 13 comboboxes in
// this order — 0 Status, 1 Classification, 2 Category, 3 Brand, 4 Type,
// 5 Service center, 6 Customer, 7 Project, 8 Division, 9 Driver,
// 10 Ownership type, 11 Fuel type, 12 Location — plus Submit / Reset and an
// "Is attached equipment" checkbox. There is NO Tree button on this list
// (unlike the CRM lists), so no Tree test applies here.
// Live baseline at write time: 2 equipments [1, 3]; id 1 (Owned, Electric,
// QA Warehouse Handling, at Master Service Center), id 3 (Leasing, Gas,
// "Sales return invoices", at Master Service Center). Neither has a customer,
// project or driver; neither is attached. All expectations below are computed
// from the fetched baseline, not hardcoded ids, so they survive live-data
// changes. BUG 19 lesson: wait ~2 s after the drawer/combo opens before
// clicking; BUG 34 lesson: options need a settle wait after becoming visible.

const listResponse = (page: Page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1.0/fleet/equipments' && r.request().method() === 'GET');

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

test('filter Status matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const ready = await applyDrawerFilter(page, 0, 'Ready for work');
  await matchFilter(page, ready.data, baseline.collection.filter((r: any) => r.status === 4));
  await assertReset(page, baseline);
  const broken = await applyDrawerFilter(page, 0, 'Breakdown');
  await matchFilter(page, broken.data, []);
  await assertReset(page, baseline);
});

test('filter Classification matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const wh = await applyDrawerFilter(page, 1, 'QA Warehouse Handling');
  await matchFilter(page, wh.data, baseline.collection.filter((r: any) => r.classification?.name === 'QA Warehouse Handling'));
  await assertReset(page, baseline);
  const sri = await applyDrawerFilter(page, 1, 'Sales return invoices');
  await matchFilter(page, sri.data, baseline.collection.filter((r: any) => r.classification?.name === 'Sales return invoices'));
  await assertReset(page, baseline);
});

test('filter Category matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 2, 'QA Forklift');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.category?.name === 'QA Forklift'));
  await assertReset(page, baseline);
});

test('filter Brand matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 3, 'QA Northline');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.brand?.name === 'QA Northline'));
  await assertReset(page, baseline);
});

test('filter Type matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 4, 'QA Electric 2.5T');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.model?.name === 'QA Electric 2.5T'));
  await assertReset(page, baseline);
});

test('filter Service center matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 5, 'Master Service Center');
  await matchFilter(page, data, baseline.collection);
  await assertReset(page, baseline);
});

test('filter Customer matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 6);
  await matchFilter(page, data, []);
  await assertReset(page, baseline);
});

test('filter Project matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 7);
  await matchFilter(page, data, []);
  await assertReset(page, baseline);
});

test('filter Division offers options (BUG 46)', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(8).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(options, 'Division filter must offer at least one option (BUG 46)').not.toHaveLength(0);
});

test('filter Driver matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 9);
  await matchFilter(page, data, []);
  await assertReset(page, baseline);
});

// Ownership codes verified live (fleet-coverage-probe8.log): a UI create with
// Leasing stores ownership_type=1, and the filter submits the same codes —
// Owned=0, Leasing=1, Rented=2.
test('filter Ownership type matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const owned = await applyDrawerFilter(page, 10, 'Owned');
  await matchFilter(page, owned.data, baseline.collection.filter((r: any) => r.ownership_type === 0));
  await assertReset(page, baseline);
  const leased = await applyDrawerFilter(page, 10, 'Leasing');
  await matchFilter(page, leased.data, baseline.collection.filter((r: any) => r.ownership_type === 1));
  await assertReset(page, baseline);
  const rented = await applyDrawerFilter(page, 10, 'Rented');
  await matchFilter(page, rented.data, baseline.collection.filter((r: any) => r.ownership_type === 2));
  await assertReset(page, baseline);
});

test('filter Fuel type matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const electric = await applyDrawerFilter(page, 11, 'Electric');
  await matchFilter(page, electric.data, baseline.collection.filter((r: any) => r.fuel_type === 2));
  await assertReset(page, baseline);
  const gas = await applyDrawerFilter(page, 11, 'Gas');
  await matchFilter(page, gas.data, baseline.collection.filter((r: any) => r.fuel_type === 4));
  await assertReset(page, baseline);
});

test('filter Location matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const center = await applyDrawerFilter(page, 12, 'Service center');
  await matchFilter(page, center.data, baseline.collection);
  await assertReset(page, baseline);
  const project = await applyDrawerFilter(page, 12, 'Project');
  await matchFilter(page, project.data, []);
  await assertReset(page, baseline);
});

test('filter Is attached equipment matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('checkbox', { name: 'Is attached equipment' }).check();
  const pending = listResponse(page);
  await drawer.getByRole('button', { name: 'Submit', exact: true }).click();
  const result = await pending;
  expect(result.ok()).toBeTruthy();
  await matchFilter(page, (await result.json()).data, []);
  await assertReset(page, baseline);
});

test('row menu offers Preview Edit Suspend Change status Sold out Delete', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const row = rows(page).filter({ hasText: '#QWH1' }).first();
  await row.getByRole('button', { name: 'more', exact: true }).first().click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(items).toEqual(['Preview', 'Edit', 'Suspend', 'Change status', 'Sold out', 'Delete']);
  await page.keyboard.press('Escape');
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(rows(page)).toHaveCount(baseline.collection.length);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0/fleet/equipments' && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await rows(page).last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(4000);
    expect(extraPages).toEqual([]);
    await expect(rows(page)).toHaveCount(baseline.collection.length);
  } finally {
    page.off('request', onRequest);
  }
});
