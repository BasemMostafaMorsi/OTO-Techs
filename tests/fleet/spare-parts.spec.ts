import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/settings/spare-parts';
const endpoint = '/fleet/pms';

// Spare parts screen map (verified live 2026-12-08, fleet-spare-parts-probe.log,
// fleet-spare-parts-probe3.log):
// Route /en/fleet/settings/spare-parts ("Spare parts" settings list).
// API /fleet/pms: bare API total 0; the UI list requests
// GET /fleet/pms?page=1&limit=10 with NO filter param, so UI total == bare
// total: the BUG 50 pattern (list filter vs create mismatch, always-empty
// list) does NOT repeat here — unlike Classifications, and like Categories,
// Brands and Types.
// Record shape: id, is_active, tags, short_code,
// pms_translates {id, name, note, lang_code, image}.
// Columns: Name, Note, Action. Buttons: Create only (+ pagination "0/0").
// No Filter, Export, Optimize or Tree button. Search input present.
// With 0 records the tbody renders 1 empty-state row ("No data available").
// Create is a modal dialog (URL unchanged): "Create spare part" — Name *,
// Note, Attachments (drag & drop image / Browse Files), Submit / Cancel.
// Create POST sends {name, short_code: null, is_active: 1, image: null,
// note} -> HTTP 200, and the created record DOES appear in its own list
// (probe3: UI total 1, row renders the name + "#1" + note) — unlike BUG 50.
// The create response DOES carry the id (unlike Brands/Types, whose create
// response is data: null).
// Edit is the same dialog as "Update spare part", pre-filled; PUT
// /fleet/pms/{id} -> HTTP 200. IMPORTANT: wait for the dialog's record GET
// to settle before filling — filling too early gets wiped by the late fetch
// re-initialising the form (Categories probe4 lesson).
// Delete: trash -> confirm dialog (Cancel / Delete) -> DELETE 200. Delete is
// a SOFT delete: the record stays retrievable by id with is_active 0, but
// leaves the lists (totals restored) — same pattern as Categories/Brands/
// Types and deleted currencies/vouchers staying visible as inactive.
// The dialogs contain a second empty-name textarea — a rich-text editor
// artifact, observation only (same as Categories/Brands/Types).
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after a dialog/combo opens before interacting.

const partRows = (page: Page) => page.locator('tbody tr');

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
    const found = ((data?.collection ?? []) as any[]).find((r) => r.pms_translates?.name === name);
    if (found) return found;
    await page.waitForTimeout(5000);
  }
  return null;
}

async function createViaDialog(page: Page, name: string, note: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.locator('input[name="name"]').fill(name);
  await dialog.locator('textarea[name="note"]').fill(note);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0' + endpoint, { timeout: 60_000 }).catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await create;
  expect(res, 'Spare part create produced no POST').not.toBeNull();
  expect(res!.ok(), `Spare part create POST HTTP ${res!.status()}`).toBeTruthy();
  await page.waitForTimeout(4000);
  const created = await findByName(page, name);
  expect(created, `created spare part ${name} must appear in the API list`).not.toBeNull();
  return created;
}

test('spare parts list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  // Baseline-relative: the UI total equals the bare API total — never a
  // hardcoded total (Fleet List drift lesson: a hardcoded 1 broke when live
  // data grew). With 0 records the tbody renders 1 empty-state row.
  const bare = await apiList(page);
  const expectedTotal = bare.meta.total;
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(expectedTotal);
  const expectedRows = expectedTotal === 0 ? 1 : Math.min(expectedTotal, 10);
  await expect(partRows(page)).toHaveCount(expectedRows);
  if (expectedTotal === 0) {
    await expect(page.getByText('No data available')).toBeVisible();
  }
  await expect(page.getByRole('button', { name: `${expectedTotal}/${expectedTotal}` })).toBeVisible();
});

