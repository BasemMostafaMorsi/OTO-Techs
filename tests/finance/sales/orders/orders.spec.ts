import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/orders';
const endpoint='/sales_purchase/sales_orders';
const rows=(p:Page)=>p.getByRole('row').filter({has:p.getByRole('button',{name:'more',exact:true})});
const lines=(p:Page)=>p.getByRole('row').filter({has:p.getByRole('combobox',{name:'Select Product',exact:true})});
const pending=(p:Page)=>p.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='GET',{timeout:30000});
async function list(p:Page){const wait=pending(p);wait.catch(()=>{});await p.goto(base);const response=await wait;expect(response.ok()).toBeTruthy();const data=(await response.json()).data;await expect(p.getByRole('button',{name:'Create',exact:true})).toBeVisible();return {response,data};}
async function match(p:Page,data:any){
  await expect(rows(p)).toHaveCount(data.collection.length);
  await expect(p.getByRole('button',{name:`${data.collection.length}/${data.meta.total}`,exact:true})).toBeVisible();
  for(const record of data.collection){
    const row=rows(p).filter({has:p.locator('td:nth-child(2)').getByText(`#${record.id}`,{exact:true})});
    await expect(row).toHaveCount(1);await expect(row.getByRole('cell').nth(1)).toContainText(record.date);
    await expect(row.getByRole('cell').nth(3)).toContainText(record.customer.name);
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
async function create(p:Page){await p.goto(base+'/create');await expect(p.getByRole('heading',{name:'Sales Order',exact:true})).toBeVisible();await expect(lines(p)).toHaveCount(1);}
test.beforeEach(async({page})=>{test.setTimeout(90000);page.setDefaultTimeout(30000);await login(page);});
test.afterEach(async({page},info)=>{const path='artifacts/sales-orders-'+info.title.replace(/[^a-z0-9]+/gi,'-')+'.png';await page.screenshot({path,fullPage:true});await info.attach('order-screen',{path,contentType:'image/png'});});

test('order list IDs dates customers and amounts match loaded source',async({page})=>{const {data}=await list(page);await match(page,data);});
test('blank order requires customer sales representative and warehouse before submission',async({page})=>{
  await create(page);let writes=0;
  await page.route('**/sales_purchase/sales_orders',async route=>{
    if(route.request().method()==='POST'){writes++;await route.abort();}else await route.continue();
  });
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await page.getByRole('menuitem',{name:'Create new',exact:true}).click();
  for(const message of ['Customer name is required','Sales user is required','Warehouse is required'])
    await expect(page.getByText(message,{exact:true}).first()).toBeVisible();
  for(const name of ['Customer name *','Sales Representative Name *','Warehouse Name *'])
    await expect(page.getByRole('combobox',{name,exact:true})).toHaveAttribute('aria-invalid','true');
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
  const taxText=await row.getByRole('cell').nth(6).innerText();const rate=Number(taxText.match(/([\d.]+)%/)?.[1]||0);const expected=Math.round(0.2*(1+rate/100)*100)/100;
  await expect.poll(async()=>Number((await row.getByRole('cell').nth(7).innerText()).replace(/,/g,''))).toBe(expected);
  await info.attach('arithmetic',{body:JSON.stringify({quantity:2,price:0.1,discount:0,taxRate:rate,expected}),contentType:'application/json'});
});
test('all order tabs open and switching preserves an unsaved quantity',async({page})=>{
  await create(page);await lines(page).first().getByRole('spinbutton').first().fill('3');
  for(const name of ['Payment methods','Sales','Terms & conditions','Special Fields','Attachments','Items']){const tab=page.getByRole('tab',{name,exact:true});await tab.click();await expect(tab).toHaveAttribute('aria-selected','true');}
  await expect(lines(page).first().getByRole('spinbutton').first()).toHaveValue('3');
});
test('reopening create discards unsaved quantity and extra lines',async({page})=>{await create(page);await lines(page).first().getByRole('spinbutton').first().fill('7');await page.getByRole('button',{name:'New',exact:true}).click();await list(page);await create(page);await expect(lines(page).first().getByRole('spinbutton').first()).toBeEmpty();});

for(const fields of [['Customer name'],['Warehouse name'],['Sales Person'],['Customer name','Warehouse name']])test(`entity filter ${fields.join(' + ')} matches all source IDs and Reset`,async({page},info)=>{
 const initial=await list(page);const baseline=await allSource(page,initial.response,initial.data);
 test.skip(!baseline.length,'No saved orders available for source-based entity filtering');
 const selected=baseline[0];const mapping:any={'Customer name':['customer','customer_id'],'Warehouse name':['warehouse','warehouse_id'],'Sales Person':['sales_user','sales_user_id']};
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

test('owned draft create edit reload cancel deletion and delete',async({page},info)=>{
 test.setTimeout(150000);await create(page);
 for(const name of ['Customer name *','Sales Representative Name *']){await page.getByRole('combobox',{name,exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();}
 await chooseEntity(page,'Warehouse Name *',1);
 await page.getByRole('combobox',{name:'Select Product',exact:true}).click();await page.getByRole('option').filter({hasNotText:'Create new'}).first().click();
 await lines(page).first().getByRole('spinbutton').nth(0).fill('1');await lines(page).first().getByRole('spinbutton').nth(2).fill('0');await lines(page).first().getByRole('spinbutton').nth(2).blur();
 const note='ORD-E2E-'+Date.now();await page.getByRole('tab',{name:'Sales',exact:true}).click();await page.getByRole('textbox',{name:'Write your notes',exact:true}).fill(note);
 const saved=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Submit',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();const response=await saved;const body=await response.json();await info.attach('draft-created',{body:JSON.stringify({status:response.status(),id:body.data?.id,message:body.message}),contentType:'application/json'});expect(response.ok()).toBeTruthy();const id=body.data.id;expect(id).toBeTruthy();
 const edit=base+'/edit/'+id+'?tab=sales';await page.goto(edit);const notes=page.getByRole('textbox',{name:'Write your notes',exact:true});await expect(notes).toHaveValue(note);await notes.fill(note+'-edited');
 const updated=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&['PUT','PATCH','POST'].includes(r.request().method()));await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('menuitem',{name:'Save as Draft',exact:true}).click();expect((await updated).ok()).toBeTruthy();
 await page.goto(edit);await expect(notes).toHaveValue(note+'-edited');await page.getByRole('button',{name:'Delete',exact:true}).click();const dialog=page.getByRole('dialog');
 await info.attach('delete-dialog',{body:await dialog.innerText(),contentType:'text/plain'});
 await page.screenshot({path:'artifacts/orders-owned-delete-dialog.png',fullPage:true});
 expect.soft(await dialog.innerText(),'Sales Order deletion must not describe a Quotation').not.toMatch(/quotation/i);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(notes).toHaveValue(note+'-edited');
 await page.getByRole('button',{name:'Delete',exact:true}).click();const deleted=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint+'/'+id)&&r.request().method()==='DELETE');await dialog.getByRole('button',{name:'Delete',exact:true}).click();expect((await deleted).ok()).toBeTruthy();
 const initial=await list(page);const remaining=await allSource(page,initial.response,initial.data);expect(remaining.some(x=>x.id===id)).toBe(false);
});
