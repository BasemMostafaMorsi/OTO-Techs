import { test, expect, Page } from '@playwright/test';
import { login } from '../helpers/auth';

// FIXTURE-LOCATION60: the invoices-list Division filter is fed by
// /all_locations?status=1, which returns total 0 — no active locations
// exist. Create one TEST location via the Locations UI so the Division
// dropdown has an option. Dumps the create form first (fields unknown).
test.setTimeout(300000);

const API = 'https://apitenant.ototechs.com';

function note(key: string, value: string) {
  console.log(`FIXTURE-LOC60 ${key}: ${value}`);
}

async function apiHeaders(page: Page, listUrl: string) {
  const captured = page.waitForResponse(r => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith('/api/v1.0/'));
  await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const res = await captured;
  const h = res.request().headers();
  return { Authorization: h['authorization'] || '', 'X-Tenant': h['x-tenant'] || 'kkk', 'X-Lang-Code': h['x-lang-code'] || 'en', Accept: 'application/json', 'Content-Type': 'application/json' };
}

test('fixture: TEST Location (active)', async ({ page }) => {
  await login(page);
  const headers = await apiHeaders(page, '/en/configuration/finance/locations');
  const chk = await page.request.get(API + '/api/v1.0/all_locations?page=1&limit=20&is_paginated=1&status=1', { headers });
  const before = (await chk.json().catch(() => null))?.total ?? -1;
  note('locations-before', 'active locations: ' + before);
  if (before > 0) { note('location', 'active location already exists, skipping'); return; }
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible({ timeout: 60000 });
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
  note('location-form-dump', dump.slice(0, 2000));
  // Fill the name field (placeholder or name containing 'name').
  const nameBox = page.getByPlaceholder(/name/i).first();
  if (await nameBox.count()) await nameBox.fill('TEST Location');
  else {
    const byName = page.locator('input[name*=name i]').first();
    if (await byName.count()) await byName.fill('TEST Location');
    else throw new Error('No name field found in location create form');
  }
  const posted = page.waitForResponse(r => r.request().method() === 'POST' && /location/i.test(new URL(r.url()).pathname)).catch(() => null);
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  if (await submit.count()) await submit.click();
  else await page.getByRole('button', { name: 'Save', exact: true }).click();
  const res = await posted;
  if (res) {
    const body = await res.json().catch(() => null);
    note('location-post', 'HTTP ' + res.status() + ' ' + JSON.stringify(body)?.slice(0, 400));
  } else {
    note('location-post', 'no POST /location captured');
  }
  await page.waitForTimeout(3000);
  const re = await page.request.get(API + '/api/v1.0/all_locations?page=1&limit=20&is_paginated=1&status=1', { headers });
  const after = (await re.json().catch(() => null))?.total ?? -1;
  note('locations-after', 'active locations: ' + after);
});
