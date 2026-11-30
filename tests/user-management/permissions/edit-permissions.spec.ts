import { test, expect } from '../../helpers/test';
import { login } from '../../helpers/auth';
import { openList } from '../../helpers/open-list';
import { createOwnedEmployee } from '../employees/create-owned-employee';

test.describe('User Management - Edit permissions', () => {
  test('@e2e update, persist, and restore an employee permission group', async ({ page }) => {
    test.setTimeout(150_000);

    await login(page);
    const { employeeId, email } = await createOwnedEmployee(page);
    await openList(page, '/en/users/permissions', '/sales/employees');
    const searchLoaded = page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        url.pathname === '/api/v1.0/sales/employees' && url.searchParams.get('search') === email;
    }).then(async response => {
      expect(response.ok(), 'Employee search must succeed before opening permissions').toBeTruthy();
      await response.json();
    });
    await Promise.all([searchLoaded, page.getByPlaceholder('Search').fill(email)]);
    await expect(page.getByRole('row')).toHaveCount(2);

    const employeeRow = page.getByRole('row').filter({ hasText: email });
    await expect(employeeRow).toHaveCount(1);
    await expect(employeeRow).toBeVisible();

    const loadPermissions = async (navigate: () => Promise<unknown>) => {
      const loaded = page.waitForResponse(response =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/v1.0/sales/employees/${employeeId}`,
      ).then(async response => {
        expect(response.ok(), 'Employee permissions must load successfully').toBeTruthy();
        await response.json();
      });
      await Promise.all([loaded, navigate()]);
      await expect(page.getByText(/Selected modules: \d+ - Permission count \(\d+ \/ \d+\)/)).toBeVisible();
    };
    await loadPermissions(() => employeeRow.locator('button').click());
    await page.waitForURL(new RegExp(`/users/permissions/${employeeId}(?:\\?|$)`));

    const permissionForm = page.locator('#permissions-form');
    const financeCheckbox = permissionForm.getByRole('checkbox').nth(5);
    await expect(financeCheckbox).toBeVisible();
    const originallyChecked = await financeCheckbox.isChecked();

    try {
      await financeCheckbox.click();
      await expect(financeCheckbox).toBeChecked({ checked: !originallyChecked });

      const saveChangedResponse = page.waitForResponse(
        (response) =>
          ['POST', 'PUT', 'PATCH'].includes(response.request().method()) &&
          /permission/i.test(response.url()),
      );
      await page.getByRole('button', { name: 'Submit', exact: true }).click();
      expect((await saveChangedResponse).ok()).toBeTruthy();

      await loadPermissions(() => page.reload());
      const savedFinanceCheckbox = page.locator('#permissions-form').getByRole('checkbox').nth(5);
      await expect(savedFinanceCheckbox).toBeChecked({ checked: !originallyChecked });
    } finally {
      // Restore even when a persistence assertion fails after the save succeeded.
      await loadPermissions(() => page.goto(`/en/users/permissions/${employeeId}`));
      const savedFinanceCheckbox = page.locator('#permissions-form').getByRole('checkbox').nth(5);
      await expect(savedFinanceCheckbox).toBeVisible();
      await savedFinanceCheckbox.setChecked(originallyChecked);

      const restoreResponse = page.waitForResponse(
        (response) =>
          ['POST', 'PUT', 'PATCH'].includes(response.request().method()) &&
          /permission/i.test(response.url()),
      );
      await page.getByRole('button', { name: 'Submit', exact: true }).click();
      expect((await restoreResponse).ok()).toBeTruthy();

      await loadPermissions(() => page.reload());
      await expect(page.locator('#permissions-form').getByRole('checkbox').nth(5)).toBeChecked({
        checked: originallyChecked,
      });
    }
  });
});
