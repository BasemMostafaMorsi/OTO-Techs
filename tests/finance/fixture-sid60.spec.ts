import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXTURE-SID60: three fresh validated SIs (gold x2 each) as eligible
// return sources for the re-runs of lifecycle validate + stock and QL
// above-remaining. Each of those tests consumes its source's full remaining
// (draft return reserves on save; deleting a draft does NOT restore it —
// see probe6), so one fresh SI per test is required.
// SI ids are logged; the tests pick the newest eligible first.
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';

function note(key: string, value: string) {
  console.log(`FIXTURE-SID60 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function createDraftSi(page: Page, qty: string) {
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
  const individual = dialog.getByRole('radio', { name: 'Individual', exact: true });
  if (await individual.count()) await individual.first().click().catch(() => {});
  await dialog.getByRole('textbox', { name: /name \(en\)/i }).first().fill('TEST SI Customer');
  await dialog.getByRole('textbox', { name: /tax card/i }).first().fill('300000000000003');
  await dialog.getByRole('textbox', { name: /commercial registration/i }).first().fill('1010000000');
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 60000 });
  await page.waitForTimeout(2500);
  await expect(customer).not.toHaveValue('', { timeout: 30000 });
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
  const discount = row.getByRole('spinbutton').nth(2);
  if (await discount.count()) { await discount.fill('0'); await discount.blur(); }
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/sales_invoices'));
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  const body = await response.json().catch(() => null);
  expect(response.ok()).toBeTruthy();
  return { id: body.data.id, number: body.data.sales_invoice_number };
}

for (const tag of ['SI-D', 'SI-E', 'SI-F']) {
  test(`fixture: ${tag} gold x2 + validate`, async ({ page }) => {
    await login(page);
    const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
    const si = await createDraftSi(page, '2');
    await page.goto('/en/finance/sales-invoices/invoices/edit/' + si.id + '?tab=sales');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(2000);
    const validate = page.getByRole('menuitem', { name: 'Validate', exact: true });
    expect(await validate.count(), 'Validate must be offered for ' + tag).toBe(1);
    await validate.click();
    await page.waitForTimeout(4000);
    const r = await page.request.get(API + SI_API + '/' + si.id, { headers });
    const d = (await r.json().catch(() => null))?.data;
    note(tag, 'id=' + si.id + ' number=' + si.number + ' status=' + d?.status + ' remaining=' + d?.sales_invoice_items?.[0]?.remaining_quantity + ' journals=' + (d?.journal_entries?.length ?? 0));
    expect(Number(d?.status)).toBe(3);
  });
}
