import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openList} from '../../../helpers/open-list';
import type {Response} from '@playwright/test';
const base='/en/finance/purchase-invoices/quotation-requests';
const api='/sales_purchase/purchase_quotations';
const pending=(page:Page,criteria:(url:URL)=>boolean=()=>true)=>page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0'+api&&criteria(new URL(r.url())));
async function collect(page:Page,response:Response){
 expect(response.ok()).toBeTruthy();const data=(await response.json()).data;const records=[...data.collection];
 const headers=Object.fromEntries(Object.entries(await response.request().allHeaders()).filter(([k])=>!k.startsWith(':')));
 for(let n=2;n<=data.meta.last_page;n++){
  const url=new URL(response.url());url.searchParams.set('page',String(n));const r=await page.request.get(url.toString(),{headers});expect(r.ok()).toBeTruthy();records.push(...(await r.json()).data.collection);
 }
 expect(records).toHaveLength(data.meta.total);expect(new Set(records.map(x=>x.id)).size).toBe(records.length);return records;
}
async function match(page:Page,records:any[]){
 const cells=page.locator('tbody tr td:nth-child(2)');
 if(!records.length){await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();await expect(cells).toHaveCount(0);return;}
 await expect(cells.first()).toBeVisible();
 for(let n=0;n<100&&await cells.count()<records.length;n++){
  const before=await cells.count();await page.getByRole('table').evaluate(table=>{let el=table.parentElement;while(el&&el.scrollHeight<=el.clientHeight)el=el.parentElement;if(el)el.scrollTop=el.scrollHeight;});await expect.poll(()=>cells.count()).toBeGreaterThan(before);
 }
 await expect(cells).toHaveCount(records.length);
 const ids=cells.getByText(/^#\d+$/);
 await expect(ids).toHaveCount(records.length);
 expect((await ids.allTextContents()).map(t=>Number(t.trim().slice(1))).sort((a,b)=>a-b)).toEqual(records.map(x=>Number(x.purchase_quotation_number)).sort((a,b)=>a-b));
 for(const item of records){
  const row=page.locator('tbody tr').filter({has:page.locator('td:nth-child(2)').getByText('#'+item.purchase_quotation_number,{exact:true})});await expect(row).toHaveCount(1);
  await expect(row.getByRole('cell').nth(1)).toContainText(item.date);
  await expect(row.getByRole('cell').nth(2)).toContainText(item.supplier.name);
  await expect.poll(async()=>Number((await row.getByRole('cell').nth(3).innerText()).replaceAll(',','').trim())).toBe(Number(item.total_amount));
 }
}
async function baseline(page:Page){await login(page);await openList(page,base,api);const wait=pending(page,u=>u.searchParams.get('page')==='1');await page.reload();return collect(page,await wait);}

test('closing an unapplied quotation filter preserves all source rows',async({page})=>{
 test.setTimeout(180000);const all=await baseline(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByRole('combobox',{name:'Status',exact:true}).click();
 await page.getByRole('option',{name:'Draft',exact:true}).click();
 await page.getByRole('button',{name:'close',exact:true}).click();
 await match(page,all);
});

test('all quotation request pages reconcile IDs dates vendors and totals',async({page})=>{test.setTimeout(180000);await match(page,await baseline(page));});

test('quotation request no-match search and clear restore source records',async({page})=>{
 test.setTimeout(180000);const all=await baseline(page);const term='QR-NO-MATCH-'+Date.now();let wait=pending(page,u=>u.searchParams.get('search')===term);
 await page.getByPlaceholder('Search',{exact:true}).fill(term);const empty=await collect(page,await wait);expect(empty).toHaveLength(0);await match(page,empty);
 wait=pending(page,u=>!u.searchParams.get('search')&&u.searchParams.get('page')==='1');await page.getByPlaceholder('Search',{exact:true}).fill('');const restored=await collect(page,await wait);expect(restored.map(x=>x.id).sort()).toEqual(all.map(x=>x.id).sort());await match(page,all);
});

for(const status of ['Draft','Waiting for Approval','Approved','Rejected','Completed','Archived']){
 test(`quotation request status ${status} and Reset match all source pages`,async({page})=>{
  test.setTimeout(180000);const all=await baseline(page);
  await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:status,exact:true}).click();
  let wait=pending(page,u=>u.searchParams.has('status')&&u.searchParams.get('page')==='1');await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const value=new URL(response.url()).searchParams.get('status');expect(value).not.toBeNull();
  const expected=all.filter(x=>String(x.status)===value);const actual=await collect(page,response);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
  for(const row of await page.locator('tbody tr').all())if(actual.length)await expect(row.getByRole('cell').nth(4)).toHaveText(status);
  await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page,u=>!u.searchParams.has('status')&&u.searchParams.get('page')==='1');await page.getByRole('button',{name:'Reset',exact:true}).click();const restored=await collect(page,await wait);expect(restored.map(x=>x.id).sort()).toEqual(all.map(x=>x.id).sort());await match(page,all);
 });
}

for(const method of ['Cash','Credit','Bank Transfer','Discount Allowed'])test(`payment filter ${method} and Reset reconcile all quotation pages`,async({page})=>{
 test.setTimeout(180000);const all=await baseline(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByPlaceholder('Type..').click();
 await page.getByRole('option',{name:method,exact:true}).click();
 let wait=pending(page,u=>u.searchParams.has('payment_method_id')&&u.searchParams.get('page')==='1');
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 const response=await wait;const id=new URL(response.url()).searchParams.get('payment_method_id');
 expect(id).toBeTruthy();
 for(const record of all)expect(Array.isArray(record.purchase_quotation_payment_methods)).toBeTruthy();
 const expected=all.filter(x=>x.purchase_quotation_payment_methods.some((p:any)=>String(p.payment_method_id)===id));
 const actual=await collect(page,response);
 expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 wait=pending(page,u=>!u.searchParams.has('payment_method_id')&&u.searchParams.get('page')==='1');
 await page.getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await collect(page,await wait);
 expect(restored.map(x=>x.id).sort()).toEqual(all.map(x=>x.id).sort());await match(page,all);
});

for(const combineCash of [false,true])test(`payment terms${combineCash?' with Cash':''} reconcile source and Reset`,async({page})=>{
 test.setTimeout(180000);const all=await baseline(page);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 await page.getByPlaceholder('Terms..').click();
 const option=page.getByRole('option').filter({hasNotText:/Create new/i}).first();
 await expect(option,'An eligible payment term is required for this scenario').toBeVisible();await option.click();
 if(combineCash){await page.getByPlaceholder('Type..').click();await page.getByRole('option',{name:'Cash',exact:true}).click();}
 let wait=pending(page,u=>u.searchParams.has('payment_term_id')&&u.searchParams.get('page')==='1');
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 const response=await wait;const params=new URL(response.url()).searchParams;
 const term=params.get('payment_term_id');expect(term).toBeTruthy();
 const method=params.get('payment_method_id');if(combineCash)expect(method).toBeTruthy();
 const expected=all.filter(x=>String(x.payment_term_id)===term&&(!combineCash||x.purchase_quotation_payment_methods.some((p:any)=>String(p.payment_method_id)===method)));
 const actual=await collect(page,response);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();
 wait=pending(page,u=>!u.searchParams.has('payment_term_id')&&!u.searchParams.has('payment_method_id')&&u.searchParams.get('page')==='1');
 await page.getByRole('button',{name:'Reset',exact:true}).click();
 const restored=await collect(page,await wait);expect(restored.map(x=>x.id).sort()).toEqual(all.map(x=>x.id).sort());await match(page,all);
});
