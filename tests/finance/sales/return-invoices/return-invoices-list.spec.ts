import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/return-invoices';
const endpoint='/sales_purchase/sales_credit_notes';
const rows=(p:Page)=>p.locator('tbody tr').filter({has:p.getByRole('checkbox')});
const pending=(p:Page)=>p.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='GET'&&new URL(r.url()).searchParams.get('page')==='1');
async function collect(p:Page,r:any){const data=(await r.json()).data;const all=[...data.collection];const headers=await r.request().allHeaders();for(const k of Object.keys(headers))if(k.startsWith(':')||k==='content-length')delete headers[k];for(let i=2;i<=data.meta.last_page;i++){const url=new URL(r.url());url.searchParams.set('page',String(i));const response=await p.request.get(url.toString(),{headers});expect(response.ok()).toBeTruthy();all.push(...(await response.json()).data.collection);}expect(all.length).toBe(data.meta.total);expect(new Set(all.map(x=>x.id)).size).toBe(all.length);return all;}
async function list(p:Page){
 const requests:string[]=[];const record=(r:any)=>{const u=new URL(r.url());if(u.pathname.includes('sales'))requests.push(r.method()+' '+u.pathname+u.search);};p.on('request',record);
 try{for(let attempt=1;attempt<=2;attempt++){
  const start=requests.length;const wait=pending(p);wait.catch(()=>{});await p.goto(base);
  let response;try{response=await wait;}catch(error){
   const sent=requests.slice(start).some(x=>x.includes(endpoint+'?'));
   if(attempt===2||sent)throw error;
   await test.info().attach('invoice-readiness-recovery',{body:JSON.stringify({attempt,reason:'No invoice API request was issued after navigation',requests:requests.slice(start)}),contentType:'application/json'});
   continue;
  }
  expect(response.ok()).toBeTruthy();return await collect(p,response);
 }throw new Error('Invoice list did not initialize');}
 finally{p.off('request',record);await test.info().attach('invoice-request-paths',{body:JSON.stringify(requests),contentType:'application/json'});}
}
async function match(p:Page,all:any[]){
 if(all.length)await expect(rows(p).first()).toBeVisible();
 for(let i=0;i<50&&await rows(p).count()<all.length;i++){const before=await rows(p).count();await rows(p).last().evaluate(el=>{let n:HTMLElement|null=el as HTMLElement;while(n&&n.scrollHeight<=n.clientHeight)n=n.parentElement;if(n)n.scrollTop=n.scrollHeight;});await expect.poll(()=>rows(p).count()).toBeGreaterThan(before);}
 await expect(rows(p)).toHaveCount(all.length);
 for(const record of all){const row=rows(p).filter({has:p.locator('td:nth-child(2)').getByText(`#${record.sales_credit_note_number}`,{exact:true})});await expect(row).toHaveCount(1);await expect(row.getByRole('cell').nth(1)).toContainText(record.date);await expect(row.getByRole('cell').nth(3)).toContainText(record.customer.name);await expect.poll(async()=>Number((await row.getByRole('cell').nth(4).innerText()).replace(/,/g,''))).toBe(Number(record.total_amount));}
}
test.beforeEach(async({page})=>{test.setTimeout(90000);await login(page);});
test.afterEach(async({page},info)=>{const path=`artifacts/return-invoice-list-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;await page.screenshot({path,fullPage:true});await info.attach('invoice-list',{path,contentType:'image/png'});});
test('all invoice pages match source IDs dates customers and totals',async({page})=>{await match(page,await list(page));});
test('no-match search and clearing restores invoices',async({page})=>{const baseline=await list(page);await match(page,baseline);let wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('INV-NONE-'+Date.now());await match(page,await collect(page,await wait));await expect(rows(page)).toHaveCount(0);wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('');await wait;await match(page,baseline);});
async function chooseStatus(page: Page, status: string) {
  const field = page.locator('#status-autocomplete');
  const option = page.locator('#status-autocomplete-listbox li').filter({hasText: new RegExp('^' + status + '$')});
  await expect.poll(async () => {
    if (await field.getAttribute('aria-expanded') !== 'true') await field.press('ArrowDown');
    return option.isVisible();
  }, {message: 'Status options ready'}).toBe(true);
  await option.click();
}
for (const status of ['Draft', 'Completed']) test(`invoice status ${status} and Reset`, async ({page}, info) => {
  const baseline = await list(page); await match(page, baseline);
  await page.getByRole('button', {name:'Filter',exact:true}).click();
  await chooseStatus(page, status);
  let wait = pending(page);
  await page.getByRole('button', {name:'Submit',exact:true}).click();
  const response = await wait;
  const value = new URL(response.url()).searchParams.get('status');
  expect(value).not.toBeNull();
  const actual = await collect(page, response);
  const expected = baseline.filter(x => String(x.status) === value);
  expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());
  await match(page, actual);
  for (const row of await rows(page).all()) await expect(row.getByRole('cell').nth(6)).toHaveText(status);
  await info.attach('filter-IDs', {body:JSON.stringify({status,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});
  await page.getByRole('button', {name:'Filter',exact:true}).click();
  wait = pending(page);
  await page.getByRole('button', {name:'Reset',exact:true}).click();
  await wait; await match(page, baseline);
});
test('closing an unapplied filter preserves invoices', async ({page}) => {
  const baseline = await list(page); await match(page, baseline);
  await page.getByRole('button', {name:'Filter',exact:true}).click();
  await chooseStatus(page, 'Draft');
  await page.getByRole('button', {name:'close',exact:true}).click();
  await match(page, baseline);
});