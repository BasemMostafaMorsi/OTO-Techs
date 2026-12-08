import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall, Locator } from './fleet-helpers';

// Alarms rows have a "more" row-menu button (Change status / Update) —
// with 0 records the tbody still renders ONE empty-state tr, so count/find
// rows via tbody tr that contain a button (records run2 lesson).
const alarmRows = (page: Page) => page.locator('tbody tr').filter({ has: page.getByRole('button').first() });

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/alarms';
const endpoint = '/fleet/alarms';

// Alarms screen map (verified live 2026-12-08, fleet-alarms-probe*.log):
// Route /en/fleet/alarms, API /fleet/alarms, live total 0 (unchanged since
// the 2026-12-07 Fleet exploration). Columns: Name, Door No, Plate No,
// Alarm name, Expire date, Alarm date, Type, Status, Last completed,
// Completion duration, Assigned to, Action. (Optimize can also show
// Classification, Category, Brand, EQU Type, Last Action By.) Buttons:
// Export, Filter, Optimize; pagination label "total/total"; Search input
// present. NO Create button on the list and the /create route renders a
// blank page (no form, no inputs, no buttons) — alarms cannot be created
// through the UI. No Tree button — no Tree test applies. The 7 module-like
// checkboxes on the list (Company profile, Contact, Product and service,
// Accounts, Sales invoice, Purchase invoice, Reports overview) have unclear
// semantics and are NOT tested (same observation as the Fleet list).
// Filter drawer (labels in order): Status checkboxes (Pending, Under
// Process, Pending Finance, Pending Maintenance, Pending Aramco, No Need,
// Completed), then 6 comboboxes — 0 Type (validity: Need to action / Valid
// / Expired), 1 Classification (class_id), 2 Category, 3 Brand, 4 EQU Type
// (model_id), 5 Assign to (assigned_user_id) — plus Submit / Reset.
// Drawer sources on open: /fleet/all_fleet_classifications,
// /fleet/all_fleet_categories, /fleet/all_brands, /fleet/all_models,
// /fleet/all_alarms?groupBy=assigned_user_id.
// NOTE: the Classification filter offers "App\Models\Category" — that IS
// the stored name of classification #8 (created 30-11-2026, E2E fixture
// data), not a missing-label rendering bug; do not report it as one.
// NOTE: the Assign-to filter offers 0 options because its source
// /fleet/all_alarms?groupBy=assigned_user_id returns data: [] (no alarms
// exist, so nobody is assigned) — expected behaviour, NOT a defect.
// Row Action menu (from the page JS bundle — untestable with 0 records):
// Change status + Update only; NO Preview, NO Delete. The Update dialog
// edits {value (expire date, Y-m-d), status, assigned_user_id, notes} and
// PUTs /fleet/alarms/{id}; Change status PUTs
// /fleet/alarms/{id}/change_status; Tracking opens a dialog via
// GET /fleet/alarms/{id}. The frontend API client has NO store/create
// method for alarms.
// WITHDRAWN 2026-12-08 at Basem's word: alarms are system-generated, not
// manually created — no Create button and no store/create method are by
// design. POST /fleet/alarms returning 500 on manual calls is therefore
// not a defect; the manual-create test was removed (was BUG 49).

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

test('alarms list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  await expect(alarmRows(page)).toHaveCount(data.collection.length);
  await expect(page.getByRole('button', { name: `${data.meta.total}/${data.meta.total}` })).toBeVisible();
});

test('alarms list shows the expected columns and buttons, and no Create', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  for (const header of ['Name', 'Door No', 'Plate No', 'Alarm name', 'Expire date', 'Alarm date', 'Type', 'Status', 'Last completed', 'Completion duration', 'Assigned to', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  for (const button of ['Export', 'Filter', 'Optimize']) {
    await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(page.getByPlaceholder(/search/i)).toBeVisible();
  // No Create button anywhere on the list, and no Tree button either.
  expect(await page.getByRole('button', { name: 'Create', exact: true }).count()).toBe(0);
  expect(await page.getByRole('button', { name: 'Tree', exact: true }).count()).toBe(0);
});

test('alarms create route renders no form', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/en/fleet/alarms/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  expect(await page.locator('input').count()).toBe(0);
  expect(await page.getByRole('button', { name: /^Save$/i }).count()).toBe(0);
});

async function openFilter(page: Page) {
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const drawer = page.locator('.MuiDrawer-modal');
  await expect(drawer.getByRole('button', { name: 'Submit', exact: true })).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(2000);
  return drawer;
}

async function comboOptions(page: Page, drawer: Locator, index: number) {
  await drawer.getByRole('combobox').nth(index).click();
  await page.waitForTimeout(2000);
  const options = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  return options;
}

const listResponse = (page: Page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1.0/fleet/alarms' && r.request().method() === 'GET');

async function submitFilter(page: Page, drawer: Locator) {
  const pending = listResponse(page);
  await drawer.getByRole('button', { name: 'Submit', exact: true }).click();
  const result = await pending;
  expect(result.ok(), `Filter submit HTTP ${result.status()}`).toBeTruthy();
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

test('filter Type offers validity options', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 0);
  expect(options).toEqual(expect.arrayContaining(['Need to action', 'Valid', 'Expired']));
});

test('filter Classification offers options', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 1);
  expect(options.length, 'Classification filter must offer options').toBeGreaterThan(0);
  expect(options).toEqual(expect.arrayContaining(['QA Warehouse Handling']));
});

