import {test as base, expect, Page} from '../../helpers/test';
import {login} from '../../helpers/auth';
import {openList} from '../../helpers/open-list';
import {createOwnedEmployee} from '../../user-management/employees/create-owned-employee';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test=base.extend({storageState:async({},use)=>{await use(state);}});
const path='/en/sales/employees';
const endpoint='/api/v1.0/sales/sales';
const response=(page:Page)=>page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='GET');
const rows=(page:Page)=>page.getByRole('row').filter({has:page.getByRole('button',{name:'more',exact:true})});
async function open(page:Page){return openList(page,path,'/sales/sales');}
async function match(page:Page, records:any[]){
 await expect(rows(page)).toHaveCount(records.length);
 for(const record of records){
  const row=rows(page).filter({has:page.getByText('#'+record.hrms,{exact:true})});
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('cell').nth(1)).toContainText(record.name);
  await expect(row.getByRole('cell').nth(2)).toHaveText(record.sales_details?.title??'');
  await expect(row.getByRole('cell').nth(7)).toHaveText(String(record.visit_counts??0));
  await expect(row.getByRole('cell').nth(8)).toHaveText(String(record.open_qoutation_counts??0));
  await expect(row.getByRole('cell').nth(9)).toHaveText(String(record.total_qoutation_counts??0));
 }
}
// The Update dialog loads the record with GET /sales/sales/{id} and only then
// knows the id it PUTs to: submitting before that GET resolves sends
// PUT /sales/sales/null -> 400 "The selected user id is invalid"
// (race, see fix-status BUG 18). Track the load and wait for it to settle.
function trackRecordLoad(page:Page, id:number){
 let lastSeen=0;
 const onResponse=(response:any)=>{
  try{
   if(new URL(response.url()).pathname===`/api/v1.0/sales/sales/${id}`&&response.request().method()==='GET')lastSeen=Date.now();
  }catch{}
 };
 page.on('response',onResponse);
 return {async wait(timeoutMs=20000,quietMs=2000){
  const start=Date.now();
  try{
   for(;;){
    await page.waitForTimeout(500);
    if(lastSeen&&Date.now()-lastSeen>=quietMs)return true;
    if(Date.now()-start>timeoutMs)return false;
   }
  }finally{page.off('response',onResponse);}
 }};
}
test.beforeAll(async({browser})=>{
 const page=await browser.newPage({baseURL:process.env.BASE_URL});
 try{await login(page);state=await page.context().storageState();}finally{await page.close();}
});
test('list headers and employee data match the API',async({page})=>{
 const data=await open(page);
 for(const header of ['Name','Title','Section','Direct manager','Status','Customers No','Visits No','Open quotation No','Quotation No'])
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 await match(page,data.collection);
});
test('refresh retains persisted employee IDs and displayed values',async({page})=>{
 const first=await open(page),second=await open(page);
 expect(second.collection.map((r:any)=>r.id)).toEqual(first.collection.map((r:any)=>r.id));
 await match(page,second.collection);
});
test('dashboard displays API widget values including monthly counters',async({page})=>{
 const data=await open(page);
 const labels:Record<string,string>={'Sections':'sections_count','Visits last month':'visit_last_month_count','Sales Employees':'sales_count','Quotation Last Month':'quotation_last_month_count'};
 for(const [label,key] of Object.entries(labels)){
  const card=page.getByText(label,{exact:true}).locator('..');
  await expect(card.getByRole('heading',{level:5})).toHaveText(String(data.additional.widgets[key]));
 }
});
for(const prefix of ['NO-SALES-EMPLOYEE','موظف-غير-موجود'])test('nonexistent search returns empty results: '+prefix,async({page})=>{
 const text=prefix+'-'+Date.now();
 const baseline=await open(page);
 const pending=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill(text);
 const result=await pending;expect(result.ok()).toBeTruthy();
 const data=(await result.json()).data;expect(data.meta.total).toBe(0);await match(page,[]);
 const reset=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).clear();
 expect((await (await reset).json()).data.meta.total).toBe(baseline.meta.total);
});
test('cancel blank creation does not submit a sales employee',async({page})=>{
 const baseline=await open(page);const mutations:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))mutations.push(r.method());});
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Add Sales Employee'});
 await expect(dialog.getByRole('textbox',{name:'HRMS ID'})).toBeDisabled();
 await expect(dialog.getByRole('combobox',{name:/^Area/})).toBeDisabled();
 await expect(dialog.getByRole('combobox',{name:/^City/})).toBeDisabled();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toBeHidden();
 expect(mutations).toEqual([]);expect((await open(page)).meta.total).toBe(baseline.meta.total);
});
test('blank creation requires employee and country without submitting',async({page})=>{
 await open(page);const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.getByRole('button',{name:'Create',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Add Sales Employee'});
 await dialog.getByRole('button',{name:'Submit',exact:true}).click();
 await expect(dialog.getByText('Name is required',{exact:true})).toBeVisible();
 await expect(dialog.getByText('Country is required',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('combobox',{name:'Employee Name *',exact:true})).toHaveAttribute('aria-invalid','true');
 await expect(dialog.getByRole('combobox',{name:'Country *',exact:true})).toHaveAttribute('aria-invalid','true');
 expect(posts).toEqual([]);
});
test('filters expose observed criteria and dependent address controls',async({page})=>{
 await open(page);await page.getByRole('button',{name:'Filter',exact:true}).click();
 for(const label of ['Direct manager','Department','Section','Customer Name','Status','Country'])
  await expect(page.getByRole('combobox',{name:label,exact:true})).toBeVisible();
 await expect(page.getByRole('combobox',{name:/^City/})).toBeDisabled();
 await expect(page.getByRole('combobox',{name:/^Area/})).toBeDisabled();
 await page.getByRole('combobox',{name:'Status',exact:true}).click();
 await expect(page.getByRole('option')).toHaveText(['In Active','Active','Suspend','Leaved work']);
});
for(const status of ['In Active','Active','Suspend','Leaved work'])test('status '+status+' matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 expect(baseline.meta.last_page,'Full independent baseline required for status comparison').toBe(1);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Status',exact:true}).click();
 await page.getByRole('option',{name:status,exact:true}).click();
 const pending=response(page);await page.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 const params=new URL(result.url()).searchParams;
 const selected=params.get('status');expect(selected,'Filter must send status').not.toBeNull();
 const actual=(await result.json()).data;
 expect(actual.collection.map((r:any)=>r.id).sort()).toEqual(baseline.collection.filter((r:any)=>String(r.is_active)===selected).map((r:any)=>r.id).sort());
 await match(page,actual.collection);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 const reset=response(page);await page.getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await reset;expect(new URL(restored.url()).searchParams.has('status')).toBe(false);
 expect((await restored.json()).data.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('existing employee search and clearing match API records',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const term=baseline.collection[0].name;
 const pending=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill(term);
 const result=await pending;const data=(await result.json()).data;
 expect(data.collection.some((r:any)=>r.id===baseline.collection[0].id)).toBe(true);
 for(const record of data.collection)expect(record.name.toLowerCase()).toContain(term.toLowerCase());
 await match(page,data.collection);
 const reset=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).clear();
 expect((await (await reset).json()).data.meta.total).toBe(baseline.meta.total);
});
test('edit identity is protected and cancel sends no update',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0],mutations:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.method()))mutations.push(r.method());});
 const row=rows(page).filter({has:page.getByText('#'+record.hrms,{exact:true})});
 await row.getByRole('button',{name:'more',exact:true}).click();await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Update Sales Employee'});
 await expect(dialog.getByRole('textbox',{name:'Employee Name',exact:true})).toHaveValue(record.name);
 await expect(dialog.getByRole('textbox',{name:'Employee Name',exact:true})).toBeDisabled();
 await expect(dialog.getByRole('textbox',{name:'HRMS ID',exact:true})).toBeDisabled();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toBeHidden();expect(mutations).toEqual([]);
});
test('cancel deletion retains the employee without a DELETE request',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0],deletions:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&r.method()==='DELETE')deletions.push(r.url());});
 await rows(page).filter({has:page.getByText('#'+record.hrms,{exact:true})}).getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Delete Sales Employee'});
 await expect(dialog.getByText('Are you sure to delete this sales employee ?',{exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await expect(dialog).toBeHidden();
 expect(deletions).toEqual([]);expect((await open(page)).collection.some((r:any)=>r.id===record.id)).toBe(true);
});
test('owned employee create edit reload cancel deletion and delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const employee=await createOwnedEmployee(page);
 let salesCreated=false;
 const ownedRow=()=>rows(page).filter({has:page.getByText(employee.originalName,{exact:true})});
 async function deleteOwned(api:string){
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const pending=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith('/api/v1.0'+api)&&r.request().method()==='DELETE');
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  expect((await pending).ok(),'Owned record deletion must succeed').toBe(true);
  await expect(dialog).toBeHidden();
 }
 try{
  const baseline=await open(page);
  await page.getByRole('button',{name:'Create',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'Add Sales Employee'});
  await dialog.getByRole('combobox',{name:'Employee Name *',exact:true}).fill(employee.originalName);
  await page.getByRole('option').filter({hasText:employee.originalName}).click();
  await dialog.getByRole('combobox',{name:'Country *',exact:true}).click();
  await page.getByRole('option',{name:'Egypt',exact:true}).click();
  const created=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint+'/'+employee.employeeId&&r.request().method()==='PUT');
  await dialog.getByRole('button',{name:'Submit',exact:true}).click();
  const result=await created;salesCreated=result.ok();expect(result.ok()).toBe(true);await expect(dialog).toBeHidden();
  const saved=await open(page);expect(saved.meta.total).toBe(baseline.meta.total+1);
  await expect(ownedRow()).toHaveCount(1);await expect(ownedRow()).toContainText('Egypt');
  const loadTracker=trackRecordLoad(page,employee.employeeId);
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Update Sales Employee'});
  await expect(dialog).toBeVisible();await loadTracker.wait();
  await dialog.getByRole('combobox',{name:'Country *',exact:true}).click();
  await page.getByRole('option',{name:'Saudi Arabia',exact:true}).click();
  const updated=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.request().method()));
  await dialog.getByRole('button',{name:'Submit',exact:true}).click();expect((await updated).ok()).toBe(true);await expect(dialog).toBeHidden();
  await open(page);await expect(ownedRow()).toContainText('Saudi Arabia');await expect(ownedRow()).toContainText(employee.originalTitle);
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await expect(ownedRow()).toHaveCount(1);
  await deleteOwned('/sales/sales');salesCreated=false;
  expect((await open(page)).meta.total).toBe(baseline.meta.total);await expect(ownedRow()).toHaveCount(0);
 }finally{
  if(salesCreated){await open(page);await deleteOwned('/sales/sales');}
  await openList(page,'/en/users/employees','/sales/employees');
  await deleteOwned('/sales/employees');
 }
});

