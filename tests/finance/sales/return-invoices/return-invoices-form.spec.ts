import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/return-invoices';

for (const scenario of [
 {name:'fractional price',quantity:3,price:0.1,discount:0},
 {name:'percentage discount',quantity:2,price:100,discount:10},
 {name:'full percentage discount',quantity:2,price:100,discount:100},
]) test(`return line and summary reconcile ${scenario.name}`,async ({page},info) => {
 const warehouse=page.getByRole('combobox',{name:'Warehouse Name *',exact:true});
 await expect.poll(async()=>{if(await warehouse.getAttribute('aria-expanded')!=='true')await warehouse.click();return page.getByRole('option').first().isVisible();}).toBe(true);
 await page.getByRole('option').first().click();
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();
 await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await expect(row.getByRole('combobox',{name:'Select Unit',exact:true})).not.toHaveValue('');
 await row.getByRole('spinbutton').nth(0).fill(String(scenario.quantity));
 await row.getByRole('spinbutton').nth(1).fill(String(scenario.price));
 const mode=row.getByRole('cell').nth(5).getByRole('combobox');
 await mode.click();await page.getByRole('option',{name:'%',exact:true}).click();
 await row.getByRole('spinbutton').nth(2).fill(String(scenario.discount));
 await row.getByRole('spinbutton').nth(2).blur();
 await expect(row.getByRole('spinbutton').nth(0)).toHaveValue(String(scenario.quantity));
 await expect.poll(async()=>Number(await row.getByRole('spinbutton').nth(1).inputValue()),{message:'Configured price remains stable'}).toBe(scenario.price);
 await expect.poll(async()=>Number(await row.getByRole('spinbutton').nth(2).inputValue()),{message:'Configured discount remains stable'}).toBe(scenario.discount);
 const taxText=await row.getByRole('cell').nth(6).innerText();
 expect(taxText,'Recognized tax presentation').toMatch(/No tax|\d+(?:\.\d+)?%/i);
 const rate=Number(taxText.match(/([\d.]+)%/)?.[1]||0);
 const subtotal=Math.round(scenario.quantity*scenario.price*100)/100;
 const discount=Math.round(subtotal*scenario.discount)/100;
 const taxable=Math.round((subtotal-discount)*100)/100;
 const tax=Math.round(taxable*rate)/100, net=Math.round((taxable+tax)*100)/100;
 for(const [label,amount] of [['Sub Total',subtotal],['Discount',discount],['Taxable amount',taxable],['Tax',tax],['Net',net]] as const){
  const value=page.getByRole('paragraph').filter({hasText:new RegExp('^'+label+'$')}).locator('..').getByRole('paragraph').last();
  await expect.poll(async()=>Number((await value.innerText()).replace(/[^\d.-]/g,'')),{message:label}).toBeCloseTo(amount,2);
 }
 await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g,''))).toBeCloseTo(net,2);
 await info.attach('return-calculation',{body:JSON.stringify({scenario,rate,subtotal,discount,taxable,tax,net}),contentType:'application/json'});
});

test('empty return submission shows required-field validation without creating a return', async ({page}) => {
 const writes: string[] = [];
 page.on('request', request => {
  if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/sales_purchase/sales_credit_notes')) writes.push(request.url());
 });
 const customer = page.getByRole('combobox', {name:'Customer name *',exact:true});
 const warehouse = page.getByRole('combobox', {name:'Warehouse Name *',exact:true});
 await expect(customer).toHaveValue('');
 await expect(warehouse).toHaveValue('');
 await expect.poll(async()=>{
  if(!await page.getByText('Save as Draft',{exact:true}).isVisible()) await page.getByRole('button', {name:'Submit',exact:true}).click();
  return page.getByText('Save as Draft',{exact:true}).isVisible();
 },{message:'Submit menu remains open after initialization'}).toBe(true);
 await page.getByText('Save as Draft',{exact:true}).click();
 for (const message of ['Customer name is required','Warehouse is required','Invoice date is required','Invoice number is required']) {
  await expect(page.getByText(message,{exact:true})).toBeVisible();
 }
 await expect(customer).toHaveAttribute('aria-invalid','true');
 await expect(warehouse).toHaveAttribute('aria-invalid','true');
 await expect(page).toHaveURL(/return-invoices\/create/);
 expect(writes, 'Required validation prevents return creation').toEqual([]);
});

test('unsaved original invoice reference is discarded on reload without creating a return', async ({page}) => {
 const reference = page.getByPlaceholder('Enter invoice number', {exact:true});
 const initial = await reference.inputValue();
 const writes: string[] = [];
 page.on('request', request => {
  if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/sales_purchase/sales_credit_notes')) writes.push(request.method());
 });
 const value = String(Date.now());
 await expect.poll(async () => {
  await reference.fill(value);
  await reference.blur();
  return reference.inputValue();
 }, {message:'Numeric original invoice reference remains entered'}).toBe(value);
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
