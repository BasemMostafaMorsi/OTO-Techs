import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openList} from '../../../helpers/open-list';
import type {Response} from '@playwright/test';
const base='/en/finance/purchase-invoices/orders';
const endpoint='/sales_purchase/purchase_orders';
const rows=(p:Page)=>p.getByRole('row').filter({has:p.getByRole('button',{name:'more',exact:true})});
const lines=(p:Page)=>p.getByRole('row').filter({has:p.getByRole('combobox',{name:'Select Product',exact:true})});
const pending=(p:Page)=>p.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='GET',{timeout:30000});
async function list(p:Page){
 let response:Response|undefined;
 const capture=(r:Response)=>{const u=new URL(r.url());if(r.request().method()==='GET'&&u.pathname==='/api/v1.0'+endpoint&&!u.searchParams.get('search')&&!u.searchParams.get('status')&&['1',null].includes(u.searchParams.get('page')))response=r;};
 p.on('response',capture);
 try{const data=await openList(p,base,endpoint);expect(response,'Initial purchase order response').toBeDefined();return {response:response!,data};}
 finally{p.off('response',capture);}
}
async function match(p:Page,data:any){
  await expect(rows(p)).toHaveCount(data.collection.length);
  await expect(p.getByRole('button',{name:`${data.collection.length}/${data.meta.total}`,exact:true})).toBeVisible();
  for(const record of data.collection){
    const row=rows(p).filter({has:p.locator('td:nth-child(2)').getByText(`#${record.order_number}`,{exact:true})});
    await expect(row).toHaveCount(1);await expect(row.getByRole('cell').nth(1)).toContainText(record.date);
    await expect(row.getByRole('cell').nth(3)).toContainText(record.supplier.name);
    await expect.poll(async()=>Number((await row.getByRole('cell').nth(4).innerText()).replace(/,/g,''))).toBe(Number(record.grand_total));
  }
}
async function allSource(p:Page,response:any,data:any){
  const records=[...data.collection];const headers=await response.request().allHeaders();
  for(const key of Object.keys(headers))if(key.startsWith(':')||key==='content-length')delete headers[key];
  for(let i=2;i<=data.meta.last_page;i++){
    const url=new URL(response.url());url.searchParams.set('page',String(i));const next=await p.request.get(url.toString(),{headers});expect(next.ok()).toBeTruthy();records.push(...(await next.json()).data.collection);
  }
  expect(records.length).toBe(data.meta.total);expect(new Set(records.map(x=>x.id)).size).toBe(records.length);return records;
}
async function create(p:Page){await list(p);await p.getByRole('button',{name:'Create',exact:true}).click();await expect(p.getByRole('heading',{name:'Purchase Order',exact:true})).toBeVisible();await expect(lines(p)).toHaveCount(1);}
test.beforeEach(async({page})=>{test.setTimeout(90000);page.setDefaultTimeout(30000);await login(page);});

