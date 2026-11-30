import { test, expect } from '../helpers/test';
import { login } from '../helpers/auth';

test.describe('Authentication', () => {
  test('@smoke user can sign in and open the application', async ({ page }) => {
    await login(page);

    await expect(page.getByText(/home|الرئيسية/i).first()).toBeVisible();
    // System admin is intentionally hidden; verify the supported navigation entry.
    await expect(page.getByText('User management', { exact: true })).toBeVisible();
  });
});
