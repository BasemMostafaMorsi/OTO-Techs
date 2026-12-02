import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP3-SALES60: (1) completed return from SI-B id=2 + validate to status 3
// (also fully returns SI-B). (2) Terms: the create form has a REQUIRED
// 'Select pages' combobox — pick a page before Submit, else no POST fires.
// Lesson: after import Add, the Replace dialog appears with a delay — WAIT
// for it (up to 8s) and click Delete and Replace; then wait for the Sales
// Invoice dialog to hide before touching anything else.
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';
const RET_API = '/api/v1.0/sales_purchase/sales_credit_notes';

function note(key: string, value: string) {
  console.log(`FIXUP3 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

async function importSiById(page: Page, siId: number) {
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
    // The Replace confirmation appears with a delay — WAIT for it.
    const replace = page.getByRole('dialog', { name: 'Replace Existing Sales Invoice?', exact: true });
    await replace.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    if (await replace.count()) {
      await replace.getByRole('button', { name: 'Delete and Replace', exact: true }).click();
      await expect(replace).toBeHidden({ timeout: 30000 });
      note('import-replace', 'replaced previous source at radio ' + index);
    }
    const resp = await sourceWait;
    const data = (await resp.json().catch(() => null))?.data;
    note('import-try', 'radio ' + index + ' -> SI id=' + data?.id);
    // The Sales Invoice dialog closes slowly after Add — wait for it.
    await expect(dialog).toBeHidden({ timeout: 60000 });
    if (Number(data?.id) === siId) { source = data; break; }
    if (index + 1 < count) {
      await expect(page.getByRole('button', { name: 'Import from', exact: true })).toBeVisible({ timeout: 60000 });
      await page.getByRole('button', { name: 'Import from', exact: true }).click();
      await page.getByText('Sales Invoice', { exact: true }).click();
      await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
    }
  }
  expect(source, 'SI id ' + siId + ' must be importable').toBeTruthy();
  return source;
}

test('fixup3: completed return from SI-B (qty 1) + validate to status 3', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const source = await importSiById(page, 2);
  const expectedRemaining = Number(source.sales_invoice_items[0].remaining_quantity);
  await expect.poll(async () => Number(await page.getByRole('spinbutton').first().inputValue()), { timeout: 60000, message: 'Imported quantity settles' }).toBe(expectedRemaining);
  note('import-settled', 'qty=' + expectedRemaining);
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

test('fixup3: terms TEST Terms (select a page, then submit)', async ({ page }) => {
  await login(page);
  await apiHeaders(page, '/en/finance/sales-invoices/configuration/additional-items');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.waitForTimeout(3000);
  await page.getByPlaceholder('Terms & conditions name', { exact: true }).fill('TEST Terms');
  const desc = page.getByPlaceholder('Description', { exact: true });
  if (await desc.count()) await desc.fill('Fixture terms for list tests');
  const pagesBox = page.getByPlaceholder('Select pages', { exact: true });
  note('terms-pages-box', 'count=' + (await pagesBox.count()));
  if (await pagesBox.count()) {
    await pagesBox.click();
    await page.waitForTimeout(2500);
    const opts = await page.getByRole('option').allTextContents().catch(() => []);
    note('terms-pages-options', JSON.stringify(opts.slice(0, 12)));
    if (opts.length) {
      await page.getByRole('option').first().click();
      await page.waitForTimeout(1500);
    }
    await page.keyboard.press('Escape').catch(() => {});
  }
  const posted = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/additional_items')).catch(() => null);
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  note('terms-submit-count', 'count=' + (await submit.count()) + ' disabled=' + (await submit.first().isDisabled().catch(() => 'n/a')));
  if (await submit.count()) await submit.click();
  else await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await posted;
  if (res) {
    const body = await res.json().catch(() => null);
    note('terms-post', 'HTTP ' + res.status() + ' ' + JSON.stringify(body)?.slice(0, 400));
  } else {
    note('terms-post', 'no POST captured — dumping visible alerts');
    const alerts = await page.locator('[role=alert], .MuiFormHelperText-root').filter({ visible: true }).allTextContents().catch(() => []);
    note('terms-alerts', JSON.stringify(alerts.slice(0, 10)));
  }
  await page.waitForTimeout(3000);
  await page.goto('/en/finance/sales-invoices/configuration/additional-items');
  await page.getByPlaceholder('Search', { exact: true }).fill('TEST Terms');
  await page.waitForTimeout(3000);
  const row = page.getByRole('row').filter({ hasText: 'TEST Terms' });
  note('terms-verify', 'rows matching TEST Terms: ' + (await row.count()));
});
