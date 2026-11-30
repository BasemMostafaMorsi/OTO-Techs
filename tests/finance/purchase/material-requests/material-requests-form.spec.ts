import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openList} from '../../../helpers/open-list';
const base='/en/finance/purchase-invoices/request-material';
const requestPath='/api/v1.0/sales_purchase/purchase_material_requests';
test.beforeEach(async({page})=>{
 await login(page);await openList(page,base,'/sales_purchase/purchase_material_requests');
 await page.getByRole('button',{name:'Create',exact:true}).click();await expect(page.locator('textarea[name=description]')).toBeVisible();
});
for(const mode of ['Draft','New'])for(const quantity of ['0','-1']){
 test(`${mode} rejects quantity ${quantity} without creating a material request`,async({page},info)=>{
  test.setTimeout(120000);const description=`MR-E2E-INVALID-${Date.now()}`;
  await page.locator('textarea[name=description]').fill(description);
  await page.getByRole('combobox').fill('gold');await page.getByRole('option').filter({hasText:/gold/i}).first().click();
  const input=page.locator('input[name=quantity_0]');await input.fill(quantity);await input.blur();
  const submitted:import('@playwright/test').Response[]=[];
  const listener=(r:import('@playwright/test').Response)=>{if(r.request().method()==='POST'&&new URL(r.url()).pathname===requestPath)submitted.push(r);};
  page.on('response',listener);let primaryError=false;
  try{
   const value=await input.inputValue();
   expect(Number(value.replaceAll(',','')),'Invalid quantity must not silently become positive').toBeLessThanOrEqual(0);
   await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:mode,exact:true}).click();
   await expect.poll(async()=>submitted.length>0||await input.getAttribute('aria-invalid')==='true', {message:'Expected field validation or a server rejection for nonpositive quantity'}).toBeTruthy();
   for(const r of submitted){
    await info.attach('quantity-rejection-response',{body:JSON.stringify({quantity,status:r.status(),body:await r.text()}),contentType:'application/json'});
    expect([400,422],'A server error is not valid business validation').toContain(r.status());
   }
   await expect(page).toHaveURL(/\/request-material\/create(?:\?|$)/);
   if(submitted.length===0)await expect(input).toHaveAttribute('aria-invalid','true');
  }catch(error){primaryError=true;throw error;}
  finally{
   page.off('response',listener);
   // A defect may create the invalid record; remove only this test's owned record.
   for(const r of submitted.filter(r=>r.ok())){
    try{
     const data=(await r.json()).data;expect(data.description).toBe(description);expect(data.id).toBeTruthy();
     await page.goto(base+'/edit/'+data.id);await expect(page.locator('textarea[name=description]')).toHaveValue(description);
     await page.getByRole('button',{name:'Delete',exact:true}).click();const removal=page.waitForResponse(x=>x.request().method()==='DELETE'&&new URL(x.url()).pathname===requestPath+'/'+data.id);
     await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();expect((await removal).ok()).toBeTruthy();
    }catch(error){if(!primaryError)throw error;await info.attach('cleanup-error',{body:String(error),contentType:'text/plain'});}
   }
  }
 });
}
for(const status of ['Draft','New']){
 test(`empty ${status} request rejects missing description product and quantity`,async({page})=>{
  const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/purchase_material_requests'))writes.push(r.url());});
  await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:status,exact:true}).click();
  for(const message of ['Description is required','Product name is required','Quantity value is required'])await expect(page.getByText(message,{exact:true})).toBeVisible();
  expect(writes).toEqual([]);
 });
}

test('reload discards an unsaved material request without creating a record',async({page})=>{
 const writes:string[]=[];
 const recordWrite=(r:any)=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/purchase_material_requests'))writes.push(r.url());};
 page.on('request',recordWrite);
 await page.locator('textarea[name=description]').fill('MR-UNSAVED-'+Date.now());
 await page.getByRole('combobox').fill('gold');await page.getByRole('option').filter({hasText:/gold/i}).first().click();
 await page.locator('input[name=quantity_0]').fill('2');await page.reload();
 await expect(page.locator('textarea[name=description]')).toHaveValue('');
 await expect(page.getByRole('combobox')).toHaveValue('');
 expect(writes).toEqual([]);
});


