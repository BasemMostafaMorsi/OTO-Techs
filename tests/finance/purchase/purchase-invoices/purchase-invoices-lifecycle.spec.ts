import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openPurchaseInvoice} from './purchase-invoice-helpers';
import type {Page, TestInfo, Request} from '@playwright/test';
const owned=new WeakMap<Page,{id:number,number:string,url:string,headers:Record<string,string>}>();
const base='/en/finance/purchase-invoices/invoices';
const endpoint='/sales_purchase/purchase_invoices';
async function openSavedInvoice(page: Page, info: TestInfo, url: string, id: number) {
 let requested=false;
 const observe=(request: Request)=>{if(request.method()==='GET'&&new URL(request.url()).pathname.endsWith(endpoint+'/'+id))requested=true;};
 page.on('request',observe);
 try {
  await page.goto(url);
  for(let attempt=0;attempt<2;attempt++) {
   try {await expect(page.getByRole('button',{name:'Save',exact:true})).toBeVisible({timeout:15000});break;}
   catch(error) {
    if(requested||attempt===1)throw error;
    await info.attach('invoice-readiness-recovery',{body:JSON.stringify({id,reason:'Detail request did not start; retrying read-only page load once'}),contentType:'application/json'});
    await page.reload();
   }
  }
  await page.getByRole('tab',{name:'Purchase',exact:true}).click();
 } finally {page.off('request',observe);}
}
test('owned invoice draft create edit payment persistence cancel and confirm deletion',async({page},info)=>{
 test.setTimeout(150000);await login(page);await openPurchaseInvoice(page);await page.locator('input[name=invoice_number]').fill('PINV-E2E-'+Date.now());
 await expect(page.getByRole('button',{name:'Submit',exact:true})).toBeVisible();
 const customer=page.getByRole('combobox',{name:'Vendor name *',exact:true});
 await expect.poll(async()=>{if(await customer.getAttribute('aria-expanded')!=='true')await customer.click();return customer.getAttribute('aria-expanded');},{message:'Customer selector remains open after form initialization'}).toBe('true');
 await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await page.getByRole('combobox',{name:'Warehouse Name *',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('');await row.getByRole('spinbutton').nth(0).fill('1');await row.getByRole('spinbutton').nth(0).blur();await page.waitForTimeout(1500);await row.getByRole('spinbutton').nth(1).fill('10');await row.getByRole('spinbutton').nth(1).blur();await page.waitForTimeout(1500);await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();
 const note='PINV-E2E-'+Date.now();await page.getByRole('tab',{name:'Purchase',exact:true}).click();await page.getByRole('textbox',{name:'Write your notes',exact:true}).fill(note);
 const saved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='POST');saved.catch(()=>{});
 await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();const response=await saved;const body=await response.json();
 await info.attach('draft-creation',{body:JSON.stringify({status:response.status(),id:body.data?.id,message:body.message,errors:body.errors}),contentType:'application/json'});expect(response.ok()).toBeTruthy();const id=body.data.id;expect(id).toBeTruthy();owned.set(page,{id,number:body.data.invoice_number,url:response.url()+'/'+id,headers:await response.request().allHeaders()});
 const edit=base+'/edit/'+id+'?tab=purchase';await openSavedInvoice(page,info,edit,id);const notes=page.getByRole('textbox',{name:'Write your notes',exact:true});await expect(notes).toHaveValue(note);await notes.fill(note+'-edited');
 const updated=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));updated.catch(()=>{});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();expect((await updated).ok()).toBeTruthy();
 await openSavedInvoice(page,info,edit,id);await expect(notes).toHaveValue(note+'-edited');await page.getByRole('button',{name:'Delete',exact:true}).click();const dialog=page.getByRole('dialog');await info.attach('delete-confirmation',{body:await dialog.innerText(),contentType:'text/plain'});await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(notes).toHaveValue(note+'-edited');
 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const type=page.getByRole('combobox',{name:'Select Type',exact:true});await expect(type).toHaveValue('Credit');
 const amount=page.getByRole('spinbutton',{name:'0',exact:true});await expect.poll(async()=>Number(await amount.inputValue())).toBe(Number(body.data.grand_total));
 await info.attach('saved-payment',{body:JSON.stringify({id,type:await type.inputValue(),amount:await amount.inputValue(),invoiceTotal:body.data.grand_total}),contentType:'application/json'});
 // Change the credit due date without creating a cash/bank payment or posting.
 const dueDate=page.getByRole('textbox',{name:'MM/DD/YYYY',exact:true});
 const originalDate=await dueDate.inputValue();
 const [month,day,year]=originalDate.split('/').map(Number);
 const next=new Date(year,month-1,day+7);
 const changedDate=[String(next.getMonth()+1).padStart(2,'0'),String(next.getDate()).padStart(2,'0'),next.getFullYear()].join('/');
 await dueDate.fill(changedDate);await dueDate.blur();await expect(dueDate).toHaveValue(changedDate);
 const paymentSaved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));paymentSaved.catch(()=>{});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
 const paymentResponse=await paymentSaved;
 await info.attach('payment-edit-response',{body:JSON.stringify({id,status:paymentResponse.status(),originalDate,changedDate,body:await paymentResponse.json()}),contentType:'application/json'});expect(paymentResponse.ok()).toBeTruthy();
 await openSavedInvoice(page,info,edit,id);await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 await expect(dueDate).toHaveValue(changedDate);await expect(type).toHaveValue('Credit');await expect.poll(async()=>Number(await amount.inputValue())).toBe(Number(body.data.grand_total));
 const paymentScreen='artifacts/purchase-invoice-payment-edit-persisted.png';await page.screenshot({path:paymentScreen,fullPage:true});await info.attach('persisted-payment-edit',{path:paymentScreen,contentType:'image/png'});
 const partialAmount=Math.round(Number(body.data.grand_total)*50)/100;
 await amount.fill(String(partialAmount));await amount.blur();
 const amountSaved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));amountSaved.catch(()=>{});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
 const amountResponse=await amountSaved;const amountBody=await amountResponse.json();
 await info.attach('payment-amount-edit-response',{body:JSON.stringify({id,partialAmount,status:amountResponse.status(),body:amountBody}),contentType:'application/json'});
 // BUG 15 FIXED 2026-12-06: PI and SI now share one contract — 422 +
 // 'The total payment amount must equal the grand total.' (was PI 400 +
 // 'purchase.payment_methods_total_mismatch'; probe groupa-bug15-probe.log).
 expect(amountResponse.status()).toBe(422);expect(amountBody.message).toBe('The total payment amount must equal the grand total.');
 await openSavedInvoice(page,info,edit,id);await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 await expect.poll(async()=>Number(await amount.inputValue())).toBe(Number(body.data.grand_total));await expect(type).toHaveValue('Credit');await expect(dueDate).toHaveValue(changedDate);
 const partialScreen='artifacts/purchase-invoice-invalid-payment-preserves-saved.png';await page.screenshot({path:partialScreen,fullPage:true});await info.attach('invalid-payment-preserves-saved',{path:partialScreen,contentType:'image/png'});
 await type.click();await page.getByRole('option',{name:'Discount Allowed',exact:true}).click();
 await expect(type).toHaveValue('Discount Allowed');
 const typeSaved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));typeSaved.catch(()=>{});
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
 const typeResponse=await typeSaved;await info.attach('payment-type-edit-response',{body:JSON.stringify({id,status:typeResponse.status(),body:await typeResponse.json()}),contentType:'application/json'});expect(typeResponse.ok()).toBeTruthy();
 await openSavedInvoice(page,info,edit,id);await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 await expect(type).toHaveValue('Discount Allowed');await expect.poll(async()=>Number(await amount.inputValue())).toBe(Number(body.data.grand_total));await expect(dueDate).toBeHidden();
 const typeScreen='artifacts/purchase-invoice-discount-payment-persisted.png';await page.screenshot({path:typeScreen,fullPage:true});await info.attach('persisted-payment-type',{path:typeScreen,contentType:'image/png'});
 for(const [method,field] of [['Cash','Select Treasury'],['Bank Transfer','Select Bank']]){
  await type.click();await page.getByRole('option',{name:method,exact:true}).click();
  const account=page.getByRole('combobox',{name:field,exact:true});await account.click();
  const option=page.getByRole('option').filter({hasNotText:'Create new'}).first();await expect(option,'A configured '+field+' is needed for payment persistence coverage').toBeVisible();await option.click();const selected=await account.inputValue();expect(selected).not.toBe('');
  const savedMethod=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));savedMethod.catch(()=>{});
  await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();const result=await savedMethod;
  await info.attach(method+' save response',{body:JSON.stringify({id,selected,status:result.status(),body:await result.json()}),contentType:'application/json'});expect(result.ok()).toBeTruthy();
  await openSavedInvoice(page,info,edit,id);await page.getByRole('tab',{name:'Payment methods',exact:true}).click();await expect(type).toHaveValue(method);await expect(account).toHaveValue(selected);await expect.poll(async()=>Number(await amount.inputValue())).toBe(Number(body.data.grand_total));
  const path='artifacts/purchase-invoice-'+method.toLowerCase().replace(/ /g,'-')+'-persisted.png';await page.screenshot({path,fullPage:true});await info.attach(method+' persisted',{path,contentType:'image/png'});
 }
 await page.getByRole('button',{name:'Delete',exact:true}).click();const deleted=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&r.request().method()==='DELETE');deleted.catch(()=>{});await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();const deletion=await deleted;
 await info.attach('deletion-response',{body:JSON.stringify({id,status:deletion.status(),body:await deletion.json()}),contentType:'application/json'});expect(deletion.ok()).toBeTruthy();owned.delete(page);
 await info.attach('owned-draft',{body:JSON.stringify({id,note:note+'-edited',status:'Draft deleted after verifying payment persistence'}),contentType:'application/json'});

});
test.afterEach(async({page},info)=>{const path='artifacts/purchase-invoice-draft-lifecycle.png';await page.screenshot({path,fullPage:true});await info.attach('invoice-draft-screen',{path,contentType:'image/png'});});


