import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/settings/categories';
const endpoint = '/fleet/fleet_categories';

// Categories screen map (verified live 2026-12-08, fleet-categories-probe*.log):
// Route /en/fleet/settings/categories ("Equipment Categories List"? page title
// reads via sidebar "Categories"). API /fleet/fleet_categories: bare API has 6
// records; the UI list filters parentable_type=3 and returns total 1 —
// #1 "QA Forklift" (short_code QFL). The other 5 records have
// parentable_type "4" (AUTO Category 47430152, "new type", "فئة آلية 50674899",
// "الرئيسيه", "AUTO Category 67745079").
// Record shape: id, parentable_type ("3" fleet / "4" other), is_active,
// category_translates {id, category_id, lang_code, name, short_code, note},
// custom_fields [].
// Columns: Name, Short code, Note, Action. Buttons: Create only (+ pagination
// "1/1"). No Filter, Export, Optimize or Tree button. Search input present.
// Row: name renders "QA Forklift#1", short code, note; Action has two icon
// buttons with NO aria-labels — tabler-edit (nth 0) and tabler-trash (nth 1).
// Create is a modal dialog (URL unchanged): "Create Equipment Category" —
// Category name *, Short Code *, Note, Submit / Cancel. Create POST sends
// {name, short_code, is_active: 1, parentable_type: "3", note} -> HTTP 200,
// and the created record DOES appear in its own list (unlike BUG 50).
// Edit is the same dialog as "Update Equipment Category", pre-filled; PUT
// /fleet/fleet_categories/{id} -> HTTP 200. IMPORTANT: wait for the dialog's
// record GET to settle before filling — filling too early gets wiped by the
// late fetch re-initialising the form (probe4 edit sent no PUT).
// Delete: trash -> confirm dialog "Delete equipment category / Are you sure
// to delete this equipment category ?" (Cancel / Delete) -> DELETE 200.
// Delete is a SOFT delete: record stays retrievable by id with is_active 0,
// but leaves both the bare and the filtered lists (totals restored).
// The dialogs contain a second empty-name textarea (value "x" in edit) — a
// rich-text artifact, observation only.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after a dialog/combo opens before interacting.

const catRows = (page: Page) => page.locator('tbody tr');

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
  await dialog.locator('input[name="name"]').fill(name);
  await dialog.locator('input[name="short_code"]').fill(code);
  await dialog.locator('textarea[name="note"]').fill(note);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0' + endpoint, { timeout: 60_000 }).catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await create;
  expect(res, 'Category create produced no POST').not.toBeNull();
  expect(res!.ok(), `Category create POST HTTP ${res!.status()}`).toBeTruthy();
  const body = await res!.json().catch(() => null);
  await page.waitForTimeout(4000);
  return body?.data;
}

async function apiList(page: Page, filtered: boolean) {
  const q = filtered ? '?limit=10&parentable_type=3&page=1' : '?limit=50&page=1';
  const res = await tenantCall(page, 'get', `/fleet/fleet_categories${q}`);
  return (res.body as any)?.data;
}

test('categories list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  // Baseline-relative: the UI total equals the count of parentable_type "3"
  // records in the bare API — never a hardcoded total (Fleet List drift
  // lesson: a hardcoded 1 broke when live data grew).
  const bare = await apiList(page, false);
  const expectedTotal = (bare.collection as any[]).filter((r) => String(r.parentable_type) === '3').length;
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(expectedTotal);
  await expect(catRows(page)).toHaveCount(expectedTotal);
  await expect(catRows(page).filter({ hasText: 'QA Forklift#1' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: `${expectedTotal}/${expectedTotal}` })).toBeVisible();
});

