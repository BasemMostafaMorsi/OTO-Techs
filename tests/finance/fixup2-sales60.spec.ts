import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP2-SALES60: (1) completed return from SI-B id=2 (qty 1, its full
// remaining) + validate to status 3 — this also fully returns SI-B for the
// QL 'already fully returned' scenario. (2) Terms create-form dump + create.
// Key lesson from fixup-sales60: after each import Add the form re-inits
// slowly — wait for the spinbutton value to settle before touching tabs.
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';
const RET_API = '/api/v1.0/sales_purchase/sales_credit_notes';

function note(key: string, value: string) {
  console.log(`FIXUP2 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

test('fixup2: completed return from SI-B (qty 1) + validate to status 3', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const siB = (await (await page.request.get(API + SI_API + '/2', { headers })).json().catch(() => null))?.data;
  note('si-b-state', 'remaining=' + siB?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + siB?.sales_invoice_items?.[0]?.credited_quantity);
  await page.goto('/en/finance/sales-invoices/return-invoices/create');
  await expect(page.getByRole('button', { name: 'Import from', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Import from', exact: true }).click();
  await page.getByText('Sales Invoice', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sales Invoice', exact: true });
  await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
  const count = await dialog.getByRole('radio').count();
  let source: any = null;
  let expectedRemaining = 0;
  for (let index = 0; index < count; index++) {
    const sourceWait = page.waitForResponse(r => r.request().method() === 'GET' && /\/sales_purchase\/sales_invoices\/[^/]+$/.test(new URL(r.url()).pathname));
    await dialog.getByRole('radio').nth(index).check();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    const replace = page.getByRole('dialog', { name: 'Replace Existing Sales Invoice?', exact: true });
    if (await replace.count()) await replace.getByRole('button', { name: 'Delete and Replace', exact: true }).click();
    const resp = await sourceWait;
    const data = (await resp.json().catch(() => null))?.data;
    note('import-try', 'radio ' + index + ' -> SI id=' + data?.id);
    if (Number(data?.id) === 2) {
      source = data;
      expectedRemaining = Number(data.sales_invoice_items[0].remaining_quantity);
      break;
    }
    if (index + 1 < count) {
      await expect(page.getByRole('button', { name: 'Import from', exact: true })).toBeVisible({ timeout: 60000 });
      await page.getByRole('button', { name: 'Import from', exact: true }).click();
      await page.getByText('Sales Invoice', { exact: true }).click();
      await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
    }
  }
  expect(source, 'SI id 2 must be importable').toBeTruthy();
  await expect(dialog).toBeHidden({ timeout: 60000 });
  // Settle: the form re-inits after import; wait for the qty to land.
  await expect.poll(async () => Number(await page.getByRole('spinbutton').first().inputValue()), { timeout: 60000, message: 'Imported quantity settles' }).toBe(expectedRemaining);
  note('import-settled', 'qty=' + expectedRemaining + ' (SI-B full remaining)');
  await page.getByRole('tab', { name: 'Sales', exact: true }).click({ timeout: 60000 });
  await page.getByRole('textbox', { name: 'Write your notes', exact: true }).fill('RETURN-FIXTURE-COMPLETED');
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/sales_credit_notes'));
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  const body = await response.json().catch(() => null);
  note('return-create', 'HTTP ' + response.status() + ' id=' + body?.data?.id);
  expect(response.ok()).toBeTruthy();
  const retId = body.data.id;
  await page.goto('/en/finance/sales-invoices/return-invoices/edit/' + retId);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').allTextContents().catch(() => []);
  note('return-menu-' + retId, JSON.stringify(items));
  const validate = page.getByRole('menuitem', { name: 'Validate', exact: true });
  if (await validate.count()) {
    const acted = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sales_purchase/sales_credit_notes/' + retId) && ['PUT', 'PATCH', 'POST'].includes(r.request().method())).catch(() => null);
    await validate.click();
    const res = await acted;
    if (res) note('return-validate-' + retId, 'HTTP ' + res.status());
    await page.waitForTimeout(4000);
  }
  const chk = await page.request.get(API + RET_API + '/' + retId, { headers });
  const detail = (await chk.json().catch(() => null))?.data;
  note('return-completed', 'id=' + retId + ' status=' + detail?.status + ' journals=' + (detail?.journal_entries?.length ?? 0));
  const siBAfter = (await (await page.request.get(API + SI_API + '/2', { headers })).json().catch(() => null))?.data;
  note('si-b-after', 'remaining=' + siBAfter?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + siBAfter?.sales_invoice_items?.[0]?.credited_quantity);
});

test('fixup2: terms create-form dump + create TEST Terms', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/configuration/additional-items');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForTimeout(3000);
  const dump = await page.evaluate(() => {
    const form = document.querySelector('form') || document.body;
    const els = [...form.querySelectorAll('input, select, textarea, button, [role="combobox"]')].map(e => {
      const h = e as HTMLElement;
      return (h.tagName + '|role=' + (h.getAttribute('role') || '') + '|type=' + ((h as HTMLInputElement).type || '') + '|ph=' + (h.getAttribute('placeholder') || '') + '|aria=' + (h.getAttribute('aria-label') || '') + '|name=' + (h.getAttribute('name') || '') + '|text=' + (h.textContent || '').trim().slice(0, 25));
    });
    return JSON.stringify(els.slice(0, 30));
  });
  note('terms-form-dump', dump.slice(0, 2000));
  await page.getByPlaceholder('Terms & conditions name', { exact: true }).fill('TEST Terms');
  const desc = page.getByPlaceholder('Description', { exact: true });
  if (await desc.count()) await desc.fill('Fixture terms for list tests');
  // If the form has a Type combobox, pick Terms & conditions (type 1).
  const typeBox = page.getByRole('combobox', { name: /type/i }).first();
  if (await typeBox.count()) {
    await typeBox.click();
    await page.waitForTimeout(2000);
    const opt = page.getByRole('option', { name: /terms/i }).first();
    if (await opt.count()) { await opt.click(); note('terms-type', 'selected Terms option'); }
    else {
      const opts = await page.getByRole('option').allTextContents().catch(() => []);
      note('terms-type-options', JSON.stringify(opts.slice(0, 10)));
      await page.keyboard.press('Escape');
    }
  }
  const posted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/additional_items')).catch(() => null);
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  if (await submit.count()) await submit.click();
  else await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await posted;
  if (res) {
    const body = await res.json().catch(() => null);
    note('terms-post', 'HTTP ' + res.status() + ' ' + JSON.stringify(body)?.slice(0, 400));
  } else {
    note('terms-post', 'no POST /additional_items captured');
  }
  await page.waitForTimeout(3000);
  await page.goto('/en/finance/sales-invoices/configuration/additional-items');
  await page.getByPlaceholder('Search', { exact: true }).fill('TEST Terms');
  await page.waitForTimeout(3000);
  const row = page.getByRole('row').filter({ hasText: 'TEST Terms' });
  note('terms-verify', 'rows matching TEST Terms: ' + (await row.count()));
});
