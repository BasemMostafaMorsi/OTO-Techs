import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { openList } from '../helpers/open-list';
import { tenantCall } from './fleet-helpers';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

const path = '/en/fleet/settings/special-fields';
const endpoint = '/fleet/special_fields';

// Components Fields screen map (verified live 2026-12-08,
// fleet-component-fields-probe.log + probe2/3/4/5.log):
// Sidebar label is "Component fields" -> route /en/fleet/settings/special-fields
// ("Components Special Fields List"). API /fleet/special_fields: bare API
// total 0; the UI list requests GET /fleet/special_fields?limit=10&page=1
// with NO filter param, so UI total == bare total: the BUG 50 pattern (list
// filter vs create mismatch, always-empty list) does NOT repeat here —
// unlike Classifications, and like Categories, Brands, Types and Spare parts.
// Record shape: id, name, data_type, is_required, is_alarmed,
// specialFieldValues [], type, notify_before_in_days, alarm_date.
// Columns: FIELD NAME, FIELD TYPE, REQUIRED, ALARMED, NOTIFY BEFORE (IN
// DAYS), ACTION. Buttons: Create only (+ pagination "0/0"). No Filter,
// Export, Optimize or Tree button. Search input present.
// With 0 records the tbody renders 1 empty-state row ("No data available").
// Create is a modal dialog (URL unchanged): "Create special field" — Field
// name *, Field type * (Text / Number / Date), Required * (Yes / No),
// Submit / Cancel. Conditional fields: picking Date reveals "Is alarmed"
// (Yes / No); picking Is alarmed = Yes reveals "Notify before (In days)"
// (input name="notify_before_in_days", placeholder "10").
// Create POST sends {name, data_type, is_required, is_alarmed,
// notify_before_in_days} -> HTTP 200, the response DOES carry the id, and
// the created record DOES appear in its own list — unlike BUG 50.
// Edit is the same dialog as "Update special field", pre-filled; PUT
// /fleet/special_fields/{id} -> HTTP 200. IMPORTANT: wait for the dialog's
// record GET to settle before filling — filling too early gets wiped by the
// late fetch re-initialising the form (Categories probe4 lesson).
// Delete: trash -> confirm dialog (Cancel / Delete) -> DELETE 200. Delete is
// a HARD delete here: GET after delete -> HTTP 400
// "fleet.no_special_field_found" — unlike the soft deletes of Categories /
// Brands / Types / Spare parts (is_active 0).
// Row action buttons have no aria-labels (icon-only edit nth 0, trash
// nth 1) — accessibility note only.
// Observations, not numbered: the Components list SPECIAL FIELDS column
// renders empty for all 4 components (special_fields null in the API); the
// Classifications create dialog's Special fields table fires no
// special_fields requests — it is client-side only.
// All expectations are computed from the fetched baseline, not hardcoded
// totals, so they survive live-data changes (Fleet List drift lesson).
// BUG 19 lesson: wait ~2 s after a dialog/combo opens before interacting.

const fieldRows = (page: Page) => page.locator('tbody tr');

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
    const found = ((data?.collection ?? []) as any[]).find((r) => r.name === name);
    if (found) return found;
    await page.waitForTimeout(5000);
  }
  return null;
}

async function pickComboOption(page: Page, box: any, optionName: string) {
  await box.click();
  await page.waitForTimeout(2000);
  const opt = page.getByRole('option', { name: optionName, exact: true }).first();
  await expect(opt, `option ${optionName} must appear`).toBeVisible({ timeout: 15000 });
  await opt.click();
  await page.waitForTimeout(500);
}

