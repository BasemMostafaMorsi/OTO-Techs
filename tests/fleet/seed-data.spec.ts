import { test as base, expect, Page } from '../helpers/test';
import { login } from '../helpers/auth';
import { pickOption, fillEquipmentForm } from './fleet-helpers';

// SEED run (Basem-approved 2026-12-08): fill TEST data in Fleet — 3 TEST
// equipments in the Fleet List, 3 TEST components, 3 TEST records on a FRESH
// TEST host equipment (records are NOT put on any existing equipment, so the
// total_age_value mutation is contained to the TEST host). UI creation only,
// exactly like the lifecycle tests. NOTHING is deleted in this run.
// Idempotent: each test adopts already-seeded TEST-SEED items and creates
// only what is missing, so a rerun after a partial failure cannot duplicate.
//
// Run-1 lesson (fleet-seed-run1.log): every UI create POST succeeded, but
// the post-create verification GETs through the tenant API stalled past the
// 120s timeout (known tenant-API stalls) and failed 3 of the 4 tests. This
// version verifies creates from the POST response body and uses a resilient
// retry loop for all list/detail GETs. The verify test is self-contained —
// it re-derives the expected end state from the API and does NOT rely on
// module-level baselines (a worker restart after a failure resets them).

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test = base.extend({ storageState: async ({}, use) => { await use(state); } });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.BASE_URL });
  try { await login(page); state = await page.context().storageState(); } finally { await page.close(); }
});

