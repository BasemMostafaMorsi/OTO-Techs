import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXTURE-SALES60: SI + return + terms + tags + PO-rep fixtures for the
// final verification of the 28 never-verified tests (2026-12-01).
// Idempotent where the API allows a lookup; UI-driven where BUG 10 forces it
// (SI customer dropdown offers only "Create new" — the dialog path is used).
// TEMPORARY: keep untracked; remove only when Basem says fixtures are unneeded.
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';
const SI_API = '/api/v1.0/sales_purchase/sales_invoices';
const RET_API = '/api/v1.0/sales_purchase/sales_credit_notes';

function note(key: string, value: string) {
  console.log(`FIXTURE60 ${key}: ${value}`);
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

async function findFixtureSi(page: Page, headers: Record<string, string>, notesTag: string) {
  const r = await page.request.get(API + SI_API + '?limit=100', { headers });
  if (!r.ok()) return null;
  const col = (await r.json().catch(() => null))?.data?.collection || [];
  return col.find((s: any) => String(s.notes || s.note || '').includes(notesTag) || String(s.customer?.name || '').includes('TEST SI Customer') && String(s.notes || '').includes(notesTag)) || null;
}

// Create a draft SI via the UI (Create-new customer dialog path — BUG 10).
// Returns { id, number, grand_total }.
async function createDraftSi(page: Page, qty: string, notesTag: string) {
  await page.goto('/en/finance/sales-invoices/invoices/create?tab=items');
  await expect(page.getByRole('button', { name: 'Submit', exact: true })).toBeVisible({ timeout: 60000 });
  const customer = page.getByRole('combobox', { name: 'Customer name *', exact: true });
  await expect.poll(async () => {
    if ((await customer.getAttribute('aria-expanded')) !== 'true') await customer.click();
    return customer.getAttribute('aria-expanded');
  }, { timeout: 30000 }).toBe('true');
  await page.waitForTimeout(2500);
  // BUG 10: only "Create new" is offered — create the customer inline.
  const createNew = page.getByRole('option', { name: /create new/i });
  await createNew.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 30000 });
  const individual = dialog.getByRole('radio', { name: 'Individual', exact: true });
  if (await individual.count()) await individual.first().click().catch(() => {});
  const nameBox = dialog.getByRole('textbox', { name: /name \(en\)/i }).first();
  await nameBox.fill('TEST SI Customer');
  const taxBox = dialog.getByRole('textbox', { name: /tax card/i }).first();
  await taxBox.fill('300000000000003');
  const crBox = dialog.getByRole('textbox', { name: /commercial registration/i }).first();
  await crBox.fill('1010000000');
  const created = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales/customers')).catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 60000 });
  const cres = await created;
  note('si-customer-create', cres ? 'HTTP ' + cres.status() : 'no POST captured');
  await page.waitForTimeout(2500);
  await expect(customer).not.toHaveValue('', { timeout: 30000 });
  note('si-customer', await customer.inputValue());
  // Warehouse Riyadh (#1).
  const wh = page.getByRole('combobox', { name: 'Warehouse Name *', exact: true });
  await wh.click();
  await page.waitForTimeout(2500);
  await page.getByRole('option').filter({ hasText: /#1\s*$/ }).first().click();
  await page.waitForTimeout(2500);
  // Product gold (P-0006).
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
  await page.getByRole('tab', { name: 'Sales', exact: true }).click();
  await page.getByRole('textbox', { name: 'Write your notes', exact: true }).fill(notesTag);
  const saved = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/sales_purchase/sales_invoices'));
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save as Draft', exact: true }).click();
  const response = await saved;
  const body = await response.json().catch(() => null);
  note('si-create-' + notesTag, 'HTTP ' + response.status() + ' id=' + body?.data?.id + ' number=' + body?.data?.sales_invoice_number + ' total=' + body?.data?.grand_total);
  expect(response.ok()).toBeTruthy();
  return { id: body.data.id, number: body.data.sales_invoice_number, grand_total: body.data.grand_total };
}

// Open an SI edit page, dump the Save menu, click an action if offered.
// Returns the SI detail afterwards.
async function siMenuAction(page: Page, headers: Record<string, string>, id: number, action: string) {
  await page.goto('/en/finance/sales-invoices/invoices/edit/' + id + '?tab=sales');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(2000);
  const items = await page.getByRole('menuitem').allTextContents().catch(() => []);
  note('si-menu-' + id, JSON.stringify(items));
  const target = page.getByRole('menuitem', { name: action, exact: true });
  if (!(await target.count())) { note('si-menu-' + id, action + ' NOT offered'); return await getSi(page, headers, id); }
  const acted = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/sales_purchase/sales_invoices/' + id) && ['PUT', 'PATCH', 'POST'].includes(r.request().method())).catch(() => null);
  await target.click();
  const res = await acted;
  if (res) note('si-' + action + '-' + id, 'HTTP ' + res.status() + ' ' + JSON.stringify(await res.json().catch(() => null))?.slice(0, 300));
  await page.waitForTimeout(3000);
  return await getSi(page, headers, id);
}

// Import an SI into a new return draft; qtyOverride sets the first line qty.
async function createReturnDraft(page: Page, siNumber: string, qtyOverride: string | null, notesTag: string) {
  await page.goto('/en/finance/sales-invoices/return-invoices/create');
  await expect(page.getByRole('button', { name: 'Import from', exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Import from', exact: true }).click();
  await page.getByText('Sales Invoice', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sales Invoice', exact: true });
  await expect(dialog.getByRole('radio').first()).toBeVisible({ timeout: 30000 });
  // Find the radio whose row shows our invoice number.
  const rows = dialog.getByRole('row');
  const n = await rows.count();
  let picked = -1;
  for (let i = 0; i < n; i++) {
    const t = (await rows.nth(i).innerText().catch(() => ''));
    if (t.includes(siNumber)) { picked = i; break; }
  }
  if (picked === -1) {
    // Fallback: search by invoice number.
    const search = dialog.getByRole('textbox', { name: 'Invoice No / Name', exact: true });
    await search.fill(siNumber);
    await page.waitForTimeout(2500);
    const rows2 = dialog.getByRole('row');
    const n2 = await rows2.count();
    for (let i = 0; i < n2; i++) {
      const t = (await rows2.nth(i).innerText().catch(() => ''));
      if (t.includes(siNumber)) { picked = i; break; }
    }
  }
  expect(picked, 'SI ' + siNumber + ' must appear in the import dialog').toBeGreaterThanOrEqual(0);
  const sourceWait = page.waitForResponse(r => r.request().method() === 'GET' && /\/sales_purchase\/sales_invoices\/[^/]+$/.test(new URL(r.url()).pathname));
  await dialog.getByRole('radio').nth(picked).check();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const src = await sourceWait;
  const srcBody = (await src.json().catch(() => null))?.data;
  note('return-import-' + notesTag, 'source SI id=' + srcBody?.id + ' remaining=' + srcBody?.sales_invoice_items?.[0]?.remaining_quantity);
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
  note('return-create-' + notesTag, 'HTTP ' + response.status() + ' id=' + body?.data?.id);
  expect(response.ok()).toBeTruthy();
  return { id: body.data.id, sourceId: srcBody?.id };
}

test('fixture: tags FIX-TAG-A + FIX-TAG-B (module_id=4)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/accounting/accounts');
  const existing = await page.request.get(API + '/api/v1.0/finance/tags?module_id=4&limit=100', { headers });
  const names = new Set(((await existing.json().catch(() => null))?.data?.collection || []).map((t: any) => t.name));
  for (const tag of ['FIX-TAG-A', 'FIX-TAG-B']) {
    if (names.has(tag)) { note('tag-' + tag, 'already exists'); continue; }
    const r = await page.request.post(API + '/api/v1.0/finance/tags', { headers, data: { name: tag, module_id: 4 }, timeout: 20000 });
    const body = await r.json().catch(() => null);
    note('tag-' + tag, 'HTTP ' + r.status() + ' ' + JSON.stringify(body)?.slice(0, 300));
  }
});

test('fixture: terms TEST Terms (additional item type 1)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/configuration/additional-items');
  const chk = await page.request.get(API + '/api/v1.0/additional_items?type=1&search=TEST%20Terms', { headers }).catch(() => null);
  const found = chk && chk.ok() ? ((await chk.json().catch(() => null))?.data?.collection?.length ?? 0) > 0 : false;
  if (found) { note('terms', 'TEST Terms already exists'); return; }
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByPlaceholder('Terms & conditions name', { exact: true }).fill('TEST Terms');
  const desc = page.getByPlaceholder('Description', { exact: true });
  if (await desc.count()) await desc.fill('Fixture terms for list tests');
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  if (await submit.count()) await submit.click();
  else await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(4000);
  const re = await page.request.get(API + '/api/v1.0/additional_items?type=1&search=TEST%20Terms', { headers }).catch(() => null);
  const n = re && re.ok() ? ((await re.json().catch(() => null))?.data?.collection?.length ?? 0) : -1;
  note('terms', 'records matching TEST Terms after create: ' + n);
});

test('fixture: SI-A gold x5 + validate', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  let si = await findFixtureSi(page, headers, 'SI-A-FIXTURE');
  if (!si) si = await createDraftSi(page, '5', 'SI-A-FIXTURE');
  const id = si.id;
  note('si-a', 'id=' + id + ' status=' + si.status);
  if (Number(si.status) !== 3) {
    const after = await siMenuAction(page, headers, id, 'Validate');
    note('si-a-validated', 'status=' + after?.status + ' journals=' + (after?.journal_entries?.length ?? 0));
  }
});

