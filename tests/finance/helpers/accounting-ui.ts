import {expect, Page, test} from '../../helpers/test';

const escape = (value:string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Names can be localized while the required marker stays outside the suffix.
export function accountingField(page:Page, name:string) {
  const label = /name/i.test(name)
    ? new RegExp('^'+escape(name.replace(/ \*$/, ''))+'(?: \\(en\\))?'+(name.endsWith(' *')?' \\*':'')+'$')
    : name;
  return page.getByRole('textbox', {name:label, exact:true});
}
export function accountingOption(page:Page, name:string) {
  return page.getByRole('option', {name:name==='Inactive' ? /^In\s*Active$/i : new RegExp('^'+escape(name)+'(?:\\s*#\\s*\\d+)?$')});
}
export async function openAccountingCreate(page:Page, route:string, api:string) {
  await openAccountingList(page, route, api);
  await page.getByRole('button',{name:'Create',exact:true}).click();
  await expect(page).toHaveURL(new RegExp(escape(route)+'/create(?:\\?|$)'));
}
export async function openAccountingList(page:Page, route:string, api:string) {
 for(let attempt=1;attempt<=2;attempt++){
  await page.goto('about:blank');
  let requested=false;
  const observe=(request:any)=>{if(request.method()==='GET'&&new URL(request.url()).pathname==='/api/v1.0'+api)requested=true;};
  page.on('request',observe);
  try{
  const pending=page.waitForResponse(r=>{
    const url=new URL(r.url());
    return r.request().method()==='GET' && url.pathname==='/api/v1.0'+api &&
      !url.searchParams.get('search') && ['1',null].includes(url.searchParams.get('page'));
  }).then(async response=>{expect(response.ok()).toBeTruthy();return (await response.json()).data;});
  const [data]=await Promise.all([pending,page.goto(route)]);
  await expect(page.getByRole('button',{name:new RegExp(`^\\d+/${data.meta.total}$`)})).toBeVisible();
  return data;
  }catch(error){
    await test.info().attach('accounting-list-readiness',{body:JSON.stringify({route,attempt,requested,error:String(error)}),contentType:'application/json'});
    if(attempt===2||requested||page.isClosed()||!(error instanceof Error)||error.name!=='TimeoutError')throw error;
    // Evidence: page shell loaded but no list request was sent. Retry navigation
    // once; never repeat a submitted mutation or an API failure.
    test.info().setTimeout(test.info().timeout+30_000);
  }finally{page.off('request',observe);}
 }
 throw new Error('Accounting list did not load: '+route);
}
export async function selectExistingAccountingOption(page:Page, field:string|RegExp) {
  const control=page.getByRole('combobox',{name:field,exact:typeof field==='string'});
  const option=page.getByRole('option').filter({hasNotText:/create new/i}).first();
  // Hydration can replace the control and close a dropdown opened too early.
  // Reopen only a closed dropdown; never toggle an already-open loading list.
  await expect.poll(async()=>{
    if(await control.getAttribute('aria-expanded')!=='true')await control.click();
    return option.isVisible();
  },{timeout:20000,message:`Options for ${field} must become visible in the opened dropdown`}).toBe(true);
  const selected=(await option.innerText()).trim();
  await option.click();
  // Multi-select keepers render chips and intentionally clear the input.
  await expect.poll(async()=>{
    if(await control.inputValue())return true;
    return control.evaluate((input,text)=>{
      const root=input.closest('.MuiInputBase-root');
      return Array.from(root?.querySelectorAll('.MuiChip-root')||[]).some(chip=>chip.textContent?.trim()===text);
    },selected);
  },{message:`Selected ${field} must remain in the input or selected chips`}).toBe(true);
  await page.keyboard.press('Escape');
}
