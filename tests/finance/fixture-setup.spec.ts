// Fixture setup for the Playwright ERP audit (run 4 / fix run).
// Creates the master-data fixtures the DATA-failing tests need. UI-driven;
// reuses the tests' own create flows. Safe to re-run: each step checks the
// list first and skips when the fixture already exists.
// Do NOT delete these records afterwards — the tests depend on them.
// TEMPORARY script: keep untracked; remove only when Basem says the fixtures
// are no longer needed.
import { test, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { randomUUID } from 'node:crypto';

test.setTimeout(240000);

const results: Record<string, string> = {};
function note(key: string, value: string) {
  results[key] = value;
  console.log(`FIXTURE ${key}: ${value}`);
}

async function pickOption(page: Page, comboboxName: RegExp | string, wanted: RegExp | string, typeToFilter = false) {
  const box = page.getByRole('combobox', { name: comboboxName as any });
  await box.click();
  const listbox = page.getByRole('listbox').filter({ visible: true }).last();
  const options = listbox.getByRole('option').filter({ hasNotText: /create new|إنشاء جديد/i });
  // Searchable comboboxes with paginated options (e.g. Warehouse Keepers)
  // need the value typed to filter the list. But typing can also empty the
  // list when the option label differs from the wanted text (e.g. an account
  // labelled 'Petty Cash #1111002'): then reopen unfiltered and match the
  // full list instead.
  if (typeof wanted === 'string' && typeToFilter) {
    await box.fill(wanted).catch(() => {});
    await page.waitForTimeout(1200);
    const matched = await options.filter({ hasText: wanted }).count().catch(() => 0);
    if (!matched) {
      await page.keyboard.press('Escape');
      await box.click();
      await page.waitForTimeout(1200);
    }
  }
  // Options load lazily (departments took ~5s to appear after the dropdown
  // opened) — wait for a matching option instead of reading immediately.
  await expect(options.filter({ hasText: wanted }).first()).toBeVisible({ timeout: 30000 });
  const texts = await options.allTextContents();
  // Option labels carry a " #id" suffix (e.g. 'Main Treasury#1',
  // 'وحدة #1 #16'), so an exact name never matches: try exact, then
  // starts-with, then contains.
  let hit = -1;
  if (typeof wanted === 'string') {
    const t = texts.map(x => x.trim());
    hit = t.findIndex(x => x === wanted);
    if (hit === -1) hit = t.findIndex(x => x.startsWith(wanted));
    if (hit === -1) hit = t.findIndex(x => x.includes(wanted));
  } else {
    hit = texts.findIndex(x => wanted.test(x.trim()));
  }
  if (hit === -1) throw new Error(`No option matching ${wanted} among: ${texts.slice(0, 10).join(' | ')}`);
  await options.nth(hit).click();
  return texts[hit].trim();
}

// Pick a real option from a combobox; if none exists, use its "create new"
// dialog to create one with the given name. Real options load lazily — wait
// up to 15s for one before concluding there are none (the Department dropdown
// shows only "Create new" for the first seconds, then 12 departments appear).
async function pickOrCreate(page: Page, comboboxName: RegExp | string, createName: string, preferred?: RegExp) {
  const box = page.getByRole('combobox', { name: comboboxName as any });
  await box.click();
  const listbox = page.getByRole('listbox').filter({ visible: true }).last();
  const options = listbox.getByRole('option');
  await expect(options.first()).toBeVisible();
  const real = options.filter({ hasNotText: /create new|إنشاء جديد/i });
  await expect(real.first()).toBeVisible({ timeout: 15000 }).catch(() => {});
  const realCount = await real.count();
  if (realCount > 0) {
    const texts = await real.allTextContents();
    let hit = preferred ? texts.findIndex(t => preferred.test(t.trim())) : -1;
    if (hit === -1) hit = 0;
    await real.nth(hit).click();
    return texts[hit].trim();
  }
  const createNew = options.filter({ hasText: /create new|إنشاء جديد/i }).first();
  await createNew.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox').first().fill(createName);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 45000 });
  return createName;
}

async function apiHeaders(page: Page, listUrl: string, listApi: string) {
  await page.goto('about:blank');
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === listApi);
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json' };
}

