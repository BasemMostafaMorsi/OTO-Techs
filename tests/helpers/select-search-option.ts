import {expect, Locator, Page} from '@playwright/test';

// Reapply only unsaved search text if asynchronous form initialization resets it.
export async function selectSearchOption(page: Page, field: Locator, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\$&');
  const option = page.getByRole('option', {name: new RegExp(`^${escaped}(?:\\s*#\\s*\\d+)?$`)});
  await expect.poll(async () => {
    if (await field.inputValue() !== name) await field.fill(name);
    if (await field.getAttribute('aria-expanded') !== 'true') await field.press('ArrowDown');
    return option.isVisible();
  }, {message: `Lookup option is ready: ${name}`}).toBe(true);
  await option.click();
  await expect(field).toHaveValue(name);
}
