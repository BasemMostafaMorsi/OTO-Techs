import {test as base, expect, Page} from '../../helpers/test';
import {login} from '../../helpers/auth';
import {openList} from '../../helpers/open-list';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test=base.extend({storageState:async({},use)=>{await use(state);}});
const path='/en/sales/workplans';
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
  if(record.started_at)await expect(cells.nth(1)).toContainText(record.started_at);
  await expect(cells.nth(2)).toContainText(record.customer_user?.[0]?.name??'');
  if(record.workplan_type)await expect(cells.nth(5)).toHaveText(record.workplan_type.name);
  if(record.workplan_goal)await expect(cells.nth(6)).toHaveText(record.workplan_goal.name);
  if(record.customer_user?.[0]?.last_visit_date)await expect(cells.nth(7)).toContainText(record.customer_user[0].last_visit_date);
  if(record.sales_rep?.length)await expect(cells.nth(8)).toContainText(record.sales_rep[0].name);
 }
}
async function apiDeleteWorkplan(page:Page, id:number){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 const res=await page.request.delete(`https://apitenant.ototechs.com/api/v1.0/sales/visits/${id}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
 expect(res.ok(),`API delete of workplan ${id} must succeed`).toBe(true);
}
async function apiHeaders(page:Page){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 return {'X-Tenant':'kkk','Authorization':`Bearer ${token}`};
}
async function apiCreateWorkplan(page:Page, customerId:number, date:string, note:string){
 const res=await page.request.post('https://apitenant.ototechs.com/api/v1.0/sales/visits',{headers:await apiHeaders(page),data:{visit_type_id:null,customer_user_id:customerId,project_name:null,category_id:null,class_id:null,started_at:date,ended_at:null,date:null,notes:note,visit_goal_id:null,workplan_goal_id:4,workplan_type_id:1,status:-1,is_planned:0,quotation_items:null}});
 const body=await res.json().catch(()=>null);
 expect(res.ok(),`API create workplan ${customerId} ${date} must succeed: ${JSON.stringify(body).slice(0,200)}`).toBe(true);
 return body?.data?.id as number;
}
async function apiListTotals(page:Page){
 const headers=await apiHeaders(page);
 const wp=await page.request.get('https://apitenant.ototechs.com/api/v1.0/sales/visits?limit=10&is_visit=0&page=1',{headers});
 const vs=await page.request.get('https://apitenant.ototechs.com/api/v1.0/sales/visits?limit=10&is_visit=1&page=1',{headers});
 return {wp:(await wp.json())?.data?.meta?.total as number, visits:(await vs.json())?.data?.meta?.total as number};
}
// Two .MuiDrawer-modal drawers exist (an aria-hidden onboarding drawer + the
// filter drawer); scope every drawer locator to the filter drawer text.
const filterDrawer=(page:Page)=>page.locator('.MuiDrawer-modal').filter({hasText:'FilterSectionDate'});
async function openFilter(page:Page){
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await expect(filterDrawer(page).getByRole('button',{name:'Submit',exact:true})).toBeVisible();
}
async function applyDrawerFilter(page:Page, comboIndex:number, pickText?:string){
 await openFilter(page);
 const combo=filterDrawer(page).getByRole('combobox').nth(comboIndex);
 await combo.click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 let picked:string;
 if(pickText){await options.filter({hasText:pickText}).first().click();picked=pickText;}
 else{picked=(await options.first().textContent())??'';await options.first().click();}
 const pending=response(page);
 await filterDrawer(page).getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 return {result, picked, params:new URL(result.url()).searchParams, data:(await result.json()).data};
}
async function resetFilter(page:Page){
 await openFilter(page);
 const pending=response(page);
 await filterDrawer(page).getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await pending;expect(restored.ok()).toBeTruthy();
 return (await restored.json()).data;
}
function stripId(label:string){return label.replace(/^#\d+\s*-\s*/,'').replace(/\s*#\d+$/,'').trim();}
// UI create flow shared by the lifecycle and Make Visit tests. Returns the
// created workplan id and note; the caller owns cleanup (UI delete or API).
async function createTestWorkplan(page:Page, note:string){
 const baseline=await open(page);
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Add a Workplan'});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('combobox').nth(0).click();
 // rotate customer+day per run: one workplan per customer per day, and a
 // soft-deleted workplan still blocks re-creation (400 "already assigned")
 const customerOptions=page.getByRole('option').filter({hasText:'TEST SI Customer'});
 await expect(customerOptions.first()).toBeVisible();
 const customerCount=await customerOptions.count();
 await customerOptions.nth(Date.now()%customerCount).click();
 await page.waitForTimeout(800);
 const fmt=(d:Date)=>`${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}/${d.getFullYear()}`;
 const future=new Date(Date.now()+(1+(Date.now()%20))*86400000);
 await dialog.getByPlaceholder('MM/DD/YYYY').first().fill(fmt(future));
 await page.keyboard.press('Tab');
 await page.waitForTimeout(800);
 await dialog.getByRole('combobox').nth(1).click();
 await page.getByRole('option',{name:'Client Location'}).click();
 await dialog.getByRole('combobox').nth(2).click();
 await page.getByRole('option',{name:'Collection'}).click();
 await dialog.getByRole('textbox',{name:/Note/i}).fill(note);
 const created=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');
 await dialog.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await created;expect(result.ok()).toBe(true);
 const body=await result.json();const planId=body?.data?.id??null;
 expect(planId,'created workplan id must exist').not.toBeNull();
 await expect(dialog).toBeHidden();
 const saved=await open(page);expect(saved.meta.total).toBe(baseline.meta.total+1);
 await expect(rows(page).filter({has:page.getByText('#'+planId)})).toHaveCount(1);
 return {planId:planId as number, baseline};
}

test.beforeAll(async({browser})=>{
 const page=await browser.newPage({baseURL:process.env.BASE_URL});
 try{await login(page);state=await page.context().storageState();}finally{await page.close();}
});
test('list headers and record data match the API',async({page})=>{
 const data=await open(page);
 for(const header of ['Date','Customer name','Category','Classification','Visit Type','Visit Goal','Last visit date','Rep','Department','Section'])
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 await match(page,data.collection);
});
test('refresh retains persisted workplan IDs and displayed values',async({page})=>{
 const first=await open(page),second=await open(page);
 expect(second.collection.map((r:any)=>r.id)).toEqual(first.collection.map((r:any)=>r.id));
 await match(page,second.collection);
});
test('dashboard displays API widget values',async({page})=>{
 const data=await open(page);
 const labels:Record<string,string>={'Workplan':'count','Workplan last month':'last_month_count','Customers':'customers_count','Representative':'sales_rep_count'};
 for(const [label,key] of Object.entries(labels)){
  const card=page.locator('main').getByText(label,{exact:true}).locator('..');
  await expect(card.getByRole('heading',{level:5})).toHaveText(String(data.additional.widgets[key]));
 }
});
for(const prefix of ['NO-WORKPLAN','خطة-غير-موجودة'])test('nonexistent search returns empty results: '+prefix,async({page})=>{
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
test('filter panel exposes criteria and Submit/Reset',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 const drawer=page.locator('.MuiDrawer-modal');
 await expect(drawer.getByRole('button',{name:'Submit',exact:true})).toBeVisible();
 await expect(drawer.getByRole('button',{name:'Reset',exact:true})).toBeVisible();
 await expect(drawer.getByRole('combobox').first()).toBeVisible();
});
test('filter Section matches baseline and Reset',async({page})=>{
 // BUG 19 (4th test): clicking the Section combobox immediately after the
 // Filter opens crashes the page — the component renders options from a
 // store that is still undefined until departments_sections returns.
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,0);
 const name=stripId(picked);
 for(const record of data.collection){
  const row=rows(page).filter({has:page.getByText('#'+record.id)});
  await expect(row.getByRole('cell').nth(9)).toHaveText(name);
 }
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Section renders options after the fetch settles',async({page})=>{
 const baseline=await open(page);
 await openFilter(page);
 await page.waitForTimeout(3000);
 const combo=filterDrawer(page).getByRole('combobox').nth(0);
 await combo.click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 expect(await options.allTextContents()).toContain('user');
 await options.filter({hasText:'user'}).first().click();
 const pending=response(page);
 await filterDrawer(page).getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 const data=(await result.json()).data;
 expect(data.meta.total).toBe(baseline.meta.total);
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Visit Type matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,5,'Client Location');
 const expected=baseline.collection.filter((r:any)=>r.workplan_type?.name===picked);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Date range covers all workplans then none',async({page})=>{
 const baseline=await open(page);
 async function applyPreset(preset:string){
  await openFilter(page);
  const dateControl=filterDrawer(page).getByPlaceholder(/MM\/DD\/YYYY/i).first();
  await dateControl.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button',{name:preset,exact:true}).click();
  await page.waitForTimeout(1000);
  const popupSubmit=page.locator('.rs-picker-popup').getByRole('button',{name:'Submit',exact:true});
  if(await popupSubmit.count())await popupSubmit.click().catch(()=>{});
  const pending=response(page);
  await filterDrawer(page).getByRole('button',{name:'Submit',exact:true}).click();
  const result=await pending;expect(result.ok()).toBeTruthy();
  return (await result.json()).data;
 }
 let data=await applyPreset('Last Month');
 const inRange=baseline.collection.filter((r:any)=>r.started_at&&r.started_at>='2026-11-01'&&r.started_at<='2026-11-30');
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(inRange.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 data=await applyPreset('Last Year');
 expect(data.meta.total).toBe(0);await match(page,[]);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('blank creation requires fields without submitting',async({page})=>{
 await open(page);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Add a Workplan'});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Submit',exact:true}).click();
 for(const msg of ['Client Name is required','Date is required','Visit Type is required','Visit Goal is required'])
  await expect(dialog.getByText(msg,{exact:true})).toBeVisible();
 expect(posts).toEqual([]);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
});
test('cancel creation submits nothing',async({page})=>{
 const baseline=await open(page);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Add a Workplan'});
 await expect(dialog).toBeVisible();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
 expect(posts).toEqual([]);
 expect((await open(page)).meta.total).toBe(baseline.meta.total);
});
test('preview opens the workplan details',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0];
 const row=rows(page).filter({has:page.getByText('#'+record.id)});
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Preview',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 await expect(dialog).toContainText('Update a Workplan');
 await expect(dialog).toContainText(record.notes);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
});
test('row eye button opens the workplan preview',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection[0];
 const row=rows(page).filter({has:page.getByText('#'+record.id)});
 await row.locator('button:has(i.tabler-eye)').first().click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 await expect(dialog).toContainText('Update a Workplan');
 await expect(dialog).toContainText(record.notes);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
});
test('locked workplan shows the lock and no Submit or Make Visit',async({page})=>{
 // Workplan #1 (started_at 2026-11-26) is 3+ days old, so it is locked.
 const baseline=await open(page);
 const record=baseline.collection.find((r:any)=>r.id===1);
 expect(record,'live workplan #1 must exist').toBeTruthy();
 const row=rows(page).filter({has:page.getByText('#1')});
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Preview',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 await expect(dialog.getByText('Work plans dated three or more days before today are locked.')).toBeVisible({timeout:20000});
 await expect(dialog.getByRole('button',{name:'Submit',exact:true})).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:'Make Visit',exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
});
test('make visit navigates to the visit edit page without creating anything',async({page})=>{
 test.setTimeout(240000);
 const note='TEST-WP-MV-'+Date.now();
 let planId:number|null=null;
 try{
  const beforeTotals=await apiListTotals(page);
  const {planId:created}=await createTestWorkplan(page,note);
  planId=created;
  await open(page);
  const row=rows(page).filter({has:page.getByText('#'+planId)});
  await row.getByRole('button',{name:'more',exact:true}).click();
  await page.getByRole('menuitem',{name:'Preview',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(note)).toBeVisible({timeout:20000});
  const posts:string[]=[];
  page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
  await dialog.getByRole('button',{name:'Make Visit',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/en/sales/visits/edit/'+planId));
  await page.waitForTimeout(2000);
  expect(posts).toEqual([]);
  const afterTotals=await apiListTotals(page);
  expect(afterTotals.wp).toBe(beforeTotals.wp+1);
  expect(afterTotals.visits).toBe(beforeTotals.visits);
  // Leave without saving: navigate back; the workplan must stay a workplan.
  await page.goto('/en/sales/workplans',{waitUntil:'domcontentloaded'});
  expect(posts).toEqual([]);
 }finally{
  if(planId){await apiDeleteWorkplan(page,planId).catch(()=>{});}
 }
});
test('owned workplan create and UI-delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const note='TEST-WP-'+Date.now();
 let planId:number|null=null;
 try{
  const {planId:created, baseline}=await createTestWorkplan(page,note);
  planId=created;
  // UI delete: per-row trash icon opens the "Delete Work Plan" dialog.
  const dels:string[]=[];
  page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&r.method()==='DELETE')dels.push(r.method());});
  const row=rows(page).filter({has:page.getByText('#'+planId)});
  await row.locator('button:has(i.tabler-trash)').first().click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Delete Work Plan')).toBeVisible();
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog).toBeHidden();
  expect(dels).toEqual(['DELETE']);
  planId=null;
  expect((await open(page)).meta.total).toBe(baseline.meta.total);
  await expect(rows(page).filter({has:page.getByText('#'+created)})).toHaveCount(0);
 }finally{
  if(planId){await apiDeleteWorkplan(page,planId).catch(()=>{});}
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
 // BUG 27: same empty-drawer component/symptom as BUG 21 (sales-team) and
 // BUG 23 (visits) — the drawer opens with Submit/Reset but 0 treeitems.
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 await page.waitForTimeout(15000);
 await expect(page.getByRole('treeitem').first()).toBeVisible({timeout:10000});
});
test('calendar opens the month view',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Calendar',exact:true}).click();
 await expect(page).toHaveURL(/\/en\/sales\/workplans\/calendar/);
 for(const view of ['Month','Week','Day','List'])
  await expect(page.getByRole('button',{name:view,exact:true})).toBeVisible();
 await expect(page.getByText('Visit Type',{exact:true})).toBeVisible();
});
test('pagination reaches the second page',async({page})=>{
 // BUG 26: with 11 workplans the list shows 10 rows and the label "10/11",
 // but there is no next/previous page control anywhere (no chevron buttons,
 // the label button does nothing, scrolling loads nothing) — page 2 is
 // unreachable through the UI.
 test.setTimeout(300000);
 const ts=Date.now();
 const ids:number[]=[];
 try{
  const baseline=await open(page);
  const pairs:[number,string][]=[[160,'2027-06-05'],[161,'2027-06-06'],[162,'2027-06-07'],[163,'2027-06-08'],[164,'2027-06-09'],[165,'2027-06-10'],[166,'2027-06-11'],[167,'2027-06-12'],[160,'2027-06-13'],[161,'2027-06-14']];
  for(let i=0;i<pairs.length;i++)ids.push(await apiCreateWorkplan(page,pairs[i][0],pairs[i][1],`TEST-WP-PG6-${i}-${ts}`));
  const afterCreate=await open(page);
  expect(afterCreate.meta.total).toBe(baseline.meta.total+10);
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByText('10/11',{exact:true})).toBeVisible();
  await expect(page.locator('main button:has(i.tabler-chevron-right)')).toHaveCount(1);
  await page.locator('main button:has(i.tabler-chevron-right)').first().click();
  await page.waitForTimeout(2500);
  await expect(rows(page)).toHaveCount(1);
  await page.locator('main button:has(i.tabler-chevron-left)').first().click();
  await page.waitForTimeout(2500);
  await expect(rows(page)).toHaveCount(10);
 }finally{
  for(const id of ids){await apiDeleteWorkplan(page,id).catch(()=>{});}
  expect((await open(page)).meta.total).toBe(1);
 }
});
