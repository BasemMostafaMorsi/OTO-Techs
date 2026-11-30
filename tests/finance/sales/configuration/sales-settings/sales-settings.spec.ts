import {test,expect} from '../../../../helpers/test';
import {login} from '../../../../helpers/auth';
const path='/en/finance/sales-invoices/configuration/setting';
test.beforeEach(async({page})=>{await login(page);await page.goto('about:blank');await page.goto(path);await expect(page.getByRole('button',{name:'Add',exact:true})).toBeVisible();});

test('special field rejects missing name type and required selection',async({page})=>{
 await page.getByRole('button',{name:'Add',exact:true}).click();
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 for(const text of ['Name field is required','Type field is required','Required field is required'])await expect(page.getByText(text,{exact:true})).toBeVisible();
 await expect(page.getByPlaceholder('Name',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(page.getByPlaceholder('Name',{exact:true})).toHaveCount(0);
});

test('cancel new special field preserves existing configuration after reload',async({page})=>{
 const table=page.getByRole('table');
 await expect(table).toBeVisible();
 const before=await table.innerText();
 await page.getByRole('button',{name:'Add',exact:true}).click();
 const name='SALES-SETTING-CANCEL-'+Date.now();
 await page.getByPlaceholder('Name',{exact:true}).fill(name);
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(table).toHaveText(before,{useInnerText:true});
 await page.reload();
 await expect(table).toHaveText(before,{useInnerText:true});
 await expect(page.getByText(name,{exact:true})).toHaveCount(0);
});


test('optional return invoice field create edit delete persists after reload',async({page},info)=>{
 test.setTimeout(180000);
 const name='SALES-E2E-'+Date.now();const edited=name+'-EDIT';
 const open=async()=>{await page.reload();await page.getByRole('tab',{name:'Return invoices',exact:true}).click();await expect(page.getByRole('button',{name:'Add',exact:true})).toBeVisible();};
 const row=()=>page.getByRole('row').filter({hasText:name});
 const save=async()=>{const pending=page.waitForResponse(r=>['POST','PUT'].includes(r.request().method())&&/\/inventory\/inventory_special_fields(?:\/\d+)?$/.test(new URL(r.url()).pathname));await page.getByRole('button',{name:'Save',exact:true}).click();const r=await pending;await info.attach('settings-save',{body:await r.body(),contentType:'application/json'});expect(r.ok()).toBeTruthy();};
 await page.getByRole('tab',{name:'Return invoices',exact:true}).click();
 try{
  await page.getByRole('button',{name:'Add',exact:true}).click();
  await page.getByPlaceholder('Name',{exact:true}).fill(name);
  await page.getByRole('combobox').nth(0).click();await page.getByRole('option',{name:'Text',exact:true}).click();
  await page.getByRole('combobox').nth(1).click();await page.getByRole('option',{name:'No',exact:true}).click();
  await page.getByRole('button',{name:'Submit',exact:true}).click();await save();await open();
  await expect(row().getByText(name,{exact:true})).toBeVisible();
  await expect(row().getByText('text',{exact:true})).toBeVisible();
  await expect(row().getByText('No',{exact:true})).toBeVisible();
  await row().locator('button:has(i.tabler-edit)').click();
  await page.getByPlaceholder('Name',{exact:true}).fill(edited);
  await expect(page.getByRole('combobox').nth(0)).toBeDisabled();await expect(page.getByRole('combobox').nth(0)).toHaveValue('Text');
  await page.getByRole('button',{name:'Submit',exact:true}).click();await save();await open();
  await expect(row().getByText(edited,{exact:true})).toBeVisible();
  await expect(row().getByText('text',{exact:true})).toBeVisible();
  await row().locator('button:has(i.tabler-trash)').click();await save();await open();
  await expect(row()).toHaveCount(0);
 }finally{
  // Reload persisted state and remove only this test's field; retain primary failure evidence.
  if(info.status!==info.expectedStatus)await info.attach('primary-state',{body:await page.locator('body').innerText(),contentType:'text/plain'});
  await open();
  if(await row().count()){await row().locator('button:has(i.tabler-trash)').click();await save();await open();await expect(row()).toHaveCount(0);}
 }
});


