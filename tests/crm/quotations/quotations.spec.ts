import {test as base, expect, Page} from '../../helpers/test';
import {login} from '../../helpers/auth';
import {openList} from '../../helpers/open-list';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test=base.extend({storageState:async({},use)=>{await use(state);}});
const path='/en/sales/quotations';
const endpoint='/api/v1.0/sales/quotations';
const response=(page:Page)=>page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===endpoint&&r.request().method()==='GET'&&u.searchParams.get('is_quotation')==='1';});
const rows=(page:Page)=>page.getByRole('row').filter({has:page.getByRole('button',{name:'more',exact:true})});
// '#3' as a substring also matches customer ids '#160'-'#167', so anchor the id
// to the end of the date cell text (e.g. "2026-11-29#3")
const rowFor=(page:Page,id:number)=>rows(page).filter({has:page.getByText(new RegExp('#'+id+'$'))});
async function open(page:Page){return openList(page,path,'/sales/quotations');}
const drawer=(page:Page)=>page.locator('div.MuiDrawer-modal:not(.MuiModal-hidden)');
function stripId(label:string){return label.replace(/^#\d+\s*-\s*/,'').replace(/\s*#\d+$/,'').trim();}
async function apiGet(page:Page,url:string){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 const res=await page.request.get(`https://apitenant.ototechs.com${url}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
 return res.json();
}
async function apiDelete(page:Page,id:number){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 return page.request.delete(`https://apitenant.ototechs.com/api/v1.0/sales/quotations/${id}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`}});
}
function trackRecordLoad(page:Page, id:number){
 let lastSeen=0;
 const onResponse=(response:any)=>{
  try{
   if(new URL(response.url()).pathname===`/api/v1.0/sales/quotations/${id}`&&response.request().method()==='GET')lastSeen=Date.now();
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
async function columnIndex(page:Page, name:string){
 const headers=await page.getByRole('columnheader').allTextContents();
 const idx=headers.findIndex(h=>h.trim()===name);
 expect(idx,'column '+name+' must exist').toBeGreaterThan(0);
 return idx;
}
const statusText:Record<string,string>={'0':'Pending','1':'Hot','2':'Confirmed','3':'Cancelled'};
async function match(page:Page, records:any[]){
 await expect(rows(page)).toHaveCount(records.length);
 const col:Record<string,number>={};
 for(const name of ['Date','Customer','Quotation date','Status','Approval','Value','Rep','Section','Department'])col[name]=await columnIndex(page,name);
 for(const record of records){
  const row=rowFor(page,record.id);
  await expect(row).toHaveCount(1);
  const cells=row.getByRole('cell');
  if(record.date)await expect(cells.nth(col['Date'])).toContainText(record.date);
  await expect(cells.nth(col['Date'])).toContainText('#'+record.id);
  await expect(cells.nth(col['Customer'])).toContainText(record.customer_user?.name??'');
  if(record.due_date)await expect(cells.nth(col['Quotation date'])).toHaveText(record.due_date);
  await expect(cells.nth(col['Status'])).toHaveText(statusText[record.status]??record.status);
  await expect(cells.nth(col['Approval'])).not.toBeEmpty();
  await expect(cells.nth(col['Value'])).toHaveText(Number(record.total_cost).toFixed(2));
  if(record.sales_rep)await expect(cells.nth(col['Rep'])).toContainText(record.sales_rep.name);
  if(record.sales_rep?.section)await expect(cells.nth(col['Section'])).toHaveText(record.sales_rep.section.name);
  if(record.sales_rep?.section?.department)await expect(cells.nth(col['Department'])).toHaveText(record.sales_rep.section.department.name);
 }
}

test.beforeAll(async({browser})=>{
 const page=await browser.newPage({baseURL:process.env.BASE_URL});
 try{await login(page);state=await page.context().storageState();}finally{await page.close();}
});
test('list headers and record data match the API',async({page})=>{
 const data=await open(page);
 for(const header of ['Date','Customer','Quotation date','Status','Approval','Value','Rep','Section','Department','Follow-up','Country','City','Area','Profitability ratio'])
  await expect(page.getByRole('columnheader',{name:header,exact:true})).toBeVisible();
 await match(page,data.collection);
});
test('refresh retains persisted quotation IDs and displayed values',async({page})=>{
 const first=await open(page),second=await open(page);
 expect(second.collection.map((r:any)=>r.id)).toEqual(first.collection.map((r:any)=>r.id));
 await match(page,second.collection);
});
test('dashboard displays API widget values',async({page})=>{
 const data=await open(page);
 const labels:Record<string,string>={'Orders':'count','Orders last month':'last_month','Customers':'customers_count','Open orders No':'open_quotations_count'};
 for(const [label,key] of Object.entries(labels)){
  const card=page.locator('main').getByText(label,{exact:true}).locator('..');
  await expect(card.getByRole('heading',{level:5})).toHaveText(String(data.additional.widgets[key]));
 }
});
for(const prefix of ['NO-Q','طلب-غير-موجود'])test('nonexistent search returns empty results: '+prefix,async({page})=>{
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
 const term=baseline.collection[0].customer_user.name;
 const pending=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill(term);
 const result=await pending;const data=(await result.json()).data;
 expect(data.collection.some((r:any)=>r.id===baseline.collection[0].id)).toBe(true);
 for(const record of data.collection)expect(record.customer_user.name.toLowerCase()).toContain(term.toLowerCase());
 await match(page,data.collection);
 const reset=response(page);await page.getByRole('textbox',{name:'Search',exact:true}).clear();
 expect((await (await reset).json()).data.meta.total).toBe(baseline.meta.total);
});
async function openFilter(page:Page){
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await expect(drawer(page).getByRole('button',{name:'Submit',exact:true})).toBeVisible();
}
async function applyDrawerFilter(page:Page, comboIndex:number, pickText?:string){
 await openFilter(page);
 const combo=drawer(page).getByRole('combobox').nth(comboIndex);
 await combo.click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 let picked:string;
 if(pickText){await options.filter({hasText:pickText}).first().click();picked=pickText;}
 else{picked=(await options.first().textContent())??'';await options.first().click();}
 const pending=response(page);
 await drawer(page).getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 return {result, picked, params:new URL(result.url()).searchParams, data:(await result.json()).data};
}
async function resetFilter(page:Page){
 await openFilter(page);
 const pending=response(page);
 await drawer(page).getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await pending;expect(restored.ok()).toBeTruthy();
 return (await restored.json()).data;
}
test('filter Department dropdown lists departments without crashing',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,0,'Operations');
 const expected=baseline.collection.filter((r:any)=>r.sales_rep?.section?.department?.name===picked);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Section dropdown lists sections without crashing',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,1,'user');
 const expected=baseline.collection.filter((r:any)=>r.sales_rep?.section?.name===picked);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Section after fetch settles lists sections',async({page})=>{
 const baseline=await open(page);
 await openFilter(page);
 await page.waitForTimeout(3000);
 const combo=drawer(page).getByRole('combobox').nth(1);
 await combo.click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 await options.filter({hasText:'user'}).first().click();
 const pending=response(page);
 await drawer(page).getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 const data=(await result.json()).data;
 const expected=baseline.collection.filter((r:any)=>r.sales_rep?.section?.name==='user');
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Rep matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,2);
 const name=stripId(picked);
 const expected=baseline.collection.filter((r:any)=>r.sales_rep?.name===name);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Status matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,3,'Confirmed');
 const expected=baseline.collection.filter((r:any)=>statusText[r.status]===picked);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Customer Name matches baseline and Reset',async({page})=>{
 const baseline=await open(page);
 const {picked,data}=await applyDrawerFilter(page,4);
 const name=stripId(picked);
 const expected=baseline.collection.filter((r:any)=>r.customer_user?.name===name);
 expect(data.collection.map((r:any)=>r.id).sort()).toEqual(expected.map((r:any)=>r.id).sort());
 await match(page,data.collection);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Country chain enables Area then City and returns no rows for a countryless record',async({page})=>{
 const baseline=await open(page);
 await openFilter(page);
 const d=drawer(page);
 await expect(d.getByRole('combobox').nth(6)).toBeDisabled();
 await expect(d.getByRole('combobox').nth(7)).toBeDisabled();
 await d.getByRole('combobox').nth(5).click();
 const options=page.getByRole('option');
 await expect(options.first()).toBeVisible();
 const country=(await options.first().textContent())??'';
 await options.first().click();
 await expect(d.getByRole('combobox').nth(6)).toBeEnabled();
 const pending=response(page);
 await d.getByRole('button',{name:'Submit',exact:true}).click();
 const result=await pending;expect(result.ok()).toBeTruthy();
 const data=(await result.json()).data;
 expect(data.meta.total).toBe(0);
 await match(page,[]);
 const restored=await resetFilter(page);
 expect(restored.collection.map((r:any)=>r.id)).toEqual(baseline.collection.map((r:any)=>r.id));
});
test('filter Date range covers all quotations then none',async({page})=>{
 const baseline=await open(page);
 async function applyPreset(preset:string){
  await openFilter(page);
  const dateControl=drawer(page).getByPlaceholder(/MM\/DD\/YYYY/i).first();
  await dateControl.click();
  await page.waitForTimeout(1500);
  await page.getByRole('button',{name:preset,exact:true}).click();
  await page.waitForTimeout(1000);
  const popupSubmit=page.locator('.rs-picker-popup').getByRole('button',{name:'Submit',exact:true});
  if(await popupSubmit.count())await popupSubmit.click().catch(()=>{});
  const pending=response(page);
  await drawer(page).getByRole('button',{name:'Submit',exact:true}).click();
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
 await page.goto('/en/sales/quotations/create',{waitUntil:'domcontentloaded'});
 await expect(page.getByRole('combobox').nth(0)).toBeVisible({timeout:30000});
 await page.waitForTimeout(2000);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.getByRole('button',{name:'Save',exact:true}).click();
 for(const msg of ['Order Date is required','Supply Date is required','Customer is required','Attention to is required','Serial is required','Item is required','Unit type is required','Quantity is required','Price is required'])
  await expect(page.getByText(msg,{exact:true})).toBeVisible();
 expect(posts).toEqual([]);
});
test('leaving the create page without saving submits nothing',async({page})=>{
 const baseline=await open(page);
 const posts:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['POST','PUT','PATCH'].includes(r.method()))posts.push(r.method());});
 await page.goto('/en/sales/quotations/create',{waitUntil:'domcontentloaded'});
 await page.waitForTimeout(5000);
 await page.getByPlaceholder('Project').fill('TEST-Q-UNSAVED-'+Date.now());
 await page.goto('/en/sales/quotations',{waitUntil:'domcontentloaded'});
 expect(posts).toEqual([]);
 expect((await open(page)).meta.total).toBe(baseline.meta.total);
});
test('preview opens the edit form with record data',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 // use the live record #3 explicitly: collection[0] is the newest record,
 // which is a TEST leftover once the lifecycle has run (its values differ)
 const record=baseline.collection.find((r:any)=>r.id===3)??baseline.collection[0];
 const row=rowFor(page,record.id);
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Preview',exact:true}).click();
 await expect(page).toHaveURL(new RegExp(`/en/sales/quotations/edit/${record.id}$`));
 await expect(page.getByPlaceholder('MM/DD/YYYY').nth(0)).toHaveValue('11/29/2026');
 await expect(page.getByPlaceholder('MM/DD/YYYY').nth(1)).toHaveValue('12/06/2026');
 await expect(page.getByPlaceholder('Add Item').nth(0)).toHaveValue(record.quotation_items[0].item_name);
 await expect(page.getByPlaceholder('1').nth(1)).toHaveValue(String(record.quotation_items[0].qty));
 await expect(page.getByPlaceholder('1').nth(2)).toHaveValue(String(record.quotation_items[0].price));
});
test('edit identity is protected and leaving sends no update',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 const record=baseline.collection.find((r:any)=>r.id===3)??baseline.collection[0];
 const mutations:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.method()))mutations.push(r.method());});
 const tracker=trackRecordLoad(page,record.id);
 await page.goto(`/en/sales/quotations/edit/${record.id}`,{waitUntil:'domcontentloaded'});
 await tracker.wait();
 await page.getByPlaceholder('Project').fill('TEST-Q-EDIT-UNSAVED-'+Date.now());
 await page.goto('/en/sales/quotations',{waitUntil:'domcontentloaded'});
 expect(mutations).toEqual([]);
});
test('row menu actions depend on quotation status',async({page})=>{
 const baseline=await open(page);expect(baseline.collection.length).toBeGreaterThan(0);
 // Hot (status 1) records offer the full menu; Confirmed (2) / Cancelled (3)
 // records lose Edit, Delete and the Status actions
 const expectedByStatus:Record<string,string[]>={'1':['Preview','Status','Approved','Print PDF','Download PDF','Repeat','Edit','Delete'],'2':['Preview','Print PDF','Download PDF','Repeat'],'3':['Preview','Print PDF','Download PDF','Repeat']};
 for(const record of baseline.collection){
  const row=rowFor(page,record.id);
  await row.getByRole('button',{name:'more',exact:true}).click();
  const menu=page.getByRole('menu');
  await expect(menu).toBeVisible();
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(expectedByStatus[record.status]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
 }
});
test('cancel deletion retains the hot quotation without a DELETE request',async({page})=>{
 const baseline=await open(page);
 const record=baseline.collection.find((r:any)=>r.status==='1');
 test.skip(!record,'no Hot quotation exists to cancel-delete');
 const deletions:string[]=[];
 page.on('request',r=>{if(new URL(r.url()).pathname.startsWith(endpoint)&&r.method()==='DELETE')deletions.push(r.url());});
 const row=rowFor(page,record.id);
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 await expect(dialog.getByText('Delete Quotation',{exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(dialog).toBeHidden();
 expect(deletions).toEqual([]);
 expect((await open(page)).collection.some((r:any)=>r.id===record.id)).toBe(true);
});
test('owned quotation create edit delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const itemName='TEST-Q-Item-'+Date.now();
 let qId:number|null=null,qCreated=false;
 const ownedRow=()=>rowFor(page,qId!);
 async function apiDeleteOwned(){
  const res=await apiDelete(page,qId!);
  console.log(`[cleanup] API delete of quotation ${qId} status=${res.status()}`);
  return res;
 }
 try{
  const baseline=await open(page);
  await page.goto('/en/sales/quotations/create',{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(5000);
  const fmt=(d:Date)=>`${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}/${d.getFullYear()}`;
  const today=new Date();
  const nextWeek=new Date(Date.now()+7*86400000);
  const dates=page.getByPlaceholder('MM/DD/YYYY');
  await dates.nth(0).fill(fmt(today));
  await dates.nth(1).fill(fmt(nextWeek));
  // the open datepicker popup adds a month <select> that is also
  // role=combobox — close it before counting the form comboboxes
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  // Customer combobox (0): prefer QA Maris so Attention to has a contact.
  // NOTE: the form comboboxes are <input role="combobox">; the open
  // datepicker's month <select> is also role=combobox, so scope to inputs.
  const combos=page.locator('main input[role="combobox"]');
  await combos.nth(0).click();
  const customerOptions=page.getByRole('option').filter({hasText:'QA Maris'});
  await expect(customerOptions.first()).toBeVisible();
  await customerOptions.first().click();
  await page.waitForTimeout(2000);
  // Attention to combobox (1): no customer in the dropdown exposes contact
  // options (TEST SI and QA Maris both return 0), so type a name free-text
  await combos.nth(1).fill('TEST Attention');
  // Project field (plain textbox, may sit behind the Projects accordion checkbox)
  const projectField=page.getByPlaceholder('Project');
  if(!(await projectField.isVisible().catch(()=>false))){
   await page.getByRole('checkbox',{name:'Projects',exact:true}).check().catch(()=>{});
   await page.waitForTimeout(1000);
  }
  await projectField.fill('TEST-Q-Project');
  // Item row: Serial, Item, Unit Type, Quantity, Price
  await page.getByPlaceholder('Add Item').fill(itemName);
  await page.getByPlaceholder('KM').fill('Piece');
  const qtyBoxes=page.getByPlaceholder('1');
  await qtyBoxes.nth(0).fill('1'); // Serial (empty on create, required)
  await qtyBoxes.nth(1).fill('2');
  await qtyBoxes.nth(2).fill('10');
  const created=page.waitForResponse(r=>new URL(r.url()).pathname===endpoint&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  let result;
  try{ result=await created; }
  catch(e){
   const main=await page.locator('main').textContent();
   console.log('CREATE BLOCKED — visible validations: '+JSON.stringify(main?.match(/[^.]{0,60}is required/g)));
   throw new Error('Quotation create produced no POST (Attention to cannot be satisfied — BUG 32)',{cause:e});
  }
  expect(result.ok()).toBe(true);
  const body=await result.json();
  console.log('CREATE RESPONSE: '+JSON.stringify(body).slice(0,500));
  qId=body?.data?.id??null;qCreated=true;
  expect(qId,'created quotation id must exist').not.toBeNull();
  const saved=await open(page);expect(saved.meta.total).toBe(baseline.meta.total+1);
  await expect(ownedRow()).toHaveCount(1);
  const createdRecord=saved.collection.find((r:any)=>r.id===qId);
  console.log('CREATED RECORD: '+JSON.stringify({id:createdRecord?.id,status:createdRecord?.status,total_cost:createdRecord?.total_cost,sub_total:createdRecord?.sub_total,project:createdRecord?.project_name}));
  // edit: the edit page must offer a Save button to persist changes
  const tracker=trackRecordLoad(page,qId!);
  await page.goto(`/en/sales/quotations/edit/${qId}`,{waitUntil:'domcontentloaded'});
  await tracker.wait();
  const saveCount=await page.getByRole('button',{name:'Save',exact:true}).count();
  console.log('EDIT PAGE SAVE BUTTONS: '+saveCount+' DELETE BUTTONS: '+await page.getByRole('button',{name:'Delete',exact:true}).count());
  expect(saveCount,'a fresh quotation edit page must offer Save').toBeGreaterThan(0);
  await page.getByPlaceholder('Project').fill('TEST-Q-Project-EDITED');
  const updated=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(endpoint)&&['PUT','PATCH'].includes(r.request().method()));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  expect((await updated).ok()).toBe(true);
  await page.goto(`/en/sales/quotations/edit/${qId}`,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(5000);
  await expect(page.getByPlaceholder('Project')).toHaveValue('TEST-Q-Project-EDITED');
  // delete: no UI delete path exists (row menu has no Delete), so API delete
  const res=await apiDeleteOwned();
  expect(res.ok(),'owned quotation API deletion must succeed').toBe(true);
  qCreated=false;
  expect((await open(page)).meta.total).toBe(baseline.meta.total);
  await expect(ownedRow()).toHaveCount(0);
 }finally{
  if(qCreated&&qId){
   try{
    const res=await apiDeleteOwned();
    if(!res.ok())console.log(`[cleanup] LEFTOVER quotation id=${qId} item=${itemName} — undeletable, needs dev fix`);
   }catch(e){console.log(`[cleanup] LEFTOVER quotation id=${qId} item=${itemName} — API delete threw: ${(e as Error).message?.slice(0,200)}`);}
  }
 }
});
test('confirmed and cancelled quotation edit pages offer Save',async({page})=>{
 const counts:Record<number,number>={};
 for(const id of [3,2]){
  await page.goto(`/en/sales/quotations/edit/${id}`,{waitUntil:'domcontentloaded'});
  await page.waitForTimeout(5000);
  counts[id]=await page.getByRole('button',{name:'Save',exact:true}).count();
  console.log(`EDIT ${id} SAVE BUTTONS: ${counts[id]} DELETE BUTTONS: ${await page.getByRole('button',{name:'Delete',exact:true}).count()}`);
 }
 expect(counts[3],'Confirmed quotation edit page must offer Save').toBeGreaterThan(0);
 expect(counts[2],'Cancelled quotation edit page must offer Save').toBeGreaterThan(0);
});
test('tree drawer opens and closes',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 const d=drawer(page).filter({has:page.getByText('Tree',{exact:true})});
 await expect(d.getByText('Tree',{exact:true})).toBeVisible();
 await d.getByRole('button').first().click();
 await expect(d).toBeHidden();
});
test('tree drawer shows content',async({page})=>{
 await open(page);
 await page.getByRole('button',{name:'Tree',exact:true}).click();
 await page.waitForTimeout(15000);
 await expect(page.getByRole('treeitem').first()).toBeVisible({timeout:10000});
});
test('optimize hides and restores the Department column',async({page})=>{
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
  await setColumn('Department',false);
  await drawer(page).getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'Department',exact:true})).toHaveCount(0);
  await openOptimize();
  await setColumn('Department',true);
  await drawer(page).getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'Department',exact:true})).toBeVisible();
 }finally{
  await openOptimize().catch(()=>{});
  await setColumn('Department',true).catch(()=>{});
  await drawer(page).getByRole('button',{name:'Submit',exact:true}).click().catch(()=>{});
 }
});