test('fixture: SI-B gold x1 + fully-returned draft return', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  let si = await findFixtureSi(page, headers, 'SI-B-FIXTURE');
  if (!si) si = await createDraftSi(page, '1', 'SI-B-FIXTURE');
  const id = si.id;
  note('si-b', 'id=' + id + ' number=' + (si.sales_invoice_number ?? si.number) + ' status=' + si.status);
  if (Number(si.status) !== 3) {
    const after = await siMenuAction(page, headers, id, 'Validate');
    note('si-b-validated', 'status=' + after?.status);
  }
  const fresh = await getSi(page, headers, id);
  const remaining = Number(fresh?.sales_invoice_items?.[0]?.remaining_quantity ?? -1);
  const credited = Number(fresh?.sales_invoice_items?.[0]?.credited_quantity ?? -1);
  note('si-b-before-return', 'remaining=' + remaining + ' credited=' + credited);
  if (remaining > 0) {
    const number = String(fresh?.sales_invoice_number ?? si.sales_invoice_number ?? si.number);
    const ret = await createReturnDraft(page, number, null, 'SI-B-FULL-RETURN');
    const afterRet = await getSi(page, headers, id);
    note('si-b-after-return', 'return id=' + ret.id + ' remaining=' + afterRet?.sales_invoice_items?.[0]?.remaining_quantity + ' credited=' + afterRet?.sales_invoice_items?.[0]?.credited_quantity);
  } else {
    note('si-b-after-return', 'already fully returned, no new return needed');
  }
});

