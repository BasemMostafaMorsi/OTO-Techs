import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openList} from '../../../helpers/open-list';
const base='/en/finance/purchase-invoices/request-material',api='/sales_purchase/purchase_material_requests';
const pending=(page:Page)=>page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0'+api);

test('existing request description search returns matching records and clear restores all pages',async({page})=>{
 test.setTimeout(180000);await login(page);await openList(page,base,api);
 let p=pending(page);await page.reload();const baseline=await allPages(page,await p);
 const source=baseline.find(x=>x.description?.trim());expect(source,'Search requires a named source request').toBeTruthy();
 const term=source.description.trim();
 p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&u.searchParams.get('search')===term;});
 await page.getByPlaceholder('Search',{exact:true}).fill(term);const actual=await allPages(page,await p);
 expect(actual.some(x=>x.id===source.id)).toBeTruthy();
 for(const row of actual)expect(row.description.toLowerCase()).toContain(term.toLowerCase());
 await matchAll(page,actual);
 p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&!u.searchParams.get('search')&&u.searchParams.get('page')==='1';});
 await page.getByPlaceholder('Search',{exact:true}).fill('');const restored=await allPages(page,await p);
 expect(restored.map(x=>x.id).sort()).toEqual(baseline.map(x=>x.id).sort());await matchAll(page,baseline);
});
test('material request search no match and clear restore source records',async({page})=>{
 await login(page);const data=await openList(page,base,api);
 for(const item of data.collection){
  const cell=page.locator('tbody tr td:nth-child(2)').filter({has:page.getByText('#'+item.id,{exact:true})});
  await expect(cell).toHaveCount(1);
  const date=await page.evaluate(value=>new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(value)).replaceAll('/','-'),item.created_at);await expect(cell).toContainText(date);
 }
 const search=page.getByPlaceholder('Search',{exact:true});let p=pending(page);await search.fill('MATERIAL-NO-MATCH-'+Date.now());expect((await p).ok()).toBeTruthy();await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
 p=pending(page);await search.fill('');const r=await p;expect(r.ok()).toBeTruthy();const restored=(await r.json()).data;expect(restored.meta.total).toBe(data.meta.total);
 for(const item of data.collection)await expect(page.locator('tbody tr td:nth-child(2)').getByText('#'+item.id,{exact:true})).toBeVisible();
});


async function allPages(page:Page,response:any){
 expect(response.ok()).toBeTruthy();const data=(await response.json()).data;const records=[...data.collection];
 for(let n=2;n<=data.meta.last_page;n++){const url=new URL(response.url());url.searchParams.set('page',String(n));const r=await page.request.get(url.toString(),{headers:Object.fromEntries(Object.entries(await response.request().allHeaders()).filter(([key])=>!key.startsWith(':')))});expect(r.ok()).toBeTruthy();records.push(...(await r.json()).data.collection);}
 expect(records).toHaveLength(data.meta.total);expect(new Set(records.map(x=>x.id)).size).toBe(records.length);return records;
}

