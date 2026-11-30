import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openList} from '../../../helpers/open-list';

const base='/en/finance/purchase-invoices/quotation-requests';
const api='/sales_purchase/purchase_quotations';

test.beforeEach(async({page})=>{
 await login(page);
 await openList(page,base,api);
 await page.getByRole('button',{name:'Create',exact:true}).click();
 await expect(page.getByPlaceholder('Select Product')).toBeVisible();
});

// Item-row inputs carry no placeholder/aria-label (probe-verified 2026-11-30):
// quantity is the row's first number input, UOM the row's second combobox.
// Locate them positionally within the row; no product selection is needed for
// the quantity input to exist. (The run-3 premise that quantity renders only
// after product selection was wrong: the input is present on fresh rows, it is
// just unlocatable by placeholder/name.)
const itemRow=(page:any,index=0)=>page.locator('tbody tr').filter({has:page.getByPlaceholder('Select Product')}).nth(index);
const itemQuantity=(page:any,index=0)=>itemRow(page,index).getByRole('spinbutton').first();

for(const mode of ['Save as Draft','Create New'])test(`empty ${mode} requires expiration date and does not submit a quotation`,async({page})=>{
 const writes:string[]=[];
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1.0'+api)writes.push(r.url());});
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 await page.getByRole('menuitem',{name:mode,exact:true}).click();
 await expect(page.getByRole('paragraph').filter({hasText:/^Expiration date is required$/})).toBeVisible();
 await expect(page).toHaveURL(/\/quotation-requests\/create(?:\?|$)/);
 expect(writes).toEqual([]);
});

// Adapted from Sales Quotations; use the selected product's displayed tax rate.
test('product unit and decimal line calculation reconcile',async({page},info)=>{
 await page.getByPlaceholder('Select Product').click();
 const option=page.getByRole('option').filter({hasNotText:/Create new/i}).first();
 await expect(option).toBeVisible();await option.click();
 const row=itemRow(page);
 // UOM combobox has no accessible name; it is the row's second combobox.
 await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('');
 const numbers=row.getByRole('spinbutton');
 await numbers.nth(0).fill('2.5');await numbers.nth(1).fill('10');
 await numbers.nth(2).fill('0');await numbers.nth(2).blur();
 const taxText=await row.getByRole('cell').nth(6).innerText();
 const percentage=taxText.match(/([\d.]+)\s*%/);
 if(!percentage)expect(taxText).toMatch(/No tax/i);
 const rate=percentage?Number(percentage[1]):0;
 const expected=Math.round(25*(1+rate/100)*100)/100;
 await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replaceAll(',','').trim())).toBe(expected);
 await info.attach('quotation-line-arithmetic',{body:JSON.stringify({quantity:2.5,price:10,discount:0,rate,expected}),contentType:'application/json'});
});

test('removing an unsaved extra line preserves the original quantity',async({page})=>{
 await itemQuantity(page).fill('3');
 await page.getByRole('button',{name:'New',exact:true}).click();
 const rows=page.locator('tbody tr').filter({has:page.getByPlaceholder('Select Product')});
 await expect(rows).toHaveCount(2);
 await rows.last().getByRole('cell').last().getByRole('button').click();
 await expect(rows).toHaveCount(1);
 await expect(itemQuantity(page)).toHaveValue('3');
});

test('quotation tabs preserve unsaved item quantity',async({page})=>{
 await itemQuantity(page).fill('3');
 for(const name of ['Payment methods','Purchase','Terms & conditions','Special Fields','Attachments','Items']){
  const tab=page.getByRole('tab',{name,exact:true});await tab.click();
  await expect(tab).toHaveAttribute('aria-selected','true');
 }
 await expect(itemQuantity(page)).toBeVisible();
 await expect(itemQuantity(page)).toHaveValue('3');
});

test('reopening create discards unsaved quantity and additional lines',async({page})=>{
 await itemQuantity(page).fill('7');
 await page.getByRole('button',{name:'New',exact:true}).click();
 await expect(page.locator('tbody tr').filter({has:page.getByPlaceholder('Select Product')})).toHaveCount(2);
 await openList(page,base,api);
 await page.getByRole('button',{name:'Create',exact:true}).click();
 await expect(page.locator('tbody tr').filter({has:page.getByPlaceholder('Select Product')})).toHaveCount(1);
 await expect(itemQuantity(page)).toHaveValue('');
});

