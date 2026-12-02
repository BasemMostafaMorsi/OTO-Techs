import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP-APPR-ACTIVATE60: activate the approval cycles for internal_transfers
// (53), scrapes (55), stocktakings (56) with the automation account ("kkk")
// as approver — authorized by Basem 2026-12-01 ("انت وافق عادي").
// Then validate the two draft stocktakings (FIX-ST-SURPLUS id=2,
// FIX-ST-SHORTAGE id=3) so approval requests are generated for them.
// Scope: ONLY these 3 cycles + these TEST records. Log:
// fix-appr-activate60.log
test.setTimeout(600000);

const API = 'https://apitenant.ototechs.com';

function note(key: string, value: string) {
  console.log(`ACTIVATE60 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

function asArray(body: any): any[] {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.data?.collection)) return body.data.collection;
  return [];
}

async function apiGet(page: Page, headers: Record<string, string>, path: string) {
  try {
    const r = await page.request.get(API + path, { headers });
    return { status: r.status(), body: await r.json().catch(() => null) };
  } catch (e: any) {
    return { status: -1, body: { error: String(e?.message || e) } };
  }
}

async function logCycles(page: Page, headers: Record<string, string>, tag: string) {
  const cyc = await apiGet(page, headers, '/api/v1.0/sales/approvals');
  const arr = asArray(cyc.body).filter((c: any) => [53, 55, 56].includes(c.module_id));
  note(tag + '-cycles', JSON.stringify(arr.map((c: any) => ({ id: c.id, module: c.module_name, is_active: c.is_active, users: (c.approval_module_users || []).map((u: any) => u.employee?.name ?? u.employee_id ?? u) }))));
  const req = await apiGet(page, headers, '/api/v1.0/sales/my_approval_requests');
  note(tag + '-requests', `HTTP ${req.status} ` + JSON.stringify(req.body?.data || req.body).slice(0, 1200));
}

async function activateCycle(page: Page, headers: Record<string, string>, label: string, moduleId: number) {
  await page.goto('/en/approvals', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await expect(page.getByText(label, { exact: true }).first()).toBeVisible({ timeout: 60000 });
  const row = page.locator('tr', { hasText: label }).first();
  await row.getByRole('button').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 30000 });
  await dialog.getByRole('button', { name: 'Add Employee', exact: true }).click();
  await page.waitForTimeout(1500);
  const combo = dialog.getByRole('combobox').last();
  await combo.click();
  await page.waitForTimeout(2500);
  const opt = page.getByRole('option', { name: 'kkk', exact: true });
  await expect(opt).toBeVisible({ timeout: 30000 });
  await opt.click();
  await page.waitForTimeout(1500);
  note(label + '-approver-selected', 'kkk option clicked');
  const submitReq = page.waitForResponse(r => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && r.url().includes('approval'), { timeout: 60000 })
    .then(async r => ({ method: r.request().method(), url: r.url(), status: r.status(), body: (await r.text().catch(() => '')).slice(0, 500) }))
    .catch(() => null);
  await dialog.getByRole('button', { name: 'Submit', exact: true }).click();
  const submitted = await submitReq;
  note(label + '-submit', JSON.stringify(submitted));
  await page.waitForTimeout(2000);
  await logCycles(page, headers, label);
}

async function validateStocktaking(page: Page, headers: Record<string, string>, id: number, ref: string) {
  await page.goto('/en/finance/inventory/transfer/stocktaking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await expect(page.getByText('#' + id, { exact: true }).first()).toBeVisible({ timeout: 60000 });
  const row = page.locator('tbody tr').filter({ has: page.getByText('#' + id, { exact: true }) }).first();
  await row.getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Stocktaking Entry NO: #' + id, exact: true })).toBeVisible({ timeout: 60000 });
  const btns = await page.getByRole('button').allTextContents();
  note(ref + '-edit-buttons', JSON.stringify(btns));
  const validateBtn = page.getByRole('button', { name: 'Validate', exact: true });
  if (!(await validateBtn.count())) {
    note(ref + '-validate', 'NO Validate button on edit page — skipping');
    return;
  }
  const valReq = page.waitForResponse(r => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && /stocktaking/i.test(r.url()), { timeout: 60000 })
    .then(async r => ({ method: r.request().method(), url: r.url(), status: r.status(), body: (await r.text().catch(() => '')).slice(0, 400) }))
    .catch(() => null);
  await validateBtn.click();
  const res = await valReq;
  note(ref + '-validate-response', JSON.stringify(res));
  await page.waitForTimeout(3000);
  const rec = await apiGet(page, headers, '/api/v1.0/inventory/stocktakings/' + id);
  const d = rec.body?.data;
  note(ref + '-after-validate', `HTTP ${rec.status} ` + JSON.stringify(d ? { id: d.id, status: d.status, items: (d.stocktaking_items || []).map((i: any) => ({ book: i.book_balance, actual: i.actual_balance, diff: i.difference })) } : d).slice(0, 600));
}

test('activate 3 approval cycles with kkk + validate stocktaking drafts', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/approvals');
  await logCycles(page, headers, 'before');

  await activateCycle(page, headers, 'Internal Transfer', 53);
  await activateCycle(page, headers, 'Scrap', 55);
  await activateCycle(page, headers, 'Stocktaking', 56);

  await validateStocktaking(page, headers, 2, 'FIX-ST-SURPLUS');
  await validateStocktaking(page, headers, 3, 'FIX-ST-SHORTAGE');
  await logCycles(page, headers, 'final');
});
