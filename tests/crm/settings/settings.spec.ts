import {test as base, expect, Page} from '../../helpers/test';
import {login} from '../../helpers/auth';

let state: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
const test=base.extend({storageState:async({},use)=>{await use(state);}});

type Cfg={
 name:string; path:string; endpoint:string; dialogTitle:string;
 descPlaceholder:string|null; liveNames:string[]; hasStatus:boolean;
 // 'menu' rows (types/goals): eye + trash + more-menu (Preview/Status/Edit/Delete),
 // status as text. 'toggle' rows (T&C): inline MUI Switch + pencil edit + trash.
 rowKind:'menu'|'toggle';
};
const pages:Cfg[]=[
 {name:'Visit types',path:'/en/sales/settings/visitTypes',endpoint:'/api/v1.0/sales/visit_types',dialogTitle:'Add Visit Type',descPlaceholder:'Type note',liveNames:['Client Location','Phone Call','Company Location','Project Location'],hasStatus:true,rowKind:'menu'},
 {name:'Visit goals',path:'/en/sales/settings/visitGoals',endpoint:'/api/v1.0/sales/visit_goals',dialogTitle:'Add Visit Goal',descPlaceholder:'Goal note',liveNames:['Regular follow up','Open a new client','Quote follow-up','Collection','Project visit'],hasStatus:true,rowKind:'menu'},
 {name:'Terms & Conditions',path:'/en/sales/settings/terms-conditions',endpoint:'/api/v1.0/terms_conditions',dialogTitle:'Create',descPlaceholder:null,liveNames:[],hasStatus:false,rowKind:'toggle'},
];

const rows=(page:Page)=>page.locator('table tbody tr');
// Terms & Conditions records have no top-level `name` — it lives under
// translate_lang.name (with description as HTML). Visit types/goals use `name`.
const displayName=(r:any)=>r.name??r.translate_lang?.name??'';
const rowFor=(page:Page,name:string)=>rows(page).filter({hasText:name});
const pagination=(page:Page)=>page.getByRole('button',{name:/^\d+\/\d+$/}).first();

