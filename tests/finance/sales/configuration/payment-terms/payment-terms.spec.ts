import {openList} from '../../../../helpers/open-list';
/// <reference types="node" />
import {test,expect,Page} from '../../../../helpers/test';
import {login} from '../../../../helpers/auth';
import {mkdir,stat} from 'node:fs/promises';
import type {Download} from '@playwright/test';
const base='/en/finance/sales-invoices/configuration/payment-terms',api='/payment_terms';
const row=(page:Page,id:string)=>page.getByRole('row').filter({has:page.getByText('#'+id,{exact:true})});
const nameField=(page:Page)=>page.getByRole('dialog').getByRole('textbox',{name:'Name *',exact:true});
async function open(page: Page) { return openList(page, base, api); }
async function search(page:Page,value:string){
 const p=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0'+api&&r.url().includes(encodeURIComponent(value)));await page.getByPlaceholder('Search',{exact:true}).fill(value);expect((await p).ok()).toBeTruthy();
}
async function select(page:Page,field:string,value:string){await page.getByRole('combobox',{name:new RegExp('^'+field)}).click();await page.getByRole('option',{name:value==='Inactive'?/^In\s*Active$/i:value,exact:true}).click();}
async function create(page:Page,name:string){
 await open(page);await page.getByRole('button',{name:'Create',exact:true}).click();await nameField(page).fill(name);await page.getByRole('dialog').locator('[name=description]').fill('QA description '+name);
 await page.getByRole('dialog').getByRole('combobox').click();await page.getByRole('option',{name:'Cash',exact:true}).click();await page.getByRole('dialog').locator('[name=percentage_0]').fill('100');
 const p=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(api));await page.getByRole('dialog').getByRole('button',{name:'Submit',exact:true}).click();const response=await p,body=await response.json();
 await test.info().attach('create-payment-term',{body:JSON.stringify({status:response.status(),body}),contentType:'application/json'});expect(response.ok(),body.message).toBeTruthy();expect(body.data?.id).toBeTruthy();await expect(page.getByRole('dialog')).toBeHidden();return String(body.data.id);
}
async function locate(page:Page,id:string,name:string){await open(page);await search(page,name);await expect(row(page,id)).toContainText(name);return row(page,id);}
async function edit(page:Page,id:string,name:string){await (await locate(page,id,name)).locator('button:has(i.tabler-edit)').click();await expect(nameField(page)).toHaveValue(name);}
async function cleanup(page:Page,id:string,name:string){
 const path=test.info().outputPath(`payment-term-${id}-before-cleanup.png`);await page.screenshot({path,fullPage:true});await test.info().attach('before-cleanup',{path,contentType:'image/png'});
 await (await locate(page,id,name)).locator('button:has(i.tabler-trash)').click();const p=page.waitForResponse(r=>r.request().method()==='DELETE'&&r.url().endsWith(api+'/'+id));await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();expect((await p).ok()).toBeTruthy();await expect(row(page,id)).toHaveCount(0);
}
async function complete(page:Page){
 const counter=page.getByRole('button',{name:/^\d+\/\d+$/}),counts=async()=>(await counter.innerText()).split('/').map(Number);const total=(await counts())[1];
 for(let i=0;(await counts())[0]<total&&i<100;i++){const previous=(await counts())[0];await page.getByRole('table').evaluate(table=>{let p=table.parentElement;while(p&&p.scrollHeight<=p.clientHeight)p=p.parentElement;const e=p||document.scrollingElement;if(e)e.scrollTop=e.scrollHeight;});await expect.poll(async()=>(await counts())[0]).toBeGreaterThan(previous);}
 await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(total);return total;
}
test.beforeEach(async({page})=>{test.setTimeout(150_000);await mkdir('artifacts/finance/sales/configuration/payment-terms',{recursive:true});await login(page);});
test.afterEach(async({page},info)=>{const path=`artifacts/finance/sales/configuration/payment-terms/${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;await page.screenshot({path,fullPage:true});await info.attach('payment-term-screen',{path,contentType:'image/png'});});

test('@payment-terms required name prevents submission',async({page})=>{
 await open(page);await page.getByRole('button',{name:'Create',exact:true}).click();const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().endsWith(api))writes.push(r.url());});await page.getByRole('dialog').getByRole('button',{name:'Submit',exact:true}).click();await expect(page.getByText('Name is required',{exact:true})).toBeVisible();expect(writes).toEqual([]);
});
test('@payment-terms create edit name and description persist after reload',async({page},info)=>{
 const name=`PAY-E2E-LIFE-${Date.now()}`;let id:string|undefined;
 try{
  id=await create(page,name);await edit(page,id,name);await expect(page.getByRole('dialog').locator('[name=description]')).toHaveValue('QA description '+name);
  await expect(page.getByRole('dialog').getByRole('combobox')).toHaveValue('Cash');await expect(page.getByRole('dialog').locator('[name=percentage_0]')).toHaveValue('100');await nameField(page).fill(name+'-EDITED');await page.getByRole('dialog').locator('[name=description]').fill('Edited payment-term description');
  const p=page.waitForResponse(r=>['PUT','PATCH','POST'].includes(r.request().method())&&new URL(r.url()).pathname.endsWith(api+'/'+id));p.catch(()=>{});await page.getByRole('dialog').getByRole('button',{name:'Save',exact:true}).click();const response=await p;expect(response.ok()).toBeTruthy();await info.attach('update-payment-term',{body:JSON.stringify({submitted:response.request().postDataJSON(),body:await response.json()}),contentType:'application/json'});
  await edit(page,id,name+'-EDITED');await expect(page.getByRole('dialog').locator('[name=description]')).toHaveValue('Edited payment-term description');
 }finally{if(test.info().status!==test.info().expectedStatus){await test.info().attach('payment-form-at-failure',{body:await page.locator('body').innerText(),contentType:'text/plain'});await test.info().attach('payment-invalid-controls',{body:JSON.stringify(await page.locator('input:invalid,textarea:invalid').evaluateAll(es=>es.map((e:HTMLInputElement)=>({name:e.name,value:e.value,message:e.validationMessage})))),contentType:'application/json'});}if(id)await cleanup(page,id,name);}
});
test('@payment-terms cancel create does not save',async({page})=>{
 const name=`PAY-E2E-UNSAVED-${Date.now()}`;await open(page);await page.getByRole('button',{name:'Create',exact:true}).click();await nameField(page).fill(name);await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByRole('dialog')).toBeHidden();await search(page,name);await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
});
test('@payment-terms cancel edit and delete preserve payment-term',async({page})=>{
 const name=`PAY-E2E-CANCEL-${Date.now()}`;let id:string|undefined;
 try{id=await create(page,name);await edit(page,id,name);await nameField(page).fill(name+'-UNSAVED');await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await edit(page,id,name);await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await row(page,id).locator('button:has(i.tabler-trash)').click();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await locate(page,id,name);}
 finally{if(id)await cleanup(page,id,name);}
});
test('@payment-terms deactivate and reactivate persist',async({page})=>{
 const name=`PAY-E2E-STATUS-${Date.now()}`;let id:string|undefined;
 try{id=await create(page,name);for(const active of [false,true]){const target=await locate(page,id,name),toggle=target.locator('input.MuiSwitch-input');await expect(toggle).toBeChecked({checked:!active});await toggle.click();await expect(toggle).toBeChecked({checked:active});await page.reload();await expect(row(page,id).locator('input.MuiSwitch-input')).toBeChecked({checked:active});}}
 finally{if(id)await cleanup(page,id,name);}
});
for(const status of ['Active','Inactive']){
 test(`@payment-terms status filter and reset: ${status}`,async({page})=>{
  const name=`PAY-E2E-FILTER-${Date.now()}`;let id:string|undefined;
  try{id=await create(page,name);await locate(page,id,name);if(status==='Inactive'){await row(page,id).locator('input.MuiSwitch-input').click();await expect(row(page,id).locator('input.MuiSwitch-input')).not.toBeChecked();await page.reload();await expect(row(page,id).locator('input.MuiSwitch-input')).not.toBeChecked();}
   const baseline=await open(page);await complete(page);const original=await page.getByRole('table').locator('tbody tr').allTextContents();await page.getByRole('button',{name:'Filter',exact:true}).click();await select(page,'Status',status);
   const p=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1.0'+api);await page.getByRole('button',{name:'Submit',exact:true}).click();const data=(await (await p).json()).data;await expect(page.getByRole('button',{name:new RegExp(`^\\d+/${data.meta.total}$`)})).toBeVisible();await expect(row(page,id)).toBeVisible();await complete(page);
   const toggles=page.getByRole('table').locator('tbody input.MuiSwitch-input');expect(await toggles.count()).toBeGreaterThan(0);for(const toggle of await toggles.all())await expect(toggle).toBeChecked({checked:status==='Active'});
   await page.getByRole('button',{name:'Filter',exact:true}).click();await page.getByRole('button',{name:'Reset',exact:true}).click();await expect(page.getByRole('button',{name:new RegExp(`^\\d+/${baseline.meta.total}$`)})).toBeVisible();await complete(page);await expect.poll(()=>page.getByRole('table').locator('tbody tr').allTextContents()).toEqual(original);
  }finally{if(test.info().status!==test.info().expectedStatus){await test.info().attach('payment-form-at-failure',{body:await page.locator('body').innerText(),contentType:'text/plain'});await test.info().attach('payment-invalid-controls',{body:JSON.stringify(await page.locator('input:invalid,textarea:invalid').evaluateAll(es=>es.map((e:HTMLInputElement)=>({name:e.name,value:e.value,message:e.validationMessage})))),contentType:'application/json'});}if(id)await cleanup(page,id,name);}
 });
}
test('@payment-terms list IDs search reset and download',async({page},info)=>{
 const pages=new Map<number,string[]>(),pending:Promise<void>[]=[];page.on('response',r=>{if(r.ok()&&r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0'+api)pending.push(r.json().then(b=>{pages.set(b.data.meta.current_page,b.data.collection.map((x:{id:number})=>String(x.id)));}));});
 const data=await open(page);const total=await complete(page);await Promise.all(pending);const ids=await page.getByRole('table').locator('tbody tr').evaluateAll(es=>es.map(e=>e.querySelector('td:nth-child(2)')?.textContent?.match(/#(\d+)/)?.[1]));expect(new Set(ids).size).toBe(total);expect(ids.slice().sort()).toEqual([...pages.values()].flat().sort());await info.attach('all-payment-term-ids',{body:JSON.stringify({total,ids}),contentType:'application/json'});
 await search(page,`NO-INDUSTRY-${Date.now()}`);await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();await search(page,'');await expect(page.getByRole('button',{name:new RegExp(`^\\d+/${data.meta.total}$`)})).toBeVisible();
 const downloads:Download[]=[];page.on('download',download=>downloads.push(download));const p=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1.0${api}/export`);
 await page.getByRole('button',{name:'Export',exact:true}).click();const response=await p;
 await info.attach('payment-term-export-response',{body:JSON.stringify({url:response.url(),status:response.status(),error:response.ok()?undefined:await response.text(),downloads:downloads.length}),contentType:'application/json'});
 expect(response.ok(),`Shipping method export must succeed; received HTTP ${response.status()}`).toBeTruthy();await expect.poll(()=>downloads.length).toBeGreaterThan(0);
 const download=downloads[0];expect(await download.failure()).toBeNull();const path=info.outputPath(download.suggestedFilename());await download.saveAs(path);expect((await stat(path)).size).toBeGreaterThan(0);await info.attach('payment-term-export',{path,contentType:'application/octet-stream'});
});