// Existence check via the list API (the UI search box does not reliably issue
// a ?search= request on every list, so UI search misses existing fixtures).
// Item names live under different keys per module (units use
// locale_unit_translates.name); a positive total for the exact search term is
// itself a match signal. Returns the matching item too (callers need its id).
async function findByApi(page: Page, headers: Record<string, string>, listApi: string, term: string) {
  const r = await page.request.get('https://apitenant.ototechs.com' + listApi + '?search=' + encodeURIComponent(term), { headers });
  if (!r.ok()) return null;
  const body = await r.json().catch(() => null);
  const collection = body?.data?.collection || [];
  const total = body?.data?.meta?.total ?? collection.length;
  if (!collection.length) return total > 0 ? { id: null } : null;
  const itemName = (item: any) => String(item.name ?? item.unit_name ?? item.title ?? item.locale_unit_translates?.name ?? '').trim();
  return collection.find((item: any) => itemName(item) === term) || (total === 1 && collection.length === 1 ? collection[0] : null);
}

async function searchList(page: Page, listUrl: string, listApi: string, term: string) {
  const headers = await apiHeaders(page, listUrl, listApi);
  const item = await findByApi(page, headers, listApi, term);
  return { headers, found: !!item, item };
}

// A create POST that fails only because the record already exists counts as
// "already exists" (idempotent re-runs), not a failure.
async function isDuplicate(res: any) {
  const body = await res.json().catch(() => null);
  const msg = JSON.stringify(body || '');
  return /already exists|duplicate|has already been taken|exists/i.test(msg);
}

// 1 — Unit of measure 'وحدة #1' (needed by the product create form).
test('fixture: unit وحدة #1', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/configuration/units', '/api/v1.0/unites', 'وحدة #1');
  if (found) { note('unit', 'already exists'); return; }
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByPlaceholder('Unit name', { exact: true }).fill('وحدة #1');
  await page.getByPlaceholder('Unit code', { exact: true }).fill('WHD1');
  await page.getByRole('combobox', { name: /Unit type/i }).click();
  await page.getByRole('option', { name: 'Primary', exact: true }).click();
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/unites');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await pending;
  if (!res.ok() && await isDuplicate(res)) { note('unit', 'already exists (duplicate create)'); return; }
  expect(res.ok()).toBeTruthy();
  note('unit', 'created وحدة #1');
});

// 2 — Employee 'new emp' (needed as warehouse keeper). Departments DO exist
// (HR#1, IT#2, ... 12 total — they load lazily, ~5s after the dropdown opens;
// an earlier probe read the list too early and wrongly concluded there were
// none). The Add Department dialog's Submit is dead (fires no request in 75s,
// no console errors) — recorded as a dev-bug candidate; no department needs
// creating for this fixture.
test('fixture: employee new emp', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/users/employees', '/api/v1.0/sales/employees', 'new emp');
  if (found) { note('employee', 'already exists'); return; }
  await page.goto('/en/users/employees/create');
  const today = new Date();
  const hiring = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;
  await page.getByRole('textbox', { name: 'Employee Name *' }).fill('new emp');
  await page.getByRole('textbox', { name: 'Surname *' }).fill('emp');
  await page.getByRole('textbox', { name: 'Mobile number *' }).fill('01001234567');
  await page.getByRole('textbox', { name: 'Email' }).fill(`new.emp.${Date.now()}@example.com`);
  await page.getByRole('textbox', { name: 'Password *', exact: true }).fill(`Qa!${randomUUID()}`);
  await page.getByRole('textbox', { name: 'Hiring Date' }).fill(hiring);
  const pickFirst = async (name: RegExp | string, prefer?: RegExp, createName?: string) => {
    if (createName) await pickOrCreate(page, name, createName, prefer);
    else {
      const box = page.getByRole('combobox', { name: name as any });
      await box.click();
      const listbox = page.getByRole('listbox').filter({ visible: true }).last();
      const options = listbox.getByRole('option').filter({ hasNotText: /create new|إنشاء جديد/i });
      await expect(options.first()).toBeVisible();
      if (prefer) {
        const texts = await options.allTextContents();
        const hit = texts.findIndex(t => prefer.test(t.trim()));
        if (hit !== -1) { await options.nth(hit).click(); return; }
      }
      await options.first().click();
    }
  };
  await pickFirst(/^Department/, /^HR\b/i, 'HR');
  await pickFirst(/^Division/, undefined, 'TEST Division');
  await pickFirst('Branch *', undefined, 'TEST Branch');
  await page.getByRole('textbox', { name: 'Title *' }).fill('QA');
  const mgr = page.getByRole('combobox', { name: 'Direct manager *' });
  await mgr.click();
  const mgrList = page.getByRole('listbox').filter({ visible: true }).last();
  const mgrOptions = mgrList.getByRole('option').filter({ hasNotText: /create new|إنشاء جديد/i });
  await expect(mgrOptions.first()).toBeVisible();
  const noMgr = mgrOptions.filter({ hasText: /no manager/i }).first();
  if (await noMgr.count()) await noMgr.click();
  else await mgrOptions.first().click();
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/sales/employees');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  if (!res.ok() && await isDuplicate(res)) { note('employee', 'already exists (duplicate create)'); return; }
  expect(res.ok()).toBeTruthy();
  note('employee', 'created new emp');
});