for(const [initialQuantity,editedQuantity] of [[1,2],[0.5,1.25]]){
test(`owned Draft create edit cancel deletion and delete persist (${initialQuantity} to ${editedQuantity})`,async({page})=>{
 test.setTimeout(180000);const description='MR-E2E-'+Date.now();let id:number|undefined;let deleted=false;let primaryError=false;
 const mutation=(method:string)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname==='/api/v1.0/sales_purchase/purchase_material_requests'+(method==='POST'?'':'/'+id));
 const remove=async()=>{await page.goto(base+'/edit/'+id);await expect(page.locator('textarea[name=description]')).toHaveValue(new RegExp('^'+description));await page.getByRole('button',{name:'Delete',exact:true}).click();const p=mutation('DELETE');await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();expect((await p).ok()).toBeTruthy();deleted=true;};
 try{
  await page.locator('textarea[name=description]').fill(description);await page.getByRole('combobox').fill('gold');await page.getByRole('option').filter({hasText:/gold/i}).first().click();await page.locator('input[name=quantity_0]').fill(String(initialQuantity));
  await page.getByRole('button',{name:'Submit',exact:true}).click();let p=mutation('POST');await page.getByRole('menuitem',{name:'Draft',exact:true}).click();let r=await p;const body=await r.json();id=body.data?.id;expect(r.ok()).toBeTruthy();expect(id).toBeTruthy();expect(body.data.status).toBe(-1);
  expect(Number(body.data.items[0].quantity)).toBe(initialQuantity);
  await page.goto(base+'/edit/'+id);await expect(page.locator('textarea[name=description]')).toHaveValue(description);await expect.poll(async()=>Number(await page.locator('input[name=quantity_0]').inputValue())).toBe(initialQuantity);
  await page.locator('textarea[name=description]').fill(description+'-EDIT');await page.locator('input[name=quantity_0]').fill(String(editedQuantity));await page.getByRole('button',{name:'Save',exact:true}).click();p=mutation('PUT');await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();r=await p;expect(r.ok()).toBeTruthy();expect(Number((await r.json()).data.items[0].quantity)).toBe(editedQuantity);await page.reload();
  await expect(page.locator('textarea[name=description]')).toHaveValue(description+'-EDIT');await expect.poll(async()=>Number(await page.locator('input[name=quantity_0]').inputValue())).toBe(editedQuantity);
  await page.getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await page.reload();await expect(page.locator('textarea[name=description]')).toHaveValue(description+'-EDIT');await remove();
 }catch(error){primaryError=true;throw error;}finally{if(id&&!deleted){try{await remove();}catch(error){if(!primaryError)throw error;await test.info().attach('cleanup-error',{body:String(error),contentType:'text/plain'});}}}
});
}

test('adding and removing an item preserves the remaining row values',async({page})=>{
 const rows=page.locator('tbody tr');await expect(rows).toHaveCount(1);
 await page.getByRole('combobox').fill('gold');await page.getByRole('option').filter({hasText:/gold/i}).first().click();
 await page.locator('input[name=quantity_0]').fill('2');await rows.first().getByPlaceholder('Description',{exact:true}).fill('Retained item note');
 await page.getByRole('button',{name:'New',exact:true}).click();await expect(rows).toHaveCount(2);
 await rows.last().getByRole('button').filter({has:page.getByTestId('RemoveCircleOutlineIcon')}).click();
 await expect(rows).toHaveCount(1);await expect(rows.first().getByRole('combobox')).toHaveValue(/gold/i);
 await expect.poll(async()=>Number(await page.locator('input[name=quantity_0]').inputValue())).toBe(2);
 await expect(rows.first().getByPlaceholder('Description',{exact:true})).toHaveValue('Retained item note');
});

test('an additional empty item requires its own product and quantity',async({page})=>{
 await page.locator('textarea[name=description]').fill('MR-UNSAVED-'+Date.now());
 await page.getByRole('combobox').fill('gold');await page.getByRole('option').filter({hasText:/gold/i}).first().click();await page.locator('input[name=quantity_0]').fill('1');
 await page.getByRole('button',{name:'New',exact:true}).click();
 const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/purchase_material_requests'))writes.push(r.url());});
 await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Draft',exact:true}).click();
 const second=page.locator('tbody tr').nth(1);await expect(second.getByText('Product name is required',{exact:true})).toBeVisible();await expect(second.getByText('Quantity value is required',{exact:true})).toBeVisible();expect(writes).toEqual([]);
});


