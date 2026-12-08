import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/settings/types';
const endpoint = '/fleet/models';

// Types screen map (verified live 2026-12-08, fleet-types-probe.log):
// Route /en/fleet/settings/types ("Equipment Types List"? page title reads
// via sidebar "Types"). API /fleet/models (NOT /fleet/fleet_types —
// /fleet/models is the endpoint the list itself requests):
// bare API total 1 — #1 "QA Electric 2.5T" (short_code QE25, note null).
// The UI list requests GET /fleet/models?limit=10&page=1 with NO filter
// param, so UI total == bare total: the BUG 50 pattern (list filter vs
// create mismatch, always-empty list) does NOT repeat here — unlike
// Classifications, and like Categories and Brands.
// Record shape: id, is_active, model_translates {id, equipment_type_id,
// lang_code, name, short_code, note}.
// Columns: Name, Short code, Note, Action. Buttons: Create only (+ pagination
// "1/1"). No Filter, Export, Optimize or Tree button. Search input present.
// Row: name renders "QA Electric 2.5T#1", short code, note; Action has two
// icon buttons with NO aria-labels — tabler-edit (nth 0) and tabler-trash
// (nth 1).
// Create is a modal dialog (URL unchanged): "Create Equipment Type" —
// Type name *, Short Code *, Note, Submit / Cancel. Create POST sends
// {name, short_code, is_active: 1, note} -> HTTP 200, and the created record
// DOES appear in its own list (unlike BUG 50). NOTE: the create response
// body is {"data": null, ...} — no id — so the spec resolves the new id from
// the API list by name after create.
// Edit is the same dialog as "Update Equipment Type", pre-filled; PUT
// /fleet/models/{id} -> HTTP 200. IMPORTANT: wait for the dialog's record
// GET to settle before filling — filling too early gets wiped by the late
// fetch re-initialising the form (Categories probe4 lesson).
// Delete: trash -> confirm dialog "Delete equipment type / Are you sure
// to delete this equipment type ?" (Cancel / Delete) -> DELETE 200.
// Delete is a SOFT delete: record stays retrievable by id with is_active 0,
// but leaves both the bare and the filtered lists (totals restored).
// The dialogs contain a second empty-name textarea (value "x" in edit) — a
// rich-text artifact, observation only.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after a dialog/combo opens before interacting.

const typeRows = (page: Page) => page.locator('tbody tr');

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

async function apiList(page: Page) {
  const res = await tenantCall(page, 'get', `${endpoint}?limit=50&page=1`);
  return (res.body as any)?.data;
}

async function findByName(page: Page, name: string) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const data = await apiList(page);
    const found = ((data?.collection ?? []) as any[]).find((r) => r.model_translates?.name === name);
    if (found) return found;
    await page.waitForTimeout(5000);
  }
  return null;
}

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
  expect(res, 'Type create produced no POST').not.toBeNull();
  expect(res!.ok(), `Type create POST HTTP ${res!.status()}`).toBeTruthy();
  await page.waitForTimeout(4000);
  // The create response carries no id (data: null) — resolve via the API list.
  const created = await findByName(page, name);
  expect(created, `created type ${name} must appear in the API list`).not.toBeNull();
  return created;
}

test('types list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  // Baseline-relative: the UI total equals the bare API total — never a
  // hardcoded total (Fleet List drift lesson: a hardcoded 1 broke when live
  // data grew).
  const bare = await apiList(page);
  const expectedTotal = bare.meta.total;
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(expectedTotal);
  await expect(typeRows(page)).toHaveCount(expectedTotal);
  await expect(typeRows(page).filter({ hasText: 'QA Electric 2.5T#1' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: `${expectedTotal}/${expectedTotal}` })).toBeVisible();
});

test('types list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await apiList(page);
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

test('create button opens the type dialog with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Create Equipment Type')).toBeVisible();
  for (const label of ['Type name', 'Short Code', 'Note']) {
    await expect(dialog.getByText(label, { exact: false }).first()).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('type create verify edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await apiList(page);
  const baselineTotal = before.meta.total;
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-TYPE-' + ts;
  const code = 'TT' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, code, 'TEST note ' + ts);
    expect(created?.id, 'create must resolve to a record with an id').toBeTruthy();
    createdId = created.id;
    // Appears in its own UI list (unlike BUG 50 classifications).
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(typeRows(page).filter({ hasText: name })).toHaveCount(1);
    const after = await apiList(page);
    expect(after.meta.total).toBe(baselineTotal + 1);
    // Edit via the UI: wait for the dialog record GET to settle first, or the
    // late fetch wipes the fill (Categories probe4 lesson).
    const row = typeRows(page).filter({ hasText: name }).first();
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
    expect(putRes, 'Type edit produced no PUT').not.toBeNull();
    expect(putRes!.ok(), `Type edit PUT HTTP ${putRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    const afterEdit = await tenantCall(page, 'get', `${endpoint}/${createdId}`);
    expect((afterEdit.body as any)?.data?.model_translates?.note).toBe('TEST note edited ' + ts);
    // Delete via the UI trash button + confirm dialog.
    const row2 = typeRows(page).filter({ hasText: name }).first();
    await expect(row2).toBeVisible({ timeout: 15000 });
    const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await row2.locator('button').nth(1).click();
    const confirmDialog = page.locator('[role="dialog"]').first();
    await expect(confirmDialog).toBeVisible({ timeout: 15000 });
    await expect(confirmDialog.getByText('Are you sure to delete this equipment type ?')).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    const delRes = await del;
    expect(delRes, 'Type delete produced no DELETE').not.toBeNull();
    expect(delRes!.ok(), `Type delete DELETE HTTP ${delRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    createdId = undefined;
    await expect(typeRows(page).filter({ hasText: name })).toHaveCount(0);
    const final = await apiList(page);
    expect(final.meta.total).toBe(baselineTotal);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('created type appears in its own list', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-TYPE-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TT' + ts, 'TEST note ' + ts);
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(typeRows(page).filter({ hasText: name })).toHaveCount(1);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('search finds the fleet type', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  const search = page.getByPlaceholder(/search/i).first();
  await search.fill('QA Electric 2.5T');
  await page.waitForTimeout(4000);
  await expect(typeRows(page)).toHaveCount(1);
  await expect(typeRows(page).first()).toContainText('QA Electric 2.5T#1');
  await search.fill('ZZZ-no-such-type');
  await page.waitForTimeout(4000);
  // Filter-based: some lists render an empty-state tbody row, so count rows
  // matching the name rather than bare rows.
  await expect(typeRows(page).filter({ hasText: 'QA Electric 2.5T' })).toHaveCount(0);
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  await expect(typeRows(page)).toHaveCount(baseline.meta.total);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0' + endpoint && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.waitForTimeout(3000);
    expect(extraPages).toEqual([]);
    await expect(typeRows(page)).toHaveCount(baseline.meta.total);
  } finally {
    page.off('request', onRequest);
  }
});
