import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP-SALES60: repairs the two fixture-sales60 gaps (SI-B full return used
// the wrong source SI because '#2' substring-matched the first row; TEST
// Terms did not land; notes-based SI lookup failed because notes are null
// in the SI detail payload). Uses the QL test's own radio-iteration pattern
// (read the source via API, keep only the matching SI id).
// SI-A id=1 (gold x5, validated status 3, 1 journal, draft return qty 1
// already exists against it). SI-B id=2 (gold x1, validated status 3).
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';
const RET_API = '/api/v1.0/sales_purchase/sales_credit_notes';

function note(key: string, value: string) {
  console.log(`FIXUP60 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function getSi(page: Page, headers: Record<string, string>, id: number) {
  const r = await page.request.get(API + SI_API + '/' + id, { headers });
  if (!r.ok()) return null;
  return (await r.json().catch(() => null))?.data ?? null;
}

// Import the SI with the exact id into a new return draft (QL pattern).
async function importSiById(page: Page, siId: number, qtyOverride: string | null, notesTag: string) {
  await page.goto('/en/finance/sales-invoices/return-invoices/create');
  await expect(page.getByRole('button', { name: 'Import from', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Import from', exact: true }).click();
  await page.getByText('Sales Invoice', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sales Invoice', exact: true });
  await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
  const count = await dialog.getByRole('radio').count();
  let source: any = null;
  for (let index = 0; index < count; index++) {
    const sourceWait = page.waitForResponse(r => r.request().method() === 'GET' && /\/sales_purchase\/sales_invoices\/[^/]+$/.test(new URL(r.url()).pathname));
    await dialog.getByRole('radio').nth(index).check();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    const replace = page.getByRole('dialog', { name: 'Replace Existing Sales Invoice?', exact: true });
    if (await replace.count()) await replace.getByRole('button', { name: 'Delete and Replace', exact: true }).click();
    const resp = await sourceWait;
    const data = (await resp.json().catch(() => null))?.data;
    note('import-try', 'radio ' + index + ' -> SI id=' + data?.id);
    if (Number(data?.id) === siId) { source = data; break; }
    if (index + 1 < count) {
      await page.getByRole('button', { name: 'Import from', exact: true }).click();
      await page.getByText('Sales Invoice', { exact: true }).click();
      await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
    }
  }
  expect(source, 'SI id ' + siId + ' must be importable').toBeTruthy();
  await expect(dialog).toBeHidden({ timeout: 30000 });
  if (qtyOverride !== null) {
    const q = page.getByRole('spinbutton').first();
    await q.fill(qtyOverride);
    await q.blur();
    await page.waitForTimeout(2000);
  }
  await page.getByRole('tab', { name: 'Sales', exact: true }).click();
  await page.getByRole('textbox', { name: 'Write your notes', exact: true }).fill(notesTag);
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/sales_credit_notes'));
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  const body = await response.json().catch(() => null);
  note('return-create-' + notesTag, 'HTTP ' + response.status() + ' id=' + body?.data?.id + ' source=' + siId);
  expect(response.ok()).toBeTruthy();
  return { id: body.data.id, source };
}

test('fixup: SI-B full return (correct source id=2)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const siB = await getSi(page, headers, 2);
  note('si-b-state', 'status=' + siB?.status + ' remaining=' + siB?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + siB?.sales_invoice_items?.[0]?.credited_quantity + ' notes=' + JSON.stringify(siB?.notes));
  const siA = await getSi(page, headers, 1);
  note('si-a-state', 'status=' + siA?.status + ' remaining=' + siA?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + siA?.sales_invoice_items?.[0]?.credited_quantity + ' journals=' + (siA?.journal_entries?.length ?? 0) + ' notes=' + JSON.stringify(siA?.notes) + ' keys=' + Object.keys(siA || {}).join(','));
  if (Number(siB?.sales_invoice_items?.[0]?.remaining_quantity) > 0) {
    const ret = await importSiById(page, 2, null, 'SI-B-FULL-RETURN-2');
    const after = await getSi(page, headers, 2);
    note('si-b-after', 'return id=' + ret.id + ' remaining=' + after?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + after?.sales_invoice_items?.[0]?.credited_quantity);
  } else {
    note('si-b-after', 'already fully returned');
  }
});

test('fixup: completed return from SI-A (qty 1) + validate to status 3', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const ret = await importSiById(page, 1, '1', 'RETURN-FIXTURE-COMPLETED');
  await page.goto('/en/finance/sales-invoices/return-invoices/edit/' + ret.id);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').allTextContents().catch(() => []);
  note('return-menu-' + ret.id, JSON.stringify(items));
  const validate = page.getByRole('menuitem', { name: 'Validate', exact: true });
  if (await validate.count()) {
    const acted = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sales_purchase/sales_credit_notes/' + ret.id) && ['PUT', 'PATCH', 'POST'].includes(r.request().method())).catch(() => null);
    await validate.click();
    const res = await acted;
    if (res) note('return-validate-' + ret.id, 'HTTP ' + res.status());
    await page.waitForTimeout(3000);
  }
  const chk = await page.request.get(API + RET_API + '/' + ret.id, { headers });
  const detail = (await chk.json().catch(() => null))?.data;
  note('return-completed', 'id=' + ret.id + ' status=' + detail?.status + ' journals=' + (detail?.journal_entries?.length ?? 0));
});

test('fixup: PO sales rep -> Nadine via API (UI dropdown lacks #4)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/purchase-invoices/orders');
  const list = await page.request.get(API + '/api/v1.0/sales_purchase/purchase_orders?limit=100', { headers });
  const col = (await list.json().catch(() => null))?.data?.collection || [];
  note('po-list', 'all POs: ' + col.map((p: any) => p.id + '(' + (p.supplier?.name ?? '?') + '/rep=' + (p.sales_user?.name ?? p.sales_user_id) + ')').join(', '));
  for (const po of col.filter((p: any) => p.supplier?.name?.includes('TEST Vendor'))) {
    if (Number(po.sales_user_id) === 4) { note('po-rep-' + po.id, 'already Nadine'); continue; }
    const detail = await page.request.get(API + '/api/v1.0/sales_purchase/purchase_orders/' + po.id, { headers });
    const d = (await detail.json().catch(() => null))?.data;
    const payload: any = { ...(d || {}) };
    payload.sales_user_id = 4;
    delete payload.id;
    const r = await page.request.put(API + '/api/v1.0/sales_purchase/purchase_orders/' + po.id, { headers, data: payload, timeout: 30000 });
    const body = await r.json().catch(() => null);
    note('po-rep-put-' + po.id, 'HTTP ' + r.status() + ' ' + JSON.stringify(body)?.slice(0, 300));
    const verify = await page.request.get(API + '/api/v1.0/sales_purchase/purchase_orders/' + po.id, { headers });
    const v = (await verify.json().catch(() => null))?.data;
    note('po-rep-verify-' + po.id, 'sales_user_id=' + v?.sales_user_id + ' name=' + v?.sales_user?.name);
  }
});

test('fixup: terms TEST Terms (retry with POST capture)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/configuration/additional-items');
  // Does TEST Terms already exist? Search the list UI.
  await page.getByPlaceholder('Search', { exact: true }).fill('TEST Terms');
  await page.waitForTimeout(3000);
  const counter = await page.getByRole('button', { name: /^\d+\/\d+$/, exact: false }).first().innerText().catch(() => '');
  note('terms-search', 'counter after searching TEST Terms: ' + JSON.stringify(counter));
  const row = page.getByRole('row').filter({ hasText: 'TEST Terms' });
  if (await row.count()) { note('terms', 'TEST Terms already in list'); return; }
  await page.getByPlaceholder('Search', { exact: true }).fill('');
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForTimeout(2000);
  const placeholders = await page.getByPlaceholder('Terms & conditions name', { exact: true }).count();
  note('terms-form', 'name placeholder count: ' + placeholders);
  await page.getByPlaceholder('Terms & conditions name', { exact: true }).fill('TEST Terms');
  const desc = page.getByPlaceholder('Description', { exact: true });
  if (await desc.count()) await desc.fill('Fixture terms for list tests');
  const posted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/additional_items')).catch(() => null);
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  if (await submit.count()) await submit.click();
  else await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await posted;
  if (res) {
    const body = await res.json().catch(() => null);
    note('terms-post', 'HTTP ' + res.status() + ' ' + JSON.stringify(body)?.slice(0, 400));
  } else {
    note('terms-post', 'no POST /additional_items captured — checking list again');
  }
  await page.waitForTimeout(3000);
  await page.goto('/en/finance/sales-invoices/configuration/additional-items');
  await page.getByPlaceholder('Search', { exact: true }).fill('TEST Terms');
  await page.waitForTimeout(3000);
  const row2 = page.getByRole('row').filter({ hasText: 'TEST Terms' });
  note('terms-verify', 'rows matching TEST Terms: ' + (await row2.count()));
});