// 3 — Warehouse 'مخزن الرياض' (id 1; keeper 'new emp'; Riyadh address — the
// city dropdown is unfiltered, so pick Riyadh entries that are actually
// listed). The name is exactly 'مخزن الرياض' — the transfer tests select the
// option label 'مخزن الرياض #1' (name + ' #' + id), and the workflow tests
// expect the combobox value to be 'مخزن الرياض'. (An earlier version of this
// fixture created it as 'مخزن الرياض #1'; the transaction spec renames it.)
test('fixture: warehouse مخزن الرياض', async ({ page }) => {
  await login(page);
  const first = await searchList(page, '/en/finance/inventory/configuration/warehouses', '/api/v1.0/inventory/warehouses', 'مخزن الرياض');
  if (first.found) { note('warehouse', 'already exists id=' + first.item?.id); return; }
  const legacy = await searchList(page, '/en/finance/inventory/configuration/warehouses', '/api/v1.0/inventory/warehouses', 'مخزن الرياض #1');
  if (legacy.found) { note('warehouse', 'legacy name مخزن الرياض #1 exists id=' + legacy.item?.id + ' (transaction spec renames it)'); return; }
  await page.goto('/en/finance/inventory/configuration/warehouses/create');
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill('مخزن الرياض');
  await pickOption(page, /^Warehouse Keepers/, 'new emp', true);
  await pickOption(page, /^Country/, /Saudi/i);
  await pickOption(page, /^Area/, /Riyadh/i);
  await pickOption(page, /^City/, /Riyadh/i);
  await page.getByRole('textbox', { name: 'Short number *', exact: true }).fill(String(Date.now()).slice(-8));
  await page.getByRole('textbox', { name: 'Address *', exact: true }).fill('Automation fixture warehouse');
  await page.getByRole('textbox', { name: 'Landmark', exact: true }).fill('Fixture landmark');
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/inventory/warehouses');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) { note('warehouse', 'already exists (duplicate create)'); return; }
  expect(res.ok(), body.message || '').toBeTruthy();
  note('warehouse', 'created مخزن الرياض id=' + body.data?.id);
});

// 4a — Product categories 'new' + 'الرئيسيه' (created on the Product
// Categories page: Name * + Short code * + Save; the product form's Category
// combobox only offers "Create new" for a missing category, it cannot create
// one inline).
const categoriesUrl = '/en/finance/inventory/inventory-managment/product-categories';
const categoriesApi = '/api/v1.0/inventory/product_categories';
async function createCategory(page: Page, name: string, code: string) {
  await page.goto(categoriesUrl);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill(name);
  await page.getByRole('textbox', { name: 'Short code *', exact: true }).fill(code);
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Fixture category');
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === categoriesApi);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) return null;
  expect(res.ok(), body.message || '').toBeTruthy();
  return String(body.data?.id);
}