async function createViaDialog(page: Page, name: string, type: 'Text' | 'Number' | 'Date', required: 'Yes' | 'No', alarmed?: 'Yes' | 'No', notifyDays?: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await dialog.locator('input[name="name"]').fill(name);
  const combos = dialog.getByRole('combobox');
  await pickComboOption(page, combos.nth(0), type);
  if (type === 'Date' && alarmed) {
    // Date reveals "Is alarmed" as the second combobox.
    await pickComboOption(page, combos.nth(1), alarmed);
    if (alarmed === 'Yes' && notifyDays !== undefined) {
      await expect(dialog.locator('input[name="notify_before_in_days"]')).toBeVisible({ timeout: 15000 });
      await dialog.locator('input[name="notify_before_in_days"]').fill(notifyDays);
    }
  }
  // Required is the LAST combobox (its index shifts when Date reveals
  // the alarmed combobox).
  const comboCount = await combos.count();
  await pickComboOption(page, combos.nth(comboCount - 1), required);
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0' + endpoint, { timeout: 60_000 }).catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await create;
  expect(res, 'Special field create produced no POST').not.toBeNull();
  expect(res!.ok(), `Special field create POST HTTP ${res!.status()}`).toBeTruthy();
  await page.waitForTimeout(4000);
  const created = await findByName(page, name);
  expect(created, `created special field ${name} must appear in the API list`).not.toBeNull();
  return created;
}

test('component fields list loads and matches the API', async ({ page }) => {
  test.setTimeout(180_000);
  // Baseline-relative: the UI total equals the bare API total — never a
  // hardcoded total (Fleet List drift lesson: a hardcoded 1 broke when live
  // data grew). With 0 records the tbody renders 1 empty-state row.
  const bare = await apiList(page);
  const expectedTotal = bare.meta.total;
  const data = await openList(page, path, endpoint);
  expect(data.meta.total).toBe(expectedTotal);
  const expectedRows = expectedTotal === 0 ? 1 : Math.min(expectedTotal, 10);
  await expect(fieldRows(page)).toHaveCount(expectedRows);
  if (expectedTotal === 0) {
    await expect(page.getByText('No data available')).toBeVisible();
  }
  await expect(page.getByRole('button', { name: `${expectedTotal}/${expectedTotal}` })).toBeVisible();
});

test('component fields list shows the expected columns and buttons', async ({ page }) => {
  test.setTimeout(180_000);
  const baseline = await apiList(page);
  await openList(page, path, endpoint);
  for (const header of ['FIELD NAME', 'FIELD TYPE', 'REQUIRED', 'ALARMED', 'NOTIFY BEFORE (IN DAYS)', 'ACTION']) {
    await expect(page.getByRole('columnheader', { name: header }).first()).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `${baseline.meta.total}/${baseline.meta.total}` })).toBeVisible();
  for (const name of ['Filter', 'Export', 'Optimize', 'Tree']) {
    expect(await page.getByRole('button', { name, exact: true }).count(), `no ${name} button`).toBe(0);
  }
  await expect(page.getByPlaceholder(/search/i).first()).toBeVisible();
});

