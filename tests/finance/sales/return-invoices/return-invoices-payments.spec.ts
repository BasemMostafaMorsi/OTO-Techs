import {test,expect} from '../../../helpers/test';
import {login} from '../../../helpers/auth';

test.beforeEach(async({page})=>{
  await login(page);
  await page.goto('/en/finance/sales-invoices/return-invoices/create');
  await expect.poll(async()=>{
    if(!await page.getByRole('combobox',{name:'Select Type',exact:true}).isVisible())await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
    return page.getByRole('combobox',{name:'Select Type',exact:true}).isVisible();
  },{message:'Payment tab remains selected after form initialization',timeout:45000}).toBe(true);
});

test.afterEach(async({page},info)=>{
  const path=`artifacts/return-payment-${info.title.replace(/[^a-z0-9]+/gi,'-')}.png`;
  await page.screenshot({path,fullPage:true});
  await info.attach('payment-screen',{path,contentType:'image/png'});
});

for(const [method,field] of [['Cash','Select Treasury'],['Bank Transfer','Select Bank']] as const){
  test(`${method} exposes its account selector and switching to Credit removes it`,async({page})=>{
    const type=page.getByRole('combobox',{name:'Select Type',exact:true});
    await type.click();await page.getByRole('option',{name:method,exact:true}).click();
    await expect(type).toHaveValue(method);
    await expect(page.getByRole('combobox',{name:field,exact:true})).toBeVisible();
    await type.click();await page.getByRole('option',{name:'Credit',exact:true}).click();
    await expect(type).toHaveValue('Credit');
    await expect(page.getByRole('combobox',{name:field,exact:true})).toBeHidden();
  });
}

test('payment type options include supported methods and selection survives tab navigation',async({page})=>{
  const type=page.getByRole('combobox',{name:'Select Type',exact:true});
  await type.click();
  for(const name of ['Cash','Credit','Bank Transfer','Discount Allowed'])await expect(page.getByRole('option',{name,exact:true})).toBeVisible();
  await page.getByRole('option',{name:'Discount Allowed',exact:true}).click();
  const amount=page.getByRole('spinbutton',{name:'0',exact:true});
  await amount.fill('0.3');await amount.blur();
  await page.getByRole('tab',{name:'Items',exact:true}).click();
  await page.getByRole('tab',{name:'Payment methods',exact:true}).click();
  await expect(type).toHaveValue('Discount Allowed');
  await expect.poll(async()=>Number(await amount.inputValue())).toBe(0.3);
});
