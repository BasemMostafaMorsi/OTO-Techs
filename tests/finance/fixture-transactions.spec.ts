// Transaction fixtures for the Playwright ERP audit (decision 8, Basem-approved
// 2026-11-30 22:34 EET): purchase orders + stock/transfer records the DATA
// tests need. UI-driven; each step checks first and skips when the fixture
// already exists (stable Ref Nos). Do NOT delete these records afterwards —
// the tests depend on them.
// TEMPORARY script: keep untracked; remove only when Basem says the fixtures
// are no longer needed.
//
// Dependency order (the tests hard-code these):
// - Warehouses MUST be id 1 'مخزن الرياض', id 2 'مخزن جدة', id 3 'مخزن مكة'
//   (workflow/manufacturing tests select option labels 'name #id' and expect
//   combobox values 'مخزن الرياض' / 'مخزن جدة' / 'مخزن مكة').
// - Product 'gold' must exist (its code is P-0006 now; the tests no longer
//   hard-code P-0004) and 'potat' must exist (manufacturing output product).
// - Receipts are VALIDATED (drafts do not move stock); the workflow balance
//   tests read gold's stock_details, and the owned-draft transfer test needs
//   gold stock >= 1 in Riyadh.
import { test, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';

test.setTimeout(240000);

const results: Record<string, string> = {};
function note(key: string, value: string) {
  results[key] = value;
  console.log(`FIXTURE-TX ${key}: ${value}`);
}

async function pickOption(page: Page, comboboxName: RegExp | string, wanted: RegExp | string, typeToFilter = false) {
  const box = page.getByRole('combobox', { name: comboboxName as any });
  await box.click();
  // The dropdown options load lazily; clicking the option the instant it
  // becomes visible can register a click without the selection landing in
  // the form's state (probe48: the receipt/transfer/scrap saves then fire
  // no POST at all). Wait for the dropdown to settle first (probe47's
  // 3 s waits after each combobox click are what made the save work).
  await page.waitForTimeout(2500);
  const listbox = page.getByRole('listbox').filter({ visible: true }).last();
  const options = listbox.getByRole('option').filter({ hasNotText: /create new|إنشاء جديد/i });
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
  await expect(options.filter({ hasText: wanted }).first()).toBeVisible({ timeout: 30000 });
  const texts = await options.allTextContents();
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
  // Close the dropdown so the next (dependent) combobox enables cleanly.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
  return texts[hit].trim();
}

async function apiHeaders(page: Page, listUrl: string, listApi: string) {
  await page.goto('about:blank');
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname === listApi);
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json' };
}

// Node fetch for ERP API calls. Playwright's page.request.get HANGS on
// this host (30s/60s timeouts, probe36/37) while the same GET via Node
// fetch returns in ~1s (probe37). All fixture API reads use Node fetch.
async function apiFetch(headers: Record<string, string>, listApi: string, query = '') {
  const url = 'https://apitenant.ototechs.com' + listApi + query;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
      const r = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.json().catch(() => null);
    } catch (e) {
      clearTimeout(timer);
      if (attempt === 1) return null;
    }
  }
  return null;
}

async function findByApi(headers: Record<string, string>, listApi: string, term: string) {
  // Fetch the full list (no ?search= — the search param does not reliably
  // match by reference_number on every endpoint) and filter client-side.
  const body = await apiFetch(headers, listApi, '?limit=100');
  const collection = body?.data?.collection || [];
  const itemName = (item: any) => String(item.name ?? item.reference_number ?? item.ref_no ?? item.title ?? '').trim();
  return collection.find((item: any) => itemName(item) === term) || null;
}

async function searchList(page: Page, listUrl: string, listApi: string, term: string) {
  const headers = await apiHeaders(page, listUrl, listApi);
  const item = await findByApi(headers, listApi, term);
  return { headers, found: !!item, item };
}

async function countByApi(page: Page, listUrl: string, listApi: string) {
  const headers = await apiHeaders(page, listUrl, listApi);
  const body = await apiFetch(headers, listApi, '?limit=1');
  return body?.data?.meta?.total ?? (body?.data?.collection?.length ?? 0);
}

async function isDuplicate(res: any) {
  const body = await res.json().catch(() => null);
  const msg = JSON.stringify(body || '');
  return /already exists|duplicate|has already been taken|exists/i.test(msg);
}

