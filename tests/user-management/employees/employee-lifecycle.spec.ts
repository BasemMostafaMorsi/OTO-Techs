import { test, expect } from '../../helpers/test';
import fs from 'node:fs/promises';
import { createOwnedEmployee } from './create-owned-employee';
import { login } from '../../helpers/auth';
import { openList } from '../../helpers/open-list';

test.describe('User Management - Employee lifecycle', () => {
  test('@e2e create, preview, update, and export an employee', async ({ page }) => {
    test.setTimeout(120_000);

    await login(page);
    const { employeeId, originalName, updatedName, surname, originalTitle, updatedTitle, email, mobile } = await createOwnedEmployee(page);

    await openList(page, '/en/users/employees', '/sales/employees');
    await page.getByPlaceholder('Search').fill(email);
    await expect(page.getByRole('row')).toHaveCount(2);
    const createdRow = page.getByRole('row').filter({ hasText: email });
    await expect(createdRow).toContainText(originalName);
    await expect(createdRow).toContainText(originalTitle);

    await createdRow.getByLabel('more').click();
    await page.getByRole('menuitem', { name: 'Preview' }).click();
    await page.waitForURL(new RegExp(`/employees/(?:edit/)?${employeeId}(?:\\?|$)`));

    const previewOpenedEdit = page.url().includes('/employees/edit/');
    await test.info().attach('employee-preview', {
      body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
    });
    // User-approved: Preview may open the editable employee form.

    if (previewOpenedEdit) {
      await expect(page.getByRole('textbox', { name: 'Employee Name *' })).toHaveValue(originalName);
      await expect(page.getByRole('textbox', { name: 'Surname *' })).toHaveValue(surname);
      await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue(email);
      await expect(page.getByRole('textbox', { name: 'Mobile number *' })).toHaveValue(mobile);
      await expect(page.getByRole('textbox', { name: 'Title *' })).toHaveValue(originalTitle);
    } else {
      const preview = page.getByRole('main');
      await expect(preview).toContainText(originalName);
      await expect(preview).toContainText(surname);
      await expect(preview).toContainText(email);
      await expect(preview).toContainText(mobile);
      await expect(preview).toContainText(originalTitle);

      await openList(page, '/en/users/employees', '/sales/employees');
      await page.getByPlaceholder('Search').fill(email);
    await expect(page.getByRole('row')).toHaveCount(2);
      const rowForEdit = page.getByRole('row').filter({ hasText: email });
      await expect(rowForEdit).toBeVisible();
      await rowForEdit.getByLabel('more').click();
      await page.getByRole('menuitem', { name: 'Edit' }).click();
    }

    await expect(page.getByRole('textbox', { name: 'Employee Name *' })).toHaveValue(originalName);
    await page.getByRole('textbox', { name: 'Employee Name *' }).fill(updatedName);
    await page.getByRole('textbox', { name: 'Title *' }).fill(updatedTitle);

    const updateResponsePromise = page.waitForResponse(
      (response) =>
        ['POST', 'PUT', 'PATCH'].includes(response.request().method()) &&
        response.url().includes(`/employees/${employeeId}`),
    );
    await page.getByRole('button', { name: /save|update/i }).click();
    const updateResponse = await updateResponsePromise;
    expect(updateResponse.ok(), `Update employee API returned ${updateResponse.status()}`).toBeTruthy();

    await openList(page, '/en/users/employees', '/sales/employees');
    await page.getByPlaceholder('Search').fill(email);
    await expect(page.getByRole('row')).toHaveCount(2);
    const updatedRow = page.getByRole('row').filter({ hasText: email });
    await expect(updatedRow).toContainText(updatedName);
    await expect(updatedRow).toContainText(updatedTitle);

    await page.getByPlaceholder('Search').clear();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const download = await downloadPromise;
    const downloadPath = await download.path();

    expect(download.suggestedFilename()).toMatch(/\.(csv|xlsx?)$/i);
    expect(downloadPath).toBeTruthy();
    expect((await fs.stat(downloadPath!)).size).toBeGreaterThan(0);

    console.log(`Lifecycle completed for employee #${employeeId}: create, data check, update, export.`);
  });
});