function todayMDY() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}/${dd}/${d.getFullYear()}`;
}
const stamp = () => Date.now().toString().slice(-8);

const TENANT = 'https://apitenant.ototechs.com/api/v1.0';

// Resilient tenant GET: short per-attempt timeout, many retries — the tenant
// API intermittently stalls 60-120s+ (run-1 lesson), so a single 120s call
// is not reliable enough for a seed run.
async function tenantGetRetry(page: Page, path: string, label: string, maxAttempts = 8) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const token = (await page.context().cookies()).find((c) => c.name === 'auth-token')?.value;
      const headers = { 'X-Tenant': 'kkk', 'Authorization': `Bearer ${token}` };
      const res = await page.request.get(`${TENANT}${path}`, { headers, timeout: 45_000 });
      const body = await res.json().catch(() => null);
      if (!res.ok()) throw new Error(`HTTP ${res.status()}`);
      return body;
    } catch (e) {
      console.log(`GET_RETRY ${label} attempt ${attempt}/${maxAttempts} failed: ${(e as Error).message?.slice(0, 120)}`);
      if (attempt === maxAttempts) throw e;
      await page.waitForTimeout(10_000);
    }
  }
  throw new Error('unreachable');
}

async function listEquipments(page: Page) {
  return (await tenantGetRetry(page, '/fleet/equipments?limit=20&page=1', 'equipments'))?.data ?? {};
}

let createdEquipments: Array<{ id: number; name: string; serial: string }> = [];
let host: { id: number; name: string; serial: string; totalBefore: string; totalAfter?: string } | null = null;
let createdComponents: Array<{ id: number; name: string; sku: string; ref: string }> = [];
let createdRecords: Array<{ id: number; value: string }> = [];

async function createEquipmentUI(page: Page, serial: string) {
  await page.goto('/en/fleet/equipments/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const boxes = await fillEquipmentForm(page, serial);
  await pickOption(page, boxes.nth(4), 'Owned');
  await page.waitForTimeout(2000);
  // "Owner by" is a FREE-TEXT field (BUG 43 withdrawn: typing a name + Save
  // creates the equipment; it offers no options by design).
  const ownerBy = page.getByLabel(/owner by/i).first();
  await expect(ownerBy, 'Owner by field must appear for Owned').toBeVisible();
  await ownerBy.fill('TEST Basem');
  const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipments', { timeout: 60_000 }).catch(() => null);
  await page.getByRole('button', { name: /^Save$/i }).click();
  const res = await create;
  expect(res, 'Equipment create produced no POST').not.toBeNull();
  expect(res!.ok(), `Equipment create POST HTTP ${res!.status()}`).toBeTruthy();
  // Verify from the POST response body (no list GET — the tenant list GET
  // is what stalled in run 1). Fall back to the list GET with retries.
  const body = await res!.json().catch(() => null);
  let created = body?.data;
  if (!created?.id) {
    await page.waitForTimeout(5000);
    const data = await listEquipments(page);
    created = (data.collection ?? []).find((r: any) => (r.serial_no ?? '') === serial);
  }
  expect(created?.id, `created equipment with serial ${serial} must be identifiable`).toBeTruthy();
  console.log(`SEEDED_EQUIPMENT id=${created.id} name=${created.name} serial=${serial} sku=${created.sku ?? ''}`);
  return created;
}

test('seed 3 TEST equipments in Fleet List', async ({ page }) => {
  test.setTimeout(600_000);
  const before = await listEquipments(page);
  const initialTotal = before.meta?.total ?? -1;
  const existing = (before.collection ?? []).filter((r: any) => String(r.serial_no ?? '').startsWith('TEST-SEED-EQ'));
  console.log(`BASELINE_EQUIPMENTS total=${initialTotal} alreadySeededList=${existing.length}`);
  for (const r of existing) createdEquipments.push({ id: r.id, name: r.name, serial: r.serial_no });
  const needed = 3 - existing.length;
  for (let i = 0; i < needed; i++) {
    const serial = `TEST-SEED-EQ${existing.length + i + 1}-${stamp()}`;
    const created = await createEquipmentUI(page, serial);
    createdEquipments.push({ id: created.id, name: created.name, serial });
  }
  const after = await listEquipments(page);
  expect(after.meta?.total).toBe(initialTotal + needed);
});

test('seed host equipment and 3 TEST records on it', async ({ page }) => {
  test.setTimeout(600_000);
  // Find or create the host equipment (never use an existing live one).
  const eqData = await listEquipments(page);
  let hostRec = (eqData.collection ?? []).find((r: any) => String(r.serial_no ?? '').startsWith('TEST-SEED-HOST'));
  let hostCreated = false;
  if (!hostRec) {
    const serial = `TEST-SEED-HOST-${stamp()}`;
    hostRec = await createEquipmentUI(page, serial);
    hostCreated = true;
  } else {
    console.log(`HOST_ADOPTED id=${hostRec.id} name=${hostRec.name} serial=${hostRec.serial_no}`);
  }
  const hostDetail = await tenantGetRetry(page, `/fleet/equipments/${hostRec.id}`, 'host detail');
  const totalBefore = String(hostDetail?.data?.total_age_value ?? '');
  host = { id: hostRec.id, name: hostRec.name, serial: hostRec.serial_no, totalBefore };
  console.log(`HOST_BEFORE id=${hostRec.id} name=${hostRec.name} total_age_value=${totalBefore} (createdThisRun=${hostCreated})`);
  // Which of the 100/200/300 values already exist on the host (rerun safety)?
  const listRes = await tenantGetRetry(page, '/fleet/equipment_records?limit=10&page=1', 'records list');
  const recs = listRes?.data?.collection ?? [];
  const haveValues = new Set(recs.filter((r: any) => (r.equipment_id === hostRec.id || r.equipment?.id === hostRec.id)).map((r: any) => String(r.value ?? '')));
  const missing = ['100', '200', '300'].filter((v) => !haveValues.has(v));
  console.log(`BASELINE_RECORDS total=${listRes?.data?.meta?.total} alreadySeededOnHost=${3 - missing.length} missing=${JSON.stringify(missing)}`);
  // Equipment picker option text is the equipment name (minus any trailing
  // " #SKU" suffix); the host's server code makes it unique.
  const needle = String(hostRec.name ?? '').replace(/\s+#.*$/, '');
  for (const value of missing) {
    await page.goto('/en/fleet/records/create', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    await page.getByPlaceholder('MM/DD/YYYY').fill(todayMDY());
    // Filling the date opens the calendar popup — dismiss it before
    // touching the comboboxes (records lifecycle lesson).
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
    const boxes = page.getByRole('combobox');
    await boxes.nth(0).click();
    await page.waitForTimeout(2000);
    const optTexts = await page.getByRole('option').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()).filter(Boolean));
    console.log('RECORD_EQUIPMENT_OPTIONS=' + JSON.stringify(optTexts));
    const opt = page.getByRole('option', { name: needle }).first();
    await expect(opt, `host equipment option "${needle}" must appear (options: ${optTexts.join(' | ')})`).toBeVisible({ timeout: 15000 });
    await opt.click();
    await page.waitForTimeout(500);
    await page.locator('input[name="value"]').fill(value);
    const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_records', { timeout: 60_000 }).catch(() => null);
    await page.getByRole('button', { name: /^Save$/i }).click();
    const res = await create;
    expect(res, `Record create produced no POST (value=${value})`).not.toBeNull();
    expect(res!.ok(), `Record create POST HTTP ${res!.status()} value=${value}`).toBeTruthy();
    const body = await res!.json().catch(() => null);
    let rec = body?.data;
    if (!rec?.id) {
      await page.waitForTimeout(5000);
      const afterList = await tenantGetRetry(page, '/fleet/equipment_records?limit=10&page=1', 'records list after create');
      rec = (afterList?.data?.collection ?? []).find((r: any) => String(r.value ?? '') === value && (r.equipment_id === hostRec.id || r.equipment?.id === hostRec.id));
    }
    expect(rec?.id, `created record value=${value} on host ${hostRec.id} must be identifiable`).toBeTruthy();
    createdRecords.push({ id: rec.id, value });
    console.log(`SEEDED_RECORD id=${rec.id} equipment_id=${hostRec.id} value=${value} date=${rec.date ?? ''}`);
  }
  const hostAfter = await tenantGetRetry(page, `/fleet/equipments/${hostRec.id}`, 'host detail after records');
  const totalAfter = String(hostAfter?.data?.total_age_value ?? '');
  if (host) host.totalAfter = totalAfter;
  console.log(`HOST_AFTER id=${hostRec.id} total_age_value=${totalAfter} (before=${totalBefore})`);
});

test('seed 3 TEST components', async ({ page }) => {
  test.setTimeout(600_000);
  const before = await tenantGetRetry(page, '/fleet/equipment_components?limit=10&page=1', 'components list');
  const initialTotal = (before as any)?.data?.meta?.total ?? -1;
  const existing = (((before as any)?.data?.collection ?? []) as any[]).filter((r: any) => String(r.ref_number ?? '').startsWith('SEED-'));
  console.log(`BASELINE_COMPONENTS total=${initialTotal} alreadySeeded=${existing.length}`);
  for (const r of existing) createdComponents.push({ id: r.id, name: r.name, sku: r.sku, ref: r.ref_number });
  const capacities = ['100', '200', '300'];
  const needed = 3 - existing.length;
  for (let i = 0; i < needed; i++) {
    const idx = existing.length + i + 1;
    const ref = `SEED-${stamp()}C${idx}`;
    await page.goto('/en/fleet/components/create', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const boxes = page.getByRole('combobox');
    await pickOption(page, boxes.nth(0), '2024');
    await pickOption(page, boxes.nth(1), 'Saudi Arabia');
    await pickOption(page, boxes.nth(2), 'QA Forklift');
    await pickOption(page, boxes.nth(3), 'QA Northline');
    await pickOption(page, boxes.nth(4), 'QA Electric 2.5T');
    // Name auto-composes from the picks.
    await expect(page.getByPlaceholder('Category - Brand - Type - Serial')).toHaveValue('QA Forklift-QA Northline-QA Electric 2.5T');
    await page.getByPlaceholder('00000..').fill(ref);
    await page.getByPlaceholder('Capacity').fill(capacities[idx - 1]);
    await page.locator('textarea[name="notes"]').fill(`SEED component ${idx}`);
    const create = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1.0/fleet/equipment_components', { timeout: 60_000 }).catch(() => null);
    await page.getByRole('button', { name: /^Save$/i }).click();
    const res = await create;
    expect(res, 'Component create produced no POST').not.toBeNull();
    expect(res!.ok(), `Component create POST HTTP ${res!.status()}`).toBeTruthy();
    const body = await res!.json().catch(() => null);
    let created = body?.data;
    if (!created?.id) {
      await page.waitForTimeout(5000);
      const list = await tenantGetRetry(page, '/fleet/equipment_components?limit=10&page=1', 'components list after create');
      created = ((list as any)?.data?.collection ?? []).find((r: any) => (r.ref_number ?? '') === ref);
    }
    expect(created?.id, `created component ref ${ref} must be identifiable`).toBeTruthy();
    createdComponents.push({ id: created.id, name: created.name, sku: created.sku, ref });
    console.log(`SEEDED_COMPONENT id=${created.id} name=${created.name} sku=${created.sku} ref=${ref} capacity=${capacities[idx - 1]}`);
  }
  const after = await tenantGetRetry(page, '/fleet/equipment_components?limit=10&page=1', 'components list');
  expect((after as any)?.data?.meta?.total).toBe(initialTotal + needed);
});

test('verify seeded totals and untouched live records', async ({ page }) => {
  test.setTimeout(600_000);
  // Self-contained: re-derive everything from the API (no module state).
  const eq = await listEquipments(page);
  const eqCol = eq.collection ?? [];
  const eqIds = eqCol.map((r: any) => r.id);
  const seedList = eqCol.filter((r: any) => String(r.serial_no ?? '').startsWith('TEST-SEED-EQ'));
  const seedHost = eqCol.filter((r: any) => String(r.serial_no ?? '').startsWith('TEST-SEED-HOST'));
  console.log(`FINAL_EQUIPMENTS total=${eq.meta?.total} ids=${JSON.stringify(eqIds)} seedList=${seedList.length} seedHost=${seedHost.length}`);
  expect(eq.meta?.total, 'equipments total must be 7 (3 live + 3 seed + 1 host)').toBe(7);
  expect(seedList.length, '3 TEST-SEED list equipments must exist').toBe(3);
  expect(seedHost.length, '1 TEST-SEED host equipment must exist').toBe(1);
  for (const id of [1, 3, 6]) expect(eqIds, `live equipment ${id} must still exist`).toContain(id);
  const comp = await tenantGetRetry(page, '/fleet/equipment_components?limit=10&page=1', 'components list');
  const compCol = (comp as any)?.data?.collection ?? [];
  console.log(`FINAL_COMPONENTS total=${(comp as any)?.data?.meta?.total} refs=${JSON.stringify(compCol.map((r: any) => r.ref_number))}`);
  expect((comp as any)?.data?.meta?.total, 'components total must be 3').toBe(3);
  expect(compCol.filter((r: any) => String(r.ref_number ?? '').startsWith('SEED-')).length, '3 SEED components must exist').toBe(3);
  const rec = await tenantGetRetry(page, '/fleet/equipment_records?limit=10&page=1', 'records list');
  const recCol = (rec as any)?.data?.collection ?? [];
  console.log(`FINAL_RECORDS total=${(rec as any)?.data?.meta?.total} ids=${JSON.stringify(recCol.map((r: any) => r.id))}`);
  expect((rec as any)?.data?.meta?.total, 'records total must be 4 (1 live + 3 seed)').toBe(4);
  const rec11 = recCol.find((r: any) => r.id === 11);
  expect(rec11, 'record #11 must still exist untouched').toBeTruthy();
  expect(String(rec11.value)).toBe('200');
  expect(rec11.equipment_id).toBe(6);
  const hostRec = seedHost[0];
  const hostValues = new Set(recCol.filter((r: any) => (r.equipment_id === hostRec.id || r.equipment?.id === hostRec.id)).map((r: any) => String(r.value ?? '')));
  expect([...hostValues].sort(), 'host must hold records 100/200/300').toEqual(['100', '200', '300']);
  const al = await tenantGetRetry(page, '/fleet/alarms?limit=10&page=1', 'alarms list');
  const alTotal = (al as any)?.data?.meta?.total ?? (al as any)?.data?.collection?.length;
  console.log(`FINAL_ALARMS total=${alTotal}`);
  expect(alTotal, 'alarms total must stay 0').toBe(0);
  const h = await tenantGetRetry(page, `/fleet/equipments/${hostRec.id}`, 'host detail final');
  console.log(`HOST_FINAL id=${hostRec.id} total_age_value=${h?.data?.total_age_value ?? ''}`);
  console.log('SEEDED_EQUIPMENTS=' + JSON.stringify(createdEquipments));
  console.log('SEEDED_HOST=' + JSON.stringify(host));
  console.log('SEEDED_COMPONENTS=' + JSON.stringify(createdComponents));
  console.log('SEEDED_RECORDS=' + JSON.stringify(createdRecords));
});