async function apiGet(page:Page,url:string){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 const headers={'X-Tenant':'kkk','Authorization':`Bearer ${token}`};
 try{
  const res=await page.request.get(`https://apitenant.ototechs.com${url}`,{headers,timeout:60000});
  return res.json();
 }catch{
  // Transient tenant slowness (a single GET has stalled >60 s before): one retry.
  await page.waitForTimeout(2000);
  const res=await page.request.get(`https://apitenant.ototechs.com${url}`,{headers,timeout:60000});
  return res.json();
 }
}
async function apiDelete(page:Page,url:string){
 const token=(await page.context().cookies()).find(c=>c.name==='auth-token')?.value;
 return page.request.delete(`https://apitenant.ototechs.com${url}`,{headers:{'X-Tenant':'kkk','Authorization':`Bearer ${token}`},timeout:60000});
}
async function openPage(page:Page,cfg:Cfg){
 await page.goto(cfg.path,{waitUntil:'domcontentloaded'});
 await expect(pagination(page)).toBeVisible({timeout:60000});
 // The pagination label ("0/0") renders while the table is still a loading
 // spinner — wait for the table headers before reading headers/rows.
 await expect(page.getByRole('columnheader',{name:'Name'})).toBeVisible({timeout:60000});
 // The settings tables render rows slowly; wait for the first live name,
 // or (empty T&C list) for the search box to be ready.
 if(cfg.liveNames.length)await expect(page.getByText(cfg.liveNames[0])).toBeVisible({timeout:60000});
 else await expect(page.getByPlaceholder('Search')).toBeVisible({timeout:30000});
 await page.waitForTimeout(1000);
}
async function listRecords(page:Page,cfg:Cfg){
 const data=await apiGet(page,`${cfg.endpoint}?limit=50&page=1`);
 return data.data.collection as any[];
}
async function openCreate(page:Page){
 await page.getByRole('button',{name:'Create',exact:true}).click();
 const dlg=page.locator('[role="dialog"]').last();
 await expect(dlg).toBeVisible({timeout:15000});
 return dlg;
}
async function closeDialog(page:Page){
 const dlg=page.locator('[role="dialog"]').last();
 const cancel=dlg.getByRole('button',{name:'Cancel',exact:true});
 if(await cancel.count())await cancel.click();
 else await page.keyboard.press('Escape');
 await expect(page.locator('[role="dialog"]')).toHaveCount(0,{timeout:10000});
}
async function setStatus(page:Page,row:any,target:'Active'|'In Active'){
 await row.hover();
 await page.waitForTimeout(800);
 await row.getByRole('button',{name:'more',exact:true}).click();
 await page.waitForTimeout(1200);
 await page.locator('li[role="menuitem"]:visible').filter({hasText:/^Status$/}).first().click();
 const dlg=page.locator('[role="dialog"]').last();
 await expect(dlg.getByText('Change Status')).toBeVisible({timeout:15000});
 await dlg.locator('[role="combobox"]').click();
 // The select popup (#menu-is_active) is a fixed-position MUI Menu whose
 // container reports itself hidden — wait for the option text instead.
 // Options are "Active" / "In Active" (with a space).
 const option=page.locator('#menu-is_active').getByText(target,{exact:true});
 await expect(option).toBeVisible({timeout:15000});
 // BUG 34 re-check (2026-12-05, WITHDRAWN — not a bug): clicking the option
 // the instant it becomes visible, during the MUI Menu open transition, never
 // registers the pick (PUT sends the original is_active). Waiting ~2 s for the
 // menu to settle makes the SAME element click work (PUT sends the new value
 // as a string, row flips) — verified on TEST #23/#25 and live #1.
 await page.waitForTimeout(2000);
 await option.click();
 await page.waitForTimeout(800);
 const change=dlg.locator('button[type="submit"]');
 await change.click();
 await expect(page.locator('[role="dialog"]')).toHaveCount(0,{timeout:15000});
 await page.waitForTimeout(1500);
}

test.beforeAll(async({browser})=>{
 const page=await browser.newPage({baseURL:process.env.BASE_URL});
 try{await login(page);state=await page.context().storageState();}finally{await page.close();}
});

