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
 await page.getByRole('button',{name:'Create',exact:true}).click();
 await expect(page.getByPlaceholder('Terms & conditions name',{exact:true})).toBeVisible();
});
test('required name and pages prevent empty submission',async({page})=>{
 const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/additional_items'))writes.push(r.url());});
 await page.getByRole('button',{name:'Submit',exact:true}).click();
 await expect(page.getByText('Name is required',{exact:true})).toBeVisible();
 await expect(page.getByText('Pages field is required',{exact:true})).toBeVisible();
 expect(writes).toEqual([]);
});
test('sales page choices support multiple selection and deselection',async({page})=>{
 const field=page.getByPlaceholder('Select pages',{exact:true});
 await field.click();
 await expect(page.getByRole('option')).toHaveText(['Sales Quotations','Sales Orders','Sales Invoices','Sales Return Invoices']);
 await page.getByRole('option',{name:'Sales Quotations',exact:true}).click();
 await field.click();
 await page.getByRole('option',{name:'Sales Orders',exact:true}).click();
 await field.click();
 await expect(page.getByRole('option',{name:'Sales Quotations',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(page.getByRole('option',{name:'Sales Orders',exact:true})).toHaveAttribute('aria-selected','true');
 await page.getByRole('option',{name:'Sales Orders',exact:true}).click();
 await field.click();
 await expect(page.getByRole('option',{name:'Sales Orders',exact:true})).toHaveAttribute('aria-selected','false');
 await expect(page.getByRole('option',{name:'Sales Quotations',exact:true})).toHaveAttribute('aria-selected','true');
});

test('owned terms create edit page assignments and delete persist',async({page},info)=>{
 test.setTimeout(180000);
 const name='TERMS-E2E-'+Date.now();let id:number|undefined;let deleted=false;
 const field=page.getByPlaceholder('Terms & conditions name',{exact:true});
 const pages=page.getByPlaceholder('Select pages',{exact:true});
 const mutate=(method:string)=>page.waitForResponse(r=>r.request().method()===method&&new URL(r.url()).pathname==='/api/v1.0/additional_items'+(method==='POST'?'':'/'+id));
 const remove=async()=>{await page.goto(base+'/edit/'+id);await expect(field).toHaveValue(new RegExp('^'+name));await page.getByRole('button',{name:'Delete',exact:true}).click();const p=mutate('DELETE');await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();const r=await p;expect(r.ok()).toBeTruthy();deleted=true;};
 try{
  await field.fill(name);await page.getByPlaceholder('Description',{exact:true}).fill('Original automation description');
  await pages.click();await page.getByRole('option',{name:'Sales Quotations',exact:true}).click();await page.keyboard.press('Escape');
  let pending=mutate('POST');await page.getByRole('button',{name:'Submit',exact:true}).click();let response=await pending;const body=await response.json();id=body.data?.id;expect(response.ok()).toBeTruthy();expect(id).toBeTruthy();
  await page.goto(base+'/edit/'+id);await expect(field).toHaveValue(name);
  await expect(page.getByPlaceholder('Description',{exact:true})).toHaveValue('Original automation description');
  await field.fill(name+'-EDIT');await page.getByPlaceholder('Description',{exact:true}).fill('Updated automation description');
  await pages.click();await expect(page.getByRole('option',{name:'Sales Quotations',exact:true})).toHaveAttribute('aria-selected','true');await page.getByRole('option',{name:'Sales Orders',exact:true}).click();await page.keyboard.press('Escape');
  pending=mutate('PUT');await page.getByRole('button',{name:'Save',exact:true}).click();response=await pending;expect(response.ok()).toBeTruthy();
  await page.goto(base+'/edit/'+id);await expect(field).toHaveValue(name+'-EDIT');await expect(page.getByPlaceholder('Description',{exact:true})).toHaveValue('Updated automation description');
  await pages.click();for(const label of ['Sales Quotations','Sales Orders'])await expect(page.getByRole('option',{name:label,exact:true})).toHaveAttribute('aria-selected','true');await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();await page.reload();await expect(field).toHaveValue(name+'-EDIT');
  await remove();await page.goto(base);await page.getByPlaceholder('Search',{exact:true}).fill(name);await expect(page.getByRole('button',{name:'0/0',exact:true})).toBeVisible();
 }catch(error){await info.attach('primary-error',{body:String(error),contentType:'text/plain'});throw error;}
 finally{if(id&&!deleted)await remove();}
});

