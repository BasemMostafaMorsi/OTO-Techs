import {test,expect,Page} from '../../../helpers/test';
import {login} from '../../../helpers/auth';
import {openPurchaseList} from './purchase-invoice-helpers';
const base='/en/finance/purchase-invoices/invoices';
const endpoint='/sales_purchase/purchase_invoices';
const rows=(p:Page)=>p.locator('tbody tr').filter({has:p.getByRole('checkbox')});
const pending=(p:Page)=>p.waitForResponse(r=>new URL(r.url()).pathname.endsWith(endpoint)&&r.request().method()==='GET'&&new URL(r.url()).searchParams.get('page')==='1');
async function collect(p:Page,r:any){const data=(await r.json()).data;const all=[...data.collection];const headers=await r.request().allHeaders();for(const k of Object.keys(headers))if(k.startsWith(':')||k==='content-length')delete headers[k];for(let i=2;i<=data.meta.last_page;i++){const url=new URL(r.url());url.searchParams.set('page',String(i));const response=await p.request.get(url.toString(),{headers});expect(response.ok()).toBeTruthy();all.push(...(await response.json()).data.collection);}expect(all.length).toBe(data.meta.total);expect(new Set(all.map(x=>x.id)).size).toBe(all.length);return all;}
async function list(p:Page){return collect(p,await openPurchaseList(p));}
async function match(p:Page,all:any[]){
 for(let i=0;i<50&&await rows(p).count()<all.length;i++){const before=await rows(p).count();await rows(p).last().evaluate(el=>{let n:HTMLElement|null=el as HTMLElement;while(n&&n.scrollHeight<=n.clientHeight)n=n.parentElement;if(n)n.scrollTop=n.scrollHeight;});await expect.poll(()=>rows(p).count()).toBeGreaterThan(before);}
 await expect(rows(p)).toHaveCount(all.length);
 for(const record of all){const row=rows(p).filter({has:p.locator('td:nth-child(2)').getByText(`#${record.id}`,{exact:true})});await expect(row).toHaveCount(1);await expect(row.getByRole('cell').nth(1)).toContainText(record.date);await expect(row.getByRole('cell').nth(4)).toContainText(record.supplier.name);await expect.poll(async()=>Number((await row.getByRole('cell').nth(6).innerText()).replace(/,/g,''))).toBe(Number(record.grand_total));}
}
test.beforeEach(async({page})=>{test.setTimeout(90000);await login(page);});
test.afterEach(async({page},info)=>{const path=`artifacts/purchase-invoice-list-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;await page.screenshot({path,fullPage:true});await info.attach('invoice-list',{path,contentType:'image/png'});});
test('all invoice pages match source IDs dates suppliers and totals',async({page})=>{await match(page,await list(page));});
test('no-match search and clearing restores invoices',async({page})=>{const baseline=await list(page);await match(page,baseline);let wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('INV-NONE-'+Date.now());await match(page,await collect(page,await wait));await expect(rows(page)).toHaveCount(0);wait=pending(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('');await wait;await match(page,baseline);});
for(const status of ['Draft','Waiting for Approval','Approved','Rejected','Completed','Archived'])test(`invoice status ${status} and Reset`,async({page},info)=>{const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:status,exact:true}).click();let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const r=await wait;const value=new URL(r.url()).searchParams.get('status');expect(value).not.toBeNull();const actual=await collect(page,r);const expected=baseline.filter(x=>String(x.status)===value);expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);for(const row of await rows(page).all())await expect(row.getByRole('cell').nth(3)).toHaveText(status);await info.attach('filter-IDs',{body:JSON.stringify({status,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);});
test('closing an unapplied filter preserves invoices',async({page})=>{const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();await page.getByRole('button',{name:'close',exact:true}).click();await match(page,baseline);});
for(const combined of [false,true])test(`supplier${combined?' plus Draft':''} filter matches current source and resets`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);expect(baseline.length,'Source invoices required for this filter').toBeGreaterThan(0);
 const supplier=baseline[0].supplier;await page.getByRole('button',{name:'Filter',exact:true}).click();const field=page.getByRole('combobox',{name:'Vendor name',exact:true});await field.click();await field.fill(supplier.name);
 const option=page.getByRole('option').filter({hasText:new RegExp('#'+supplier.id+'\\s*$')});
 await expect(page.getByRole('option').first()).toBeVisible({timeout:30000});
 for(let i=0;await option.count()===0&&i<20;i++){const before=await page.getByRole('option').count();await page.getByRole('listbox').evaluate(e=>e.scrollTop=e.scrollHeight);await page.waitForTimeout(1000);if(await page.getByRole('option').count()<=before)break;}
 await expect(option).toBeVisible({timeout:30000});
 await option.click();if(combined){await page.getByRole('combobox',{name:'Status',exact:true}).click();await page.getByRole('option',{name:'Draft',exact:true}).click();}
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const actual=await collect(page,response);const status=new URL(response.url()).searchParams.get('status');const expected=baseline.filter(x=>x.supplier_id===supplier.id&&(!combined||String(x.status)===status));expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await info.attach('supplier-filter',{body:JSON.stringify({supplierId:supplier.id,status,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});
for(const payment of ['Cash','Credit','Bank Transfer','Discount Allowed'])test(`payment ${payment} filter and Reset`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:'Payment Type',exact:true}).click();await page.getByRole('option',{name:payment,exact:true}).click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const query=[...new URL(response.url()).searchParams.entries()].find(([key])=>/payment/.test(key));expect(query,'Payment filter must be included in the request').toBeTruthy();const value=query![1];const actual=await collect(page,response);const expected=baseline.filter(x=>x.purchase_invoice_payment_methods.some((m:any)=>String(m.payment_method_id)===value));
 await info.attach('payment-filter',{body:JSON.stringify({payment,query,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});

test('invoice same-day date filter matches persisted dates and Reset',async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);expect(baseline.length,'Source invoices required for this filter').toBeGreaterThan(0);
 const target=String(baseline[0].date).slice(0,10),date=new Date(target+'T12:00:00Z');
 const month=date.toLocaleDateString('en-US',{month:'long',timeZone:'UTC'}),year=date.getUTCFullYear(),day=date.getUTCDate();
 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByPlaceholder('MM/DD/YYYY - MM/DD/YYYY').click();
 const popup=page.getByTestId('picker-popup');await expect(popup).toBeVisible();
 const cellName=String(day).padStart(2,'0')+' '+month.slice(0,3)+' '+year;
 for(let i=0;i<36&&!await popup.getByRole('gridcell',{name:cellName,exact:true}).count();i++){await popup.getByRole('button',{name:'Previous month',exact:true}).click();await page.waitForTimeout(300);}
 const cell=popup.getByRole('gridcell',{name:cellName,exact:true});await cell.click();await cell.click();
 await popup.getByRole('button',{name:'Submit',exact:true}).click();await expect(popup).toBeHidden();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const url=new URL(response.url());expect(url.searchParams.get('start_date')).toBe(target);expect(url.searchParams.get('end_date')).toBe(target);
 const actual=await collect(page,response),expected=baseline.filter(x=>String(x.date).slice(0,10)===target);await info.attach('date-filter',{body:JSON.stringify({target,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});
for(const [label,key] of [['Purchase Person','purchase_user_id']])test(`${label} filter matches source IDs and Reset`,async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox',{name:label,exact:true}).click();await expect(page.getByRole('option').first()).toBeVisible();
 const existing=baseline.find(x=>x.purchase_invoice_purchase?.[key]!=null);const option=existing?page.getByRole('option').filter({hasText:new RegExp('#'+existing.purchase_invoice_purchase[key]+'\\s*$')}):page.getByRole('option').first();await expect(option).toBeVisible();const text=await option.innerText();const selected=text.match(/#(\d+)\s*$/)?.[1];expect(selected).toBeTruthy();await option.click();
 let wait=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const response=await wait;const actual=await collect(page,response);const expected=baseline.filter(x=>String(x.purchase_invoice_purchase?.[key])===selected);
 await info.attach('entity-filter',{body:JSON.stringify({label,key,selected,query:new URL(response.url()).search,expected:expected.map(x=>x.id),actual:actual.map(x=>x.id)}),contentType:'application/json'});expect(actual.map(x=>x.id).sort()).toEqual(expected.map(x=>x.id).sort());await match(page,actual);
 await page.getByRole('button',{name:'Filter',exact:true}).click();wait=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();await wait;await match(page,baseline);
});

test('completed invoice displays its source journal entry reference',async({page},info)=>{
 const baseline=await list(page);await match(page,baseline);
 const invoice=baseline.find(x=>Number(x.status)===3&&Array.isArray(x.journal_entries)&&x.journal_entries.length>0);
 expect(invoice,'A completed invoice with a generated journal entry is required').toBeTruthy();
 const target=rows(page).filter({has:page.locator('td:nth-child(2)').getByText('#'+invoice.id,{exact:true})});await expect(target).toHaveCount(1);
 await expect(target.getByRole('cell').nth(3)).toHaveText('Completed');
 const entries=invoice.journal_entries;await info.attach('invoice-journal-links',{body:JSON.stringify({invoiceId:invoice.id,entries}),contentType:'application/json'});
 for(const entry of entries){expect(String(entry.source_id)).toBe(String(invoice.id));expect(entry.identity_number).toBeDefined();await expect(target.getByRole('cell').nth(10)).toContainText('#'+entry.identity_number);}
 const path='artifacts/purchase-invoice-completed-journal-link.png';await page.screenshot({path,fullPage:true});await info.attach('completed-invoice-journal',{path,contentType:'image/png'});
 const entry=entries[0];const detailWait=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/finance/journal_entries/'+entry.id));detailWait.catch(()=>{});
 await page.goto('/en/finance/accounting/journal-entries/edit/'+entry.id);const detailResponse=await detailWait;expect(detailResponse.ok()).toBeTruthy();const journal=(await detailResponse.json()).data;
 expect(String(journal.source_creation.id)).toBe(String(invoice.id));expect(journal.source_creation.grand_total).toBe(invoice.grand_total);
 const items=journal.journalEntryItems;expect(items.length).toBeGreaterThan(0);let debit=0,credit=0;
 for(let index=0;index<items.length;index++){const item=items[index];const d=Number(item.debit_after_tax),c=Number(item.credit_after_tax);expect(Number.isFinite(d)&&Number.isFinite(c)).toBeTruthy();debit+=Math.round(d*100);credit+=Math.round(c*100);await expect.poll(async()=>Number(await page.locator('input[name=debit_'+index+']').inputValue())).toBe(d);await expect.poll(async()=>Number(await page.locator('input[name=credit_'+index+']').inputValue())).toBe(c);}
 expect(debit).toBe(credit);expect(debit).toBe(Math.round(Number(invoice.grand_total)*100));await expect(page.getByText('Posted',{exact:true})).toBeVisible();
 await info.attach('invoice-journal-balance',{body:JSON.stringify({invoiceId:invoice.id,journalId:entry.id,debit:debit/100,credit:credit/100,invoiceTotal:invoice.grand_total}),contentType:'application/json'});
 const journalPath='artifacts/purchase-invoice-journal-balance.png';await page.screenshot({path:journalPath,fullPage:true});await info.attach('journal-balance-screen',{path:journalPath,contentType:'image/png'});

});