test('creation date range reconciles source records and Reset restores all pages',async({page})=>{
 test.setTimeout(180000);await login(page);await openList(page,base,api);
 let p=pending(page);await page.reload();const baseline=await allPages(page,await p);
 expect(baseline.length,'Date filter requires a source record').toBeGreaterThan(0);
 const dates=await page.evaluate(values=>values.map(value=>{
  const d=new Date(value);return {year:d.getFullYear(),month:d.getMonth(),day:d.getDate()};
 }),baseline.map(x=>x.created_at));
 const selected=dates[0];const iso=`${selected.year}-${String(selected.month+1).padStart(2,'0')}-${String(selected.day).padStart(2,'0')}`;
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 const input=page.getByPlaceholder('MM/DD/YYYY - MM/DD/YYYY');await input.click();
 // The date input opens an rs-picker popup (not react-datepicker): days are
 // gridcells named "DD Mon YYYY"; the popup has its own Submit.
 const popup=page.getByTestId('picker-popup');await expect(popup).toBeVisible();
 const targetMonth=`${new Intl.DateTimeFormat('en-US',{month:'short'}).format(new Date(selected.year,selected.month,1))} ${selected.year}`;
 for(let i=0;i<24;i++){
  const shown=(await popup.locator('button[aria-label="Select month"]').first().innerText()).trim();
  if(shown===targetMonth)break;
  const shownDate=new Date(shown+' 1'),targetDate=new Date(selected.year,selected.month,1);
  await popup.getByRole('button',{name:shownDate>targetDate?'Previous month':'Next month',exact:true}).click();
 }
 const month=new Intl.DateTimeFormat('en-US',{month:'long'}).format(new Date(selected.year,selected.month,selected.day));
 const day=popup.getByRole('gridcell',{name:String(selected.day).padStart(2,'0')+' '+month.slice(0,3)+' '+selected.year,exact:true});
 await day.click();await day.click();
 await popup.getByRole('button',{name:'Submit',exact:true}).click();
 await expect(popup).toBeHidden();
 p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&u.searchParams.get('start_date')===iso&&u.searchParams.get('end_date')===iso;});
 await page.getByRole('button',{name:'Submit',exact:true}).click();const actual=await allPages(page,await p);
 const expected=baseline.filter((_,i)=>dates[i].year===selected.year&&dates[i].month===selected.month&&dates[i].day===selected.day);
 expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await matchAll(page,expected);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&!u.searchParams.has('start_date')&&!u.searchParams.has('end_date')&&u.searchParams.get('page')==='1';});
 await page.getByRole('button',{name:'Reset',exact:true}).click();const restored=await allPages(page,await p);expect(restored.map(x=>x.id).sort()).toEqual(baseline.map(x=>x.id).sort());await matchAll(page,baseline);
});
async function matchAll(page:Page,records:any[]){
 const ids=page.locator('tbody tr td:nth-child(2)');
 for(let n=0;n<100&&await ids.count()<records.length;n++){const count=await ids.count();await page.getByRole('table').evaluate(table=>{let el=table.parentElement;while(el&&el.scrollHeight<=el.clientHeight)el=el.parentElement;if(el)el.scrollTop=el.scrollHeight;});await expect.poll(()=>ids.count()).toBeGreaterThan(count);}
 if(records.length===0){await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();await expect(ids).toHaveCount(0);return;}
 await expect(ids).toHaveCount(records.length);
 const actual=(await ids.allTextContents()).map(t=>Number(t.match(/#(\d+)/)?.[1])).sort((a,b)=>a-b);
 expect(actual).toEqual(records.map(x=>x.id).sort((a,b)=>a-b));
}
test('all material request pages and six status filters match source',async({page})=>{
 test.setTimeout(240000);await login(page);await openList(page,base,api);
 let p=pending(page);await page.reload();const all=await allPages(page,await p);await matchAll(page,all);
 for(const status of ['Draft','Waiting for Approval','Approved','Rejected','Completed','Archived']){
  await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:status,exact:true}).click();
  p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0'+api&&new URL(r.url()).searchParams.has('status'));await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await p;const value=new URL(response.url()).searchParams.get('status');expect(value).not.toBeNull();
  const actual=await allPages(page,response);const expected=all.filter(x=>String(x.status)===value);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await matchAll(page,expected);
  for(const row of await page.locator('tbody tr').all())if(expected.length)await expect(row.getByRole('cell').nth(3)).toHaveText(status);
  await page.getByRole('button',{name:'Filter',exact:true}).click();p=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();expect((await p).ok()).toBeTruthy();await matchAll(page,all);
 }
});

for(const combined of [false,true]){
 test(`creator${combined?' and status':''} filter reconciles all pages and Reset`,async({page})=>{
  test.setTimeout(180000);await login(page);await openList(page,base,api);
  let p=pending(page);await page.reload();const baseline=await allPages(page,await p);
  const source=baseline.find(x=>x.created_by?.id&&x.created_by?.name);
  expect(source,'A source request with a creator is required').toBeTruthy();
  await page.getByRole('button',{name:'Filter',exact:true}).click();
  await page.getByPlaceholder('Created by..').fill(source.created_by.name);
  await page.getByRole('option',{name:source.created_by.name,exact:true}).click();
  if(combined){await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Completed',exact:true}).click();}
  p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&u.searchParams.get('created_by')===String(source.created_by.id)&&(!combined||u.searchParams.has('status'));});
  await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await p;
  const status=new URL(response.url()).searchParams.get('status');
  const expected=baseline.filter(x=>x.created_by?.id===source.created_by.id&&(!combined||String(x.status)===status));
  const actual=await allPages(page,response);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await matchAll(page,expected);
  await page.getByRole('button',{name:'Filter',exact:true}).click();
  p=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/v1.0'+api&&!u.searchParams.has('created_by')&&!u.searchParams.has('status')&&u.searchParams.get('page')==='1';});
  await page.getByRole('button',{name:'Reset',exact:true}).click();const restored=await allPages(page,await p);expect(restored.map(x=>x.id).sort()).toEqual(baseline.map(x=>x.id).sort());await matchAll(page,baseline);
 });
}




