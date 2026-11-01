import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/return-invoices';

test('unsaved original invoice reference is discarded on reload without creating a return', async ({page}) => {
 const reference = page.getByPlaceholder('Enter invoice number', {exact:true});
 const initial = await reference.inputValue();
 const writes: string[] = [];
 page.on('request', request => {
  if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/sales_purchase/sales_credit_notes')) writes.push(request.method());
 });
 await reference.fill('UNSAVED-' + Date.now());
 await reference.blur();
 await expect(reference).not.toHaveValue(initial);
 await page.reload();
 await expect(page.getByRole('button', {name:'Submit',exact:true})).toBeVisible();
 await expect(reference).toHaveValue(initial);
 expect(writes, 'Typing and reloading must not create a return invoice').toEqual([]);
});
test.beforeEach(async({page})=>{await login(page);await page.goto(base+'/create');await expect(page.getByRole('button',{name:'Submit',exact:true})).toBeVisible();});
test.afterEach(async({page},info)=>{const path='artifacts/return-invoice-'+info.title.replace(/[^a-z0-9]+/gi,'-')+'.png';await page.screenshot({path,fullPage:true});await info.attach('return-invoice-screen',{path,contentType:'image/png'});});
test('return form exposes original invoice fields and transaction tabs',async({page})=>{
 for(const name of ['Customer name *','Warehouse Name *'])await expect(page.getByRole('combobox',{name,exact:true})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Sales Invoice date *',exact:true})).toBeVisible();await expect(page.getByPlaceholder('Enter invoice number',{exact:true})).toBeVisible();
 for(const name of ['Items','Payment methods','Sales','Terms & conditions','Special Fields','Attachments'])await expect(page.getByRole('tab',{name,exact:true})).toBeVisible();
 for(const name of ['Sub Total','Discount','Taxable amount','Tax','Net'])await expect(page.getByRole('paragraph').filter({hasText:new RegExp('^'+name+'$')})).toBeVisible();
});
test('adding and removing an unsaved return line preserves the first quantity',async({page})=>{
 const warehouse=page.getByRole('combobox',{name:'Warehouse Name *',exact:true});await expect.poll(async()=>{if(await warehouse.getAttribute('aria-expanded')!=='true')await warehouse.click();return page.getByRole('option').first().isVisible();}).toBe(true);await page.getByRole('option').first().click();
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();await expect(page.getByRole('combobox',{name:'Select Unit',exact:true})).not.toHaveValue('');
 const rows=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await expect(rows).toHaveCount(1);await rows.first().getByRole('spinbutton',{name:'Enter quantity',exact:true}).fill('2');await rows.first().getByRole('spinbutton',{name:'Enter quantity',exact:true}).blur();await expect(rows.first().getByRole('spinbutton',{name:'Enter quantity',exact:true})).toHaveValue('2');
 await page.getByRole('button',{name:'New',exact:true}).click();await expect(rows).toHaveCount(2);await rows.last().getByRole('spinbutton',{name:'Enter quantity',exact:true}).fill('3');
 await rows.last().getByRole('cell').last().getByRole('button').click();await expect(rows).toHaveCount(1);await expect(rows.first().getByRole('spinbutton',{name:'Enter quantity',exact:true})).toHaveValue('2');
});
