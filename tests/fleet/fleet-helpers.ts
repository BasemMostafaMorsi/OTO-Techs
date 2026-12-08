import { expect, Locator, Page } from '../helpers/test';
import { selectSearchOption } from '../helpers/select-search-option';

export { expect, selectSearchOption };
export type { Locator, Page };

const TENANT = 'https://apitenant.ototechs.com/api/v1.0';

export async function tenantCall(page: Page, method: 'get' | 'post' | 'delete', path: string, data?: any) {
  const token = (await page.context().cookies()).find((c) => c.name === 'auth-token')?.value;
  const headers = { 'X-Tenant': 'kkk', 'Authorization': `Bearer ${token}` };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = method === 'get'
        ? await page.request.get(`${TENANT}${path}`, { headers, timeout: 120_000 })
        : method === 'post'
          ? await page.request.post(`${TENANT}${path}`, { headers, data, timeout: 120_000 })
          : await page.request.delete(`${TENANT}${path}`, { headers, timeout: 120_000 });
      return { status: res.status(), body: await res.json().catch(() => null) };
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
  throw new Error('unreachable');
}

export const rows = (page: Page) =>
  page.getByRole('row').filter({ has: page.getByRole('button', { name: 'more', exact: true }) });

export async function pickOption(page: Page, box: Locator, optionName: string) {
  await box.click();
  await page.waitForTimeout(2000);
  const opt = page.getByRole('option', { name: optionName }).first();
  await expect(opt, `option ${optionName} must appear`).toBeVisible({ timeout: 15000 });
  await opt.click();
  await page.waitForTimeout(500);
}

// Fill the equipment create form up to the Ownership pick. Returns the
// comboboxes; the caller picks the ownership type and its provider field.
export async function fillEquipmentForm(page: Page, serial: string) {
  const boxes = page.getByRole('combobox');
  await selectSearchOption(page, boxes.nth(0), '2024');
  await pickOption(page, boxes.nth(1), 'QA Warehouse Handling');
  await pickOption(page, boxes.nth(2), 'Hour');
  await pickOption(page, boxes.nth(3), 'Diesel');
  await pickOption(page, boxes.nth(5), 'QA Forklift');
  await pickOption(page, boxes.nth(6), 'QA Northline');
  await pickOption(page, boxes.nth(7), 'QA Electric 2.5T');
  await page.getByLabel(/equipment serial no/i).fill(serial);
  await page.getByLabel(/chassis no/i).fill('TEST-CHASSIS-' + serial.slice(-8));
  await page.getByLabel(/plate no/i).fill('TEST-PLATE-' + serial.slice(-8));
  return boxes;
}
