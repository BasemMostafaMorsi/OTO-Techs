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
test('owned workplan create and api-delete lifecycle',async({page})=>{
 test.setTimeout(240000);
 const note='TEST-WP-'+Date.now();
 let planId:number|null=null,planCreated=false;
 try{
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
  const body=await result.json();planId=body?.data?.id??null;planCreated=true;
  expect(planId,'created workplan id must exist').not.toBeNull();
  await expect(dialog).toBeHidden();
  const saved=await open(page);expect(saved.meta.total).toBe(baseline.meta.total+1);
  await expect(rows(page).filter({has:page.getByText('#'+planId)})).toHaveCount(1);
  await apiDeleteWorkplan(page,planId!);planCreated=false;
  expect((await open(page)).meta.total).toBe(baseline.meta.total);
  await expect(rows(page).filter({has:page.getByText('#'+planId)})).toHaveCount(0);
 }finally{
  if(planCreated&&planId){await apiDeleteWorkplan(page,planId).catch(()=>{});}
 }
});