test('adding an item preserves entered quantity in the original row',async({page})=>{
 await itemQuantity(page).fill('2');
 await page.getByRole('button',{name:'New',exact:true}).click();
 await expect(page.getByPlaceholder('Select Product')).toHaveCount(2);
 await expect(page.locator('tbody tr').filter({has:page.getByPlaceholder('Select Product')})).toHaveCount(2);
 await expect(itemQuantity(page)).toHaveValue('2');
 await expect(page.getByPlaceholder('Select Product').nth(1)).toHaveValue('');
});

test('purchase reference survives tab changes but unsaved reload discards it',async({page})=>{
 const writes:string[]=[];
 page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/v1.0'+api)writes.push(r.url());});
 const reference='QR-UNSAVED-'+Date.now();
 await page.getByRole('tab',{name:'Purchase',exact:true}).click();
 const field=page.locator('input[name=supplier_ref]');
 await expect(field).toBeVisible();await field.fill(reference);
 await page.getByRole('tab',{name:'Terms & conditions',exact:true}).click();
 await expect(page.getByPlaceholder('Select terms & conditions...')).toBeVisible();
 await page.getByRole('tab',{name:'Purchase',exact:true}).click();
 await expect(field).toBeVisible();await expect(field).toHaveValue(reference);
 await page.reload();
 await page.getByRole('tab',{name:'Purchase',exact:true}).click();
 await expect(field).toBeVisible();await expect(field).toHaveValue('');
 expect(writes).toEqual([]);
});

test('payment rows retain values across tabs and removing an extra row preserves Credit',async({page})=>{
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const types=page.getByPlaceholder('Select Type');
 await expect(types).toHaveCount(1);await types.first().click();
 await page.getByRole('option',{name:'Credit',exact:true}).click();
 await page.getByPlaceholder('0',{exact:true}).fill('12.5');
 await page.getByRole('button',{name:'Add',exact:true}).click();
 await expect(types).toHaveCount(2);
 await expect(types.first()).toHaveValue('Credit');
 await expect(page.getByPlaceholder('0',{exact:true}).first()).toHaveValue('12.5');
 await page.locator('[role=button]').filter({has:page.locator('svg.tabler-trash')}).last().click();
 await expect(types).toHaveCount(1);
 await page.getByRole('tab',{name:'Items',exact:true}).click();
 await expect(itemQuantity(page)).toBeVisible();
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 await expect(types).toBeVisible();await expect(types).toHaveValue('Credit');
 await expect(page.getByPlaceholder('0',{exact:true})).toHaveValue('12.5');
});

test('attachment notes survive tab changes and unsaved reload clears them',async({page})=>{
 await page.getByRole('tab',{name:'Attachments',exact:true}).click();
 const notes=page.locator('textarea[name=notes]:visible');
 await expect(notes).toBeVisible();await notes.fill('QR note '+Date.now());
 const value=await notes.inputValue();
 await page.getByRole('tab',{name:'Items',exact:true}).click();
 await expect(itemQuantity(page)).toBeVisible();
 await page.getByRole('tab',{name:'Attachments',exact:true}).click();
 await expect(notes).toHaveValue(value);
 await page.reload();await page.getByRole('tab',{name:'Attachments',exact:true}).click();
 await expect(notes).toBeVisible();await expect(notes).toHaveValue('');
});

test('uploaded text attachment survives tab changes and can be removed before saving',async({page})=>{
 await page.getByRole('tab',{name:'Attachments',exact:true}).click();
 await expect(page.locator('textarea[name=notes]:visible')).toBeVisible();
 const name=`QR-E2E-${Date.now()}.txt`;
 await page.locator('.dropzone:visible input[type=file]').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('Owned quotation attachment test')});
 const link=page.locator(`.file-details:visible a[href$="/${name}"]`);
 await expect(link).toBeVisible();
 try{
  const response=await page.request.get(await link.getAttribute('href') as string);
  expect(response.ok()).toBeTruthy();expect(await response.text()).toBe('Owned quotation attachment test');
  await page.getByRole('tab',{name:'Items',exact:true}).click();
  await expect(itemQuantity(page)).toBeVisible();
  await page.getByRole('tab',{name:'Attachments',exact:true}).click();
  await expect(link).toBeVisible();
 }finally{
  const card=page.locator('.file-details:visible').filter({has:page.locator(`a[href$="/${name}"]`)});
  if(await card.count())await card.getByRole('button').click();
 }
 await expect(link).toHaveCount(0);
});