test('split payment types and amounts persist after draft save and reopen',async({page},info)=>{
 test.setTimeout(150000);await login(page);await openPurchaseInvoice(page);await page.locator('input[name=invoice_number]').fill('PINV-E2E-'+Date.now());
 await expect(page.getByRole('button',{name:'Submit',exact:true})).toBeVisible();
 const customer=page.getByRole('combobox',{name:'Vendor name *',exact:true});
 await expect.poll(async()=>{if(await customer.getAttribute('aria-expanded')!=='true')await customer.click();return customer.getAttribute('aria-expanded');},{message:'Customer selector remains open after form initialization'}).toBe('true');
 await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await page.getByRole('combobox',{name:'Warehouse Name *',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 const row=page.getByRole('row').filter({has:page.getByRole('combobox',{name:'Select Product',exact:true})});
 await expect(row.getByRole('combobox').nth(1)).not.toHaveValue('');await row.getByRole('spinbutton').nth(0).fill('1');await row.getByRole('spinbutton').nth(1).fill('100');await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();

 await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
 const amounts=page.getByRole('spinbutton',{name:'0',exact:true}),types=page.getByRole('combobox',{name:'Select Type',exact:true});
 await expect(amounts.first()).toBeVisible();const totalValue=page.getByText('Total invoice',{exact:true}).locator('..').locator('> div').last();await expect.poll(async()=>Number((await totalValue.innerText()).replace(/,/g,''))).toBeGreaterThan(0);const total=Number((await totalValue.innerText()).replace(/,/g,''));const first=Math.round(total*40)/100,second=Math.round((total-first)*100)/100;
 await types.first().click();await page.getByRole('option',{name:'Credit',exact:true}).click();await expect(types.first()).toHaveValue('Credit');const due=page.getByRole('textbox',{name:'MM/DD/YYYY',exact:true});await due.fill(await page.getByRole('textbox',{name:'Date *',exact:true}).inputValue());await due.blur();await amounts.first().fill(String(first));await amounts.first().blur();await page.getByRole('button',{name:'Add',exact:true}).click();await expect(types).toHaveCount(2);await types.last().click();await page.getByRole('option',{name:'Discount Allowed',exact:true}).click();await amounts.last().fill(String(second));await amounts.last().blur();
 const saving=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='POST');saving.catch(()=>{});
 await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();const response=await saving;const body=await response.json();await info.attach('split-draft-creation',{body:JSON.stringify({status:response.status(),body}),contentType:'application/json'});expect(response.ok()).toBeTruthy();const id=body.data.id;expect(id).toBeTruthy();owned.set(page,{id,number:body.data.invoice_number,url:response.url()+'/'+id,headers:await response.request().allHeaders()});
 await openSavedInvoice(page,info,base+'/edit/'+id+'?tab=purchase',id);await page.getByRole('tab',{name:'Payment methods',exact:true}).click();await expect(types).toHaveCount(2);await expect(types.nth(0)).toHaveValue('Credit');await expect(types.nth(1)).toHaveValue('Discount Allowed');await expect.poll(async()=>Number(await amounts.nth(0).inputValue())).toBe(first);await expect.poll(async()=>Number(await amounts.nth(1).inputValue())).toBe(second);
 const number=async(label:string)=>Number((await page.getByText(label,{exact:true}).locator('..').locator('> div').last().innerText()).replace(/,/g,''));await expect.poll(()=>number('Total payment')).toBeCloseTo(total,2);await expect.poll(()=>number('Difference')).toBe(0);
 const path='artifacts/purchase-invoice-split-payment-persisted.png';await page.screenshot({path,fullPage:true});await info.attach('persisted-split-payment',{path,contentType:'image/png'});
 await page.getByRole('button',{name:'Delete',exact:true}).click();const deleting=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&r.request().method()==='DELETE');deleting.catch(()=>{});await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();const deleted=await deleting;await info.attach('split-draft-cleanup',{body:JSON.stringify({id,status:deleted.status()}),contentType:'application/json'});expect(deleted.ok()).toBeTruthy();
});

// Only clean records whose generated invoice number still proves test ownership.
test.afterEach(async({page},info)=>{
 const record=owned.get(page);if(!record)return;
 try{
  const headers={...record.headers};for(const k of Object.keys(headers))if(k.startsWith(':')||k==='content-length')delete headers[k];
  const current=await page.request.get(record.url,{headers});if(current.status()===404)return;expect(current.ok()).toBeTruthy();const data=(await current.json()).data;
  expect(data.invoice_number).toBe(record.number);expect(record.number).toMatch(/^PINV-E2E-/);
  const deleted=await page.request.delete(record.url,{headers});expect(deleted.ok()).toBeTruthy();
  await info.attach('owned-purchase-invoice-cleanup',{body:JSON.stringify({id:record.id,status:deleted.status()}),contentType:'application/json'});
 }catch(error){await info.attach('cleanup-error',{body:String(error),contentType:'text/plain'});if(info.status===info.expectedStatus)throw error;}finally{owned.delete(page);}
});