test.describe('CRM settings',()=>{
 test.describe.configure({timeout:180000});
for(const cfg of pages){
 test(cfg.name+': list headers and record data match the API',async({page})=>{
  await openPage(page,cfg);
  const records=await listRecords(page,cfg);
  await expect(pagination(page)).toHaveText(new RegExp(`^${records.length}/${records.length}$`));
  // Headers can momentarily read as [] while the table remounts — wait for the
  // full header set (checkbox + Name + Status [+ Description] + Action) first.
  await expect(page.getByRole('columnheader')).toHaveCount(cfg.descPlaceholder?5:4,{timeout:30000});
  const headers=await page.getByRole('columnheader').allTextContents();
  const names=headers.map(h=>h.trim());
  expect(names).toContain('Name');
  expect(names).toContain('Status');
  expect(names).toContain('Action');
  if(cfg.descPlaceholder)expect(names).toContain('Description');
  if(records.length===0){
   // An empty list renders one "No data available" row instead of data rows.
   await expect(rows(page)).toHaveCount(1);
   await expect(rows(page).first()).toContainText('No data available');
  }else{
   await expect(rows(page)).toHaveCount(records.length);
  }
  for(const r of records){
   const row=rowFor(page,displayName(r));
   await expect(row).toHaveCount(1);
   const cells=await row.locator('td').allTextContents();
   expect(cells[1]).toContain(displayName(r));
   expect(cells[1]).toContain('#'+r.id);
   expect(cells[2].trim()).toBe(r.is_active?'Active':'In Active');
   if(cfg.descPlaceholder)expect(cells[3].trim()).toBe(r.description??'');
  }
 });

 test(cfg.name+': nonexistent search returns no rows',async({page})=>{
  await openPage(page,cfg);
  const before=await listRecords(page,cfg);
  const resp=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===new URL(cfg.endpoint,'https://x').pathname&&!!u.searchParams.get('search');},{timeout:30000}).catch(()=>null);
  await page.getByPlaceholder('Search').fill('zzz-no-such-record');
  await resp;
  await page.waitForTimeout(1500);
  // A search with no matches renders a single "No data available" row.
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('No data available');
  await expect(pagination(page)).toHaveText(/^0\/0$/);
  for(const n of before.map((r:any)=>displayName(r)))await expect(page.getByText(n)).toHaveCount(0);
 });

 if(cfg.liveNames.length){
  test(cfg.name+': existing search matches by name',async({page})=>{
   await openPage(page,cfg);
   const target=cfg.liveNames[1];
   const resp=page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname===new URL(cfg.endpoint,'https://x').pathname&&u.searchParams.get('search')===target;},{timeout:30000}).catch(()=>null);
   await page.getByPlaceholder('Search').fill(target);
   await resp;
   await page.waitForTimeout(1500);
   await expect(rows(page)).toHaveCount(1);
   await expect(rowFor(page,target)).toHaveCount(1);
  });
 }

 test(cfg.name+': blank create shows Name is required and sends no request',async({page})=>{
  await openPage(page,cfg);
  let posts=0;
  page.on('request',r=>{try{if(r.method()!=='GET'&&new URL(r.url()).pathname.startsWith('/api/v1.0/'))posts++;}catch{}});
  const dlg=await openCreate(page);
  await expect(dlg.getByText(cfg.dialogTitle)).toBeVisible();
  await dlg.getByRole('button',{name:'Submit',exact:true}).click();
  await page.waitForTimeout(1500);
  await expect(dlg.getByText('Name is required')).toBeVisible();
  expect(posts,'blank Submit must send no request').toBe(0);
  await closeDialog(page);
  await expect(pagination(page)).toBeVisible();
 });

 test(cfg.name+': cancel create leaves totals unchanged',async({page})=>{
  await openPage(page,cfg);
  const before=await listRecords(page,cfg);
  let posts=0;
  page.on('request',r=>{try{if(r.method()!=='GET'&&new URL(r.url()).pathname.startsWith('/api/v1.0/'))posts++;}catch{}});
  const dlg=await openCreate(page);
  await dlg.locator('input[name="name"]').fill('TEST-CANCEL-'+Date.now().toString().slice(-6));
  await closeDialog(page);
  expect(posts,'cancelled create must send no request').toBe(0);
  const after=await listRecords(page,cfg);
  expect(after.length).toBe(before.length);
  await expect(pagination(page)).toHaveText(new RegExp(`^${before.length}/${before.length}$`));
 });

 if(cfg.liveNames.length){
 test(cfg.name+': preview opens the update dialog with the live record prefilled',async({page})=>{
  await openPage(page,cfg);
  const row=rowFor(page,cfg.liveNames[0]);
  await row.hover();
  await page.waitForTimeout(800);
  await row.getByRole('button',{name:'more',exact:true}).click();
  await page.waitForTimeout(1200);
  await page.locator('li[role="menuitem"]:visible').filter({hasText:/^Preview$/}).first().click();
  const dlg=page.locator('[role="dialog"]').last();
  await expect(dlg.getByText(/Update/)).toBeVisible({timeout:15000});
  await expect(dlg.locator('input[name="name"]')).toHaveValue(cfg.liveNames[0]);
  await closeDialog(page);
 });
 }

 test(cfg.name+': owned create edit delete lifecycle',async({page})=>{
  await openPage(page,cfg);
  const stamp=Date.now().toString().slice(-6);
  const name='TEST-'+cfg.name.replace(/[^A-Za-z]/g,'').slice(0,4).toUpperCase()+'-'+stamp;
  const desc='TEST description '+stamp;
  const before=await listRecords(page,cfg);
  // CREATE
  const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===new URL(cfg.endpoint,'https://x').pathname,{timeout:30000});
  const dlg=await openCreate(page);
  await dlg.locator('input[name="name"]').fill(name);
  if(cfg.descPlaceholder)await dlg.locator(`textarea[placeholder="${cfg.descPlaceholder}"]`).fill(desc);
  await dlg.getByRole('button',{name:'Submit',exact:true}).click();
  const createResp=await created;
  expect(createResp.status(),'create POST must return 200').toBe(200);
  await expect(page.getByText(name)).toBeVisible({timeout:30000});
  const afterCreate=await listRecords(page,cfg);
  expect(afterCreate.length).toBe(before.length+1);
  const owned=afterCreate.find((r:any)=>displayName(r)===name);
  expect(owned,'created record must appear in the list API (the feed the CRM lists read)').toBeTruthy();
  expect(owned.is_active).toBe(1);
  if(cfg.descPlaceholder)expect(owned.description).toBe(desc);
  const row=rowFor(page,name);
  await expect(row).toHaveCount(1);
  // EDIT: via the row menu (types/goals) or the pencil button (T&C)
  await row.hover();
  await page.waitForTimeout(800);
  if(cfg.rowKind==='menu'){
   await row.getByRole('button',{name:'more',exact:true}).click();
   await page.waitForTimeout(1200);
   await page.locator('li[role="menuitem"]:visible').filter({hasText:/^Edit$/}).first().click();
  }else{
   await row.locator('td').last().locator('button').nth(0).click();
  }
  const edlg=page.locator('[role="dialog"]').last();
  await expect(edlg.getByText(/Update/)).toBeVisible({timeout:15000});
  await expect(edlg.locator('input[name="name"]')).toHaveValue(name);
  const editedName=name+'-EDITED';
  await edlg.locator('input[name="name"]').fill(editedName);
  if(cfg.descPlaceholder)await edlg.locator(`textarea[placeholder="${cfg.descPlaceholder}"]`).fill(desc+' edited');
  const updated=page.waitForResponse(r=>['PUT','PATCH'].includes(r.request().method())&&new URL(r.url()).pathname.includes(new URL(cfg.endpoint,'https://x').pathname),{timeout:30000});
  await edlg.getByRole('button',{name:'Submit',exact:true}).click();
  const updateResp=await updated;
  expect(updateResp.status(),'update must return 200').toBe(200);
  await expect(page.getByText(editedName)).toBeVisible({timeout:30000});
  const afterEdit=(await listRecords(page,cfg)).find((r:any)=>displayName(r)===editedName);
  expect(afterEdit,'edited record must be in the list API').toBeTruthy();
  if(cfg.descPlaceholder)expect(afterEdit.description).toBe(desc+' edited');
  // CANCEL DELETE retains the record
  const editRow=rowFor(page,editedName);
  let deletes=0;
  page.on('request',r=>{try{if(r.method()==='DELETE'&&new URL(r.url()).pathname.startsWith('/api/v1.0/'))deletes++;}catch{}});
  await editRow.hover();
  await page.waitForTimeout(800);
  await editRow.locator('td').last().locator('button').nth(1).click();
  const ddlg=page.locator('[role="dialog"]').last();
  await expect(ddlg.getByText(/Are you sure to delete/)).toBeVisible({timeout:15000});
  await ddlg.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.waitForTimeout(1500);
  expect(deletes,'cancelled delete must send no DELETE').toBe(0);
  await expect(rowFor(page,editedName)).toHaveCount(1);
  // DELETE via trash confirm
  const deleted=page.waitForResponse(r=>r.request().method()==='DELETE'&&new URL(r.url()).pathname.includes(new URL(cfg.endpoint,'https://x').pathname),{timeout:30000});
  await editRow.hover();
  await page.waitForTimeout(800);
  await editRow.locator('td').last().locator('button').nth(1).click();
  const ddlg2=page.locator('[role="dialog"]').last();
  await expect(ddlg2.getByText(/Are you sure to delete/)).toBeVisible({timeout:15000});
  await ddlg2.getByRole('button',{name:'Delete',exact:true}).click();
  const deleteResp=await deleted;
  expect(deleteResp.status(),'delete must return 200').toBe(200);
  await expect(page.getByText(editedName)).toHaveCount(0,{timeout:30000});
  const afterDelete=await listRecords(page,cfg);
  expect(afterDelete.length).toBe(before.length);
  expect(afterDelete.find((r:any)=>displayName(r)===editedName)).toBeUndefined();
 });

 if(cfg.hasStatus){
  test(cfg.name+': status change to In Active persists',async({page})=>{
   await openPage(page,cfg);
   const stamp=Date.now().toString().slice(-6);
   const name='TEST-'+cfg.name.replace(/[^A-Za-z]/g,'').slice(0,4).toUpperCase()+'-ST-'+stamp;
   const before=await listRecords(page,cfg);
   const dlg=await openCreate(page);
   await dlg.locator('input[name="name"]').fill(name);
   await dlg.getByRole('button',{name:'Submit',exact:true}).click();
   await expect(page.getByText(name)).toBeVisible({timeout:30000});
   const row=rowFor(page,name);
   try{
    await setStatus(page,row,'In Active');
    await expect(row.locator('td').nth(2)).toHaveText('In Active');
    const inact=(await listRecords(page,cfg)).find((r:any)=>displayName(r)===name);
    expect(inact.is_active,'status change must persist is_active=0').toBe(0);
   }finally{
    // Always remove the owned record, even when the status assertion fails.
    try{
     const delRow=rowFor(page,name);
     if(await delRow.count()){
      await delRow.hover();
      await page.waitForTimeout(800);
      await delRow.locator('td').last().locator('button').nth(1).click();
      const ddlg=page.locator('[role="dialog"]').last();
      await expect(ddlg.getByText(/Are you sure to delete/)).toBeVisible({timeout:15000});
      await ddlg.getByRole('button',{name:'Delete',exact:true}).click();
      await page.waitForTimeout(3000);
     }
    }catch{}
   }
   const after=await listRecords(page,cfg);
   expect(after.length).toBe(before.length);
   expect(after.find((r:any)=>displayName(r)===name)).toBeUndefined();
  });
 }

 if(cfg.rowKind==='toggle'){
  test(cfg.name+': status toggle persists',async({page})=>{
   await openPage(page,cfg);
   const stamp=Date.now().toString().slice(-6);
   const name='TEST-TERM-TG-'+stamp;
   const before=await listRecords(page,cfg);
   const dlg=await openCreate(page);
   await dlg.locator('input[name="name"]').fill(name);
   await dlg.getByRole('button',{name:'Submit',exact:true}).click();
   await expect(page.getByText(name)).toBeVisible({timeout:30000});
   const row=rowFor(page,name);
   const sw=()=>row.locator('td').nth(2).locator('.MuiSwitch-switchBase');
   try{
    await sw().click();
    await page.waitForTimeout(3000);
    await expect(sw()).not.toHaveClass(/Mui-checked/);
    const off=(await listRecords(page,cfg)).find((r:any)=>displayName(r)===name);
    expect(off.is_active,'toggle off must persist is_active=0').toBe(0);
    await sw().click();
    await page.waitForTimeout(3000);
    await expect(sw()).toHaveClass(/Mui-checked/);
    const on=(await listRecords(page,cfg)).find((r:any)=>displayName(r)===name);
    expect(on.is_active,'toggle on must persist is_active=1').toBe(1);
   }finally{
    try{
     const delRow=rowFor(page,name);
     if(await delRow.count()){
      await delRow.hover();
      await page.waitForTimeout(800);
      await delRow.locator('td').last().locator('button').nth(1).click();
      const ddlg=page.locator('[role="dialog"]').last();
      await expect(ddlg.getByText(/Are you sure to delete/)).toBeVisible({timeout:15000});
      await ddlg.getByRole('button',{name:'Delete',exact:true}).click();
      await page.waitForTimeout(3000);
     }
    }catch{}
   }
   const after=await listRecords(page,cfg);
   expect(after.length).toBe(before.length);
   expect(after.find((r:any)=>displayName(r)===name)).toBeUndefined();
  });
 }
}
});
