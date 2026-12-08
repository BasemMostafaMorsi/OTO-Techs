import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall, pickOption } from './fleet-helpers';

// Records rows have NO "more" row-menu button — the Action cell holds a
// single edit icon button. Count/find rows via tbody tr that contain a
// button: with 0 records the tbody still renders ONE empty-state tr, so a
// bare 'tbody tr' count is 1, not 0 (run2 lesson — 7 tests failed on it).
const recordRows = (page: Page) => page.locator('tbody tr').filter({ has: page.getByRole('button').first() });

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/records';
const endpoint = '/fleet/equipment_records';

// Records screen map (verified live 2026-12-07, fleet-records-probe*.log):
// Route /en/fleet/records, API /fleet/equipment_records, live total 0.
// "Records (hour meter)" — one row per equipment meter reading.
// Columns: Date, Equipment name, Hour meter, By, Action.
// Buttons: Create, Export, Filter, Optimize; pagination label "total/total".
// Filter drawer (order): Date range (DD/MM/YYYY DD/MM/YYYY), 0 Equipment,
// 1 Classification (class_id), 2 Category, 3 Brand, 4 Type (model_id),
// 5 By (generated_by: Manual / Service center / GPS) — plus Submit / Reset.
// No Tree button — no Tree test applies. No module-like checkboxes here.
// Drawer sources on open: /fleet/all_brands, /fleet/all_fleet_categories,
// /fleet/all_fleet_classifications, /fleet/all_models.
// NOTE: the Classification filter offers "App\Models\Category" — that IS the
// stored name of classification #8 (created 30-11-2026, E2E fixture data),
// not a missing-label rendering bug; do not report it as one.
// Create form (/en/fleet/records/create): Date* (MM/DD/YYYY), SKU (disabled
// auto, = equipment SKU after pick), Equipment name* (combobox, 3 options),
// Location (disabled auto "Service center"), Service center name (disabled
// auto "Master Service Center"), Hour Meter (disabled combobox, auto "Hour"
// after pick — unit, not a value), Value* (the meter reading), plus an
// "Additional Records Information" collapsible with Record name + Value rows.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 48 (High): the edit form pre-fills Date with the stored datetime
// ("2026-12-07 21:24:39") and Update returns HTTP 422 "The date does not
// match the format Y-m-d" unless the date is re-picked from the calendar
// (typing the date does NOT fix it). Row Action is a single edit icon —
// there is NO row menu and NO Delete button anywhere in the UI (list or
// edit page); delete exists only via API (DELETE 200). The lifecycle test
// deletes via the API fallback and notes this as an observation.
// NOTE: UI record creation mutates equipment #1's total_age_value (first UI
// record set it to its own value; a second set it to 24666682.00 — the
// create handler adds value-minus-previous-record-value) and deleting the
// record does NOT revert it; API-created records do not touch it. Records
// total is back to 0 but eq #1 total_age_value is left at 24666682.00 —
// flagged to the parent, NOT restored here (live record, do-not-touch).

