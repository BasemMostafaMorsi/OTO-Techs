import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const endpoint='/sales_purchase/sales_credit_notes';

for(const scenario of ['zero','negative','above remaining','already fully returned'] as const){
 test(`return rejects ${scenario} quantity without changing source`,async({page},info)=>{
  test.setTimeout(180000);
  await login(page);await page.goto('/en/finance/sales-invoices/return-invoices/create');
  await expect.poll(async()=>{
   if(!await page.getByText('Sales Invoice',{exact:true}).isVisible())await page.getByRole('button',{name:'Import from',exact:true}).click();
   return page.getByText('Sales Invoice',{exact:true}).isVisible();
  }).toBe(true);
  await page.getByText('Sales Invoice',{exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Sales Invoice',exact:true});
  await expect(dialog.getByRole('radio').first()).toBeVisible();
  const count=await dialog.getByRole('radio').count();
  let sourceResponse:any,source:any,eligible=false,selectedIndex=0;
  for(let index=0;index<count;index++){
   const sourceWait=page.waitForResponse(r=>r.request().method()==='GET'&&/\/sales_purchase\/sales_invoices\/[^/]+$/.test(new URL(r.url()).pathname));sourceWait.catch(()=>{});
   await dialog.getByRole('radio').nth(index).check();await dialog.getByRole('button',{name:'Add',exact:true}).click();
   if(index>0)await page.getByRole('dialog',{name:'Replace Existing Sales Invoice?',exact:true}).getByRole('button',{name:'Delete and Replace',exact:true}).click();
   sourceResponse=await sourceWait;expect(sourceResponse.ok()).toBeTruthy();source=(await sourceResponse.json()).data;
   const item=source.sales_invoice_items[0];
   await info.attach('quantity-source-candidate',{body:JSON.stringify({id:source.id,items:source.sales_invoice_items.map((i:any)=>({id:i.id,quantity:i.quantity,remaining:i.remaining_quantity,credited:i.credited_quantity}))}),contentType:'application/json'});
   eligible=!!item&&(scenario!=='above remaining'||Number(item.remaining_quantity)>0&&(Number(item.credited_quantity)>0||Number(item.remaining_quantity)>=2)&&source.sales_invoice_items.every((i:any)=>Number(i.remaining_quantity)>0));
   selectedIndex=index;
   await expect(dialog).toBeHidden();
   if(eligible)break;
   if(index+1<count){
    await page.getByRole('button',{name:'Import from',exact:true}).click();await page.getByText('Sales Invoice',{exact:true}).click();
    const search=dialog.getByRole('textbox',{name:'Invoice No / Name',exact:true});
    await expect(search).not.toHaveValue('');await search.fill('');await expect(dialog.getByRole('radio')).toHaveCount(count);
   }
  }
  expect(eligible,'Need a partially returned source with positive remaining quantity for cumulative-limit coverage').toBe(true);
  await expect.poll(async()=>Number(await page.getByRole('spinbutton',{name:'Enter quantity',exact:true}).first().inputValue()),{message:'Imported source quantities finish replacing the previous invoice'}).toBe(Number(source.sales_invoice_items[0].remaining_quantity));
  if(scenario==='above remaining'&&Number(source.sales_invoice_items[0].credited_quantity)===0){
   const originalRemaining=Number(source.sales_invoice_items[0].remaining_quantity);
   const partial=1;
   const input=page.getByRole('spinbutton',{name:'Enter quantity',exact:true}).first();
   await input.fill(String(partial));await input.blur();
   const net=Number((await page.getByRole('paragraph').filter({hasText:/^Net$/}).locator('..').getByRole('paragraph').last().innerText()).replace(/[^\d.-]/g,''));
   await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
   await page.getByRole('combobox',{name:'Select Type',exact:true}).click();await page.getByRole('option',{name:'Credit',exact:true}).click();
   await page.getByRole('spinbutton',{name:'0',exact:true}).fill(String(net));await page.getByRole('spinbutton',{name:'0',exact:true}).blur();
   await page.getByRole('tab',{name:'Sales',exact:true}).click();
   await page.getByRole('textbox',{name:'Write your notes',exact:true}).fill('RETURN-E2E-PARTIAL-'+Date.now());
   await page.getByRole('textbox',{name:'Write your notes',exact:true}).blur();
   const invalid=await page.locator('input:invalid').evaluateAll(els=>els.map((e:HTMLInputElement)=>({name:e.name,value:e.value,message:e.validationMessage})));
   await info.attach('partial-fixture-inputs',{body:JSON.stringify({partial,net,sourceId:source.id,invalid}),contentType:'application/json'});
   expect(invalid,'Partial fixture must satisfy native input constraints').toEqual([]);
   const saved=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(endpoint));saved.catch(()=>{});
   await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
   const response=await saved;const body=await response.json();
   await info.attach('partial-save-payload',{body:JSON.stringify(response.request().postDataJSON()),contentType:'application/json'});
   await info.attach('owned-partial-return',{body:JSON.stringify({status:response.status(),body,partial,sourceId:source.id}),contentType:'application/json'});expect(response.ok()).toBeTruthy();
   await page.goto('/en/finance/sales-invoices/return-invoices/create');
   await page.getByRole('button',{name:'Import from',exact:true}).click();await page.getByText('Sales Invoice',{exact:true}).click();
   const fresh=page.waitForResponse(r=>r.request().method()==='GET'&&r.url()===sourceResponse.url());fresh.catch(()=>{});
   await dialog.getByRole('radio').nth(selectedIndex).check();await dialog.getByRole('button',{name:'Add',exact:true}).click();
   sourceResponse=await fresh;source=(await sourceResponse.json()).data;
   expect(Number(source.sales_invoice_items[0].credited_quantity)).toBe(partial);
   expect(Number(source.sales_invoice_items[0].remaining_quantity)).toBe(originalRemaining-partial);
  }
  const first=source.sales_invoice_items[0];
  expect(first).toBeTruthy();
  if(scenario==='already fully returned'){
   expect(Number(first.remaining_quantity),'Fixture must have no eligible quantity').toBe(0);
   expect(Number(first.credited_quantity)).toBeGreaterThan(0);
  }
  const value=scenario==='zero'?0:scenario==='negative'?-1:Number(first.remaining_quantity)+(scenario==='above remaining'?Number(first.credited_quantity)/2:1);
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('combobox',{name:'Warehouse Name *',exact:true})).not.toHaveValue('');
  const quantity=page.getByRole('spinbutton',{name:'Enter quantity',exact:true}).first();
  await expect.poll(async()=>{
   await quantity.fill(String(value));await quantity.blur();
   return Number(await quantity.inputValue());
  },{message:'Quantity entry survives imported form initialization'}).toBe(value);
  const total=Number((await page.getByRole('paragraph').filter({hasText:/^Net$/}).locator('..').getByRole('paragraph').last().innerText()).replace(/[^\d.-]/g,''));
  await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
  await page.getByRole('combobox',{name:'Select Type',exact:true}).click();await page.getByRole('option',{name:'Credit',exact:true}).click();
  await page.getByRole('spinbutton',{name:'0',exact:true}).fill(String(total));
  await page.getByRole('spinbutton',{name:'0',exact:true}).blur();
  await page.getByRole('tab',{name:'Items',exact:true}).click();
  let mutation:any;let responseBody:any;
  const headers=await sourceResponse.request().allHeaders();for(const key of Object.keys(headers))if(key.startsWith(':')||key==='content-length')delete headers[key];
  const stockSnapshot=async()=>{
   const result=[];
   for(const item of source.sales_invoice_items){
    if(Number(item.product?.type)!==0)continue;
    const r=await page.request.get(new URL(sourceResponse.url()).origin+'/api/v1.0/inventory/products/'+item.product_id,{headers});expect(r.ok()).toBeTruthy();
    const product=(await r.json()).data;
    expect(Array.isArray(product.stock_details)).toBe(true);
    result.push({id:item.product_id,stock:product.stock_details.map((s:any)=>({warehouse:s.warehouse_id,stock:Number(s.stock)})).sort((a:any,b:any)=>a.warehouse-b.warehouse)});
   }
   return result;
  };
  const stockBefore=await stockSnapshot();
  const observe=async(r:any)=>{
   if(r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(endpoint)){mutation=r;responseBody=await r.json().catch(()=>null);}
  };
  page.on('response',observe);
  try{
   await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
   await expect.poll(async()=>{
    if(mutation?.ok())return 'unexpected-success';
    const native=await quantity.evaluate((el:HTMLInputElement)=>el.validity.rangeUnderflow);
    if(native && value<=0)return 'quantity-rejected';
    const apiError=responseBody?JSON.stringify(responseBody.errors??responseBody.message):'';
    const visible=await page.locator('[role=alert], .MuiFormHelperText-root').filter({visible:true}).allTextContents();
    return /quantit|remaining|already.*(?:return|credited)/i.test(apiError+' '+visible.join(' '))?'quantity-rejected':'waiting';
   },{message:'Explicit quantity rejection required; unrelated payment errors do not pass'}).toBe('quantity-rejected');
   if(mutation)expect(mutation.status()).toBe(422);
  }finally{
   page.off('response',observe);
   await info.attach('quantity-rejection',{body:JSON.stringify({scenario,value,sourceId:source.id,sourceLine:first.id,remaining:first.remaining_quantity,status:mutation?.status(),response:responseBody}),contentType:'application/json'});
  }
  const reread=await page.request.get(sourceResponse.url(),{headers});expect(reread.ok()).toBeTruthy();
  const after=(await reread.json()).data;
  const quantities=(items:any[])=>items.map(i=>({id:i.id,credited:i.credited_quantity,remaining:i.remaining_quantity}));
  expect(quantities(after.sales_invoice_items)).toEqual(quantities(source.sales_invoice_items));
  const stockAfter=await stockSnapshot();expect(stockAfter).toEqual(stockBefore);
  await info.attach('rejected-return-stock',{body:JSON.stringify({stockBefore,stockAfter}),contentType:'application/json'});
 });
}
test.afterEach(async({page},info)=>{
 const path=`artifacts/return-quantity-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;
 await page.screenshot({path,fullPage:true});await info.attach('quantity-screen',{path,contentType:'image/png'});
});
