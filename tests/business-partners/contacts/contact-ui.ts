import {expect, Page} from '../../helpers/test';
import {openList} from '../../helpers/open-list';

export const contactName = (page:Page) => page.getByRole('textbox', {name:'Name (en) *', exact:true});
export const openContacts = (page:Page) => openList(page, '/en/contacts/contacts', '/sales/customers');
export async function openContactCreate(page:Page, attachments=false) {
  await openContacts(page);
  await page.getByRole('button', {name:'Create', exact:true}).click();
  await expect(contactName(page)).toBeVisible();
  if (attachments) {
    const tab=page.getByRole('tab', {name:'Attachments', exact:true});
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected','true');
  }
}