test('order list IDs dates suppliers and amounts match loaded source',async({page})=>{const {data}=await list(page);await match(page,data);});
test('blank order requires supplier sales representative and warehouse before submission',async({page})=>{
  await create(page);let writes=0;
  await page.route('**/sales_purchase/purchase_orders',async route=>{
    if(route.request().method()==='POST'){writes++;await route.abort();}else await route.continue();
  });
  const fields=[
    {name:'Vendor name *',message:/^Please select a vendor\.?$/i},
    {name:'Sales Representative Name *',message:/^Please select (?:a |an )?sales (?:representative|user|person)\.?$/i},
    {name:'Warehouse Name *',message:/^Please select (?:a )?warehouse\.?$/i},
  ];
  for(const [index,field] of fields.entries()){
    await test.step(`Validate missing ${field.name}`,async()=>{
      await expect(page.getByRole('combobox',{name:field.name,exact:true})).toHaveValue('');
      await page.getByRole('button',{name:'Submit',exact:true}).click();
      await page.getByRole('menuitem',{name:'Create new',exact:true}).click();
      await expect(page.getByText(field.message)).toBeVisible();
      expect(writes,'Incomplete order must not send a creation request').toBe(0);
      if(index<fields.length-1){
        await page.getByRole('combobox',{name:field.name,exact:true}).click();
        const option=page.getByRole('option').filter({hasNotText:/Create new/i}).first();
        await expect(option).toBeVisible();await option.click();
        await expect(page.getByRole('combobox',{name:field.name,exact:true})).not.toHaveValue('');
      }
    });
  }
  expect(writes,'Invalid order must be blocked before a creation request').toBe(0);
  await expect(page).toHaveURL(/\/orders\/create$/);
});
test('no-match search and clearing search restore order rows',async({page})=>{
  const {data}=await list(page);const search=page.getByRole('textbox',{name:'Search',exact:true});
  let wait=pending(page);await search.fill('ORDER-NONE-'+Date.now());expect((await wait).ok()).toBeTruthy();await expect(rows(page)).toHaveCount(0);await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
  wait=pending(page);await search.fill('');await wait;await match(page,data);
});
for(const status of ['Draft','Waiting for Approval','Approved','Rejected','Completed','Archived'])test(`status filter ${status} and Reset match source`,async({page},info)=>{
  const {response,data}=await list(page);const baseline=await allSource(page,response,data);
  await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:status,exact:true}).click();
  let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const result=await wait;expect(result.ok()).toBeTruthy();const selected=new URL(result.url()).searchParams.get('status');expect(selected).not.toBeNull();const filtered=(await result.json()).data;
  const expected=baseline.filter(x=>String(x.status)===selected);expect(filtered.meta.total).toBe(expected.length);for(const record of filtered.collection)expect(String(record.status)).toBe(selected);
  await match(page,filtered);for(const row of await rows(page).all())await expect(row.getByRole('cell').nth(2)).toHaveText(status);
  await info.attach('status-filter-evidence',{body:JSON.stringify({status,selected,expectedIds:expected.map(x=>x.id),actualIds:filtered.collection.map((x:any)=>x.id)}),contentType:'application/json'});
  await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,data);
});
test('closing filter without submitting preserves list',async({page})=>{const {data}=await list(page);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();await page.getByRole('button',{name:'close',exact:true}).click();await match(page,data);});
test('add and remove unsaved order lines',async({page})=>{await create(page);await page.getByRole('button',{name:'New',exact:true}).click();await expect(lines(page)).toHaveCount(2);await lines(page).last().getByRole('cell').last().getByRole('button').click();await expect(lines(page)).toHaveCount(1);});
test('product unit loads and decimal quantity price discount tax reconcile',async({page},info)=>{
  await create(page);await page.getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
  const row=lines(page).first();await expect(row.getByRole('combobox').nth(1)).not.toHaveValue(''); // UOM combobox has no accessible name; it is the row's second combobox.
  await row.getByRole('spinbutton').nth(0).fill('2');await row.getByRole('spinbutton').nth(1).fill('0.1');await row.getByRole('spinbutton').nth(2).fill('0');await row.getByRole('spinbutton').nth(2).blur();
  const taxText=await row.getByRole('cell').nth(6).innerText();const percentage=taxText.match(/([\d.]+)%/);if(!percentage)expect(taxText).toMatch(/No tax/i);const rate=Number(percentage?.[1]||0);const expected=Math.round(0.2*(1+rate/100)*100)/100;
  await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g,''))).toBe(expected);
  await info.attach('arithmetic',{body:JSON.stringify({quantity:2,price:0.1,discount:0,taxRate:rate,expected}),contentType:'application/json'});
});
test('all order tabs open and switching preserves an unsaved quantity',async({page})=>{
  await create(page);await lines(page).first().getByRole('spinbutton').first().fill('3');
  for(const name of ['Payment methods','Purchase','Terms & conditions','Special Fields','Attachments','Items']){const tab=page.getByRole('tab',{name,exact:true});await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');}
  await expect(lines(page).first().getByRole('spinbutton').first()).toHaveValue('3');
});
test('reopening create discards unsaved quantity and extra lines',async({page})=>{await create(page);await lines(page).first().getByRole('spinbutton').first().fill('7');await page.getByRole('button',{name:'New',exact:true}).click();await list(page);await create(page);await expect(lines(page)).toHaveCount(1);await expect(lines(page).first().getByRole('spinbutton').first()).toBeEmpty();});

for(const fields of [['Vendor name'],['Warehouse name'],['Purchase Person'],['Vendor name','Warehouse name']])test(`entity filter ${fields.join(' + ')} matches all source IDs and Reset`,async({page},info)=>{
 const initial=await list(page);const baseline=await allSource(page,initial.response,initial.data);
 expect(baseline.length,'Saved orders are required for source-based entity filtering').toBeGreaterThan(0);
 const selected=baseline[0];const mapping:any={'Vendor name':['supplier','supplier_id'],'Warehouse name':['warehouse','warehouse_id'],'Purchase Person':['sales_user','sales_user_id']};
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 for(const label of fields){const [relation,key]=mapping[label];expect(selected[relation]?.name,`Source ${label}`).toBeTruthy();await chooseEntity(page,label,selected[key]);}
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const r=await wait;expect(r.ok()).toBeTruthy();const data=(await r.json()).data;
 const actual=await allSource(page,r,data);const expected=baseline.filter(record=>fields.every(label=>{const key=mapping[label][1];return String(record[key])===String(selected[key]);}));
 await info.attach('entity-filter-evidence',{body:JSON.stringify({fields,query:new URL(r.url()).search,expectedIds:expected.map(x=>x.id),actualIds:actual.map(x=>x.id)}),contentType:'application/json'});
 expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,data);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();const reset=await wait;const restored=await allSource(page,reset,(await reset.json()).data);expect(restored.map(x=>x.id).sort()).toEqual(baseline.map(x=>x.id).sort());
});

