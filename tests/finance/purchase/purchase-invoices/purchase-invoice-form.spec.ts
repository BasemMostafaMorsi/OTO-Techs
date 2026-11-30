import { test, expect, Page } from '../../../helpers/test';
import { login } from '../../../helpers/auth';
import { openPurchaseInvoice } from './purchase-invoice-helpers';

async function openOptions(page: Page, name: string) {
  const field = page.getByRole('combobox', { name, exact: true });
  await expect.poll(async () => {
    if (await field.getAttribute('aria-expanded') !== 'true') await field.click();
    return page.getByRole('option').first().isVisible();
  }, { message: `${name} options ready after initialization`, timeout: 30000 }).toBe(true);
}

async function prepareProduct(page: Page) {
  await expect(page.getByRole('button', { name: /submit/i })).toBeVisible();
  await openOptions(page, 'Warehouse Name *');
  await page.getByRole('option').filter({ hasNotText: 'Create new' }).first().click();
  await openOptions(page, 'Select Product');
  await page.getByRole('option').filter({ hasNotText: 'Create new' }).first().click();
  // UOM combobox has no accessible name (probe-verified 2026-11-30); it is the
  // row's second combobox, and the unit auto-loads on product selection.
  const row = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
  await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('');
}

test.describe('Purchase Invoice form', () => {
  test.afterEach(async ({ page }, info) => {
    const path = `artifacts/purchase-invoice-${info.title.replace(/[^a-z0-9]+/gi, '-')}.png`;
    await page.screenshot({ path, fullPage: true });
    await info.attach('invoice-screen', { path, contentType: 'image/png' });
  });
  test('@smoke required fields, transaction tabs, and totals are available', async ({ page }) => {
    await login(page);
    await openPurchaseInvoice(page);

    await expect(page.getByRole('heading', { name: 'Purchase Invoice', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Date *' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Vendor name *' })).toBeVisible();
    await expect(page.locator('input[name=invoice_number]')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Warehouse Name *' })).toBeVisible();

    for (const tab of [
      'Items',
      'Payment methods',
      'Purchase',
      'Terms & conditions',
      'Special Fields',
      'Attachments',
    ]) {
      await expect(page.getByRole('tab', { name: tab, exact: true })).toBeVisible();
    }

    for (const total of ['Sub Total', 'Discount', 'Taxable amount', 'Tax', 'Net']) {
      await expect(page.getByRole('paragraph').filter({ hasText: new RegExp(`^${total}$`) })).toBeVisible();
    }

    await expect(page.getByRole('button', { name: /submit/i })).toBeVisible();
  });

  test('switching transaction tabs preserves unsaved quantity', async ({ page }) => {
    await login(page);
    await openPurchaseInvoice(page);
    await prepareProduct(page);
    // Row inputs carry no placeholder/aria-label: quantity is the row's first
    // number input (probe-verified 2026-11-30).
    const row = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
    const quantity = row.getByRole('spinbutton').first();
    await quantity.fill('3');
    await quantity.blur();
    for (const name of ['Payment methods', 'Purchase', 'Terms & conditions', 'Special Fields', 'Attachments', 'Items']) {
      const tab = page.getByRole('tab', { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }
    await expect(quantity).toHaveValue('3');
  });

  test('product unit and decimal line total reflect entered quantity and price', async ({ page }, info) => {
    await login(page);
    await openPurchaseInvoice(page);
    await prepareProduct(page);
    const row = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first();
    await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('');
    await row.getByRole('spinbutton').nth(0).fill('3');
    await row.getByRole('spinbutton').nth(1).fill('0.1');
    await row.getByRole('spinbutton').nth(2).fill('0');
    await row.getByRole('spinbutton').nth(2).blur();
    const taxText = await row.getByRole('cell').nth(6).innerText();
    const rate = Number(taxText.match(/([\d.]+)%/)?.[1] || 0);
    const expected = Math.round(0.3 * (1 + rate / 100) * 100) / 100;
    await expect.poll(async () => Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g, ''))).toBe(expected);
    await info.attach('line-calculation', { body: JSON.stringify({ quantity: 3, price: 0.1, discount: 0, taxText, expected }), contentType: 'application/json' });
  });

  test('reopening create clears unsaved quantity', async ({ page }) => {
    await login(page);
    const url = '/en/finance/purchase-invoices/invoices/create?tab=items';
    await openPurchaseInvoice(page);
    // Row inputs carry no placeholder/aria-label: quantity is the row's first
    // number input; it exists on fresh rows (probe-verified 2026-11-30).
    const quantity = page.getByRole('row').filter({ has: page.getByRole('combobox', { name: 'Select Product', exact: true }) }).first().getByRole('spinbutton').first();
    await quantity.fill('7');
    await page.goto('/en/finance/purchase-invoices/invoices');
    await expect(page.getByRole('textbox', { name: 'Search', exact: true })).toBeVisible();
    await openPurchaseInvoice(page);
    await expect(quantity).toBeEmpty();
  });
});

test('blank invoice blocks saving without vendor warehouse and invoice number',async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await expect(page.getByRole('button',{name:'Submit',exact:true})).toBeVisible();let writes=0;
 await page.route('**/sales_purchase/purchase_invoices',async route=>{if(route.request().method()==='POST'){writes++;await route.abort();}else await route.continue();});
 const draft=page.getByRole('menuitem',{name:'Save as Draft',exact:true});
 await expect.poll(async()=>{if(!await draft.isVisible())await page.getByRole('button',{name:'Submit',exact:true}).click();return draft.isVisible();},{message:'Draft menu opens after initialization'}).toBe(true);
 await draft.click();
 await expect(page.getByText('Please select a vendor',{exact:true})).toBeVisible();expect(writes).toBe(0);
 await expect(page.locator('input[name=invoice_number]')).toBeEmpty();
 await openOptions(page,'Vendor name *');await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await page.getByRole('button',{name:'Submit',exact:true}).click();await draft.click();await expect(page.getByText('Invoice number is required',{exact:true})).toBeVisible();expect(writes).toBe(0);
 await page.locator('input[name=invoice_number]').fill('PINV-VALIDATION-'+Date.now());await page.getByRole('button',{name:'Submit',exact:true}).click();await draft.click();await expect(page.getByText('Please select a warehouse',{exact:true})).toBeVisible();expect(writes).toBe(0);
 const path='artifacts/purchase-invoice-required-validation.png';await page.screenshot({path,fullPage:true});await info.attach('required-validation',{path,contentType:'image/png'});
});
test('multiple invoice lines recalculate Net after quantity edit and row removal',async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await prepareProduct(page);
 const lines=()=>page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 async function setLine(index:number,quantity:string,price:string){const row=lines().nth(index);await row.getByRole('spinbutton').nth(0).fill(quantity);await row.getByRole('spinbutton').nth(1).fill(price);await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();const tax=await row.getByRole('cell').nth(6).innerText();const rate=Number(tax.match(/([\d.]+)%/)?.[1]||0);const expected=Math.round(Number(quantity)*Number(price)*(1+rate/100)*100)/100;await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g,''))).toBe(expected);return expected;}
 async function net(expected:number){const value=page.getByRole('paragraph').filter({hasText:/^Net$/}).locator('..').getByRole('paragraph').last();await expect.poll(async()=>Number((await value.innerText()).replace(/[^\d.-]/g,''))).toBeCloseTo(expected,2);}
 let first=await setLine(0,'2','10');await page.getByRole('button',{name:'New',exact:true}).click();await expect(lines()).toHaveCount(2);await lines().last().getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();await expect(lines().last().getByRole('combobox').nth(1)).not.toHaveValue('');const second=await setLine(1,'3','5');await net(first+second);first=await setLine(0,'4','10');await net(first+second);await lines().last().getByRole('cell').last().getByRole('button').click();await expect(lines()).toHaveCount(1);await net(first);
 const path='artifacts/purchase-invoice-multiple-lines.png';await page.screenshot({path,fullPage:true});await info.attach('multiple-lines',{path,contentType:'image/png'});
});

