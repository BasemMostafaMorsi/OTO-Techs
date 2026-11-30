import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/return-invoices';
const endpoint='/sales_purchase/sales_credit_notes';
async function openDraft(page:Page,id:number){
  for(let attempt=1;attempt<=2;attempt++){
    let requested=false;
    const observe=(r:any)=>{if(r.method()==='GET'&&new URL(r.url()).pathname.endsWith(endpoint+'/'+id))requested=true;};
    page.on('request',observe);
    try{
      if(attempt===1)await page.goto(base+'/edit/'+id);else await page.reload();
      await expect(page.getByRole('button',{name:'Save',exact:true})).toBeVisible({timeout:30000});
      return;
    }catch(error){
      await test.info().attach('draft-readiness',{body:JSON.stringify({id,attempt,requested}),contentType:'application/json'});
      if(requested||attempt===2)throw error;
    }finally{page.off('request',observe);}
  }
}
async function draftAction(page:Page,label:string){
  await page.getByRole('button',{name:label,exact:true}).click();
  await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
}
for(const outcome of ['delete','validate','stock'] as const) test(`owned imported draft preserves reference notes and edits after reopening then ${outcome}`,async({page},info)=>{
  test.setTimeout(180000);
  await login(page);
  const notes=page.getByRole('textbox',{name:'Write your notes',exact:true});
  let id:number,number:string,note:string;
  if(process.env.RETURN_DRAFT_ID){
    id=Number(process.env.RETURN_DRAFT_ID);expect(Number.isSafeInteger(id)&&id>0).toBeTruthy();
    await openDraft(page,id);
    await expect(page.getByText('Draft',{exact:true}),'Reused record must still be a draft').toBeVisible();
    number=await page.getByPlaceholder('Enter invoice number',{exact:true}).inputValue();
    await page.getByRole('tab',{name:'Sales',exact:true}).click();
    note=await notes.inputValue();expect(note,'Only an automation-owned draft may be reused').toMatch(/^RETURN-E2E-/);
  }else{
  await page.goto(base+'/create');
  await expect.poll(async()=>{
    if(!await page.getByText('Sales Invoice',{exact:true}).isVisible())await page.getByRole('button',{name:'Import from',exact:true}).click();
    return page.getByText('Sales Invoice',{exact:true}).isVisible();
  }).toBe(true);
  await page.getByText('Sales Invoice',{exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Sales Invoice',exact:true});
  const candidates=dialog.getByRole('row').filter({has:page.getByRole('radio')});
  await expect(candidates.first()).toBeVisible();
  const count=await candidates.count();let eligible=false;number='';
  for(let index=0;index<count;index++){
    const selected=candidates.nth(index);
    number=(await selected.getByRole('cell').nth(1).innerText()).trim();
    const source=page.waitForResponse(r=>r.request().method()==='GET'&&/\/sales_purchase\/sales_invoices\/[^/?]+$/.test(new URL(r.url()).pathname));source.catch(()=>{});
    await selected.getByRole('radio').check();await dialog.getByRole('button',{name:'Add',exact:true}).click();
    if(index>0){
      const replace=page.getByRole('dialog',{name:'Replace Existing Sales Invoice?',exact:true});
      await replace.getByRole('button',{name:'Delete and Replace',exact:true}).click();
      await expect(replace).toBeHidden();
    }
    const sourceResponse=await source;expect(sourceResponse.ok()).toBeTruthy();
    const items=(await sourceResponse.json()).data.sales_invoice_items;
    await info.attach('source-eligibility',{body:JSON.stringify({number,items:items.map((i:any)=>({id:i.id,quantity:i.quantity,credited:i.credited_quantity,remaining:i.remaining_quantity}))}),contentType:'application/json'});
    eligible=items.length>0&&items.every((i:any)=>Number(i.remaining_quantity)>0 && (outcome!=='stock'||Number(i.product?.type)===0));
    await expect(dialog).toBeHidden();
    if(eligible)break;
    await page.getByRole('button',{name:'Import from',exact:true}).click();
    await page.getByText('Sales Invoice',{exact:true}).click();await expect(candidates.first()).toBeVisible();
    await dialog.getByRole('textbox',{name:'Invoice No / Name',exact:true}).fill('');
    await expect(candidates).toHaveCount(count);
  }
  expect(eligible,'No displayed source invoice has positive remaining quantity on every line').toBe(true);
  await expect(page.getByRole('combobox',{name:'Warehouse Name *',exact:true})).not.toHaveValue('');
  const quantity=page.locator('tbody tr').filter({has:page.getByRole('spinbutton')}).first().getByRole('spinbutton').first();
  await expect.poll(async()=>Number(await quantity.inputValue())).toBeGreaterThan(0);
  const net=page.getByRole('paragraph').filter({hasText:/^Net$/}).locator('..').getByRole('paragraph').last();
  const total=Number((await net.innerText()).replace(/[^\d.-]/g,''));expect(total).toBeGreaterThan(0);
  await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
  const type=page.getByRole('combobox',{name:'Select Type',exact:true});
  await type.click();await page.getByRole('option',{name:'Credit',exact:true}).click();
  await page.getByRole('spinbutton',{name:'0',exact:true}).fill(String(total));
  await page.getByRole('spinbutton',{name:'0',exact:true}).blur();
  await page.getByRole('tab',{name:'Sales',exact:true}).click();
  note='RETURN-E2E-'+Date.now();await notes.fill(note);await notes.blur();
  const creation=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='POST');creation.catch(()=>{});
  await draftAction(page,'Submit');const response=await creation;const body=await response.json();
  await info.attach('owned-return-creation',{body:JSON.stringify({status:response.status(),id:body.data?.id,message:body.message,errors:body.errors}),contentType:'application/json'});
  expect(response.ok()).toBeTruthy();id=body.data.id;expect(id).toBeTruthy();
  }
  const edit=base+'/edit/'+id;
  await openDraft(page,id);
  await expect(page.getByPlaceholder('Enter invoice number',{exact:true})).toHaveValue(number);
  await page.getByRole('tab',{name:'Sales',exact:true}).click();await expect(notes).toHaveValue(note);
  await notes.fill(note+'-edited');await notes.blur();
  const update=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));update.catch(()=>{});
  await draftAction(page,'Save');expect((await update).ok()).toBeTruthy();
  await openDraft(page,id);await page.getByRole('tab',{name:'Sales',exact:true}).click();await expect(notes).toHaveValue(note+'-edited');
  await page.getByRole('button',{name:'Delete',exact:true}).click();
  const confirmation=page.getByRole('dialog');
  await expect(confirmation).toContainText('Delete Credit Note');
  await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(confirmation).toBeHidden();
  await openDraft(page,id);await page.getByRole('tab',{name:'Sales',exact:true}).click();
  await expect(notes).toHaveValue(note+'-edited');
  await info.attach('owned-draft-record',{body:JSON.stringify({id,number,note:note+'-edited',editUrl:edit}),contentType:'application/json'});
  // Fresh records belong to this run; reused investigation records are retained.
  if(outcome==='validate'||outcome==='stock'){
    let stockBefore:any[]=[];let sourceBefore:any;let readData:((path:string)=>Promise<any>)|undefined;
    if(outcome==='stock'){
      const headers=await (await update).request().allHeaders();
      for(const key of Object.keys(headers))if(key.startsWith(':')||key==='content-length'||key==='content-type')delete headers[key];
      const apiRoot=new URL((await update).url()).origin+'/api/v1.0';
      readData=async(path:string)=>{const response=await page.request.get(apiRoot+path,{headers});expect(response.ok()).toBeTruthy();return (await response.json()).data;};
      const draft=await readData(endpoint+'/'+id);
      sourceBefore=await readData('/sales_purchase/sales_invoices/'+draft.sales_invoice_id);
      for(const item of draft.sales_credit_note_items){
        const source=sourceBefore.sales_invoice_items.find((i:any)=>i.id===item.source_id);
        expect(source,'Source line must exist').toBeTruthy();
        expect(Number(item.quantity)).toBeGreaterThan(0);
        expect(Number(item.quantity)).toBeLessThanOrEqual(Number(source.quantity));
        const product=await readData('/inventory/products/'+item.product_id);
        expect(item.product?.unit_id,'Saved product must expose its base unit').toBeTruthy();
        expect(Number(item.unit_id),'Stock delta requires base-unit quantity').toBe(Number(item.product.unit_id));
        const stock=product.stock_details?.find((s:any)=>Number(s.warehouse_id)===Number(draft.warehouse_id));
        expect(stock,'Explicit warehouse stock baseline required before posting').toBeTruthy();
        expect(Number.isFinite(Number(stock.stock))).toBe(true);
        const existing=stockBefore.find(s=>s.productId===item.product_id);
        if(existing)existing.quantity+=Number(item.quantity);
        else stockBefore.push({productId:item.product_id,warehouseId:draft.warehouse_id,quantity:Number(item.quantity),stock:Number(stock.stock),sourceId:item.source_id});
      }
      await info.attach('before-stock-and-quantity',{body:JSON.stringify({stockBefore,source:sourceBefore.sales_invoice_items.map((i:any)=>({id:i.id,quantity:i.quantity,credited:i.credited_quantity,remaining:i.remaining_quantity}))}),contentType:'application/json'});
    }
    await expect(page.getByText('Draft',{exact:true})).toBeVisible();
    const validating=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));validating.catch(()=>{});
    await page.getByRole('button',{name:'Save',exact:true}).click();
    await page.getByRole('menuitem',{name:'Validate',exact:true}).click();
    const validated=await validating;
    await info.attach('validate-response',{body:JSON.stringify({id,status:validated.status(),body:await validated.json()}),contentType:'application/json'});
    expect(validated.ok()).toBeTruthy();
    const headers=await validated.request().allHeaders();
    for(const key of Object.keys(headers))if(key.startsWith(':')||key==='content-length'||key==='content-type')delete headers[key];
    const saved=await page.request.get(validated.url(),{headers});expect(saved.ok()).toBeTruthy();
    const detail=(await saved.json()).data;
    expect(Number(detail.status)).toBe(3);
    if(outcome==='stock'){
      for(const before of stockBefore){
        await expect.poll(async()=>{
          const product=await readData!('/inventory/products/'+before.productId);
          const stock=product.stock_details?.find((s:any)=>Number(s.warehouse_id)===Number(before.warehouseId));
          return stock?Number(stock.stock):NaN;
        },{message:'Validated return increases warehouse stock by returned base quantity'}).toBeCloseTo(before.stock+before.quantity,2);
      }
      const sourceAfter=await readData!('/sales_purchase/sales_invoices/'+detail.sales_invoice_id);
      for(const item of sourceAfter.sales_invoice_items){
        expect(Number(item.remaining_quantity)).toBeGreaterThanOrEqual(0);
        expect(Number(item.credited_quantity)+Number(item.remaining_quantity)).toBeCloseTo(Number(item.quantity),2);
        expect(Number(item.credited_quantity)).toBeLessThanOrEqual(Number(item.quantity));
      }
      await info.attach('after-source-quantities',{body:JSON.stringify(sourceAfter.sales_invoice_items.map((i:any)=>({id:i.id,quantity:i.quantity,credited:i.credited_quantity,remaining:i.remaining_quantity}))),contentType:'application/json'});
    }
    expect(detail.journal_entries.length).toBeGreaterThan(0);
    for(const journal of detail.journal_entries){
      expect(String(journal.source_id)).toBe(String(id));
      expect(journal.source_type).toMatch(/SalesCreditNote$/);
      expect(Number(journal.value)).toBeCloseTo(Number(detail.grand_total),2);
    }
    await page.goto(edit);
    await expect(page.getByText('Completed',{exact:true}).first()).toBeVisible({timeout:45000});
    await info.attach('retained-completed-return',{body:JSON.stringify({id,number,status:detail.status,journals:detail.journal_entries.map((j:any)=>j.identity_number)}),contentType:'application/json'});
  }else if(!process.env.RETURN_DRAFT_ID){
    await page.getByRole('button',{name:'Delete',exact:true}).click();
    const deleted=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&r.request().method()==='DELETE');
    deleted.catch(()=>{});
    await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();
    const result=await deleted;
    await info.attach('confirmed-draft-deletion',{body:JSON.stringify({id,status:result.status(),body:await result.text()}),contentType:'application/json'});
    expect(result.ok()).toBeTruthy();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
});
test.afterEach(async({page},info)=>{
  const path=`artifacts/return-invoice-lifecycle-${info.title.split(' ').pop()}.png`;await page.screenshot({path,fullPage:true});await info.attach('owned-draft-screen',{path,contentType:'image/png'});
});