test('filter Category offers options', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 2);
  expect(options.length, 'Category filter must offer options').toBeGreaterThan(0);
  expect(options).toEqual(expect.arrayContaining(['QA Forklift']));
});

test('filter Brand offers a named option', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 3);
  expect(options).toEqual(expect.arrayContaining(['QA Northline']));
});

test('filter EQU Type offers a named option', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 4);
  expect(options).toEqual(expect.arrayContaining(['QA Electric 2.5T']));
});

test('filter Assign to offers no options because its source is empty', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  // The source itself returns no assigners — 0 options is expected here.
  const src = await tenantCall(page, 'get', '/fleet/all_alarms?groupBy=assigned_user_id');
  expect(src.status).toBe(200);
  expect((src.body as any)?.data).toEqual([]);
  const drawer = await openFilter(page);
  const options = await comboOptions(page, drawer, 5);
  expect(options).toEqual([]);
});

test('filter drawer shows the seven status checkboxes', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  for (const status of ['Pending', 'Under Process', 'Pending Finance', 'Pending Maintenance', 'Pending Aramco', 'No Need', 'Completed']) {
    await expect(drawer.getByText(status, { exact: true }).first()).toBeVisible();
  }
});

test('filter by status submits and Reset restores', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByText('Pending', { exact: true }).click();
  await page.waitForTimeout(500);
  const data = await submitFilter(page, drawer);
  expect(data.meta.total).toBe(baseline.collection.filter((r: any) => (r.status ?? '') === 'Pending').length);
  await expect(alarmRows(page)).toHaveCount(baseline.collection.filter((r: any) => (r.status ?? '') === 'Pending').length);
  const restored = await resetFilter(page);
  expect(restored.collection.map((r: any) => r.id).sort()).toEqual(baseline.collection.map((r: any) => r.id).sort());
  await expect(alarmRows(page)).toHaveCount(baseline.collection.length);
});

test('filter Category submits and Reset restores', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const drawer = await openFilter(page);
  await drawer.getByRole('combobox').nth(2).click();
  await page.waitForTimeout(2000);
  await page.getByRole('option', { name: 'QA Forklift' }).first().click();
  const data = await submitFilter(page, drawer);
  expect(data.meta.total).toBe(baseline.collection.filter((r: any) => r.category?.name === 'QA Forklift' || r.equipment?.category?.name === 'QA Forklift').length);
  await expect(alarmRows(page)).toHaveCount(baseline.collection.filter((r: any) => r.category?.name === 'QA Forklift' || r.equipment?.category?.name === 'QA Forklift').length);
  const restored = await resetFilter(page);
  expect(restored.collection.map((r: any) => r.id).sort()).toEqual(baseline.collection.map((r: any) => r.id).sort());
  await expect(alarmRows(page)).toHaveCount(baseline.collection.length);
});

test('search matches the alarm name', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('TEST Alarm');
  await page.waitForTimeout(3000);
  await expect(alarmRows(page)).toHaveCount(baseline.collection.filter((r: any) => ((r.name ?? '') as string).includes('TEST Alarm')).length);
  await search.fill('');
  await page.waitForTimeout(3000);
  await expect(alarmRows(page)).toHaveCount(baseline.collection.length);
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(alarmRows(page)).toHaveCount(baseline.collection.length);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0/fleet/alarms' && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.locator('tbody').last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(4000);
    expect(extraPages).toEqual([]);
    await expect(alarmRows(page)).toHaveCount(baseline.collection.length);
  } finally {
    page.off('request', onRequest);
  }
});
