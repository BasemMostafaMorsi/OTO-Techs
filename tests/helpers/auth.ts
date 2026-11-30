import { expect, Page, test } from '@playwright/test';

declare const process: {
  env: Record<string, string | undefined>;
};

export async function login(page: Page) {
  const started = Date.now();
  const email = process.env.LUXORA_EMAIL;
  const password = process.env.LUXORA_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'Set LUXORA_EMAIL and LUXORA_PASSWORD before running authenticated tests.',
    );
  }

  const emailField = page
    .getByLabel(/email|البريد/i)
    // Live login form on kkk.ototechs.com (verified 2026-11-30): the email
    // input is type="text" name="email", so input[type="email"] never matches.
    .or(page.locator('input[name="email"]'))
    .first();
  const passwordField = page
    .getByLabel(/password|كلمة المرور/i)
    .or(page.locator('input[type="password"]'))
    .first();

  // Retry only loading the login form, never submitted credentials or business actions.
  // Keep recovered attempts visible instead of turning a shared outage into vague fill timeouts.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let status: number | undefined;
    try {
      const response = await page.goto('/en/login', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      status = response?.status();
      await expect(emailField, 'Login email field must be ready').toBeEditable({ timeout: 20_000 });
      await expect(passwordField, 'Login password field must be ready').toBeEditable({ timeout: 20_000 });
      break;
    } catch (error) {
      const url = new URL(page.url());
      await test.info().attach('login-readiness-attempt-' + attempt, {
        body: JSON.stringify({ attempt, status, url: url.origin + url.pathname, message: 'Login form unavailable before credential submission' }),
        contentType: 'application/json',
      });
      if (attempt === 2) throw new Error('Login readiness failed after two page loads; execution/environment investigation required.', { cause: error });
      // Give recovery its own bounded budget without consuming the business scenario budget.
      test.info().setTimeout(test.info().timeout + 35_000);
    }
  }

  await emailField.fill(email);
  await passwordField.fill(password);
  const authentication = page.waitForResponse(response =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/v1.0/login',
    { timeout: 30_000 }).then(response => ({ status: response.status(), retryAfter: response.headers()['retry-after'] }),
      () => undefined);
  await page.getByRole('button', { name: /login|sign in|دخول|تسجيل الدخول/i }).click();

  const result = await authentication;
  if (result && result.status >= 400) {
    await test.info().attach('authentication-response', {
      body: JSON.stringify(result), contentType: 'application/json',
    });
    throw new Error(result.status === 429
      ? `Authentication rate limited (HTTP 429). Retry-After: ${result.retryAfter ?? 'not provided'}. Business scenario did not start.`
      : `Authentication failed (HTTP ${result.status}); business scenario did not start.`);
  }

  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 30_000 });
  // A changed URL alone does not mean the authenticated application has mounted.
  await expect(page.getByText('Home', { exact: true }).first(),
    'Authenticated navigation must be ready before starting the scenario').toBeVisible({ timeout: 30_000 });
  // Preserve the scenario budget after shared authentication setup.
  test.info().setTimeout(test.info().timeout + Date.now() - started);
}
