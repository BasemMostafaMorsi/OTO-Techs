import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP-SI-F2: retry SI-F from JEDDAH warehouse (id 2, gold stock 5.00).
// Riyadh gold is exhausted (12 - 5 - 1 - 2 - 2 - 2 = 0) and the Riyadh
// draft-save POST hung >90s twice. Also accepts a URL change to the edit
// page as the save signal in case the POST response is missed.
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';

async function apiHeaders(page: Page) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto('/en/finance/sales-invoices/invoices', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function validateSi(page: Page, headers: Record<string, string>, id: number) {
  await page.goto('/en/finance/sales-invoices/invoices/edit/' + id + '?tab=sales');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);
  const validate = page.getByRole('menuitem', { name: 'Validate', exact: true });
  if (await validate.count()) { await validate.click(); await page.waitForTimeout(4000); }
  const r = await page.request.get(API + SI_API + '/' + id, { headers });
  const d = (await r.json().catch(() => null))?.data;
  console.log(`FIXUP-SIF2 SI-F id=${id} status=${d?.status} warehouse=${d?.warehouse_id} remaining=${d?.sales_invoice_items?.[0]?.remaining_quantity} journals=${d?.journal_entries?.length ?? 0}`);
  expect(Number(d?.status)).toBe(3);
}

test('fixup: SI-F from Jeddah (id 6/7 if created, else create fresh)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page);
  for (const id of [6, 7]) {
    const chk = await page.request.get(API + SI_API + '/' + id, { headers });
    const data = (await chk.json().catch(() => null))?.data;
    if (data) {
      console.log('FIXUP-SIF2 SI id=' + id + ' already exists (status=' + data.status + '), validating');
      await validateSi(page, headers, id);
      return;
    }
  }
  console.log('FIXUP-SIF2 no SI 6/7 — creating fresh from Jeddah');
  await page.goto('/en/finance/sales-invoices/invoices/create?tab=items');
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeVisible({ timeout: 60000 });
  const customer = page.getByRole('combobox', { name: 'Customer name *', exact: true });
  await expect.poll(async () => {
    if ((await customer.getAttribute('aria-expanded')) !== 'true') await customer.click();
    return customer.getAttribute('aria-expanded');
  }, { timeout: 30000 }).toBe('true');
  await page.waitForTimeout(2500);
  await page.getByRole('option', { name: /create new/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 30000 });
  await dialog.getByRole('textbox', { name: /name \(en\)/i }).first().fill('TEST SI Customer');
  await dialog.getByRole('textbox', { name: /tax card/i }).first().fill('300000000000003');
  await dialog.getByRole('textbox', { name: /commercial registration/i }).first().fill('1010000000');
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(2500);
  const wh = page.getByRole('combobox', { name: 'Warehouse Name *', exact: true });
  await wh.click();
  await page.waitForTimeout(2500);
  await page.getByRole('option').filter({ hasText: /#2\s*$/ }).first().click();
  await page.waitForTimeout(2500);
  const prod = page.getByRole('combobox', { name: 'Select Product', exact: true });
  await prod.click();
  await page.waitForTimeout(2500);
  await page.getByRole('option').filter({ hasText: 'gold' }).first().click();
  await page.waitForTimeout(2500);
  const row = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
  await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('', { timeout: 30000 });
  const quantity = row.getByRole('spinbutton').first();
  await quantity.fill('2');
  await quantity.blur();
  await page.waitForTimeout(2000);
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/sales_invoices'), { timeout: 120000 }).catch(() => null);
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  if (response) {
    const body = await response.json().catch(() => null);
    expect(response.ok()).toBeTruthy();
    console.log('FIXUP-SIF2 SI-F created id=' + body?.data?.id);
    await validateSi(page, headers, body.data.id);
    return;
  }
  // POST response missed — did the app navigate to the edit page anyway?
  await page.waitForTimeout(5000);
  const m = page.url().match(/\/edit\/(\d+)/);
  if (m) {
    console.log('FIXUP-SIF2 navigated to edit/' + m[1] + ' without a captured POST');
    await validateSi(page, headers, Number(m[1]));
    return;
  }
  throw new Error('SI-F draft save produced no POST response and no navigation within 120s (url=' + page.url() + ')');
});