test('categories list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await apiList(page, true);
  await openList(page, path, endpoint);
  for (const header of ['Name', 'Short code', 'Note', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  for (const name of ['Filter', 'Export', 'Optimize', 'Tree']) {
    expect(await page.getByRole('button', { name, exact: true }).count(), `no ${name} button`).toBe(0);
  }
  await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();
});

test('create button opens the category dialog with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Create Equipment Category')).toBeVisible();
  for (const label of ['Category name', 'Short Code', 'Note']) {
    await expect(dialog.getByText(label, { exact: false }).first()).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('category create verify edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await apiList(page, true);
  const baselineTotal = before.meta.total;
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-CAT-' + ts;
  const code = 'TC' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, code, 'TEST note ' + ts);
    expect(created?.id, 'create response must carry the new id').toBeTruthy();
    createdId = created.id;
    expect(created?.parentable_type).toBe('3');
    // Appears in its own UI list (unlike BUG 50 classifications).
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(catRows(page).filter({ hasText: name })).toHaveCount(1);
    const after = await apiList(page, true);
    expect(after.meta.total).toBe(baselineTotal + 1);
    // Edit via the UI: wait for the dialog record GET to settle first, or the
    // late fetch wipes the fill (probe4).
    const row = catRows(page).filter({ hasText: name }).first();
    await row.locator('button').nth(0).click();
    const editDialog = page.locator('[role="dialog"]').first();
    await expect(editDialog).toBeVisible({ timeout: 15000 });
    const recordGet = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 30_000 }).catch(() => null);
    await recordGet;
    await page.waitForTimeout(1000);
    await expect(editDialog.locator('textarea[name="note"]')).toHaveValue('TEST note ' + ts);
    const put = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await editDialog.locator('textarea[name="note"]').fill('TEST note edited ' + ts);
    await editDialog.getByRole('button', { name: 'Submit', exact: true }).click();
    const putRes = await put;
    expect(putRes, 'Category edit produced no PUT').not.toBeNull();
    expect(putRes!.ok(), `Category edit PUT HTTP ${putRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    const afterEdit = await tenantCall(page, 'get', `/fleet/fleet_categories/${createdId}`);
    expect((afterEdit.body as any)?.data?.category_translates?.note).toBe('TEST note edited ' + ts);
    // Delete via the UI trash button + confirm dialog.
    const row2 = catRows(page).filter({ hasText: name }).first();
    await expect(row2).toBeVisible({ timeout: 15000 });
    const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await row2.locator('button').nth(1).click();
    const confirmDialog = page.locator('[role="dialog"]').first();
    await expect(confirmDialog).toBeVisible({ timeout: 15000 });
    await expect(confirmDialog.getByText('Are you sure to delete this equipment category ?')).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    const delRes = await del;
    expect(delRes, 'Category delete produced no DELETE').not.toBeNull();
    expect(delRes!.ok(), `Category delete DELETE HTTP ${delRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    createdId = undefined;
    await expect(catRows(page).filter({ hasText: name })).toHaveCount(0);
    const final = await apiList(page, true);
    expect(final.meta.total).toBe(baselineTotal);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `/fleet/fleet_categories/${createdId}`).catch(() => null);
    }
  }
});

test('created category appears in its own list', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-CAT-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TC' + ts, 'TEST note ' + ts);
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(catRows(page).filter({ hasText: name })).toHaveCount(1);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `/fleet/fleet_categories/${createdId}`).catch(() => null);
    }
  }
});

test('search finds the fleet category', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QA Forklift');
  await page.waitForTimeout(4000);
  await expect(catRows(page)).toHaveCount(1);
  await expect(catRows(page).first()).toContainText('QA Forklift#1');
  await search.fill('ZZZ-no-such-category');
  await page.waitForTimeout(4000);
  // Filter-based: some lists render an empty-state tbody row, so count rows
  // matching the name rather than bare rows.
  await expect(catRows(page).filter({ hasText: 'QA Forklift' })).toHaveCount(0);
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(catRows(page)).toHaveCount(baseline.meta.total);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0' + endpoint && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.waitForTimeout(3000);
    expect(extraPages).toEqual([]);
    await expect(catRows(page)).toHaveCount(baseline.meta.total);
  } finally {
    page.off('request', onRequest);
  }
});