for (const mode of ['%', '$'] as const) test(`${mode === '%' ? 'percentage' : 'fixed amount'} discount recalculates invoice taxable amount tax and Net`,async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await prepareProduct(page);
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await row.getByRole('spinbutton').nth(0).fill('2');await row.getByRole('spinbutton').nth(1).fill('100');
 const discountMode=row.getByRole('cell').nth(5).getByRole('combobox');await discountMode.click();await page.getByRole('option',{name:mode,exact:true}).click();await expect(discountMode).toHaveValue(mode);await row.getByRole('spinbutton').nth(2).fill('10');await row.getByRole('spinbutton').nth(2).blur();
 const taxText=await row.getByRole('cell').nth(6).innerText();const rate=Number(taxText.match(/([\d.]+)%/)?.[1]||0);const discount=mode==='%'?20:10;const taxable=200-discount;const expectedTax=Math.round(taxable*rate)/100;const expectedNet=taxable+expectedTax;
 for(const [label,amount] of [['Sub Total',200],['Discount',discount],['Taxable amount',taxable],['Tax',expectedTax],['Net',expectedNet]] as const){const value=page.getByRole('paragraph').filter({hasText:new RegExp('^'+label+'$')}).locator('..').getByRole('paragraph').last();await expect.poll(async()=>Number((await value.innerText()).replace(/[^\d.-]/g,'')),{message:label+' reflects selected line discount'}).toBeCloseTo(amount,2);}
 await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g,''))).toBeCloseTo(expectedNet,2);
 const path='artifacts/purchase-invoice-'+(mode==='%'?'percentage':'fixed')+'-discount.png';await page.screenshot({path,fullPage:true});await info.attach('discount-calculation',{body:JSON.stringify({quantity:2,price:100,discountMode:mode,discountInput:10,taxText,expectedTax,expectedNet}),contentType:'application/json'});await info.attach('discount-screen',{path,contentType:'image/png'});
});

