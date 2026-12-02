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
  const card=page.locator('div.flex-col').filter({has:page.getByText(label,{exact:true})}).filter({has:page.getByRole('heading',{level:5})});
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
  await ownedRow().getByRole('button',{name:'more',exact:true}).click();await page.getByRole('menuitem',{name:'Edit',exact:true}).click();
  dialog=page.getByRole('dialog',{name:'Update Sales Employee'});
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