const field = (p: Page, name: string) => p.getByRole('textbox', { name, exact: true });
const txLine = (p: Page) => p.getByRole('row').filter({ has: p.getByRole('combobox', { name: 'Choose product', exact: true }) }).first();

// Fill a transfer line: product 'gold' + quantity. The unit price textbox
// is READONLY and auto-fills from gold's price (probe13d/14b) — never fill it.
// Returns the auto-filled unit price ('' while it is still loading).
async function fillLine(page: Page, quantity: string) {
  const box = page.getByRole('combobox', { name: 'Choose product', exact: true });
  await box.click();
  await page.waitForTimeout(2500);
  await expect(page.getByRole('option').filter({ hasText: 'gold' }).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('option').filter({ hasText: 'gold' }).first().click();
  await page.waitForTimeout(2500);
  const line = txLine(page);
  await line.getByRole('textbox').nth(0).fill(quantity);
  await line.getByRole('textbox').nth(0).blur();
  // Let the quantity change settle into the form's state before saving
  // (probe48: saving immediately after the fill fires no POST).
  await page.waitForTimeout(2000);
  // The price auto-fills from gold's price (set by the gold-price fixture);
  // wait for it so a later Validate does not fail on price 0.
  const priceBox = line.getByRole('textbox').nth(1);
  let price = '0';
  for (let i = 0; i < 15; i++) {
    price = await priceBox.inputValue().catch(() => '0');
    if (Number(price) > 0) break;
    await page.waitForTimeout(1000);
  }
  console.log('FIXTURE-TX line unit price auto-filled: ' + price);
  return price;
}

// Click Save, then pick a menu action ('Validate' or 'Save as Draft').
// Returns the POST/PUT response status/body when one arrives, else null.
async function saveWith(page: Page, action: string, urlPart: string) {
  const pending = page.waitForResponse(r => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && r.url().includes(urlPart), { timeout: 30000 }).catch(() => null);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(1000);
  const items = await page.getByRole('menuitem').allTextContents().catch(() => []);
  console.log('FIXTURE-TX save menu: ' + JSON.stringify(items));
  const target = page.getByRole('menuitem', { name: action, exact: true });
  if (await target.count()) await target.click();
  else {
    const fallback = page.getByRole('menuitem', { name: 'Save as Draft', exact: true });
    if (await fallback.count()) { console.log('FIXTURE-TX action ' + action + ' not offered, using Save as Draft'); await fallback.click(); }
    else throw new Error('No Save menu action found; menu was: ' + JSON.stringify(items));
  }
  const res = await pending;
  if (!res) return null;
  return { status: res.status(), ok: res.ok(), body: await res.json().catch(() => null) };
}

// --- Warehouses: rename id 1, create id 2 + id 3. ---

test('fixture-tx: rename warehouse 1 to مخزن الرياض', async ({ page }) => {
  await login(page);
  const { headers } = await searchList(page, '/en/finance/inventory/configuration/warehouses', '/api/v1.0/inventory/warehouses', 'مخزن الرياض');
  const wh = (await apiFetch(headers, '/api/v1.0/inventory/warehouses/1'))?.data;
  if (!wh) { note('warehouse-rename', 'warehouse id 1 not found via API — cannot rename'); return; }
  if (wh.name === 'مخزن الرياض') { note('warehouse-rename', 'already named مخزن الرياض (id 1)'); return; }
  // Rename through the UI edit form. The edit form's button is 'Save'
  // (probe16: edit forms use Save, create forms use Submit).
  await page.goto('/en/finance/inventory/configuration/warehouses/edit/1');
  const nameBox = page.getByRole('textbox', { name: 'Name *', exact: true });
  await expect(nameBox).toBeVisible({ timeout: 30000 });
  await nameBox.fill('مخزن الرياض');
  const pending = page.waitForResponse(r2 => ['PUT', 'PATCH', 'POST'].includes(r2.request().method()) && new URL(r2.url()).pathname === '/api/v1.0/inventory/warehouses/1');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  const body = await res.json().catch(() => null);
  expect(res.ok(), body?.message || '').toBeTruthy();
  note('warehouse-rename', 'renamed id 1 to مخزن الرياض (was ' + wh.name + ')');
});

test('fixture-tx: warehouse مخزن جدة', async ({ page }) => {
  await login(page);
  const { found, item } = await searchList(page, '/en/finance/inventory/configuration/warehouses', '/api/v1.0/inventory/warehouses', 'مخزن جدة');
  if (found) { note('warehouse-jeddah', 'already exists id=' + item?.id); return; }
  await page.goto('/en/finance/inventory/configuration/warehouses/create');
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill('مخزن جدة');
  await pickOption(page, /^Warehouse Keepers/, 'new emp', true);
  await pickOption(page, /^Country/, /Saudi/i);
  // The address dropdowns are swapped (BUG 2 family): the 'Area' combobox
  // lists REGIONS (cities) and the 'City' combobox lists AREAS. Jeddah's
  // region is Makkah Region (city_id 2); Jeddah itself is an area. The City
  // list initially shows only the first 20 areas (Riyadh's) — typing the
  // area name filters it (probe25c: typing 'Jeddah' shows 'Jeddah#21').
  await pickOption(page, /^Area/, /Makkah/i);
  await pickOption(page, /^City/, 'Jeddah', true);
  await page.getByRole('textbox', { name: 'Short number *', exact: true }).fill(String(Date.now()).slice(-8));
  await page.getByRole('textbox', { name: 'Address *', exact: true }).fill('Automation fixture warehouse Jeddah');
  await page.getByRole('textbox', { name: 'Landmark', exact: true }).fill('Fixture landmark');
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/inventory/warehouses');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) { note('warehouse-jeddah', 'already exists (duplicate create)'); return; }
  expect(res.ok(), body.message || '').toBeTruthy();
  note('warehouse-jeddah', 'created مخزن جدة id=' + body.data?.id + ' (workflow tests need id 2)');
});

test('fixture-tx: warehouse مخزن مكة', async ({ page }) => {
  await login(page);
  const { found, item } = await searchList(page, '/en/finance/inventory/configuration/warehouses', '/api/v1.0/inventory/warehouses', 'مخزن مكة');
  if (found) { note('warehouse-makkah', 'already exists id=' + item?.id); return; }
  await page.goto('/en/finance/inventory/configuration/warehouses/create');
  await page.getByRole('textbox', { name: 'Name *', exact: true }).fill('مخزن مكة');
  await pickOption(page, /^Warehouse Keepers/, 'new emp', true);
  await pickOption(page, /^Country/, /Saudi/i);
  // 'Area' lists regions: Makkah Region (city_id 2). 'City' lists areas:
  // Makkah itself is an area inside Makkah Region (type to filter, as above).
  await pickOption(page, /^Area/, /Makkah/i);
  await pickOption(page, /^City/, 'Makkah', true);
  await page.getByRole('textbox', { name: 'Short number *', exact: true }).fill(String(Date.now()).slice(-8));
  await page.getByRole('textbox', { name: 'Address *', exact: true }).fill('Automation fixture warehouse Makkah');
  await page.getByRole('textbox', { name: 'Landmark', exact: true }).fill('Fixture landmark');
  const pending = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/inventory/warehouses');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  const res = await pending;
  const body = await res.json();
  if (!res.ok() && await isDuplicate(res)) { note('warehouse-makkah', 'already exists (duplicate create)'); return; }
  expect(res.ok(), body.message || '').toBeTruthy();
  note('warehouse-makkah', 'created مخزن مكة id=' + body.data?.id + ' (workflow tests need id 3)');
});

// --- Gold price (the receipts test requires gold's unit price > 0; gold
// was created with no price, so the receipt's readonly unit price stayed 0).
// Set Sales Price 10 (+ the Purchase price when the field exists).

test('fixture-tx: set gold price to 10', async ({ page }) => {
  await login(page);
  await page.goto('/en/finance/inventory/inventory-managment/products-services/edit/a359f29d-2ce3-40e0-bb23-d0c0df20df51');
  await expect(page.getByRole('textbox', { name: 'Name *', exact: true })).toBeVisible({ timeout: 30000 });
  const salesTab = page.getByRole('tab', { name: 'Sales information' });
  await salesTab.click();
  await page.waitForTimeout(1500);
  const salesPrice = page.getByRole('textbox', { name: /Sales Price/, exact: false }).first();
  const current = await salesPrice.inputValue().catch(() => '');
  if (Number(current) > 0) { note('gold-price', 'already set: Sales Price=' + current); return; }
  await salesPrice.fill('10');
  const canSell = page.getByRole('checkbox', { name: 'Can be sold', exact: true });
  if (!(await canSell.isChecked().catch(() => true))) await canSell.check();
  const purchaseTab = page.getByRole('tab', { name: 'Purchase information' });
  await purchaseTab.click();
  await page.waitForTimeout(1500);
  const purchasePrice = page.getByRole('textbox', { name: /Purchase Price|Price/, exact: false }).first();
  if (await purchasePrice.count()) {
    const pv = await purchasePrice.inputValue().catch(() => '');
    if (!(Number(pv) > 0)) await purchasePrice.fill('10');
  }
  const pending = page.waitForResponse(r => ['PUT', 'PATCH', 'POST'].includes(r.request().method()) && new URL(r.url()).pathname === '/api/v1.0/inventory/products/a359f29d-2ce3-40e0-bb23-d0c0df20df51', { timeout: 30000 }).catch(() => null);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  note('gold-price', res ? `save HTTP ${res.status()} ok=${res.ok()}` : 'save response not captured (Save clicked)');
});

// --- Receipts price visibility (the receipts test sets this itself, but the
// fixture receipts need the price VISIBLE for the create-form Validate to
// work: with hide_prices_on_platform='1' the unit price input shows 0 and
// the create-form Validate fires no request. probe35b: setting the 'On
// platform' checkboxes to UNCHECKED makes hide='0' (visible) and the price
// displays 10.00.)

test('fixture-tx: ensure receipts prices visible', async ({ page }) => {
  await login(page);
  const { inventorySettings } = await import('./helpers/inventory-settings');
  const current = await inventorySettings(page, 'Receipts');
  if (current.hide_prices_on_platform === '0' && current.hide_total_value_on_platform === '0') {
    note('receipts-visibility', 'already visible (hide_prices=0 hide_total=0)');
    return;
  }
  const panel = page.getByRole('tabpanel', { name: 'Receipts', exact: true });
  await panel.getByRole('checkbox', { name: 'On platform', exact: true }).nth(0).setChecked(false);
  await panel.getByRole('checkbox', { name: 'On platform', exact: true }).nth(1).setChecked(false);
  const pending = page.waitForResponse(r => r.url().includes('/inventory/inventory_special_fields') && ['POST', 'PUT', 'PATCH'].includes(r.request().method()));
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await pending;
  expect(res.ok()).toBeTruthy();
  const after = await inventorySettings(page, 'Receipts');
  expect(after.hide_prices_on_platform).toBe('0');
  note('receipts-visibility', 'set visible (hide_prices=0 hide_total=0)');
});

// --- Receipts (VALIDATED — drafts do not move stock). ---

// Two-step receipt creation (proven by probes 30-33): save as a draft
// first, then open the draft on its edit page and Validate there (the
// edit-page Validate moves stock and sets gold's avg_cost; probe34 also
// proved the create-form Validate works, but the two-step is the one
// verified end-to-end here). BUG 9 (create-form Validate dead) is
// WITHDRAWN — probe38 showed PROBE-RCPT-2 was created + validated
// (status 3) by the create-form Validate; probe34's listener just missed
// the POST. The save response is captured by matching any ERP POST
// (apitenant.ototechs.com) — the receipt create endpoint does not contain
// '/inventory/' in its URL, so that filter never fires.
async function createReceipt(page: Page, ref: string, warehouseLabel: string, quantity: string) {
  await page.goto('/en/finance/inventory/transfer/receipts/create');
  await expect(field(page, 'Date *')).toBeVisible({ timeout: 30000 });
  await field(page, 'Ref No').fill(ref);
  await pickOption(page, 'Warehouse name *', warehouseLabel);
  await pickOption(page, 'Customer / Supplier name *', 'TEST Customer 1');
  await fillLine(page, quantity);
  const saved = await saveWith(page, 'Save as Draft', 'apitenant.ototechs.com');
  note('receipt-' + ref, saved ? `draft save HTTP ${saved.status} ok=${saved.ok}` : 'draft save response not captured — verifying via API');
  // Find the draft's id via the API, then validate it from its edit page.
  const { found, item } = await searchList(page, '/en/finance/inventory/transfer/receipts', '/api/v1.0/inventory/receipts', ref);
  expect(found, 'receipt draft ' + ref + ' not found after save').toBeTruthy();
  const id = item?.id;
  expect(id, 'receipt draft ' + ref + ' has no id').toBeTruthy();
  await page.goto('/en/finance/inventory/transfer/receipts/edit/' + id);
  await expect(field(page, 'Date *')).toBeVisible({ timeout: 30000 });
  const validated = await saveWith(page, 'Validate', 'apitenant.ototechs.com');
  note('receipt-' + ref, validated ? `validate HTTP ${validated.status} ok=${validated.ok}` : 'validate response not captured — verifying status via API');
  const { item: after } = await searchList(page, '/en/finance/inventory/transfer/receipts', '/api/v1.0/inventory/receipts', ref);
  expect(after?.status, 'receipt ' + ref + ' not validated (status=' + after?.status + ')').toBe(3);
}

test('fixture-tx: receipt gold into Riyadh (validated)', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/transfer/receipts', '/api/v1.0/inventory/receipts', 'FIX-RCPT-RIYADH');
  if (found) { note('receipt-riyadh', 'already exists'); return; }
  await createReceipt(page, 'FIX-RCPT-RIYADH', 'مخزن الرياض', '10');
  note('receipt-riyadh', 'created + validated (gold x10 into Riyadh)');
});

