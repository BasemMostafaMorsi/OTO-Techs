import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXTURE-PI60: BUG 10 re-check proved the PI "Vendor name *" dropdown now
// works — it filters to is_tree_buildable=1 partners, and "vendor test#168"
// is selectable (selections stick). Create the minimum TEST PI drafts the
// 5 PI-list tests need: PI-A stays DRAFT (supplier / supplier+Draft /
// same-day date / Purchase Person filters), PI-B is VALIDATED to status 3
// (completed invoice journal test). PI approval cycle (id 13) is INACTIVE,
// so Validate should reach status 3 directly with a journal entry.
// Vendor: test#168. Warehouse: Riyadh #1. Product: gold P-0006.
// Log: fix-fixture-pi60.log
test.setTimeout(600000);

const API = 'https://apitenant.ototechs.com';
const PI_API = '/api/v1.0/sales_purchase/purchase_invoices';

function note(key: string, value: string) {
  console.log(`FIXTURE-PI60 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function apiGet(page: Page, headers: Record<string, string>, path: string) {
  try {
    const r = await page.request.get(API + path, { headers });
    return { status: r.status(), body: await r.json().catch(() => null) };
  } catch (e: any) {
    return { status: -1, body: { error: String(e?.message || e) } };
  }
}

async function getPi(page: Page, headers: Record<string, string>, id: number) {
  const r = await apiGet(page, headers, PI_API + '/' + id);
  return r.body?.data;
}

async function findPiByNumber(page: Page, headers: Record<string, string>, num: string) {
  const r = await apiGet(page, headers, PI_API + '?search=' + encodeURIComponent(num));
  const col = r.body?.data?.collection || r.body?.data?.data || [];
  return col.find((x: any) => String(x.invoice_number || '').includes(num)) || null;
}

async function createDraftPi(page: Page, qty: string, tag: string) {
  const invNum = 'PI-FIX-' + tag + '-' + Date.now();
  await page.goto('/en/finance/purchase-invoices/invoices/create?tab=items');
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeVisible({ timeout: 60000 });
  await page.locator('input[name=invoice_number]').fill(invNum);
  const vendor = page.getByRole('combobox', { name: 'Vendor name *', exact: true });
  await expect.poll(async () => {
    if ((await vendor.getAttribute('aria-expanded')) !== 'true') await vendor.click();
    return vendor.getAttribute('aria-expanded');
  }, { timeout: 30000 }).toBe('true');
  await page.waitForTimeout(2500);
  const vendorOpts = await page.getByRole('option').allTextContents().catch(() => [] as string[]);
  note('pi-vendor-options', JSON.stringify(vendorOpts));
  await page.getByRole('option').filter({ hasText: /vendor test/i }).first().click();
  await page.waitForTimeout(2500);
  note('pi-vendor', await vendor.inputValue().catch(() => '?'));
  const wh = page.getByRole('combobox', { name: 'Warehouse Name *', exact: true });
  await wh.click();
  await page.waitForTimeout(2500);
  await page.getByRole('option').filter({ hasText: /#1\s*$/ }).first().click();
  await page.waitForTimeout(2500);
  const prod = page.getByRole('combobox', { name: 'Select Product', exact: true });
  await prod.click();
  await page.waitForTimeout(2500);
  await page.getByRole('option').filter({ hasText: 'gold' }).first().click();
  await page.waitForTimeout(2500);
  const row = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
  await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('', { timeout: 30000 });
  const quantity = row.getByRole('spinbutton').first();
  await quantity.fill(qty);
  await quantity.blur();
  await page.waitForTimeout(2000);
  // PI line price does NOT auto-fill (gold has no purchase price) — a
  // zero-price line makes Save silently fire no POST (probe25). Fill 10.
  const price = row.getByRole('spinbutton').nth(1);
  await price.fill('10');
  await price.blur();
  await page.waitForTimeout(2000);
  const discount = row.getByRole('spinbutton').nth(2);
  if (await discount.count()) { await discount.fill('0'); await discount.blur(); }
  await page.getByRole('tab', { name: 'Purchase', exact: true }).click();
  await page.getByRole('textbox', { name: 'Write your notes', exact: true }).fill('PI-' + tag + '-FIXTURE');
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/purchase_invoices'));
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  const body = await response.json().catch(() => null);
  note('pi-create-' + tag, 'HTTP ' + response.status() + ' id=' + body?.data?.id + ' number=' + body?.data?.invoice_number + ' total=' + body?.data?.grand_total);
  expect(response.ok()).toBeTruthy();
  return { id: body.data.id, number: body.data.invoice_number };
}

async function piMenuAction(page: Page, headers: Record<string, string>, id: number, action: string) {
  await page.goto('/en/finance/purchase-invoices/invoices/edit/' + id + '?tab=purchase');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').allTextContents().catch(() => []);
  note('pi-menu-' + id, JSON.stringify(items));
  const target = page.getByRole('menuitem', { name: action, exact: true });
  if (!(await target.count())) { note('pi-menu-' + id, action + ' NOT offered'); return await getPi(page, headers, id); }
  const acted = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sales_purchase/purchase_invoices/' + id) && ['PUT', 'PATCH', 'POST'].includes(r.request().method())).catch(() => null);
  await target.click();
  const res = await acted;
  if (res) note('pi-' + action + '-' + id, 'HTTP ' + res.status() + ' ' + JSON.stringify(await res.json().catch(() => null))?.slice(0, 400));
  await page.waitForTimeout(3000);
  return await getPi(page, headers, id);
}

test('fixture: PI-A draft (vendor test#168, gold x2, today)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/purchase-invoices/invoices');
  const existing = await findPiByNumber(page, headers, 'PI-FIX-A-');
  if (existing) { note('pi-A', 'already exists id=' + existing.id + ' status=' + existing.status); return; }
  const pi = await createDraftPi(page, '2', 'A');
  const after = await getPi(page, headers, pi.id);
  note('pi-A-after', `status=${after?.status} vendor=${after?.supplier?.name || after?.vendor?.name || '?'} date=${after?.date} journals=${(after?.journal_entries || []).length}`);
  expect(after?.status).toBe(-1);
});

test('fixture: PI-B validated to status 3 + journals', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/purchase-invoices/invoices');
  let pi = await findPiByNumber(page, headers, 'PI-FIX-B-');
  if (!pi) {
    const created = await createDraftPi(page, '2', 'B');
    pi = await getPi(page, headers, created.id);
  }
  if (pi.status === 3) {
    note('pi-B', 'already status 3 id=' + pi.id + ' journals=' + (pi.journal_entries || []).length);
    return;
  }
  const after = await piMenuAction(page, headers, pi.id, 'Validate');
  note('pi-B-after', `status=${after?.status} journals=${(after?.journal_entries || []).length} journal_ref=${JSON.stringify((after?.journal_entries || [])[0] || null)?.slice(0, 200)}`);
  expect(after?.status).toBe(3);
});