test('fixture: category new', async ({ page }) => {
  await login(page);
  const { found, item } = await searchList(page, categoriesUrl, categoriesApi, 'new');
  if (found) { note('category-new', 'already exists id=' + item?.id); return; }
  const id = await createCategory(page, 'new', 'NEW');
  note('category-new', id ? 'created new id=' + id : 'already exists (duplicate create)');
});

test('fixture: category الرئيسيه', async ({ page }) => {
  await login(page);
  const { found, item } = await searchList(page, categoriesUrl, categoriesApi, 'الرئيسيه');
  if (found) { note('category-main', 'already exists id=' + item?.id); return; }
  const id = await createCategory(page, 'الرئيسيه', 'MAIN');
  note('category-main', id ? 'created الرئيسيه id=' + id : 'already exists (duplicate create)');
});

// 4 — Product 'gold' (type Product, category 'new', unit 'وحدة #1' — the
// products-services test uses exactly this unit; there is no 'Piece' unit in
// the system).
// 5 — Product 'TEST-category-holder' (category 'الرئيسيه').
async function createProduct(page: Page, name: string, category: string, categoryId: string) {
  await page.goto('/en/finance/inventory/inventory-managment/products-services');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill(name);
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await page.getByRole('combobox', { name: 'Unit of measure *', exact: true }).click();
  // The option label is the unit name plus " #id" ("وحدة #1 #16"), so an exact
  // 'وحدة #1' match never resolves — match by substring instead.
  await page.getByRole('option', { name: /وحدة #1/ }).first().click();
  const cat = page.getByRole('combobox', { name: 'Category', exact: true });
  await cat.click();
  await expect(page.getByRole('option').filter({ hasNotText: 'Create new' }).first()).toBeVisible();
  await cat.fill(category);
  await page.getByRole('option', { name: category + ' #' + categoryId, exact: true }).click();
  await page.getByRole('tab', { name: 'Purchase information', exact: true }).click();
  // For a Product (unlike a Service) the Account field only appears after
  // "Can be purchased" AND "If expanded, select account" are both checked.
  // 'gold' must be purchasable — the smoke test raises a purchase order for
  // it. The account option is labelled 'Petty Cash#1111002' (no space before
  // #), so match by regex.
  await page.getByRole('checkbox', { name: 'Can be purchased', exact: true }).check();
  await page.getByRole('checkbox', { name: 'If expanded, select account', exact: true }).check();
  await page.getByRole('combobox', { name: 'Account *', exact: true }).click();
  await page.getByRole('option', { name: /Petty Cash.*1111002/ }).first().click();
  // "Can be purchased" makes Tax * required (red border, empty = Submit fires
  // no request). Select a VAT/15% rate if offered, else the first tax option;
  // then fill Tax reason too if it becomes enabled.
  const purchasePanel = page.getByRole('tabpanel', { name: 'Purchase information' });
  // The Tax combobox has no accessible name (its label is not associated —
  // a /^Tax/" query only matches the Tax-reason box, id
  // purchase-tax-exemption-reason). Locate it by placeholder: the panel's
  // comboboxes are Account ("Choose an account"), Tax ("Select") and Tax
  // reason ("Select", disabled) — the Tax box is the first enabled "Select".
  const taxBox = purchasePanel.locator('input[placeholder="Select"]:not([disabled])').first();
  await taxBox.click();
  const taxOpts = page.getByRole('option');
  await expect(taxOpts.first()).toBeVisible();
  const taxTexts = await taxOpts.allTextContents();
  const taxHit = taxTexts.findIndex(t => /15\s*%|VAT/i.test(t));
  await taxOpts.nth(taxHit === -1 ? 0 : taxHit).click();
  await page.waitForTimeout(1500);
  const reasonBox = page.locator('#purchase-tax-exemption-reason');
  if (await reasonBox.count() && await reasonBox.isEnabled().catch(() => false)) {
    await reasonBox.click();
    const reasonOpts = page.getByRole('option');
    await expect(reasonOpts.first()).toBeVisible({ timeout: 15000 }).catch(() => {});
    if (await reasonOpts.count()) await reasonOpts.first().click();
  }
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/inventory/products');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) return undefined;
  expect(res.ok(), body.message || '').toBeTruthy();
  return body.data?.id;
}

test('fixture: product gold + category new', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/inventory-managment/products-services', '/api/v1.0/inventory/products', 'gold');
  if (found) { note('product-gold', 'already exists'); return; }
  const cat = await searchList(page, categoriesUrl, categoriesApi, 'new');
  if (!cat.item?.id) throw new Error('category "new" not found — run the category fixture first');
  const id = await createProduct(page, 'gold', 'new', String(cat.item.id));
  note('product-gold', id ? 'created gold id=' + id + ' (category new)' : 'already exists (duplicate create)');
});

test('fixture: product holder + category الرئيسيه', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/inventory-managment/products-services', '/api/v1.0/inventory/products', 'TEST-category-holder');
  if (found) { note('product-holder', 'already exists'); return; }
  const cat = await searchList(page, categoriesUrl, categoriesApi, 'الرئيسيه');
  if (!cat.item?.id) throw new Error('category "الرئيسيه" not found — run the category fixture first');
  const id = await createProduct(page, 'TEST-category-holder', 'الرئيسيه', String(cat.item.id));
  note('product-holder', id ? 'created TEST-category-holder id=' + id + ' (category الرئيسيه)' : 'already exists (duplicate create)');
});