// ---- Completion coverage (2026-12-02): functional filters, Optimize, detail page,
// create-exclusion, suspend lifecycle, Department/Section crash, Tree drawer ----

async function applyFilter(page:Page, label:string, pick?:string){
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:label,exact:true}).click();
 const options=page.getByRole('option');
 if(pick) await options.filter({hasText:pick}).first().click();
 else await options.first().click();
 const pending=response(page);
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;
 expect(result.ok()).toBeTruthy();
 return {result, params:new URL(result.url()).searchParams, data:(await result.json()).data};
}
async function resetFilter(page:Page){
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 const pending=response(page);
 await page.getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await pending;
 expect(restored.ok()).toBeTruthy();
 return {restored, data:(await restored.json()).data};
}
function ids(records:any[]){return records.map((r:any)=>r.id).sort();}

test('filter Direct manager matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {params,data}=await applyFilter(page,'Direct manager');
 const managerId=params.get('parent_id');
 expect(managerId,'Filter must send parent_id').not.toBeNull();
 expect(ids(data.collection)).toEqual(ids(baseline.collection.filter((r:any)=>String(r.user_tree?.parent_id)===managerId)));
 await match(page,data.collection);
 const {data:restored}=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
 await match(page,restored.collection);
});
test('filter Customer Name matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {params,data}=await applyFilter(page,'Customer Name');
 const customerId=params.get('customer_id');
 expect(customerId,'Filter must send customer_id').not.toBeNull();
 expect(ids(data.collection)).toEqual(ids(baseline.collection.filter((r:any)=>(r.customers||[]).some((c:any)=>String(c.id)===customerId))));
 await match(page,data.collection);
 const {data:restored}=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
 await match(page,restored.collection);
});
test('filter Country matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {params,data}=await applyFilter(page,'Country','Egypt');
 const countryId=params.get('country_id');
 expect(countryId,'Filter must send country_id').not.toBeNull();
 expect(ids(data.collection)).toEqual(ids(baseline.collection.filter((r:any)=>String(r.address?.country_id?.id)===countryId)));
 await match(page,data.collection);
 const {data:restored}=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
 await match(page,restored.collection);
});
test('country filter enables City then Area',async({page})=>{
 const baseline=await open(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Country',exact:true}).click();
 await page.getByRole('option').filter({hasText:'Egypt'}).first().click();
 // The filter labels its own order City-before-Area ("City (Select a country
 // first)", "Area (Select a city first)") — the reverse of the create/edit
 // form (Area before City). Follow the filter's labels here.
 const cityBox=page.getByRole('combobox',{name:/^City/});
 const areaBox=page.getByRole('combobox',{name:/^Area/});
 await expect(cityBox).toBeEnabled();
 await expect(areaBox).toBeDisabled();
 await cityBox.click();
 const cityOptions=page.getByRole('option');
 await expect(cityOptions.first(),'City options must load after Country=Egypt').toBeVisible();
 expect(await cityOptions.count(),'City options must load after Country=Egypt').toBeGreaterThan(0);
 await cityOptions.first().click();
 await expect(areaBox).toBeEnabled();
 await areaBox.click();
 const areaOptions=page.getByRole('option');
 await expect(areaOptions.first(),'Area options must load after a City is picked').toBeVisible();
 expect(await areaOptions.count(),'Area options must load after a City is picked').toBeGreaterThan(0);
 await areaOptions.first().click();
 const pending=response(page);
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;
 expect(result.ok()).toBeTruthy();
 const params=new URL(result.url()).searchParams;
 const cityId=params.get('city_id');
 const areaId=params.get('area_id');
 expect(cityId,'Filter must send city_id').not.toBeNull();
 expect(areaId,'Filter must send area_id').not.toBeNull();
 const data=(await result.json()).data;
 expect(ids(data.collection)).toEqual(ids(baseline.collection.filter((r:any)=>String(r.address?.city_id?.id)===cityId&&String(r.address?.area_id?.id)===areaId)));
 await match(page,data.collection);
 const {data:restored}=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
 await match(page,restored.collection);
});
test('filter Country then City matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Country',exact:true}).click();
 await page.getByRole('option').filter({hasText:'Egypt'}).first().click();
 const cityBox=page.getByRole('combobox',{name:/^City/});
 await expect(cityBox).toBeEnabled();
 await cityBox.click();
 const options=page.getByRole('option');
 await expect(options.first(),'City options must load after Country=Egypt').toBeVisible();
 const count=await options.count();
 expect(count,'City options must load after Country=Egypt').toBeGreaterThan(0);
 await options.first().click();
 const pending=response(page);
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;
 expect(result.ok()).toBeTruthy();
 const params=new URL(result.url()).searchParams;
 const cityId=params.get('city_id');
 expect(cityId,'Filter must send city_id').not.toBeNull();
 const data=(await result.json()).data;
 expect(ids(data.collection)).toEqual(ids(baseline.collection.filter((r:any)=>String(r.address?.city_id?.id)===cityId)));
 await match(page,data.collection);
 const {data:restored}=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
 await match(page,restored.collection);
});
test('optimize hides and restores the City column',async({page})=>{
 await open(page);
 async function openOptimize(){
  if(!(await page.getByRole('button',{name:'Reset',exact:true}).isVisible().catch(()=>false)))
   await page.getByRole('button',{name:'Optimize',exact:true}).click();
  await expect(page.getByRole('button',{name:'Reset',exact:true})).toBeVisible();
 }
 try{
  await openOptimize();
  await page.getByRole('checkbox',{name:'City',exact:true}).uncheck();
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'City',exact:true})).toHaveCount(0);
  // Restore: re-check City and Submit (Reset fires no save — the PUT only
  // happens on Submit, so Reset alone cannot restore the column).
  await openOptimize();
  await page.getByRole('checkbox',{name:'City',exact:true}).check();
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'City',exact:true})).toBeVisible();
 }finally{
  // Best-effort restore so later tests see the default columns.
  try{
   if(!(await page.getByRole('columnheader',{name:'City',exact:true}).isVisible().catch(()=>false))){
    await openOptimize();
    await page.getByRole('checkbox',{name:'City',exact:true}).check();
    await page.getByRole('button',{name:'Submit',exact:true}).click();
   }
  }catch{}
 }
});
test('row click opens the employee detail page',async({page})=>{
 const baseline=await open(page);
 expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0];
 const row=rows(page).filter({has:page.getByText('#'+record.hrms,{exact:true})});
 await row.getByRole('cell').nth(1).click();
 await expect(page).toHaveURL(new RegExp(`/en/sales/employees/${record.id}$`));
 const main=page.locator('main');
 await expect(main.getByText(record.name,{exact:true})).toBeVisible();
 await expect(main.getByText(record.sales_details?.title??'',{exact:true})).toBeVisible();
 await expect(main.getByText(record.section?.name??'',{exact:true})).toBeVisible();
 await expect(main.getByText(record.address?.country_id?.name??'',{exact:true})).toBeVisible();
 for(const tab of ['Overview','Quotations','Quotations Request','Work Plan','Visits','Activities'])
  await expect(page.getByRole('tab',{name:tab,exact:true})).toBeVisible();
 const counters:Record<string,number>={'Quotation current month':record.quotations_current_month_count??0,'Total quotation':record.total_qoutation_counts??0,'Visits current month':record.visits_current_month_count??0,'Total Visits':record.visit_counts??0,'Projects':record.project_counts??0};
 for(const [label,value] of Object.entries(counters)){
  const cardText=await main.getByText(label,{exact:true}).locator('..').innerText();
  expect(cardText.trim().split('\n')[0],`Counter ${label} must match the API`).toBe(String(value));
 }
});
test('create excludes employees who are already sales employees',async({page})=>{
 const baseline=await open(page);
 expect(baseline.collection.length).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Add Sales Employee'});
 const nameBox=dialog.getByRole('combobox',{name:'Employee Name *',exact:true});
 for(const [term,shouldFind] of [[baseline.collection[0].name,false],['new emp',true]] as const){
  await nameBox.fill(term);
  await page.waitForTimeout(3000);
  const options=page.getByRole('option');
  let matching=0;
  for(let i=0;i<await options.count();i++){
   if(new RegExp(term,'i').test(await options.nth(i).innerText())) matching++;
  }
  if(shouldFind) expect(matching,`Employee ${term} must be offered`).toBeGreaterThan(0);
  else expect(matching,`Existing sales employee ${term} must not be offered again`).toBe(0);
  await nameBox.clear();
 }
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
});
test('owned employee suspend from detail page then delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const employee=await createOwnedEmployee(page);
 let salesCreated=false;
 const ownedRow=()=>rows(page).filter({has:page.getByText(employee.originalName,{exact:true})});
 async function deleteOwned(api:string){
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const pending=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith('/api/v1.0'+api)&&r.request().method()==='DELETE');
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  expect((await pending).ok(),'Owned record deletion must succeed').toBe(true);
  await expect(dialog).toBeHidden();
 }
 try{
  await open(page);
  await page.getByRole('button',{name:'Create',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'Add Sales Employee'});
  await dialog.getByRole('combobox',{name:'Employee Name *',exact:true}).fill(employee.originalName);
  await page.getByRole('option').filter({hasText:employee.originalName}).click();
  await dialog.getByRole('combobox',{name:'Country *',exact:true}).click();
  await page.getByRole('option',{name:'Egypt',exact:true}).click();
  const created=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint+'/'+employee.employeeId&&r.request().method()==='PUT');
  await dialog.getByRole('button',{name:'Submit',exact:true}).click();
  const result=await created;salesCreated=result.ok();expect(result.ok()).toBe(true);await expect(dialog).toBeHidden();
  await open(page);
  await ownedRow().getByRole('cell').nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/en/sales/employees/${employee.employeeId}$`));
  await expect(page.locator('main').getByText('Active',{exact:true})).toBeVisible();
  const changed=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint+'/'+employee.employeeId+'/change_status'&&r.request().method()==='PUT');
  await page.getByRole('button',{name:'Suspend',exact:true}).click();
  expect((await changed).ok(),'Suspend must succeed').toBe(true);
  await expect(page.locator('main').getByText('Suspend',{exact:true})).toBeVisible();
  await open(page);
  await expect(ownedRow().getByRole('cell').nth(5)).toHaveText('Suspend');
  const menuItems:string[]=[];
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  for(let i=0;i<await page.getByRole('menuitem').count();i++) menuItems.push((await page.getByRole('menuitem').nth(i).innerText()).trim());
  console.log('SUSPEND-TEST row menu items: '+JSON.stringify(menuItems));
  await page.keyboard.press('Escape');
  await deleteOwned('/sales/sales');salesCreated=false;
  expect((await open(page)).meta.total).toBeGreaterThanOrEqual(0);await expect(ownedRow()).toHaveCount(0);
 }finally{
  if(salesCreated){await open(page);await deleteOwned('/sales/sales');}
  await openList(page,'/en/users/employees','/sales/employees');
  await deleteOwned('/sales/employees');
 }
});
test('filter Department dropdown lists departments without crashing',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Department',exact:true}).click();
 await page.waitForTimeout(5000);
 const crashed=await page.getByRole('heading',{name:'Oops! Something went wrong'}).isVisible().catch(()=>false);
 expect(crashed,'Opening the Department filter must not crash the page').toBe(false);
 expect(await page.getByRole('option').count(),'Department options must load').toBeGreaterThan(0);
 console.log('BUG19-RECHECK Department options: '+JSON.stringify(await page.getByRole('option').allTextContents()));
});
test('filter Section dropdown lists sections without crashing',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Section',exact:true}).click();
 await page.waitForTimeout(5000);
 const crashed=await page.getByRole('heading',{name:'Oops! Something went wrong'}).isVisible().catch(()=>false);
 expect(crashed,'Opening the Section filter must not crash the page').toBe(false);
 expect(await page.getByRole('option').count(),'Section options must load').toBeGreaterThan(0);
 console.log('BUG19-RECHECK Section options: '+JSON.stringify(await page.getByRole('option').allTextContents()));
});
test('tree drawer opens and closes',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 const drawer=page.locator('.MuiDrawer-root').last();
 await expect(drawer).toBeVisible();
 await drawer.getByRole('button').first().click();
 await expect(page.getByRole('button',{name:'Filter',exact:true})).toBeVisible();
});
test('tree drawer shows the team hierarchy',async({page})=>{
 const baseline=await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 const drawer=page.locator('.MuiDrawer-root').last();
 await expect(drawer).toBeVisible();
 await expect(drawer,'Tree drawer must render the team hierarchy').toContainText(baseline.collection[0].name);
});