test('create button opens the special field dialog with required fields', async ({ page }) => {
  test.setTimeout(180_000);
  await openList(page, path, endpoint);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Create special field')).toBeVisible();
  for (const label of ['Field name', 'Field type', 'Required']) {
    await expect(dialog.getByText(label, { exact: false }).first()).toBeVisible();
  }
  // Field type options: Text / Number / Date.
  const combos = dialog.getByRole('combobox');
  await combos.nth(0).click();
  await page.waitForTimeout(2000);
  for (const option of ['Text', 'Number', 'Date']) {
    await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible();
  }
  await page.getByRole('option', { name: 'Text', exact: true }).click();
  await page.waitForTimeout(500);
  // Required options: Yes / No.
  const comboCount = await combos.count();
  await combos.nth(comboCount - 1).click();
  await page.waitForTimeout(2000);
  for (const option of ['Yes', 'No']) {
    await expect(page.getByRole('option', { name: option, exact: true })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Submit', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
});

test('special field create verify edit delete lifecycle', async ({ page }) => {
  test.setTimeout(300_000);
  const before = await apiList(page);
  const baselineTotal = before.meta.total;
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-Field-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'Text', 'Yes');
    expect(created?.id, 'create must resolve to a record with an id').toBeTruthy();
    createdId = created.id;
    // Appears in its own UI list (unlike BUG 50 classifications).
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await expect(fieldRows(page).filter({ hasText: name })).toHaveCount(1);
    await expect(fieldRows(page).filter({ hasText: name }).first()).toContainText('text');
    await expect(fieldRows(page).filter({ hasText: name }).first()).toContainText('Yes');
    const after = await apiList(page);
    expect(after.meta.total).toBe(baselineTotal + 1);
    // Edit via the UI: wait for the dialog record GET to settle first, or the
    // late fetch wipes the fill (Categories probe4 lesson).
    const row = fieldRows(page).filter({ hasText: name }).first();
    await row.locator('button').nth(0).click();
    const editDialog = page.locator('[role="dialog"]').first();
    await expect(editDialog).toBeVisible({ timeout: 15000 });
    await expect(editDialog.getByText('Update special field')).toBeVisible();
    const recordGet = page.waitForResponse((r) => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 30_000 }).catch(() => null);
    await recordGet;
    await page.waitForTimeout(1000);
    await expect(editDialog.locator('input[name="name"]')).toHaveValue(name);
    const editedName = name + '-edited';
    const put = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await editDialog.locator('input[name="name"]').fill(editedName);
    await editDialog.getByRole('button', { name: 'Submit', exact: true }).click();
    const putRes = await put;
    expect(putRes, 'Special field edit produced no PUT').not.toBeNull();
    expect(putRes!.ok(), `Special field edit PUT HTTP ${putRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    const afterEdit = await tenantCall(page, 'get', `${endpoint}/${createdId}`);
    expect((afterEdit.body as any)?.data?.name).toBe(editedName);
    // Delete via the UI trash button + confirm dialog.
    const row2 = fieldRows(page).filter({ hasText: editedName }).first();
    await expect(row2).toBeVisible({ timeout: 15000 });
    const del = page.waitForResponse((r) => r.request().method() === 'DELETE' && new URL(r.url()).pathname === '/api/v1.0' + endpoint + '/' + createdId, { timeout: 60_000 }).catch(() => null);
    await row2.locator('button').nth(1).click();
    const confirmDialog = page.locator('[role="dialog"]').first();
    await expect(confirmDialog).toBeVisible({ timeout: 15000 });
    console.log('DELETE_CONFIRM_TEXT=' + (await confirmDialog.innerText()).slice(0, 300).replace(/\n/g, ' | '));
    await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    const delRes = await del;
    expect(delRes, 'Special field delete produced no DELETE').not.toBeNull();
    expect(delRes!.ok(), `Special field delete DELETE HTTP ${delRes!.status()}`).toBeTruthy();
    await page.waitForTimeout(4000);
    createdId = undefined;
    await expect(fieldRows(page).filter({ hasText: editedName })).toHaveCount(0);
    const final = await apiList(page);
    expect(final.meta.total).toBe(baselineTotal);
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('created date field with alarm appears in its own list', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-AlarmField-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'Date', 'Yes', 'Yes', '7');
    createdId = created?.id;
    expect(created?.data_type).toBe('date');
    expect(created?.is_alarmed).toBe(1);
    expect(created?.notify_before_in_days).toBe(7);
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const row = fieldRows(page).filter({ hasText: name }).first();
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('date');
    await expect(row).toContainText('Yes');
    await expect(row).toContainText('7');
  } finally {
    if (createdId) {
      await tenantCall(page, 'delete', `${endpoint}/${createdId}`).catch(() => null);
    }
  }
});

test('search finds the special field', async ({ page }) => {
  test.setTimeout(300_000);
  const ts = Date.now().toString().slice(-8);
  const name = 'TEST-Field-' + ts;
  let createdId: number | undefined;
  try {
    const created = await createViaDialog(page, name, 'Text', 'Yes');
    createdId = created?.id;
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const search = page.getByPlaceholder(/search/i).first();
    await search.fill(name);
    await page.waitForTimeout(4000);
    await expect(fieldRows(page).filter({ hasText: name })).toHaveCount(1);
    await search.fill('ZZZ-no-such-special-field');
    await page.waitForTimeout(4000);
    // Filter-based: the list renders an empty-state tbody row with 0 records,
    // so count rows matching the name rather than bare rows.
    await expect(fieldRows(page).filter({ hasText: name })).toHaveCount(0);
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
  await expect(fieldRows(page)).toHaveCount(expectedRows);
  const extraPages: string[] = [];
  const onRequest = (r: any) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/v1.0' + endpoint && u.searchParams.get('page') !== '1') extraPages.push(u.search);
  };
  page.on('request', onRequest);
  try {
    await page.waitForTimeout(3000);
    expect(extraPages).toEqual([]);
    await expect(fieldRows(page)).toHaveCount(expectedRows);
  } finally {
    page.off('request', onRequest);
  }
});
