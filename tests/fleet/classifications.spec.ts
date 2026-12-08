import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall, rows } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/settings/classifications';
const endpoint = '/fleet/fleet_classifications';

// Classifications screen map (verified live 2026-12-08, fleet-classifications-probe*.log):
// Route /en/fleet/settings/classifications ("Equipment Classifications List").
// API /fleet/fleet_classifications: bare API has 9 records (ids 1-9); the UI
// list request adds module_id=162 and returns total 0 — the list is ALWAYS
// empty (BUG 50). The create dialog sends module_id=15 and the created record
// gets model App\Models\Fleet\FleetSetting, so no record created here can ever
// appear in its own list either. Pre-existing fleet classification #1
// "QA Warehouse Handling" (model FleetSetting, used by equipment #1) is
// invisible here too. The other 8 records are inventory/finance models
// (Stocktaking, Scrap, Manufacturing, Internal transfer, Transfer
// deliveries/receipts, Sales return invoices, "App\Models\Category" #8 — the
// last IS its stored name, E2E fixture data, NOT a label bug).
// Columns: Name, Short code, Special fields no, Note, Action.
// Buttons: Create only (+ header notification bell with badge 8 — not a list
// control; pagination "0/0"). No Filter, Export, Optimize or Tree button.
// Search input present (placeholder "Search").
// Create is a modal dialog (URL does not change): "Create Equipment
// Classification" — Classification name *, Short Code *, Note, Special fields
// table (Add new / FIELD NAME / FIELD TYPE / REQUIRED / ALARMED / NOTIFY
// BEFORE (IN DAYS) / ACTION), Submit / Cancel. No row ever renders, so no row
// menu and no UI edit/delete path is testable.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after a dialog/combo opens before interacting.

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

async function createViaDialog(page: Page, name: string, code: string, note: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.getByPlaceholder('Name').fill(name);
  await dialog.getByPlaceholder('Code').fill(code);
  const noteBox = dialog.locator('textarea').first();
  if (await noteBox.count()) await noteBox.fill(note);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0' + endpoint, { timeout: 60_000 }).catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await create;
  expect(res, 'Classification create produced no POST').not.toBeNull();
  expect(res!.ok(), `Classification create POST HTTP ${res!.status()}`).toBeTruthy();
  const body = await res!.json().catch(() => null);
  await page.waitForTimeout(4000);
  return body?.data;
}

async function apiList(page: Page) {
  const res = await tenantCall(page, 'get', '/fleet/fleet_classifications?limit=50&page=1');
  return (res.body as any)?.data;
}

test('classifications list loads and shows the UI total', async ({ page }) => {
  test.setTimeout(180_000);
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(0);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '0/0' })).toBeVisible();
});

test('classifications list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  for (const header of ['Name', 'Short code', 'Special fields no', 'Note', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '0/0' })).toBeVisible();
});

test('create button opens the classification dialog with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Create Equipment Classification')).toBeVisible();
  for (const label of ['Classification name', 'Short Code', 'Note', 'Special fields']) {
    await expect(dialog.getByText(label, { exact: false }).first()).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Add new', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('classification create verify delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await apiList(page);
  const baselineTotal = before.meta.total;
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-CLASS-' + ts;
  const code = 'TCP' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, code, 'TEST note ' + ts);
    expect(created?.id, 'create response must carry the new id').toBeTruthy();
    createdId = created.id;
    // The model field comes back on the create response, not on the paginated
    // list records (list keys: id, is_archived, name, note, short_code,
    // custom_fields, settings) — assert it here, not on the list record.
    expect(created?.model).toBe('App\\Models\\Fleet\\FleetSetting');
    const after = await apiList(page);
    expect(after.meta.total).toBe(baselineTotal + 1);
    const record = after.collection.find((r: any) => r.id === createdId);
    expect(record, 'created classification must be listed by the API').toBeTruthy();
    expect(record.name).toBe(name);
    expect(record.short_code).toBe(code);
    const del = await tenantCall(page, 'delete', `/fleet/fleet_classifications/${createdId}`);
    expect(del.status, `API DELETE HTTP ${del.status}`).toBeLessThan(300);
    createdId = undefined;
    const final = await apiList(page);
    expect(final.meta.total).toBe(baselineTotal);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `/fleet/fleet_classifications/${createdId}`).catch(() => null);
    }
  }
});

test('settings list shows the fleet classification (BUG 50)', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await expect(rows(page).filter({ hasText: 'QA Warehouse Handling' })).toHaveCount(1);
});

test('created classification appears in its own list (BUG 50)', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-CLASS-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TCP' + ts, 'TEST note ' + ts);
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `/fleet/fleet_classifications/${createdId}`).catch(() => null);
    }
  }
});

test('search finds the fleet classification (BUG 50)', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QA Warehouse');
  await page.waitForTimeout(4000);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('QA Warehouse Handling');
});

test('pagination shows 0 of 0 and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  expect(baseline.meta.total).toBe(0);
  await expect(page.getByRole('button', { name: '0/0' })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0' + endpoint && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.waitForTimeout(3000);
    expect(extraPages).toEqual([]);
    await expect(rows(page)).toHaveCount(0);
  } finally {
    page.off('request', onRequest);
  }
});
