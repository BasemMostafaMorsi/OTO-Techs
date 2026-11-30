import {test, expect, Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base = '/en/finance/sales-invoices/return-invoices/create';
async function openImport(page: Page) {
  await expect.poll(async () => {
    if (!await page.getByText('Sales Invoice',{exact:true}).isVisible()) {
      await page.getByRole('button',{name:'Import from',exact:true}).click();
    }
    return page.getByText('Sales Invoice',{exact:true}).isVisible();
  }, {message:'Invoice import menu remains open after form initialization'}).toBe(true);
  await page.getByText('Sales Invoice',{exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Sales Invoice',exact:true});
  await expect(dialog.getByRole('radio').first()).toBeVisible();
  return dialog;
}
test.beforeEach(async ({page}) => {await login(page);await page.goto(base);await expect(page.getByRole('button',{name:'Import from',exact:true})).toBeVisible();});
test.afterEach(async ({page},info) => {
  const path = `artifacts/return-import-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;
  await page.screenshot({path,fullPage:true});await info.attach('return-import-screen',{path,contentType:'image/png'});
});

test('imported return quantity recalculates line total and restores without saving',async ({page},info) => {
  const writes:string[]=[];
  page.on('request',request=>{
    if(request.method()==='POST' && new URL(request.url()).pathname.endsWith('/sales_purchase/sales_credit_notes')) writes.push(request.url());
  });
  const dialog=await openImport(page);
  await dialog.getByRole('radio').first().check();
  await dialog.getByRole('button',{name:'Add',exact:true}).click();
  await expect(dialog).toBeHidden();
  const line=page.locator('tbody tr').filter({has:page.getByRole('spinbutton')}).first();
  const quantity=line.getByRole('spinbutton').first();
  await expect(quantity).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Warehouse Name *',exact:true})).not.toHaveValue('');
  await expect.poll(async()=>Number(await quantity.inputValue()),{message:'Imported quantity finishes loading'}).toBeGreaterThan(0);
  const original=Number(await quantity.inputValue());
  expect(original).toBeGreaterThan(0);
  const total=()=>line.getByRole('cell').nth(7).innerText().then(text=>Number(text.replace(/,/g,'')));
  await expect.poll(total).toBeGreaterThan(0);
  const originalTotal=await total();
  await quantity.fill(String(original/2));await quantity.blur();
  await expect.poll(async()=>Number(await quantity.inputValue())).toBe(original/2);
  await expect.poll(total,{message:'Half the imported quantity produces half the line total'}).toBeCloseTo(originalTotal/2,2);
  await quantity.fill(String(original));await quantity.blur();
  await expect.poll(total,{message:'Restoring quantity restores the original total'}).toBeCloseTo(originalTotal,2);
  expect(writes,'Import and unsaved quantity edits do not create a return').toEqual([]);
  await info.attach('imported-quantity-calculation',{body:JSON.stringify({original,originalTotal,reducedQuantity:original/2}),contentType:'application/json'});
});

test('import search finds an existing invoice by number',async ({page}) => {
  const dialog=await openImport(page);
  const rows=dialog.getByRole('row').filter({has:page.getByRole('radio')});
  const number=(await rows.first().getByRole('cell').nth(1).innerText()).trim();
  await dialog.getByRole('textbox',{name:'Invoice No / Name',exact:true}).fill(number);
  await expect(rows.filter({has:page.getByRole('cell',{name:number,exact:true})})).toHaveCount(1);
  await expect.poll(async()=> {
    const values=await rows.allTextContents();
    return values.length>0 && values.every(value=>value.includes(number));
  },{message:'All import search results match the entered invoice number'}).toBe(true);
});

test('import search with no match clears rows and clearing restores available invoices',async ({page}) => {
  const dialog=await openImport(page);
  const rows=dialog.getByRole('row').filter({has:page.getByRole('radio')});
  const baseline=await rows.evaluateAll(elements=>elements.map(row=>row.querySelectorAll('td')[1]?.textContent?.trim()));
  const search=dialog.getByRole('textbox',{name:'Invoice No / Name',exact:true});
  await search.fill('RETURN-NOT-FOUND-'+Date.now());
  await expect(rows).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Add',exact:true})).toBeDisabled();
  await search.fill('');
  await expect.poll(()=>rows.evaluateAll(elements=>elements.map(row=>row.querySelectorAll('td')[1]?.textContent?.trim()))).toEqual(baseline);
});
test('import requires an invoice selection and cancellation leaves reference unchanged',async ({page}) => {
  const reference=page.getByPlaceholder('Enter invoice number',{exact:true});
  const initial=await reference.inputValue();const dialog=await openImport(page);
  await expect(dialog.getByRole('button',{name:'Add',exact:true})).toBeDisabled();
  await dialog.getByRole('heading').getByRole('button').click();
  await expect(dialog).toBeHidden();await expect(reference).toHaveValue(initial);
});
test('cancel selected import leaves customer and original invoice unchanged',async ({page}) => {
  const customer=page.getByRole('combobox',{name:'Customer name *',exact:true});
  const initial=await customer.inputValue();const dialog=await openImport(page);
  await dialog.getByRole('radio').first().check();
  await expect(dialog.getByRole('button',{name:'Add',exact:true})).toBeEnabled();
  await dialog.getByRole('heading').getByRole('button').click();
  await expect(dialog).toBeHidden();await expect(customer).toHaveValue(initial);
  await expect(page.getByPlaceholder('Enter invoice number',{exact:true})).toHaveValue('');
});
test('import transfers selected invoice number customer date and product lines',async ({page},info) => {
  const dialog=await openImport(page);
  const row=dialog.getByRole('row').filter({has:page.getByRole('radio')}).first();
  const cells=row.getByRole('cell');
  const number=(await cells.nth(1).innerText()).trim();
  const customer=(await cells.nth(2).innerText()).trim();
  const date=(await cells.nth(3).innerText()).trim();
  await row.getByRole('radio').check();await dialog.getByRole('button',{name:'Add',exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByPlaceholder('Enter invoice number',{exact:true})).toHaveValue(number);
  await expect(page.getByRole('combobox',{name:'Customer name *',exact:true})).toHaveValue(customer);
  const [year,month,day]=date.split('-');
  await expect(page.getByRole('textbox',{name:'Sales Invoice date *',exact:true})).toHaveValue(`${month}/${day}/${year}`);
  const lines=page.locator('tbody tr').filter({has:page.getByRole('spinbutton')});
  await expect(lines.first()).toBeVisible();
  for(const line of await lines.all()) {
    await expect(line.getByRole('cell').first()).not.toHaveText('');
    expect(Number(await line.getByRole('spinbutton').first().inputValue())).toBeGreaterThan(0);
  }
  await expect(page.getByRole('combobox',{name:'Warehouse Name *',exact:true})).not.toHaveValue('');
  await info.attach('selected-original-invoice',{body:JSON.stringify({number,customer,date}),contentType:'application/json'});
});