test('fixture: completed return from SI-A (qty 1) + validate to status 3', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const siA = await findFixtureSi(page, headers, 'SI-A-FIXTURE');
  expect(siA, 'SI-A must exist first').toBeTruthy();
  const number = String(siA.sales_invoice_number);
  const ret = await createReturnDraft(page, number, '1', 'RETURN-FIXTURE-COMPLETED');
  // Validate the return via its edit page Save menu.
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

test('fixture: completed SI status 3 + journals', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/sales-invoices/invoices');
  const siA = await findFixtureSi(page, headers, 'SI-A-FIXTURE');
  const a = siA ? await getSi(page, headers, siA.id) : null;
  if (a && Number(a.status) === 3 && Array.isArray(a.journal_entries) && a.journal_entries.length > 0) {
    note('si-completed', 'SI-A already status 3 with ' + a.journal_entries.length + ' journals; no SI-C needed');
    return;
  }
  note('si-completed', 'SI-A status=' + a?.status + ' journals=' + (a?.journal_entries?.length ?? 0) + ' — trying Post on SI-A');
  if (a) {
    const afterPost = await siMenuAction(page, headers, a.id, 'Post');
    note('si-a-posted', 'status=' + afterPost?.status + ' journals=' + (afterPost?.journal_entries?.length ?? 0));
    if (Number(afterPost?.status) === 3 && (afterPost?.journal_entries?.length ?? 0) > 0) { note('si-completed', 'SI-A now status 3 with journals'); return; }
  }
  // Fallback: dedicated SI-C driven to status 3.
  let siC = await findFixtureSi(page, headers, 'SI-C-FIXTURE');
  if (!siC) siC = await createDraftSi(page, '2', 'SI-C-FIXTURE');
  const v = await siMenuAction(page, headers, siC.id, 'Validate');
  note('si-c-validated', 'status=' + v?.status + ' journals=' + (v?.journal_entries?.length ?? 0));
  if (Number(v?.status) !== 3) {
    const p = await siMenuAction(page, headers, siC.id, 'Post');
    note('si-c-posted', 'status=' + p?.status + ' journals=' + (p?.journal_entries?.length ?? 0));
  }
});

