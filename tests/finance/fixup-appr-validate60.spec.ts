import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXUP-APPR-VALIDATE60: cycles are now ACTIVE (is_active=1, kkk approver)
// but my_approval_requests is still empty — activation did NOT retroactively
// create requests for the already-validated status-0 records.
// This spec: (1) validates the two draft stocktakings (SURPLUS first, checks
// whether book_balance is preserved, then SHORTAGE only if preserved),
// (2) inspects the FIX-IT-1 and FIX-SCRAP-1 edit pages for an Approve
// action / Approvals section now that cycles are active, (3) dumps the
// /en/approvals page for a requests/queue UI.
// Log: fix-appr-validate60.log
test.setTimeout(600000);

const API = 'https://apitenant.ototechs.com';

function note(key: string, value: string) {
  console.log(`VALIDATE60 ${key}: ${value}`);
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

async function logRequests(page: Page, headers: Record<string, string>, tag: string) {
  const req = await apiGet(page, headers, '/api/v1.0/sales/my_approval_requests');
  note(tag + '-requests', `HTTP ${req.status} ` + JSON.stringify(req.body?.data || req.body).slice(0, 2000));
}

async function openStocktakingDetail(page: Page, id: number) {
  await page.goto('/en/finance/inventory/transfer/stocktaking', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await expect(page.getByText('#' + id, { exact: true }).first()).toBeVisible({ timeout: 60000 });
  const row = page.locator('tbody tr').filter({ has: page.getByText('#' + id, { exact: true }) }).first();
  await row.getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Stocktaking Entry NO: #' + id, exact: true })).toBeVisible({ timeout: 60000 });
}

async function validateStocktaking(page: Page, headers: Record<string, string>, id: number, ref: string): Promise<boolean> {
  await openStocktakingDetail(page, id);
  const btns = await page.getByRole('button').allTextContents();
  note(ref + '-buttons', JSON.stringify(btns.map(b => b.trim()).filter(Boolean)));
  let validateBtn = page.getByRole('button', { name: 'Validate', exact: true });
  if (!(await validateBtn.count())) {
    // Maybe under a Save menu like the transfer form.
    const saveBtn = page.getByRole('button', { name: 'Save', exact: true });
    if (await saveBtn.count()) {
      await saveBtn.click();
      await page.waitForTimeout(1500);
      const menuItems = await page.getByRole('menuitem').allTextContents().catch(() => [] as string[]);
      note(ref + '-save-menu', JSON.stringify(menuItems));
      validateBtn = page.getByRole('menuitem', { name: 'Validate', exact: true });
    }
  }
  if (!(await validateBtn.count())) {
    note(ref + '-validate', 'NO Validate control found — skipping');
    return false;
  }
  const valReq = page.waitForResponse(r => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && /stocktaking/i.test(r.url()), { timeout: 60000 })
    .then(async r => ({ method: r.request().method(), url: r.url(), status: r.status(), body: (await r.text().catch(() => '')).slice(0, 500) }))
    .catch(() => null);
  await validateBtn.click();
  note(ref + '-validate-response', JSON.stringify(await valReq));
  await page.waitForTimeout(3000);
  const rec = await apiGet(page, headers, '/api/v1.0/inventory/stocktakings/' + id);
  const d = rec.body?.data;
  const items = (d?.stocktaking_items || []).map((i: any) => ({ book: i.book_balance, actual: i.actual_balance, diff: i.difference }));
  note(ref + '-after-validate', `HTTP ${rec.status} status=${d?.status} items=` + JSON.stringify(items));
  await logRequests(page, headers, ref);
  return true;
}

test('validate stocktakings + inspect IT/scrap edit pages for approve action', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/approvals');
  await logRequests(page, headers, 'start');

  // 1. Validate SURPLUS first; check book preservation before SHORTAGE.
  const ok = await validateStocktaking(page, headers, 2, 'FIX-ST-SURPLUS');
  let bookPreserved = false;
  if (ok) {
    const rec = await apiGet(page, headers, '/api/v1.0/inventory/stocktakings/2');
    const items = rec.body?.data?.stocktaking_items || [];
    bookPreserved = items.length > 0 && Number(items[0].book_balance) === 3 && Number(items[0].difference) === 2;
    note('SURPLUS-book-preserved', String(bookPreserved));
  }
  if (bookPreserved) {
    await validateStocktaking(page, headers, 3, 'FIX-ST-SHORTAGE');
  } else {
    note('SHORTAGE-skipped', 'book NOT preserved on SURPLUS validate — not validating SHORTAGE (would flip its difference sign)');
  }

  // 2. FIX-IT-1 edit page: look for Approve action / Approvals section.
  await page.goto('/en/finance/inventory/transfer/internal-transfer/edit/1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3000);
  const itBtns = await page.getByRole('button').allTextContents().catch(() => [] as string[]);
  note('IT-edit-buttons', JSON.stringify(itBtns.map(b => b.trim()).filter(Boolean).slice(0, 40)));
  const itMain = await page.getByRole('main').innerText().catch(() => '');
  const apprIdx = itMain.toLowerCase().indexOf('approv');
  note('IT-approvals-section', apprIdx >= 0 ? itMain.slice(Math.max(0, apprIdx - 100), apprIdx + 400).replace(/\n/g, ' | ') : 'NO Approvals text on edit page');
  const itDetail = await apiGet(page, headers, '/api/v1.0/inventory/internal_transfers/1');
  const itd = itDetail.body?.data || {};
  note('IT-detail-keys', JSON.stringify(Object.keys(itd)) + ' approvals=' + JSON.stringify(itd.approvals ?? itd.approval ?? null).slice(0, 500));

  // 3. FIX-SCRAP-1 detail via list row click.
  await page.goto('/en/finance/inventory/transfer/scrap', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await expect(page.getByText('#1', { exact: true }).first()).toBeVisible({ timeout: 60000 });
  const scRow = page.locator('tbody tr').filter({ has: page.getByText('#1', { exact: true }) }).first();
  await scRow.getByRole('button').first().click();
  await page.waitForTimeout(3000);
  const scBtns = await page.getByRole('button').allTextContents().catch(() => [] as string[]);
  note('SCRAP-detail-buttons', JSON.stringify(scBtns.map(b => b.trim()).filter(Boolean).slice(0, 40)));
  const scMain = await page.getByRole('main').innerText().catch(() => '');
  const scApprIdx = scMain.toLowerCase().indexOf('approv');
  note('SCRAP-approvals-section', scApprIdx >= 0 ? scMain.slice(Math.max(0, scApprIdx - 100), scApprIdx + 400).replace(/\n/g, ' | ') : 'NO Approvals text on detail page');
  const scDetail = await apiGet(page, headers, '/api/v1.0/inventory/scrapes/1');
  const scd = scDetail.body?.data || {};
  note('SCRAP-detail-keys', JSON.stringify(Object.keys(scd)) + ' approvals=' + JSON.stringify(scd.approvals ?? scd.approval ?? null).slice(0, 500));

  // 4. Approvals page full text — look for a requests/queue section.
  await page.goto('/en/approvals', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(3000);
  const apprText = await page.getByRole('main').innerText().catch(() => '');
  note('approvals-page-text', apprText.replace(/\n/g, ' | ').slice(0, 1200));
  await logRequests(page, headers, 'final');
});