function todayMDY() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}/${dd}/${d.getFullYear()}`;
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('records list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  await expect(recordRows(page)).toHaveCount(data.collection.length);
  for (const record of data.collection) {
    const name = record.equipment?.name ?? record.equipment_name ?? '';
    if (name) await expect(recordRows(page).filter({ hasText: name }).first()).toBeVisible();
  }
});

test('records list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  for (const header of ['Date', 'Equipment name', 'Hour meter', 'By', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  for (const button of ['Create', 'Export', 'Filter', 'Optimize']) {
    await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
});

test('create button opens the record form with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/fleet\/records\/create/);
  await page.waitForTimeout(4000);
  for (const label of [/date/i, /equipment name/i, /hour meter/i, /value/i]) {
    await expect(page.getByLabel(label).first()).toBeVisible();
  }
  // SKU is an auto field: disabled by design.
  await expect(page.locator('input[name="sku"]')).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Save$/i })).toBeVisible();
});

test('record create edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await tenantCall(page, 'get', '/fleet/equipment_records?limit=10&page=1');
  const baselineTotal = (before.body as any)?.data?.meta?.total;
  const ts = Date.now().toString().slice(-8);
  const reading = '1234' + ts.slice(-4);
  await page.goto('/en/fleet/records/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.getByPlaceholder('MM/DD/YYYY').fill(todayMDY());
  // Filling the date opens the calendar popup and leaves it open, covering
  // the form — dismiss it before touching the comboboxes (test-side fix).
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
  const boxes = page.getByRole('combobox');
  await pickOption(page, boxes.nth(0), 'QA Forklift-QA Northline-QA Electric 2.5T-QWH0001');
  // Location / service center / Hour unit auto-fill from the equipment.
  await expect(page.locator('input[name="location"]')).toHaveValue('Service center');
  await expect(page.locator('input[name="service_center_name"]')).toHaveValue('Master Service Center');
  await expect(page.locator('input[name="sku"]')).toHaveValue('QWH1');
  await page.locator('input[name="value"]').fill(reading);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_records', { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Save$/i }).click();
  const res = await create;
  expect(res, 'Record create produced no POST').not.toBeNull();
  expect(res!.ok(), `Record create POST HTTP ${res!.status()}`).toBeTruthy();
  console.log('CREATE_POST_BODY=' + (res!.request().postData() ?? ''));
  await page.waitForTimeout(5000);
  const list = await tenantCall(page, 'get', '/fleet/equipment_records?limit=10&page=1');
  const created = ((list.body as any)?.data?.collection ?? []).find((r: any) => String(r.value ?? r.hour_meter_value ?? '') === reading);
  expect(created, 'created record must be listed by the API').toBeTruthy();
  expect(String(created.equipment_id ?? created.equipment?.id ?? '')).toBe('1');
  const eqAfterCreate = await tenantCall(page, 'get', '/fleet/equipments/1');
  console.log('EQ_TOTAL_AFTER_CREATE=' + (eqAfterCreate.body as any)?.data?.total_age_value);
  // Row visible with the created record; Action cell is a single edit icon.
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const row = recordRows(page).filter({ hasText: 'QWH0001' }).first();
  await expect(row, 'created row visible').toBeVisible({ timeout: 15000 });
  await expect(row).toContainText(reading);
  await expect(row.getByRole('button').first(), 'row must offer an edit button').toBeVisible();
  // Edit via the row's edit button: change the reading, Update PUT, verify.
  await row.getByRole('button').first().click();
  await page.waitForTimeout(6000);
  await expect(page).toHaveURL(/\/fleet\/records\/edit\//);
  // BUG 48 workaround (edit page only): the form pre-fills the date with the
  // stored datetime ("2026-12-07 21:24:39") and Update 422s unless the date
  // is re-picked from the calendar — typing the date does NOT fix it
  // (probe7), clicking the "Today" preset DOES (probe9). The lifecycle uses
  // the preset so the rest of the flow is verified; the defect itself is
  // covered by the dedicated BUG 48 test below, which fails as written.
  await page.getByPlaceholder('MM/DD/YYYY').click();
  await page.waitForTimeout(2000);
  await page.getByText('Today', { exact: true }).first().click();
  await page.waitForTimeout(1000);
  await page.keyboard.press('Escape');
  const newReading = '9876' + ts.slice(-4);
  await page.locator('input[name="value"]').fill(newReading);
  const update = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipment_records/${created.id}`, { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Update$/i }).click();
  const upd = await update;
  expect(upd, 'Record edit produced no PUT').not.toBeNull();
  expect(upd!.ok(), `Record edit PUT HTTP ${upd!.status()}`).toBeTruthy();
  const afterEdit = await tenantCall(page, 'get', `/fleet/equipment_records/${created.id}`);
  expect(String((afterEdit.body as any)?.data?.value ?? (afterEdit.body as any)?.data?.hour_meter_value ?? '')).toBe(newReading);
  // Delete via the edit page's Delete button if present, else API fallback.
  await page.goto(`/en/fleet/records/edit/${created.id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const delBtn = page.getByRole('button', { name: /^Delete$/i }).first();
  let uiDeleted = false;
  if (await delBtn.count()) {
    const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipment_records/${created.id}`, { timeout: 60_000 }).catch(() => null);
    await delBtn.click();
    await page.waitForTimeout(1500);
    const confirm = page.getByRole('button', { name: /^Delete$/i }).first();
    if (await confirm.count()) await confirm.click();
    const dres = await del;
    uiDeleted = !!dres && dres.ok();
  }
  if (!uiDeleted) {
    const apiDel = await tenantCall(page, 'delete', `/fleet/equipment_records/${created.id}`);
    expect(apiDel.status, `API DELETE HTTP ${apiDel.status}`).toBeLessThan(300);
  }
  const final = await tenantCall(page, 'get', '/fleet/equipment_records?limit=10&page=1');
  expect((final.body as any)?.data?.meta?.total).toBe(baselineTotal);
  const eqAfterDelete = await tenantCall(page, 'get', '/fleet/equipments/1');
  console.log('EQ_TOTAL_AFTER_DELETE=' + (eqAfterDelete.body as any)?.data?.total_age_value);
});

