import {test as base, expect, Page} from '../../helpers/test';
import {login} from '../../helpers/auth';
import {openList} from '../../helpers/open-list';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test=base.extend({storageState:async({},use)=>{await use(state);}});
const path='/en/sales/visits';
const endpoint='/api/v1.0/sales/visits';
const response=(page:Page)=>page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='GET');
const rows=(page:Page)=>page.getByRole('row').filter({has:page.getByRole('button',{name:'more',exact:true})});
async function open(page:Page){return openList(page,path,'/sales/visits');}
async function match(page:Page, records:any[]){
 await expect(rows(page)).toHaveCount(records.length);
 for(const record of records){
  const row=rows(page).filter({has:page.getByText('#'+record.id)});
  await expect(row).toHaveCount(1);
  const cells=row.getByRole('cell');
  await expect(cells.nth(1)).toContainText('#'+record.id);
  if(record.date)await expect(cells.nth(1)).toContainText(record.date);
  await expect(cells.nth(2)).toHaveText(record.is_planned?'Plan':'No Plan');
  await expect(cells.nth(3)).toContainText(record.customer_user?.[0]?.name??'');
  if(record.visit_type)await expect(cells.nth(6)).toHaveText(record.visit_type.name);
  else await expect(cells.nth(6)).toHaveText('');
  if(record.visit_goal)await expect(cells.nth(7)).toHaveText(record.visit_goal.name);
  else await expect(cells.nth(7)).toHaveText('');
  if(record.sales_rep?.length)await expect(cells.nth(8)).toContainText(record.sales_rep[0].name);
 }
}
function trackRecordLoad(page:Page, id:number){
 let lastSeen=0;
 const onResponse=(response:any)=>{
  try{
   if(new URL(response.url()).pathname===`/api/v1.0/sales/visits/${id}`&&response.request().method()==='GET')lastSeen=Date.now();
  }catch{}
 };
 page.on('response',onResponse);
 return {async wait(timeoutMs=20000,quietMs=2000){
  const start=Date.now();
  try{
   for(;;){
    await page.waitForTimeout(500);
    if(Date.now()-start>timeoutMs)break;
    if(lastSeen&&Date.now()-lastSeen>quietMs)break;
    if(!lastSeen&&Date.now()-start>5000)break;
   }
  }finally{page.off('response',onResponse);}
 }};
}
function stripId(label:string){return label.replace(/^#\d+\s*-\s*/,'').replace(/\s*#\d+$/,'').trim();}
async function apiDeleteVisit(page:Page, id:number){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 const res=await page.request.delete(`https://apitenant.ototechs.com/api/v1.0/sales/visits/${id}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
 expect(res.ok(),`API delete of visit ${id} must succeed`).toBe(true);
}
// Creating a visit auto-creates a workplan (is_visit=0) for the same customer
// with started_at = the Next Work Plan Date (proven by probe 14/17: leftover
// visits #9/#12 each had a matching workplan #10/#13). The visit itself
// cannot be deleted (BUG 25: DELETE → 400 "You can't delete this visit"),
// but the auto-workplan CAN be API-deleted, so the lifecycle cleans that up.
async function deleteAutoWorkplan(page:Page, customerName:string, startedAt:string){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 const res=await page.request.get(`https://apitenant.ototechs.com/api/v1.0/sales/visits?limit=50&is_visit=0&page=1`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
 if(!res.ok()){console.log(`[cleanup] workplan list GET failed status=${res.status()}`);return;}
 const data=await res.json();
 const wp=data?.data?.collection?.find((r:any)=>r.started_at===startedAt&&(r.customer_user?.[0]?.name??'')===customerName);
 if(!wp){console.log(`[cleanup] no auto-workplan found for ${customerName} ${startedAt}`);return;}
 const del=await page.request.delete(`https://apitenant.ototechs.com/api/v1.0/sales/visits/${wp.id}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
 console.log(`[cleanup] auto-workplan id=${wp.id} delete status=${del.status()}`);
}

test.beforeAll(async({browser})=>{
 const page=await browser.newPage({baseURL:process.env.BASE_URL});
 try{await login(page);state=await page.context().storageState();}finally{await page.close();}
});
test('list headers and record data match the API',async({page})=>{
 const data=await open(page);
 for(const header of ['Date','Plan','Customer name','Category','Classification','Visit type','Visit goal','Rep','Department','Section'])
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 await match(page,data.collection);
});
test('refresh retains persisted visit IDs and displayed values',async({page})=>{
 const first=await open(page),second=await open(page);
 expect(second.collection.map((r:any)=>r.id)).toEqual(first.collection.map((r:any)=>r.id));
 await match(page,second.collection);
});
test('dashboard displays API widget values',async({page})=>{
 const data=await open(page);
 const labels:Record<string,string>={'Visits':'count','Visits last month':'last_month_count','Customers':'customers_count','Representative':'sales_rep_count'};
 for(const [label,key] of Object.entries(labels)){
  const card=page.locator('main').getByText(label,{exact:true}).locator('..');
  await expect(card.getByRole('heading',{level:5})).toHaveText(String(data.additional.widgets[key]));
 }
});
for(const prefix of ['NO-VISIT','زيارة-غير-موجودة'])test('nonexistent search returns empty results: '+prefix,async({page})=>{
 const text=prefix+'-'+Date.now();
 const baseline=await open(page);
 const pending=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill(text);
 const result=await pending;expect(result.ok()).toBeTruthy();
 const data=(await result.json()).data;expect(data.meta.total).toBe(0);await match(page,[]);
 const reset=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).clear();
 expect((await (await reset).json()).data.meta.total).toBe(baseline.meta.total);
});
test('existing customer search matches API records',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const term=baseline.collection[0].customer_user[0].name;
 const pending=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill(term);
 const result=await pending;const data=(await result.json()).data;
 expect(data.collection.some((r:any)=>r.id===baseline.collection[0].id)).toBe(true);
 for(const record of data.collection)expect(record.customer_user[0].name.toLowerCase()).toContain(term.toLowerCase());
 await match(page,data.collection);
 const reset=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).clear();
 expect((await (await reset).json()).data.meta.total).toBe(baseline.meta.total);
});
async function openFilter(page:Page){
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await expect(page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true})).toBeVisible();
}
async function applyDrawerFilter(page:Page, comboIndex:number, pickText?:string){
 await openFilter(page);
 const combo=page.locator('.MuiDrawer-modal').getByRole('combobox').nth(comboIndex);
 await combo.click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 let picked:string;
 if(pickText){await options.filter({hasText:pickText}).first().click();picked=pickText;}
 else{picked=(await options.first().textContent())??'';await options.first().click();}
 const pending=response(page);
 await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 return {result, picked, params:new URL(result.url()).searchParams, data:(await result.json()).data};
}
async function resetFilter(page:Page){
 await openFilter(page);
 const pending=response(page);
 await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await pending;expect(restored.ok()).toBeTruthy();
 return (await restored.json()).data;
}
test('filter Section matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,0);
 const name=stripId(picked);
 for(const record of data.collection){
  const row=rows(page).filter({has:page.getByText('#'+record.id)});
  await expect(row.getByRole('cell').nth(10)).toHaveText(name);
 }
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Rep matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,1);
 const name=stripId(picked);
 const expected=baseline.collection.filter((r:any)=>(r.sales_rep??[]).some((s:any)=>s.name===name));
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Customer Name matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,2);
 const name=stripId(picked);
 const expected=baseline.collection.filter((r:any)=>(r.customer_user??[]).some((c:any)=>c.name===name));
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Visit Type matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,3,'Client Location');
 const expected=baseline.collection.filter((r:any)=>r.visit_type?.name===picked);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Date range covers all visits then none',async({page})=>{
 const baseline=await open(page);
 async function applyPreset(preset:string){
  await openFilter(page);
  const dateControl=page.locator('.MuiDrawer-modal').getByPlaceholder(/MM\/DD\/YYYY/i).first();
  await dateControl.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button',{name:preset,exact:true}).click();
  await page.waitForTimeout(1000);
  const popupSubmit=page.locator('.rs-picker-popup').getByRole('button',{name:'Submit',exact:true});
  if(await popupSubmit.count())await popupSubmit.click().catch(()=>{});
  const pending=response(page);
  await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true}).click();
  const result=await pending;expect(result.ok()).toBeTruthy();
  return (await result.json()).data;
 }
 let data=await applyPreset('Last Month');
 const inRange=baseline.collection.filter((r:any)=>r.date&&r.date>='2026-11-01'&&r.date<='2026-11-30');
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(inRange.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 data=await applyPreset('Last Year');
 expect(data.meta.total).toBe(0);await match(page,[]);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('blank creation requires fields without submitting',async({page})=>{
 await page.goto('/en/sales/visits/create',{waitUntil:'domcontentloaded'});
 await page.waitForTimeout(5000);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.getByRole('button',{name:'Save',exact:true}).click();
 for(const msg of ['Work Plan Date field is required','Date field is required','Customer is required','Visit type is required','Visit goal is required','Summary is required','Next Work Plan Date field is required'])
  await expect(page.getByText(msg,{exact:true})).toBeVisible();
 expect(posts).toEqual([]);
});
test('leaving the create page without saving submits nothing',async({page})=>{
 const baseline=await open(page);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.goto('/en/sales/visits/create',{waitUntil:'domcontentloaded'});
 await page.waitForTimeout(5000);
 await page.getByPlaceholder('Write your note..').fill('TEST-VISIT-UNSAVED-'+Date.now());
 await page.goto('/en/sales/visits',{waitUntil:'domcontentloaded'});
 expect(posts).toEqual([]);
 expect((await open(page)).meta.total).toBe(baseline.meta.total);
});
test('preview opens the editable form with record data',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0];
 const row=rows(page).filter({has:page.getByText('#'+record.id)});
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Preview',exact:true}).click();
 await expect(page).toHaveURL(new RegExp(`/en/sales/visits/edit/${record.id}$`));
 await expect(page.getByPlaceholder('Write your note..')).toHaveValue(record.notes??'');
 await expect(page.getByPlaceholder('000000..')).toHaveValue(String(record.customer_user[0].id));
});
test('edit identity is protected and leaving sends no update',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0],mutations:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.method()))mutations.push(r.method());});
 const tracker=trackRecordLoad(page,record.id);
 await page.goto(`/en/sales/visits/edit/${record.id}`,{waitUntil:'domcontentloaded'});
 await tracker.wait();
 await expect(page.getByPlaceholder('MM/DD/YYYY').nth(0)).toBeDisabled();
 await expect(page.getByPlaceholder('MM/DD/YYYY').nth(1)).toBeDisabled();
 await expect(page.getByPlaceholder('000000..')).toBeDisabled();
 await expect(page.getByRole('combobox').nth(0)).toBeDisabled();
 await page.getByPlaceholder('Write your note..').fill('TEST-VISIT-EDIT-UNSUAVED-'+Date.now());
 await page.goto('/en/sales/visits',{waitUntil:'domcontentloaded'});
 expect(mutations).toEqual([]);
});
test('cancel deletion retains the visit without a DELETE request',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0],deletions:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&r.method()==='DELETE')deletions.push(r.url());});
 const row=rows(page).filter({has:page.getByText('#'+record.id)});
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
 expect(deletions).toEqual([]);
 expect((await open(page)).collection.some((r:any)=>r.id===record.id)).toBe(true);
});
test('owned visit create edit delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const note='TEST-VISIT-'+Date.now();
 let visitId:number|null=null,visitCreated=false,pickedCustomer='',nextWeekStr='';
 const ownedRow=()=>rows(page).filter({has:page.getByText('#'+visitId)});
 async function deleteOwned(){
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const pending=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(endpoint)&&r.request().method()==='DELETE');
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  expect((await pending).ok(),'Owned visit deletion must succeed').toBe(true);
  await expect(dialog).toBeHidden();
 }
 try{
  const baseline=await open(page);
  await page.goto('/en/sales/visits/create',{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(5000);
  const fmt=(d:Date)=>`${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}/${d.getFullYear()}`;
  const today=new Date();
  const nextWeek=new Date(Date.now()+7*86400000);
  nextWeekStr=`${nextWeek.getFullYear()}-${String(nextWeek.getMonth()+1).padStart(2,'0')}-${String(nextWeek.getDate()).padStart(2,'0')}`;
  const dates=page.getByPlaceholder('MM/DD/YYYY');
  // Visit Date must be <= today ("Visit date must be before or equal today")
  await dates.nth(0).fill(fmt(today));
  await dates.nth(1).fill(fmt(today));
  await dates.nth(2).fill(fmt(nextWeek));
  // clicking the Note field closes the datepicker popup (its month <select> is
  // also role=combobox and would otherwise shadow the Customer combobox)
  await page.getByPlaceholder('Write your note..').click();
  const combos=page.getByRole('combobox');
  await combos.nth(0).click();
  // rotate the TEST customer per run among the loaded options: a
  // created-then-deleted record may still block re-creation for the same
  // customer+day (soft-delete uniqueness, seen on workplans)
  const customerOptions=page.getByRole('option').filter({hasText:'TEST SI Customer'});
  await expect(customerOptions.first()).toBeVisible();
  const customerCount=await customerOptions.count();
  const pickIdx=Date.now()%customerCount;
  pickedCustomer=stripId(await customerOptions.nth(pickIdx).textContent()??'');
  await customerOptions.nth(pickIdx).click();
  await combos.nth(1).click();
  await page.getByRole('option',{name:'Client Location'}).click();
  await combos.nth(2).click();
  await page.getByRole('option',{name:'Collection'}).click();
  await page.getByPlaceholder('Write your note..').fill(note);
  const created=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  const result=await created;expect(result.ok()).toBe(true);
  const body=await result.json();visitId=body?.data?.id??null;visitCreated=true;
  expect(visitId,'created visit id must exist').not.toBeNull();
  const saved=await open(page);expect(saved.meta.total).toBe(baseline.meta.total+1);
  await expect(ownedRow()).toHaveCount(1);
  // edit: change the note, save, verify persisted
  const tracker=trackRecordLoad(page,visitId!);
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(`/en/sales/visits/edit/${visitId}$`));
  await tracker.wait();
  const newNote=note+'-EDITED';
  await page.getByPlaceholder('Write your note..').fill(newNote);
  const updated=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.request().method()));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  expect((await updated).ok()).toBe(true);
  await page.goto(`/en/sales/visits/edit/${visitId}`,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(5000);
  await expect(page.getByPlaceholder('Write your note..')).toHaveValue(newNote);
  // delete via row menu, cancel first, then confirm
  await open(page);
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(ownedRow()).toHaveCount(1);
  await deleteOwned();visitCreated=false;
  expect((await open(page)).meta.total).toBe(baseline.meta.total);
  await expect(ownedRow()).toHaveCount(0);
 }finally{
  // BUG 25: the visit itself cannot be deleted (UI + API both 400
  // "You can't delete this visit"), so a leftover TEST visit stays behind
  // on every lifecycle run — log its id loudly instead of failing silently.
  if(visitCreated&&visitId){
   await open(page).catch(()=>{});
   try{await deleteOwned();}catch(e){console.log(`[cleanup] UI delete of visit ${visitId} failed: ${(e as Error).message?.slice(0,200)}`);}
   try{await apiDeleteVisit(page,visitId);}catch{console.log(`[cleanup] LEFTOVER visit id=${visitId} note=${note} — undeletable (BUG 25)`);}
  }
  if(pickedCustomer&&nextWeekStr){
   try{await deleteAutoWorkplan(page,pickedCustomer,nextWeekStr);}catch(e){console.log(`[cleanup] auto-workplan delete failed: ${(e as Error).message?.slice(0,200)}`);}
  }
 }
});
test('tree drawer opens and closes',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 const drawer=page.locator('.MuiDrawer-modal').filter({has:page.getByText('Tree',{exact:true})});
 await expect(drawer.getByText('Tree',{exact:true})).toBeVisible();
 await drawer.getByRole('button').first().click();
 await expect(drawer).toBeHidden();
});
test('tree drawer shows content',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 await page.waitForTimeout(15000);
 await expect(page.getByRole('treeitem').first()).toBeVisible({timeout:10000});
});
test('optimize hides and restores the Section column',async({page})=>{
 await open(page);
 async function openOptimize(){
  if(!(await page.getByRole('button',{name:'Reset',exact:true}).isVisible().catch(()=>false)))
   await page.getByRole('button',{name:'Optimize',exact:true}).click();
  await expect(page.getByRole('button',{name:'Reset',exact:true})).toBeVisible();
 }
 async function setColumn(name:string,checked:boolean){
  const box=page.getByRole('checkbox',{name:name,exact:true});
  if(await box.isChecked()!==checked)await box.click();
 }
 try{
  await openOptimize();
  await setColumn('Section',false);
  await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'Section',exact:true})).toHaveCount(0);
  await openOptimize();
  await setColumn('Section',true);
  await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'Section',exact:true})).toBeVisible();
 }finally{
  await openOptimize().catch(()=>{});
  await setColumn('Section',true).catch(()=>{});
  await page.locator('.MuiDrawer-modal').getByRole('button',{name:'Submit',exact:true}).click().catch(()=>{});
 }
});