test('@payment-terms split percentages persist and removable row updates total',async({page})=>{
 const name=`PAY-E2E-SPLIT-${Date.now()}`;let id:string|undefined;
 try{
  id=await create(page,name);await edit(page,id,name);const d=page.getByRole('dialog');await expect(d.getByRole('combobox')).toHaveValue('Cash');await expect(d.locator('[name=percentage_0]')).toHaveValue('100');
  await d.locator('[name=percentage_0]').fill('40');await d.getByRole('button',{name:'Add payment type',exact:true}).click();
  await d.getByRole('combobox').nth(1).click();await page.getByRole('option',{name:'Credit',exact:true}).click();await d.locator('[name=percentage_1]').fill('60');await d.locator('[name=percentage_1]').blur();await d.getByRole('textbox',{name:'Days *',exact:true}).fill('30');
  await expect(d.getByText('100%',{exact:true})).toBeVisible();
  const saved=page.waitForResponse(r=>['PUT','PATCH','POST'].includes(r.request().method())&&new URL(r.url()).pathname==='/api/v1.0'+api+'/'+id);
  saved.catch(()=>{});await d.getByRole('button',{name:'Save',exact:true}).click();const response=await saved.catch(async error=>{await test.info().attach('split-save-form',{body:await d.innerText(),contentType:'text/plain'});throw error;});expect(response.ok()).toBeTruthy();await expect(d).toBeHidden();
  await edit(page,id,name);await expect(d.getByRole('combobox').nth(0)).toHaveValue('Cash');await expect(d.getByRole('combobox').nth(1)).toHaveValue('Credit');await expect(d.locator('[name=percentage_0]')).toHaveValue('40');await expect(d.locator('[name=percentage_1]')).toHaveValue('60');
  await d.locator('button:has(i.tabler-trash)').click();await expect(d.getByRole('combobox')).toHaveCount(1);await expect(d.getByText('40%',{exact:true})).toBeVisible();await d.getByRole('button',{name:'Cancel',exact:true}).click();
 }finally{if(test.info().status!==test.info().expectedStatus){await test.info().attach('payment-form-at-failure',{body:await page.locator('body').innerText(),contentType:'text/plain'});await test.info().attach('payment-invalid-controls',{body:JSON.stringify(await page.locator('input:invalid,textarea:invalid').evaluateAll(es=>es.map((e:HTMLInputElement)=>({name:e.name,value:e.value,message:e.validationMessage})))),contentType:'application/json'});}if(id)await cleanup(page,id,name);}
});