// 5b — Product 'potat' (manufacturing output product; the manufacturing tests
// select it by name and expect the output combobox value to be exactly
// 'potat'. Its code is whatever the system assigns — the tests no longer
// hard-code P-0002.)
test('fixture: product potat', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/inventory-managment/products-services', '/api/v1.0/inventory/products', 'potat');
  if (found) { note('product-potat', 'already exists'); return; }
  const cat = await searchList(page, categoriesUrl, categoriesApi, 'new');
  if (!cat.item?.id) throw new Error('category "new" not found — run the category fixture first');
  const id = await createProduct(page, 'potat', 'new', String(cat.item.id));
  note('product-potat', id ? 'created potat id=' + id + ' (category new)' : 'already exists (duplicate create)');
});

// 6 — Vendor + 7 — Customer (both are /sales/customers contacts).
async function createContact(page: Page, base: string, name: string, type: string) {
  await page.goto('about:blank');
  const pending0 = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === '/api/v1.0/sales/customers' && !new URL(r.url()).searchParams.get('search'));
  await page.goto(base);
  await pending0;
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('radio', { name: type, exact: true }).check();
  const nameBox = page.locator('input[name="name"], input[name="contact_name"]').first();
  await nameBox.fill(name);
  await page.locator('input[name=company_email]').fill(`${name.replace(/[^a-z0-9]/gi, '').toLowerCase()}.${Date.now()}@example.com`);
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/sales/customers'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) return 'duplicate';
  expect(res.ok(), body.message || '').toBeTruthy();
  return String(body.data.id);
}

test('fixture: vendor TEST Vendor 1', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/contacts/vendors', '/api/v1.0/sales/customers', 'TEST Vendor 1');
  if (found) { note('vendor', 'already exists'); return; }
  const id = await createContact(page, '/en/contacts/vendors', 'TEST Vendor 1', 'Commercial');
  note('vendor', id === 'duplicate' ? 'already exists (duplicate create)' : 'created TEST Vendor 1 id=' + id);
});

test('fixture: customer TEST Customer 1', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/contacts/customers', '/api/v1.0/sales/customers', 'TEST Customer 1');
  if (found) { note('customer', 'already exists'); return; }
  const id = await createContact(page, '/en/contacts/customers', 'TEST Customer 1', 'Commercial');
  note('customer', id === 'duplicate' ? 'already exists (duplicate create)' : 'created TEST Customer 1 id=' + id);
});

