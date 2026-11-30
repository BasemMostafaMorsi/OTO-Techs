import {test,expect} from '../../../../helpers/test';
import {login} from '../../../../helpers/auth';
import {openList} from '../../../../helpers/open-list';
const base='/en/finance/sales-invoices/configuration/price-list';
test.beforeEach(async({page})=>{test.setTimeout(120000);await login(page);await openList(page,base,'/price_lists');await page.getByRole('button',{name:'Create',exact:true}).click();await page.getByRole('tab',{name:'Price List information',exact:true}).click();await expect(page.getByRole('tab',{name:'Price List information',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('radio',{name:'All Customers',exact:true})).toBeChecked();});
test.afterEach(async({page},info)=>{const screenshot=await page.screenshot({fullPage:true});await info.attach('price-list-screen',{body:screenshot,contentType:'image/png'});});
test('required name budget and dates reject empty save',async({page})=>{
 const writes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/price_lists'))writes.push(r.url());});
 await page.getByRole('button',{name:'Save',exact:true}).click();
 for(const message of ['Name is required','Budget must be greater than 0','start and end date are required'])await expect(page.getByText(message,{exact:true})).toBeVisible();expect(writes).toEqual([]);
});
for(const [kind,field] of [['Classification','Classification'],['Special Customers','Customer'],['Category','Category']]){
 test(`audience ${kind} reveals selector and All Customers removes it`,async({page})=>{
 await page.getByRole('radio',{name:kind,exact:true}).check();await expect(page.getByPlaceholder(field,{exact:true})).toBeVisible();
 await page.getByRole('radio',{name:'All Customers',exact:true}).check();await expect(page.getByPlaceholder(field,{exact:true})).toHaveCount(0);
 });
}
test('zero and negative budgets are rejected',async({page})=>{
 await page.getByPlaceholder('Name',{exact:true}).fill('PRICE-E2E-INVALID');
 for(const value of ['0','-1']){await page.locator('[name=budget]').fill(value);await page.getByRole('button',{name:'Save',exact:true}).click();await expect(page.getByText('Budget must be greater than 0',{exact:true})).toBeVisible();}
});





test('item price addition and information persist across tabs without saving',async({page})=>{
 const name='PRICE-E2E-UNSAVED';
 await page.getByPlaceholder('Name',{exact:true}).fill(name);
 await page.locator('[name=budget]').fill('1000');
 const dates=page.getByPlaceholder('DD/MM/YYYY DD/MM/YYYY',{exact:true});
 await dates.click();
 // The date input opens an rs-picker popup (not react-datepicker): days are
 // gridcells named "DD Mon YYYY" and the popup has its own Submit.
 const now=new Date();
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Africa/Cairo',day:'2-digit',month:'short',year:'numeric'}).formatToParts(now);
 const pick=(k:string)=>parts.find(p=>p.type===k)?.value;
 const day=page.getByRole('gridcell',{name:`${pick('day')} ${pick('month')} ${pick('year')}`,exact:true});
 await day.click();await day.click();
 await page.getByTestId('picker-popup').getByRole('button',{name:'Submit',exact:true}).click();
 await expect(page.getByTestId('picker-popup')).toBeHidden();
 await expect(dates).not.toHaveValue('');
 const selectedDates=await dates.inputValue();
 await expect(page.getByPlaceholder('Name',{exact:true})).toHaveValue(name);
 await expect(page.locator('[name=budget]')).toHaveValue('1000');
 await page.getByRole('tab',{name:'Items details',exact:true}).click();
 const price=page.locator('input[name="price_list_products.0.price"]');
 const adjustment=page.locator('input[name="price_list_products.0.discount"]');
 const finalPrice=page.locator('input[name="price_list_products.0.final_price"]');
 await expect(price).toBeVisible();
 const row=page.getByRole('row').filter({has:price});
 await expect(row.getByRole('combobox').nth(1)).toHaveValue('Add');
 await expect(row.getByRole('combobox').nth(2)).toHaveValue('Value');
 await price.fill('100');await adjustment.fill('10');await adjustment.press('Tab');
 await expect.poll(async()=>Number((await finalPrice.inputValue()).replace(/,/g,''))).toBe(110);
 await page.getByRole('tab',{name:'Price List information',exact:true}).click();
 await expect(page.getByPlaceholder('Name',{exact:true})).toHaveValue(name);
 await expect(page.locator('[name=budget]')).toHaveValue('1000');
 await expect(dates).toHaveValue(selectedDates);
 await page.getByRole('tab',{name:'Items details',exact:true}).click();
 await expect(price).toHaveValue('100');await expect(adjustment).toHaveValue('10');
 await expect.poll(async()=>Number((await finalPrice.inputValue()).replace(/,/g,''))).toBe(110);
});