test('payment amount edit updates total payment and outstanding difference',async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await prepareProduct(page);
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await row.getByRole('spinbutton').nth(0).fill('2');await row.getByRole('spinbutton').nth(1).fill('100');await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const value=(label:string)=>page.getByText(label,{exact:true}).locator('..').locator('> div').last();
 const number=async(label:string)=>Number((await value(label).innerText()).replace(/,/g,''));
 await expect.poll(()=>number('Total invoice')).toBeGreaterThan(0);const total=await number('Total invoice');
 const amount=page.getByRole('spinbutton',{name:'0',exact:true});await expect(amount).toBeVisible();
 for(const payment of [total/2,total]){await amount.fill(String(payment));await amount.blur();await expect.poll(()=>number('Total payment')).toBeCloseTo(payment,2);await expect.poll(()=>number('Difference')).toBeCloseTo(total-payment,2);}
 const path='artifacts/purchase-invoice-payment-recalculation.png';await page.screenshot({path,fullPage:true});await info.attach('payment-recalculation',{body:JSON.stringify({invoiceTotal:total,paymentsChecked:[total/2,total]}),contentType:'application/json'});await info.attach('payment-screen',{path,contentType:'image/png'});
});

test('payment type switching preserves amount and shows the appropriate payment controls',async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await prepareProduct(page);
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const type=page.getByRole('combobox',{name:'Select Type',exact:true});const amount=page.getByRole('spinbutton',{name:'0',exact:true});
 await expect(amount).toBeVisible();await amount.fill('123.45');await amount.blur();
 for(const name of ['Cash','Bank Transfer','Discount Allowed','Credit']){
  await type.click();await page.getByRole('option',{name,exact:true}).click();await expect(type).toHaveValue(name);await expect(amount).toHaveValue('123.45');
  const treasury=page.getByRole('combobox',{name:'Select Treasury',exact:true});const bank=page.getByRole('combobox',{name:'Select Bank',exact:true});const date=page.getByRole('textbox',{name:'MM/DD/YYYY',exact:true});
  if(name==='Cash')await expect(treasury).toBeVisible();else await expect(treasury).toBeHidden();
  if(name==='Bank Transfer')await expect(bank).toBeVisible();else await expect(bank).toBeHidden();
  if(name==='Credit')await expect(date).toBeVisible();else await expect(date).toBeHidden();
  const path='artifacts/purchase-invoice-payment-type-'+name.toLowerCase().replace(/ /g,'-')+'.png';await page.screenshot({path,fullPage:true});await info.attach(name+' controls',{path,contentType:'image/png'});
 }
});

test('split payment rows reconcile totals and removing a row restores the outstanding difference',async({page},info)=>{
 await login(page);await openPurchaseInvoice(page);await prepareProduct(page);
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});await row.getByRole('spinbutton').nth(0).fill('2');await row.getByRole('spinbutton').nth(1).fill('100');await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const number=async(label:string)=>Number((await page.getByText(label,{exact:true}).locator('..').locator('> div').last().innerText()).replace(/,/g,''));
 await expect.poll(()=>number('Total invoice')).toBeGreaterThan(0);const total=await number('Total invoice'),first=Math.round(total*40)/100,second=total-first;
 const amounts=page.getByRole('spinbutton',{name:'0',exact:true}),types=page.getByRole('combobox',{name:'Select Type',exact:true});
 await amounts.first().fill(String(first));await amounts.first().blur();await page.getByRole('button',{name:'Add',exact:true}).click();await expect(types).toHaveCount(2);
 await types.last().click();await page.getByRole('option',{name:'Discount Allowed',exact:true}).click();await amounts.last().fill(String(second));await amounts.last().blur();
 await expect.poll(()=>number('Total payment')).toBeCloseTo(total,2);await expect.poll(()=>number('Difference')).toBe(0);
 await page.getByRole('tab',{name:'Items',exact:true}).click();await expect(page).toHaveURL(/tab=items/);await expect(page.getByRole('tab',{name:'Items',exact:true})).toHaveAttribute('aria-selected','true');await page.getByRole('tab',{name:'Payment methods',exact:true}).click();await expect(page).toHaveURL(/tab=paymentMethod/);await expect(page.getByRole('tab',{name:'Payment methods',exact:true})).toHaveAttribute('aria-selected','true');await expect(amounts.last()).toBeVisible();await expect(types).toHaveCount(2);await expect(types.last()).toHaveValue('Discount Allowed');await expect.poll(async()=>Number(await amounts.last().inputValue())).toBeCloseTo(second,2);
 await page.locator('main .tabler-trash:visible').last().click();await expect(types).toHaveCount(1);await expect.poll(()=>number('Total payment')).toBeCloseTo(first,2);await expect.poll(()=>number('Difference')).toBeCloseTo(second,2);
 const path='artifacts/purchase-invoice-split-payment.png';await page.screenshot({path,fullPage:true});await info.attach('split-payment',{body:JSON.stringify({total,first,second}),contentType:'application/json'});await info.attach('split-payment-screen',{path,contentType:'image/png'});
});