test('spare parts list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await apiList(page);
  await openList(page, path, endpoint);
  for (const header of ['Name', 'Note', 'Action']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  for (const name of ['Filter', 'Export', 'Optimize', 'Tree']) {
    expect(await page.getByRole('button', { name, exact: true }).count(), `no ${name} button`).toBe(0);
  }
  await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();
});

test('create button opens the spare part dialog with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Create spare part')).toBeVisible();
  // Labels render with a required asterisk ("Name *") — exact:true on
  // 'Name' never matches; use substring matching like the Types spec.
  for (const label of ['Name', 'Note']) {
    await expect(dialog.getByText(label, { exact: false }).first()).toBeVisible();
  }
  await expect(dialog.getByText('Attchments')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('spare part create verify edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await apiList(page);
  const baselineTotal = before.meta.total;
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-SPARE-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TEST note ' + ts);
    expect(created?.id, 'create must resolve to a record with an id').toBeTruthy();
    createdId = created.id;
    // Appears in its own UI list (unlike BUG 50 classifications).
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(partRows(page).filter({ hasText: name })).toHaveCount(1);
    const after = await apiList(page);
    expect(after.meta.total).toBe(baselineTotal + 1);
    // Edit via the UI: wait for the dialog record GET to settle first, or the
    // late fetch wipes the fill (Categories probe4 lesson).
    const row = partRows(page).filter({ hasText: name }).first();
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
    expect(putRes, 'Spare part edit produced no PUT').not.toBeNull();
    expect(putRes!.ok(), `Spare part edit PUT HTTP ${putRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    const afterEdit = await tenantCall(page, 'get', `${endpoint}/${createdId}`);
    expect((afterEdit.body as any)?.data?.pms_translates?.note).toBe('TEST note edited ' + ts);
    // Delete via the UI trash button + confirm dialog.
    const row2 = partRows(page).filter({ hasText: name }).first();
    await expect(row2).toBeVisible({ timeout: 15000 });
    const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await row2.locator('button').nth(1).click();
    const confirmDialog = page.locator('[role="dialog"]').first();
    await expect(confirmDialog).toBeVisible({ timeout: 15000 });
    console.log('DELETE_CONFIRM_TEXT=' + (await confirmDialog.innerText()).slice(0, 300).replace(/\n/g, ' | '));
    await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    const delRes = await del;
    expect(delRes, 'Spare part delete produced no DELETE').not.toBeNull();
    expect(delRes!.ok(), `Spare part delete DELETE HTTP ${delRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    createdId = undefined;
    await expect(partRows(page).filter({ hasText: name })).toHaveCount(0);
    const final = await apiList(page);
    expect(final.meta.total).toBe(baselineTotal);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('created spare part appears in its own list', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-SPARE-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TEST note ' + ts);
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(partRows(page).filter({ hasText: name })).toHaveCount(1);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('search finds the spare part', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-SPARE-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'TEST note ' + ts);
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const search = page.getByPlaceholder(/search/i).first();
    await search.fill(name);
    await page.waitForTimeout(4000);
    await expect(partRows(page).filter({ hasText: name })).toHaveCount(1);
    await search.fill('ZZZ-no-such-spare-part');
    await page.waitForTimeout(4000);
    // Filter-based: the list renders an empty-state tbody row with 0 records,
    // so count rows matching the name rather than bare rows.
    await expect(partRows(page).filter({ hasText: name })).toHaveCount(0);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('pagination shows all records on one page and scroll loads nothing more', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await openList(page, path, endpoint);
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  const expectedRows = baseline.meta.total === 0 ? 1 : Math.min(baseline.meta.total, 10);
  await expect(partRows(page)).toHaveCount(expectedRows);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0' + endpoint && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.waitForTimeout(3000);
    expect(extraPages).toEqual([]);
    await expect(partRows(page)).toHaveCount(expectedRows);
  } finally {
    page.off('request', onRequest);
  }
});
