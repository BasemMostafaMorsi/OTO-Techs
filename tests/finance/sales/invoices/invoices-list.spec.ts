import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
const base='/en/finance/sales-invoices/invoices';
const endpoint='/sales_purchase/sales_invoices';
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
 for(let i=0;i<50&&await rows(p).count()<all.length;i++){const before=await rows(p).count();await rows(p).last().evaluate(el=>{let n:HTMLElement|null=el as HTMLElement;while(n&&n.scrollHeight<=n.clientHeight)n=n.parentElement;if(n)n.scrollTop=n.scrollHeight;});await expect.poll(()=>rows(p).count()).toBeGreaterThan(before);}
 await expect(rows(p)).toHaveCount(all.length);
 for(const record of all){const row=rows(p).filter({has:p.locator('td:nth-child(2)').getByText(`#${record.sales_invoice_number}`,{exact:true})});await expect(row).toHaveCount(1);await expect(row.getByRole('cell').nth(1)).toContainText(record.date);await expect(row.getByRole('cell').nth(3)).toContainText(record.customer.name);await expect.poll(async()=>Number((await row.getByRole('cell').nth(4).innerText()).replace(/,/g,''))).toBe(Number(record.grand_total));}
}
test.beforeEach(async({page})=>{test.setTimeout(90000);await login(page);});
test.afterEach(async({page},info)=>{const path=`artifacts/invoice-list-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;await page.screenshot({path,fullPage:true});await info.attach('invoice-list',{path,contentType:'image/png'});});
test('all invoice pages match source IDs dates customers and totals',async({page})=>{await match(page,await list(page));});
test('no-match search and clearing restores invoices',async({page})=>{const baseline=await list(page);await match(page,baseline);let wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('INV-NONE-'+Date.now());await match(page,await collect(page,await wait));await expect(rows(page)).toHaveCount(0);wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('');await wait;await match(page,baseline);});
for(const status of ['Draft','Waiting for Approval','Approved','Rejected','Completed','Archived'])test(`invoice status ${status} and Reset`,async({page},info)=>{const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:status,exact:true}).click();let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const r=await wait;const value=new URL(r.url()).searchParams.get('status');expect(value).not.toBeNull();const actual=await collect(page,r);const expected=baseline.filter(x=>String(x.status)===value);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);for(const row of await rows(page).all())await expect(row.getByRole('cell').nth(8)).toHaveText(status);await info.attach('filter-IDs',{body:JSON.stringify({status,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);});
test('closing an unapplied filter preserves invoices',async({page})=>{const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();await page.getByRole('button',{name:'close',exact:true}).click();await match(page,baseline);});
for(const combined of [false,true])test(`customer${combined?' plus Draft':''} filter matches current source and resets`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);test.skip(!baseline.length,'No invoices available');
 const customer=baseline[0].customer;await page.getByRole('button',{name:'Filter',exact:true}).click();const field=page.getByRole('combobox',{name:'Customer name',exact:true});await field.click();await field.fill(customer.name);
 const option=page.getByRole('option').filter({hasText:new RegExp('#'+customer.id+'\\s*$')});
 for(let i=0;await option.count()===0&&i<20;i++){await expect(page.getByRole('option').first()).toBeVisible();const before=await page.getByRole('option').count();await page.getByRole('listbox').evaluate(e=>e.scrollTop=e.scrollHeight);await expect.poll(()=>page.getByRole('option').count()).toBeGreaterThan(before);}
 await option.click();if(combined){await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();}
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const actual=await collect(page,response);const status=new URL(response.url()).searchParams.get('status');const expected=baseline.filter(x=>x.customer_id===customer.id&&(!combined||String(x.status)===status));expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await info.attach('customer-filter',{body:JSON.stringify({customerId:customer.id,status,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});
for(const payment of ['Cash','Credit','Bank Transfer','Discount Allowed'])test(`payment ${payment} filter and Reset`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Payment Type',exact:true}).click();await page.getByRole('option',{name:payment,exact:true}).click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const query=[...new URL(response.url()).searchParams.entries()].find(([key])=>/payment/.test(key));expect(query,'Payment filter must be included in the request').toBeTruthy();const value=query![1];const actual=await collect(page,response);const expected=baseline.filter(x=>x.sales_invoice_payment_methods.some((m:any)=>String(m.payment_method_id)===value));
 await info.attach('payment-filter',{body:JSON.stringify({payment,query,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});

test('invoice same-day date filter matches persisted dates and Reset',async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);test.skip(!baseline.length,'No invoices available');
 const target=String(baseline[0].date).slice(0,10),date=new Date(target+'T12:00:00Z');
 const month=date.toLocaleDateString('en-US',{month:'long',timeZone:'UTC'}),year=date.getUTCFullYear(),day=date.getUTCDate();
 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('textbox',{name:'Date',exact:true}).click();
 const heading=page.getByRole('heading',{name:month+' '+year,exact:true});
 for(let i=0;i<36&&!await heading.isVisible();i++)await page.getByRole('button',{name:'Previous Month',exact:true}).click();
 await expect(heading).toBeVisible();const option=page.getByRole('option',{name:new RegExp('^Choose .*'+month+' '+day+'(?:st|nd|rd|th), '+year+'$')});await option.click();await option.click();await page.getByRole('heading',{name:'Filter',exact:true}).click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const url=new URL(response.url());expect(url.searchParams.get('start_date')).toBe(target);expect(url.searchParams.get('end_date')).toBe(target);
 const actual=await collect(page,response),expected=baseline.filter(x=>String(x.date).slice(0,10)===target);await info.attach('date-filter',{body:JSON.stringify({target,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});
for(const [label,key] of [['Authority','warehouse_id'],['Sales Person','sales_user_id']])test(`${label} filter matches source IDs and Reset`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:label,exact:true}).click();await expect(page.getByRole('option').first()).toBeVisible();
 const existing=baseline.find(x=>x[key]!=null);const option=existing?page.getByRole('option').filter({hasText:new RegExp('#'+existing[key]+'\\s*$')}):page.getByRole('option').first();await expect(option).toBeVisible();const text=await option.innerText();const selected=text.match(/#(\d+)\s*$/)?.[1];expect(selected).toBeTruthy();await option.click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const actual=await collect(page,response);const expected=baseline.filter(x=>String(x[key])===selected);
 await info.attach('entity-filter',{body:JSON.stringify({label,key,selected,query:new URL(response.url()).search,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});

test('Division selection is sent to API displayed rows match response and Reset clears selection',async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);
 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Division',exact:true}).click();
 const option=page.getByRole('option').first();await expect(option).toBeVisible();const label=await option.innerText();const selected=label.match(/#(\d+)\s*$/)?.[1];expect(selected).toBeTruthy();await option.click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;expect(response.ok()).toBeTruthy();expect(new URL(response.url()).searchParams.get('division_id')).toBe(selected);
 const filtered=await collect(page,response);await match(page,filtered);
 await info.attach('division-filter-scope',{body:JSON.stringify({selected,label,returnedIds:filtered.map(x=>x.id),limitation:'List data has no division association. This checks request wiring, rendered response and Reset, not independent correctness of division membership.'}),contentType:'application/json'});
 const path='artifacts/invoice-division-filter.png';await page.screenshot({path,fullPage:true});await info.attach('division-filter-screen',{path,contentType:'image/png'});
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();const reset=await wait;expect(new URL(reset.url()).searchParams.has('division_id')).toBe(false);const restored=await collect(page,reset);expect(restored.map(x=>x.id).sort()).toEqual(baseline.map(x=>x.id).sort());await match(page,restored);
});

test('completed invoice displays its source journal entry reference',async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);
 const invoice=baseline.find(x=>Number(x.status)===3&&Array.isArray(x.journal_entries)&&x.journal_entries.length>0);
 expect(invoice,'A completed invoice with a generated journal entry is required').toBeTruthy();
 const target=rows(page).filter({has:page.getByText('#'+invoice.sales_invoice_number,{exact:true})});await expect(target).toHaveCount(1);
 await expect(target.getByRole('cell').nth(8)).toHaveText('Completed');
 const entries=invoice.journal_entries;await info.attach('invoice-journal-links',{body:JSON.stringify({invoiceId:invoice.id,entries}),contentType:'application/json'});
 for(const entry of entries){expect(String(entry.source_id)).toBe(String(invoice.id));expect(entry.identity_number).toBeDefined();await expect(target.getByRole('cell').nth(9)).toContainText('#'+entry.identity_number);}
 const path='artifacts/invoice-completed-journal-link.png';await page.screenshot({path,fullPage:true});await info.attach('completed-invoice-journal',{path,contentType:'image/png'});
 const entry=entries[0];const detailWait=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/finance/journal_entries/'+entry.id));detailWait.catch(()=>{});
 await page.goto('/en/finance/accounting/journal-entries/edit/'+entry.id);const detailResponse=await detailWait;expect(detailResponse.ok()).toBeTruthy();const journal=(await detailResponse.json()).data;
 expect(String(journal.source_creation.id)).toBe(String(invoice.id));expect(journal.source_creation.grand_total).toBe(invoice.grand_total);
 const items=journal.journalEntryItems;expect(items.length).toBeGreaterThan(0);let debit=0,credit=0;
 for(let index=0;index<items.length;index++){const item=items[index];const d=Number(item.debit_after_tax),c=Number(item.credit_after_tax);expect(Number.isFinite(d)&&Number.isFinite(c)).toBeTruthy();debit+=Math.round(d*100);credit+=Math.round(c*100);await expect.poll(async()=>Number(await page.locator('input[name=debit_'+index+']').inputValue())).toBe(d);await expect.poll(async()=>Number(await page.locator('input[name=credit_'+index+']').inputValue())).toBe(c);}
 expect(debit).toBe(credit);expect(debit).toBe(Math.round(Number(invoice.grand_total)*100));await expect(page.getByText('Posted',{exact:true})).toBeVisible();
 await info.attach('invoice-journal-balance',{body:JSON.stringify({invoiceId:invoice.id,journalId:entry.id,debit:debit/100,credit:credit/100,invoiceTotal:invoice.grand_total}),contentType:'application/json'});
 const journalPath='artifacts/invoice-journal-balance.png';await page.screenshot({path:journalPath,fullPage:true});await info.attach('journal-balance-screen',{path:journalPath,contentType:'image/png'});

});