const listResponse = (page: Page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_records' && r.request().method() === 'GET');

test('record edit Update without re-picking the date fails (BUG 48)', async ({ page }) => {
  test.setTimeout(180_000);
  const created = await tenantCall(page, 'post', '/fleet/equipment_records', { equipment_id: 1, date: '2026-12-07', value: 11111, is_active: 1 });
  const recId = (created.body as any)?.data?.id;
  expect(recId, 'API create must return an id').toBeTruthy();
  try {
    await page.goto(`/en/fleet/records/edit/${recId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await page.locator('input[name="value"]').fill('22222');
    const upd = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/v1.0/fleet/equipment_records/${recId}`, { timeout: 60_000 }).catch(() => null);
    await page.getByRole('button', { name: /^Update$/i }).click();
    const res = await upd;
    expect(res, 'Record edit produced no PUT').not.toBeNull();
    expect(res!.ok(), `Record edit PUT HTTP ${res!.status()} (BUG 48)`).toBeTruthy();
  } finally {
    await tenantCall(page, 'delete', `/fleet/equipment_records/${recId}`);
  }
});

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
  await expect(recordRows(page)).toHaveCount(expected.length);
}

async function assertReset(page: Page, baseline: any) {
  const restored = await resetFilter(page);
  expect(restored.collection.map((r: any) => r.id).sort()).toEqual(baseline.collection.map((r: any) => r.id).sort());
  await expect(recordRows(page)).toHaveCount(baseline.collection.length);
}

test('filter Equipment offers named options', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(0).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(options, 'Equipment filter must offer named options').toEqual(expect.arrayContaining([expect.stringContaining('QWH0001')]));
});

test('filter Classification offers options', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(1).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  expect(options.length, 'Classification filter must offer options').toBeGreaterThan(0);
  expect(options, 'Classification filter must offer QA Warehouse Handling').toEqual(expect.arrayContaining(['QA Warehouse Handling']));
});

test('filter Category matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 2, 'QA Forklift');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.category?.name === 'QA Forklift' || r.equipment?.category?.name === 'QA Forklift'));
  await assertReset(page, baseline);
});

test('filter Brand matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 3, 'QA Northline');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.brand?.name === 'QA Northline' || r.equipment?.brand?.name === 'QA Northline'));
  await assertReset(page, baseline);
});

test('filter Type matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 4, 'QA Electric 2.5T');
  await matchFilter(page, data, baseline.collection.filter((r: any) => r.model?.name === 'QA Electric 2.5T' || r.equipment?.model?.name === 'QA Electric 2.5T'));
  await assertReset(page, baseline);
});

test('filter By matches baseline and Reset', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const { data } = await applyDrawerFilter(page, 5, 'Manual');
  await matchFilter(page, data, baseline.collection.filter((r: any) => (r.generated_by ?? r.by ?? '') === 'Manual' || String(r.generated_by ?? '') === '0'));
  await assertReset(page, baseline);
});

test('search matches the equipment name', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QWH0001');
  await page.waitForTimeout(3000);
  await expect(recordRows(page)).toHaveCount(baseline.collection.filter((r: any) => ((r.equipment?.name ?? '') as string).includes('QWH0001')).length);
  await search.fill('');
  await page.waitForTimeout(3000);
  await expect(recordRows(page)).toHaveCount(baseline.collection.length);
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(recordRows(page)).toHaveCount(baseline.collection.length);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0/fleet/equipment_records' && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    if (await recordRows(page).count()) {
      await recordRows(page).last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(4000);
    }
    expect(extraPages).toEqual([]);
    await expect(recordRows(page)).toHaveCount(baseline.collection.length);
  } finally {
    page.off('request', onRequest);
  }
});