test('fixture-tx: receipt gold into Jeddah (validated)', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/transfer/receipts', '/api/v1.0/inventory/receipts', 'FIX-RCPT-JEDDAH');
  if (found) { note('receipt-jeddah', 'already exists'); return; }
  await createReceipt(page, 'FIX-RCPT-JEDDAH', 'مخزن جدة', '5');
  note('receipt-jeddah', 'created + validated (gold x5 into Jeddah)');
});

// --- Purchase orders (drafts; the list tests only need them to exist). ---

async function createPO(page: Page, ref: string, quantity: string) {
  await page.goto('/en/finance/purchase-invoices/orders/create');
  await expect(page.getByText('Create Purchase Order', { exact: true })).toBeVisible({ timeout: 30000 });
  await pickOption(page, 'Vendor name *', 'TEST Vendor 1');
  // Sales Representative lists employees (probe13b); 'new emp' is the
  // fixture employee and is always present.
  await pickOption(page, 'Sales Representative Name *', 'new emp');
  await pickOption(page, 'Warehouse Name *', 'مخزن الرياض');
  const productBox = page.getByRole('combobox', { name: 'Select Product', exact: true });
  await productBox.click();
  await expect(page.getByRole('option').filter({ hasText: 'gold' }).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('option').filter({ hasText: 'gold' }).first().click();
  const line = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
  await line.getByRole('spinbutton').nth(0).fill(quantity);
  // Unit price: fill only when editable (it may be readonly/auto-filled).
  const priceSpin = line.getByRole('spinbutton').nth(1);
  if (await priceSpin.isEditable().catch(() => false)) await priceSpin.fill('10');
  const pending = page.waitForResponse(r => ['POST', 'PUT'].includes(r.request().method()) && r.url().includes('/sales_purchase/purchase_orders'), { timeout: 30000 }).catch(() => null);
  await page.getByRole('button', { name: /submit/i }).click();
  await page.waitForTimeout(1000);
  const draft = page.getByRole('menuitem', { name: 'Save as Draft', exact: true });
  if (await draft.count()) await draft.click();
  const res = await pending;
  if (res) note('po-' + ref, `save HTTP ${res.status()} ok=${res.ok()}`);
  const total = await countByApi(page, '/en/finance/purchase-invoices/orders', '/api/v1.0/sales_purchase/purchase_orders');
  console.log('FIXTURE-TX po-' + ref + ' purchase-order total now: ' + total);
}

test('fixture-tx: purchase order 1', async ({ page }) => {
  await login(page);
  if ((await countByApi(page, '/en/finance/purchase-invoices/orders', '/api/v1.0/sales_purchase/purchase_orders')) >= 2) { note('po-1', 'already >= 2 purchase orders exist, skipping'); return; }
  await createPO(page, 'FIX-PO-1', '5');
  note('po-1', 'created (vendor TEST Vendor 1, Riyadh, gold x5, draft)');
});

test('fixture-tx: purchase order 2', async ({ page }) => {
  await login(page);
  if ((await countByApi(page, '/en/finance/purchase-invoices/orders', '/api/v1.0/sales_purchase/purchase_orders')) >= 2) { note('po-2', 'already >= 2 purchase orders exist, skipping'); return; }
  await createPO(page, 'FIX-PO-2', '3');
  note('po-2', 'created (vendor TEST Vendor 1, Riyadh, gold x3, draft)');
});

// --- Delivery / internal transfer / scrap (drafts — must not move stock). ---

test('fixture-tx: delivery gold from Riyadh (draft)', async ({ page }) => {
  await login(page);
  const pre = await searchList(page, '/en/finance/inventory/transfer/deliveries', '/api/v1.0/inventory/receipts', 'FIX-DLV-1');
  if (pre.found) { note('delivery', 'already exists id=' + pre.item?.id); return; }
  await page.goto('/en/finance/inventory/transfer/deliveries/create');
  await expect(field(page, 'Date *')).toBeVisible({ timeout: 30000 });
  await field(page, 'Ref No').fill('FIX-DLV-1');
  await pickOption(page, 'Warehouse name *', 'مخزن الرياض');
  await pickOption(page, 'Customer / Supplier name *', 'TEST Customer 1');
  await fillLine(page, '1');
  const saved = await saveWith(page, 'Save as Draft', 'apitenant.ototechs.com');
  note('delivery', saved ? `save HTTP ${saved.status} ok=${saved.ok}` : 'save response not captured — verifying via API');
  // Deliveries are stored in the receipts table (probe14c/38: the
  // deliveries list API is /api/v1.0/inventory/receipts).
  const { found, item } = await searchList(page, '/en/finance/inventory/transfer/deliveries', '/api/v1.0/inventory/receipts', 'FIX-DLV-1');
  expect(found, 'delivery FIX-DLV-1 not found after save').toBeTruthy();
  note('delivery', 'created draft id=' + item?.id + ' (gold x1 out of Riyadh)');
});

test('fixture-tx: internal transfer Riyadh to Jeddah (draft)', async ({ page }) => {
  await login(page);
  const pre = await searchList(page, '/en/finance/inventory/transfer/internal-transfer', '/api/v1.0/inventory/internal_transfers', 'FIX-IT-1');
  if (pre.found) { note('internal-transfer', 'already exists id=' + pre.item?.id); return; }
  await page.goto('/en/finance/inventory/transfer/internal-transfer/create');
  await expect(field(page, 'Date *')).toBeVisible({ timeout: 30000 });
  await field(page, 'Ref No').fill('FIX-IT-1');
  await pickOption(page, 'From warehouse *', 'مخزن الرياض');
  await pickOption(page, 'To warehouse *', 'مخزن جدة');
  await fillLine(page, '1');
  const saved = await saveWith(page, 'Save as Draft', 'apitenant.ototechs.com');
  note('internal-transfer', saved ? `save HTTP ${saved.status} ok=${saved.ok}` : 'save response not captured — verifying via API');
  const { found, item } = await searchList(page, '/en/finance/inventory/transfer/internal-transfer', '/api/v1.0/inventory/internal_transfers', 'FIX-IT-1');
  expect(found, 'transfer FIX-IT-1 not found after save').toBeTruthy();
  note('internal-transfer', 'created draft id=' + item?.id + ' (gold x1 Riyadh -> Jeddah)');
});

test('fixture-tx: scrap gold in Riyadh', async ({ page }) => {
  await login(page);
  const pre = await searchList(page, '/en/finance/inventory/transfer/scrap', '/api/v1.0/inventory/scrapes', 'FIX-SCRAP-1');
  if (pre.found) { note('scrap', 'already exists id=' + pre.item?.id); return; }
  await page.goto('/en/finance/inventory/transfer/scrap/create');
  await expect(field(page, 'Date *')).toBeVisible({ timeout: 30000 });
  await field(page, 'Ref No').fill('FIX-SCRAP-1');
  // The scrap form's warehouse combobox has no /Warehouse/ accessible name
  // (probe13c); it is the form's first combobox (its options are warehouses).
  const whBox = page.getByRole('combobox').nth(0);
  await whBox.click();
  await expect(page.getByRole('option').filter({ hasText: 'مخزن الرياض' }).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('option').filter({ hasText: 'مخزن الرياض' }).first().click();
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
  await fillLine(page, '1');
  const saved = await saveWith(page, 'Save as Draft', 'apitenant.ototechs.com');
  note('scrap', saved ? `save HTTP ${saved.status} ok=${saved.ok}` : 'save response not captured — verifying via API');
  const { found, item } = await searchList(page, '/en/finance/inventory/transfer/scrap', '/api/v1.0/inventory/scrapes', 'FIX-SCRAP-1');
  expect(found, 'scrap FIX-SCRAP-1 not found after save').toBeTruthy();
  note('scrap', 'created draft id=' + item?.id + ' (gold x1 scrapped in Riyadh; completing it is a follow-up if the combined-status filter needs a Completed record)');
});

// --- Stocktaking: one surplus (actual > book) and one shortage (actual < book).
// The book balance is read from the form itself, so the fixtures adapt to
// whatever stock the receipts left.
//
// Stocktaking create flow (probe42/44/45): the 'Stock Items' section is
// COLLAPSED by default (click it to expand); lines are NOT auto-loaded
// from stock — click 'Add new', then the line's product picker is the
// input[placeholder="Product Name"] (no accessible name). After picking
// gold, the Book Balance auto-fills (textbox[0]); Actual is textbox[1],
// Difference textbox[2] auto-computes, Notes textbox[3].
// Created as DRAFTS (status -1) for now — completing them (status 3) would
// adjust gold's stock, which the workflow balance tests read, so the
// completion is a follow-up once the workflow expectations are checked.

async function createStocktaking(page: Page, ref: string, delta: number) {
  await page.goto('/en/finance/inventory/transfer/stocktaking/create');
  await expect(field(page, 'Ref No *')).toBeVisible({ timeout: 30000 });
  await field(page, 'Ref No *').fill(ref);
  await pickOption(page, 'Warehouse *', 'مخزن الرياض');
  await page.getByText('Stock Items', { exact: true }).first().click();
  await page.waitForTimeout(2000);
  await page.getByText('Add new', { exact: true }).first().click();
  await page.waitForTimeout(3000);
  const productBox = page.locator('input[placeholder="Product Name"]');
  await expect(productBox).toBeVisible({ timeout: 30000 });
  await productBox.click();
  await page.waitForTimeout(3000);
  await expect(page.getByRole('option').filter({ hasText: 'gold' }).first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('option').filter({ hasText: 'gold' }).first().click();
  await page.waitForTimeout(5000);
  const line = page.getByRole('row').filter({ has: page.locator('input[placeholder="Product Name"]') }).first();
  const inputs = line.getByRole('textbox');
  await expect(inputs.nth(0)).toBeVisible({ timeout: 30000 });
  const book = Number(await inputs.nth(0).inputValue());
  const actual = Math.max(0, book + delta);
  await inputs.nth(1).fill(String(actual));
  await inputs.nth(1).blur();
  await page.waitForTimeout(1500);
  const diff = Number(await inputs.nth(2).inputValue().catch(() => 'NaN'));
  console.log(`FIXTURE-TX stocktaking ${ref}: book=${book} actual=${actual} diff=${diff}`);
  const saved = await saveWith(page, 'Save as Draft', 'apitenant.ototechs.com');
  note('stocktaking-' + ref, saved ? `save HTTP ${saved.status} ok=${saved.ok} book=${book} actual=${actual} diff=${diff}` : `save response not captured book=${book} actual=${actual} diff=${diff}`);
  const { found, item } = await searchList(page, '/en/finance/inventory/transfer/stocktaking', '/api/v1.0/inventory/stocktakings', ref);
  expect(found, 'stocktaking ' + ref + ' not found after save').toBeTruthy();
  note('stocktaking-' + ref, 'verified id=' + item?.id + ' status=' + item?.status + ' diff=' + item?.stocktaking_items_sum_difference);
}

test('fixture-tx: stocktaking Riyadh surplus', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/transfer/stocktaking', '/api/v1.0/inventory/stocktakings', 'FIX-ST-SURPLUS');
  if (found) { note('stocktaking-surplus', 'already exists'); return; }
  await createStocktaking(page, 'FIX-ST-SURPLUS', 2);
  note('stocktaking-surplus', 'created draft (gold actual = book + 2, difference > 0)');
});

test('fixture-tx: stocktaking Riyadh shortage', async ({ page }) => {
  await login(page);
  const { found } = await searchList(page, '/en/finance/inventory/transfer/stocktaking', '/api/v1.0/inventory/stocktakings', 'FIX-ST-SHORTAGE');
  if (found) { note('stocktaking-shortage', 'already exists'); return; }
  await createStocktaking(page, 'FIX-ST-SHORTAGE', -1);
  note('stocktaking-shortage', 'created draft (gold actual = book - 1, difference < 0)');
});