async function chooseEntity(page:Page,label:string,id:number){
 await page.getByRole('combobox',{name:label,exact:true}).click();
 const options=page.getByRole('option');await expect(options.first()).toBeVisible();
 const target=options.filter({hasText:new RegExp('#'+id+'\\s*$')});
 for(let n=0;await target.count()===0&&n<20;n++){
  const count=await options.count();await page.getByRole('listbox').evaluate(e=>{e.scrollTop=e.scrollHeight;});
  await expect.poll(()=>options.count(),{message:'Load next option page for '+label}).toBeGreaterThan(count);
 }
 await expect(target).toHaveCount(1);await target.click();
}




test('owned purchase draft create edit reload cancel deletion and delete',async({page},info)=>{
 test.setTimeout(180000);await create(page);
 for(const name of ['Vendor name *','Sales Representative Name *','Warehouse Name *']){
  await page.getByRole('combobox',{name,exact:true}).click();
  const option=page.getByRole('option').filter({hasNotText:/Create new/i}).first();
  await expect(option).toBeVisible();await option.click();
 }
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();
 await page.getByRole('option').filter({hasNotText:/Create new/i}).first().click();
 await lines(page).first().getByRole('spinbutton').nth(0).fill('1');
 await lines(page).first().getByRole('spinbutton').nth(1).fill('10');
 await lines(page).first().getByRole('spinbutton').nth(2).fill('0');
 await lines(page).first().getByRole('spinbutton').nth(2).blur();
 const note='PO-E2E-'+Date.now();
 await page.getByRole('tab',{name:'Purchase',exact:true}).click();
 const notes=page.locator('textarea[name=notes]:visible');
 await expect(notes).toBeVisible();await notes.fill(note);
 let id:number|undefined;let deleted=false;let primaryError=false;
 const write=(method:string)=>page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1.0'+endpoint+(method==='POST'?'':'/'+id)&&r.request().method()===method);
 const ownedNotes=()=>page.locator('textarea[name=notes]:visible');
 try{
  const saved=write('POST');
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();
  const response=await saved;const body=await response.json();
  id=body.data?.id;
  await info.attach('purchase-draft-save',{body:JSON.stringify({status:response.status(),id,message:body.message}),contentType:'application/json'});
  expect(response.ok()).toBeTruthy();expect(id).toBeTruthy();
  await page.goto(base+'/edit/'+id+'?tab=purchase');
  await expect(ownedNotes()).toHaveValue(note);
  await ownedNotes().fill(note+'-edited');
  const update=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1.0'+endpoint+'/'+id&&['PUT','PATCH','POST'].includes(r.request().method()));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();expect((await update).ok()).toBeTruthy();
  await page.goto(base+'/edit/'+id+'?tab=purchase');await expect(ownedNotes()).toHaveValue(note+'-edited');
  await page.getByRole('button',{name:'Delete',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await page.reload();await expect(ownedNotes()).toHaveValue(note+'-edited');
  await page.getByRole('button',{name:'Delete',exact:true}).click();const removal=write('DELETE');
  await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();
  expect((await removal).ok()).toBeTruthy();deleted=true;
  const initial=await list(page);const remaining=await allSource(page,initial.response,initial.data);
  expect(remaining.some(x=>x.id===id)).toBe(false);
 }catch(error){primaryError=true;throw error;}
 finally{
  if(id&&!deleted){
   try{
    await page.goto(base+'/edit/'+id+'?tab=purchase');
    await expect(ownedNotes()).toHaveValue(new RegExp('^'+note+'(?:-edited)?$'));
    await page.getByRole('button',{name:'Delete',exact:true}).click();const removal=write('DELETE');
    await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();expect((await removal).ok()).toBeTruthy();
   }catch(error){await info.attach('owned-order-cleanup-error',{body:JSON.stringify({id,error:String(error)}),contentType:'application/json'});if(!primaryError)throw error;}
  }
 }
});


