import {expect, Page, test, Request} from '@playwright/test';

// Leave the previous document before subscribing: its pending list requests can
// otherwise satisfy the next navigation's wait and lose their response body.
export async function openList(page: Page, path: string, api: string) {
 for (let attempt = 1; attempt <= 2; attempt++) {
  await page.goto('about:blank');
  let requested = false;
  const onRequest = (request: Request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/v1.0' + api) requested = true;
  };
  page.on('request', onRequest);
  try {
  const body = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      url.pathname === '/api/v1.0' + api &&
      !url.searchParams.get('search') && !url.searchParams.get('status') &&
      !url.searchParams.get('type') && ['1', null].includes(url.searchParams.get('page'));
  }).then(async response => {
    expect(response.ok(), `List response HTTP ${response.status()}`).toBeTruthy();
    return (await response.json()).data;
  });
  const [data] = await Promise.all([body, page.goto(path, {waitUntil: 'domcontentloaded'})]);
  await expect(page.getByRole('button', {name: new RegExp(`^\\d+/${data.meta.total}$`)})).toBeVisible();
  return data;
  } catch (error) {
    await test.info().attach(`list-readiness-${attempt}`, {
      body: JSON.stringify({path, api, requested, attempt, currentPath: new URL(page.url()).pathname}),
      contentType: 'application/json',
    });
    // Recover only a page boot that never requested the list. Never retry an
    // HTTP failure, business assertion, or mutation, and keep recovery evidence.
    if (requested || attempt === 2 || !(error instanceof Error) || error.name !== 'TimeoutError') throw error;
    test.info().setTimeout(test.info().timeout + 30_000);
  } finally {
    page.off('request', onRequest);
  }
 }
 throw new Error('List initialization did not complete');
}