test('fixture: PO sales rep -> Nadine (Purchase Person filter)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/finance/purchase-invoices/orders');
  const r = await page.request.get(API + '/api/v1.0/sales_purchase/purchase_orders?limit=20', { headers });
  const col = (await r.json().catch(() => null))?.data?.collection || [];
  const pos = col.filter((p: any) => p.supplier?.name?.includes('TEST Vendor'));
  note('po-rep', 'TEST Vendor POs: ' + pos.map((p: any) => p.id + '(rep=' + (p.sales_user?.name ?? p.sales_user_id) + ')').join(', '));
  for (const po of pos) {
    if (Number(po.sales_user_id) === 4) { note('po-rep-' + po.id, 'already Nadine'); continue; }
    await page.goto('/en/finance/purchase-invoices/orders/edit/' + po.id);
    const rep = page.getByRole('combobox', { name: /sales representative/i }).first();
    await expect(rep).toBeVisible({ timeout: 60000 });
    await rep.click();
    await page.waitForTimeout(2500);
    // Scroll the listbox (paginated) until the Nadine #4 option appears.
    const target = page.getByRole('option').filter({ hasText: /#4\s*$/ });
    let found = false;
    for (let n = 0; n < 20; n++) {
      if (await target.count()) { found = true; break; }
      const count = await page.getByRole('option').count();
      await page.getByRole('listbox').evaluate((e: any) => { e.scrollTop = e.scrollHeight; });
      await expect.poll(() => page.getByRole('option').count(), { timeout: 15000 }).toBeGreaterThan(count).catch(() => {});
    }
    if (!found) { note('po-rep-' + po.id, 'Nadine #4 NOT found in rep dropdown after scrolling'); continue; }
    await target.first().click();
    await page.waitForTimeout(2000);
    const saved = page.waitForResponse(r2 => new URL(r2.url()).pathname.endsWith('/sales_purchase/purchase_orders/' + po.id) && ['PUT', 'PATCH', 'POST'].includes(r2.request().method())).catch(() => null);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const menuDraft = page.getByRole('menuitem', { name: 'Save as Draft', exact: true });
    if (await menuDraft.count()) await menuDraft.click();
    const res = await saved;
    note('po-rep-' + po.id, 'save HTTP ' + (res ? res.status() : 'none captured'));
    await page.waitForTimeout(2000);
  }
});
