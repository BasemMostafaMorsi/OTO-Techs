import { expect, Locator, Page } from '../../helpers/test';
import { randomUUID } from 'node:crypto';
import { openList } from '../../helpers/open-list';

async function selectFirstAvailable(
  page: Page,
  combobox: Locator,
  preferred?: RegExp,
): Promise<void> {
  await combobox.click();
  const listbox = page.getByRole('listbox').filter({ visible: true }).last();
  const options = listbox.getByRole('option');
  const selectableOptions = options.filter({ hasNotText: /create new|إنشاء جديد/i });
  await expect(selectableOptions.first()).toBeVisible();

  if (preferred) {
    const preferredOption = selectableOptions.filter({ hasText: preferred }).first();
    if (await preferredOption.isVisible().catch(() => false)) {
      await preferredOption.click();
      return;
    }
  }

  await selectableOptions.first().click();
}

export async function createOwnedEmployee(page: Page) {
    const suffix = Date.now().toString().slice(-8);
    const originalName = `AUTO Employee ${suffix}`;
    const updatedName = `AUTO Updated ${suffix}`;
    const surname = `User ${suffix}`;
    const originalTitle = `QA ${suffix}`;
    const updatedTitle = `Senior QA ${suffix}`;
    const email = `auto.employee.${suffix}@example.com`;
    const mobile = `010${suffix}`.slice(0, 11);
    const today = new Date();
    const hiringDate = `${String(today.getMonth() + 1).padStart(2, '0')}/${String(
      today.getDate(),
    ).padStart(2, '0')}/${today.getFullYear()}`;


    await openList(page, '/en/users/employees', '/sales/employees');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page).toHaveURL(/\/users\/employees\/create(?:\?|$)/);

    await page.getByRole('textbox', { name: 'Employee Name *' }).fill(originalName);
    await page.getByRole('textbox', { name: 'Surname *' }).fill(surname);
    await page.getByRole('textbox', { name: 'Mobile number *' }).fill(mobile);
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Password *', exact: true }).fill(`Qa!${randomUUID()}`);
    await page.getByRole('textbox', { name: 'Hiring Date' }).fill(hiringDate);

    await selectFirstAvailable(
      page,
      page.getByRole('combobox', { name: /^Department/ }),
      /^HR\b/i,
    );
    await selectFirstAvailable(page, page.getByRole('combobox', { name: /^Division/ }));
    await selectFirstAvailable(page, page.getByRole('combobox', { name: 'Branch *' }));
    await page.getByRole('textbox', { name: 'Title *' }).fill(originalTitle);
    await selectFirstAvailable(
      page,
      page.getByRole('combobox', { name: 'Direct manager *' }),
      /no manager/i,
    );

    await expect(page.getByRole('textbox', { name: 'Employee Name *' })).toHaveValue(originalName);
    await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue(email);
    const createResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && /employees/i.test(response.url()),
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const createResponse = await createResponsePromise;
    expect(createResponse.ok(), `Create employee API returned ${createResponse.status()}`).toBeTruthy();

    const created = await createResponse.json();
    const employeeId = created.data.id;
    expect(employeeId).toBeTruthy();

    return { employeeId, originalName, updatedName, surname, originalTitle, updatedTitle, email, mobile };
}
