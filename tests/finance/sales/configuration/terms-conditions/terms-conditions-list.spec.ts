import {test,expect} from '../../../../helpers/test';
import {login} from '../../../../helpers/auth';
const base='/en/finance/sales-invoices/configuration/additional-items';
test.beforeEach(async({page})=>{
 await login(page);
 for(let attempt=1;attempt<=2;attempt++){
  await page.goto('about:blank');let requested=false;
  const onRequest=(r:any)=>{if(r.method()==='GET'&&new URL(r.url()).pathname.endsWith('/additional_items'))requested=true;};
  page.on('request',onRequest);
  try{
   const pending=page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname.endsWith('/additional_items')&&u.searchParams.get('type')==='1';});
   const [response]=await Promise.all([pending,page.goto(base)]);
   expect(response.ok()).toBeTruthy();await response.finished();break;
  }catch(error){
   await test.info().attach('terms-list-readiness-'+attempt,{body:JSON.stringify({attempt,requested}),contentType:'application/json'});
   if(requested||attempt===2||!(error instanceof Error)||error.name!=='TimeoutError')throw error;
   test.info().setTimeout(test.info().timeout+30000);
  }finally{page.off('request',onRequest);}
 }
});

const pending=(page:any)=>page.waitForResponse((r:any)=>r.request().method()==='GET'&&new URL(r.url()).pathname.endsWith('/additional_items'));
async function source(page:any){
 const p=pending(page);await page.reload();const response=await p;expect(response.ok()).toBeTruthy();let data=(await response.json()).data;const all=[...data.collection];
 for(let n=2;n<=data.meta.last_page;n++){const url=new URL(response.url());url.searchParams.set('page',String(n));const r=await page.request.get(url.toString());expect(r.ok()).toBeTruthy();all.push(...(await r.json()).data.collection);}
 expect(all).toHaveLength(data.meta.total);return all;
}
async function match(page:any,all:any[]){
 const counter=page.getByRole('button',{name:/^\d+\/\d+$/});
 await expect(counter).toBeVisible();
 for(let n=0;n<100;n++){const shown=Number((await counter.innerText()).split('/')[0]);if(shown===all.length)break;await page.getByRole('table').evaluate((table:any)=>{let el=table.parentElement;while(el&&el.scrollHeight<=el.clientHeight)el=el.parentElement;if(el)el.scrollTop=el.scrollHeight;});await expect.poll(async()=>Number((await counter.innerText()).split('/')[0])).toBeGreaterThan(shown);}
 await expect(counter).toHaveText(`${all.length}/${all.length}`);

 for(const item of all){const row=page.getByRole('row').filter({has:page.getByText('#'+item.id,{exact:true})});await expect(row).toHaveCount(1);await expect(row.getByText(item.name,{exact:true})).toBeVisible();}
}
test('list all pages search reset and export',async({page},info)=>{
 const all=await source(page);await match(page,all);
 const missing='TERMS-NO-MATCH-'+Date.now();let p=pending(page);await page.getByPlaceholder('Search',{exact:true}).fill(missing);expect((await p).ok()).toBeTruthy();await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
 p=pending(page);await page.getByPlaceholder('Search',{exact:true}).fill('');expect((await p).ok()).toBeTruthy();await match(page,all);
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export',exact:true}).click();const file=await download;expect(await file.failure()).toBeNull();const path=info.outputPath(file.suggestedFilename());await file.saveAs(path);const {stat}=await import('node:fs/promises');expect((await stat(path)).size).toBeGreaterThan(0);await info.attach('terms-list-export',{path});
});
for(const [label,id] of [['Sales Quotations',72],['Sales Orders',73],['Sales Invoices',74],['Sales Return Invoices',75]] as const){
 test(`page filter ${label} and reset`,async({page})=>{
  const all=await source(page);await match(page,all);await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('combobox').click();await page.getByRole('option',{name:label,exact:true}).click();let p=pending(page);await page.getByRole('button',{name:'Submit',exact:true}).click();const r=await p;expect(r.ok()).toBeTruthy();expect(new URL(r.url()).searchParams.get('module_id')).toBe(String(id));await match(page,all.filter((x:any)=>x.module_id.map(Number).includes(id)));
  await page.getByRole('button',{name:'Filter',exact:true}).click();p=pending(page);await page.getByRole('button',{name:'Reset',exact:true}).click();expect((await p).ok()).toBeTruthy();await match(page,all);
 });
}


test('existing name search finds source record and clear restores list',async({page})=>{
 const all=await source(page);expect(all.length,'Existing-name search requires a source record').toBeGreaterThan(0);
 const selected=all[0];const p=pending(page);await page.getByPlaceholder('Search',{exact:true}).fill(selected.name);
 const response=await p;expect(response.ok()).toBeTruthy();const data=(await response.json()).data;
 expect(data.collection.some((x:any)=>x.id===selected.id)).toBeTruthy();
 await expect(page.getByRole('row').filter({has:page.getByText('#'+selected.id,{exact:true})})).toContainText(selected.name);
 const reset=pending(page);await page.getByPlaceholder('Search',{exact:true}).fill('');expect((await reset).ok()).toBeTruthy();await match(page,all);
});

test('leaving unsaved create and edit preserves stored terms',async({page})=>{
 const all=await source(page);expect(all.length,'Edit cancellation requires an existing record').toBeGreaterThan(0);
 const selected=all[0];const unsaved='TERMS-UNSAVED-'+Date.now();
 await page.getByRole('button',{name:'Create',exact:true}).click();await page.getByPlaceholder('Terms & conditions name',{exact:true}).fill(unsaved);
 const back=pending(page);await page.goto(base);expect((await back).ok()).toBeTruthy();
 const search=pending(page);await page.getByPlaceholder('Search',{exact:true}).fill(unsaved);expect((await search).ok()).toBeTruthy();await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
 await page.goto(base+'/edit/'+selected.id);const name=page.getByPlaceholder('Terms & conditions name',{exact:true});await expect(name).toHaveValue(selected.name);const description=page.getByPlaceholder('Description',{exact:true});const original=await description.inputValue();
 await name.fill(unsaved);await description.fill('Unsaved description');await page.reload();await expect(name).toHaveValue(selected.name);await expect(description).toHaveValue(original);
});