test('Optimize hides and restores Description without changing request records',async({page})=>{
 test.setTimeout(180000);await login(page);await openList(page,base,api);
 const p=pending(page);await page.reload();const baseline=await allPages(page,await p);await matchAll(page,baseline);
 let primaryError=false;
 await page.getByRole('button',{name:'Optimize',exact:true}).click();await page.getByRole('checkbox',{name:'Description',exact:true}).check();await page.getByRole('button',{name:'Submit',exact:true}).click();
 await expect(page.getByRole('columnheader',{name:'Description',exact:true})).toBeVisible();
 try{
  await page.getByRole('button',{name:'Optimize',exact:true}).click();await page.getByRole('checkbox',{name:'Description',exact:true}).uncheck();
  await page.getByRole('button',{name:'Submit',exact:true}).click();await expect(page.getByRole('columnheader',{name:'Description',exact:true})).toHaveCount(0);
  await matchAll(page,baseline);
  await page.getByRole('button',{name:'Optimize',exact:true}).click();await page.getByRole('button',{name:'Reset',exact:true}).click();
  // Reset closes the panel and restores the DEFAULT column set (Creation date, Created By, Status, Quantity — no Description), as the fresh-state UI shows; it does not restore the previously-checked Description (probe fix-probe-mr3-reset.log, 2026-12-01).
  await expect(page.getByRole('columnheader',{name:'Description',exact:true})).toHaveCount(0);
  for(const name of ['Creation date','Created By','Status','Quantity'])await expect(page.getByRole('columnheader',{name,exact:true})).toBeVisible();
  await matchAll(page,baseline);
 }catch(error){primaryError=true;throw error;}finally{
  try{
   await page.getByRole('button',{name:'Optimize',exact:true}).click();await page.getByRole('checkbox',{name:'Description',exact:true}).check();await page.getByRole('button',{name:'Submit',exact:true}).click();
   await expect(page.getByRole('columnheader',{name:'Description',exact:true})).toBeVisible();
  }catch(error){if(!primaryError)throw error;await test.info().attach('column-restore-failure',{body:String(error),contentType:'text/plain'});}
 }
});

test('closing an unapplied status filter preserves all request records',async({page})=>{
 test.setTimeout(180000);await login(page);await openList(page,base,api);
 const p=pending(page);await page.reload();const baseline=await allPages(page,await p);await matchAll(page,baseline);
 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();
 await page.getByRole('button',{name:'close',exact:true}).click();
 expect(new URL(page.url()).searchParams.has('status')).toBeFalsy();await matchAll(page,baseline);
});