// 8 — Tags x2.
// BLOCKED (2026-11-30): POST /api/v1.0/finance/tags requires `module_id`
// (HTTP 400 "The module id field is required"), and the module id for the
// Accounts/Cost Centers tag scope is unknown (module ids are large, e.g.
// Sales Quotations=72). The Tags field in the Add-account and Add-cost-center
// dialogs is inert with zero tags in the system — clicking/typing shows no
// options, no "create new" entry, and fires no tag request (probed twice).
// Needs the dev team / Basem: the correct module_id, or a working tag-create
// UI flow. The Tags x6 tests stay DATA-blocked until then. This test records
// the API failure and passes so the other fixtures still run.
test('fixture: tags FIX-TAG-A + FIX-TAG-B', async ({ page }) => {
  await login(page);
  const captured = page.waitForResponse(r => new URL(r.url()).pathname.startsWith('/api/v1.0/') && r.request().method() === 'GET');
  await page.goto('/en/finance/inventory/inventory-managment/products-services', { waitUntil: 'domcontentloaded' });
  const apiRes = await captured;
  const headers = apiRes.request().headers();
  const auth = headers['authorization'] || '';
  const tenant = headers['x-tenant'] || 'kkk';
  const baseHeaders = { Authorization: auth, 'X-Tenant': tenant, 'X-Lang-Code': headers['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
  const existing = await page.request.get('https://apitenant.ototechs.com/api/v1.0/finance/tags?limit=100', { headers: baseHeaders });
  const existingBody = await existing.json().catch(() => null);
  const names = new Set((existingBody?.data?.collection || []).map((t: any) => t.name));
  for (const tag of ['FIX-TAG-A', 'FIX-TAG-B']) {
    if (names.has(tag)) { note('tag-' + tag, 'already exists'); continue; }
    try {
      const r = await page.request.post('https://apitenant.ototechs.com/api/v1.0/finance/tags', { headers: baseHeaders, data: { name: tag }, timeout: 20000 });
      const body = await r.json().catch(() => null);
      if (!r.ok() || body?.is_success === false) {
        console.log(`FIXTURE tag-${tag}: API create failed HTTP ${r.status()} ${JSON.stringify(body)?.slice(0, 300)}`);
        note('tag-' + tag, 'FAILED via API — needs UI create-new flow');
      } else {
        note('tag-' + tag, 'created id=' + body?.data?.id);
      }
    } catch (e) {
      console.log(`FIXTURE tag-${tag}: API create error/timeout ${String(e).slice(0, 200)}`);
      note('tag-' + tag, 'BLOCKED — API create timed out/failed (module_id unknown)');
    }
  }
});

// 9 — Draft payment voucher (must stay Draft; do NOT delete).
// Required fields per the voucher spec's valid() helper: Date, Treasury name
// 'Main Treasury', Description, account 'Petty Cash 1111002', amount, Notes.
test('fixture: draft payment voucher', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/accounting/payment-vouchers', '/api/v1.0/finance/payment_receipt_vouchers', 'PV-FIXTURE-DRAFT');
  if (found) { note('voucher', 'already exists'); return; }
  await page.goto('/en/finance/accounting/payment-vouchers');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const field = (n: string) => page.getByRole('textbox', { name: n, exact: true });
  await expect(field('Description *')).toBeVisible();
  const today = new Date();
  const date = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}/${today.getFullYear()}`;
  await field('Date *').fill(date);
  await field('Date *').press('Escape');
  await field('Date *').press('Tab');
  await field('Ref No').fill(String(Date.now()).slice(-8));
  await pickOption(page, 'Treasury name *', 'Main Treasury');
  await field('Description *').fill('PV-FIXTURE-DRAFT');
  // The account option is labelled 'Petty Cash #1111002' (name + #number),
  // which does not contain 'Petty Cash 1111002' as a substring — match by regex.
  await pickOption(page, 'Choose an account', /Petty Cash.*1111002/);
  await field('0').fill('1.25');
  await field('Description').fill('Automation line');
  await field('Write your Notes').fill('Fixture draft voucher');
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/finance/payment_receipt_vouchers');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Draft', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) { note('voucher', 'already exists (duplicate create)'); return; }
  expect(res.ok(), body.message || '').toBeTruthy();
  note('voucher', 'created draft voucher id=' + body.data?.id + ' status=' + body.data?.status);
});
