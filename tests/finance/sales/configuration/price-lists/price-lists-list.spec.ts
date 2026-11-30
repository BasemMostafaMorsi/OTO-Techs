import {test,expect} from '../../../../helpers/test';
import {login} from '../../../../helpers/auth';
import {openList} from '../../../../helpers/open-list';

test('price list first page matches source names dates budgets and statuses',async({page})=>{
 await login(page);
 const data=await openList(page,'/en/finance/sales-invoices/configuration/price-list','/price_lists');
 expect(data.collection.length).toBeLessThanOrEqual(data.meta.total);
 const rows=page.locator('tbody tr').filter({has:page.locator('input.MuiSwitch-input')});
 await expect(rows).toHaveCount(data.collection.length);
 for(const item of data.collection){
  const row=page.getByRole('row').filter({has:page.getByText('#'+item.id,{exact:true})});
  await expect(row).toHaveCount(1);
  await expect(row.getByText(item.name,{exact:true})).toBeVisible();
  const cells=row.getByRole('cell');
  await expect(cells.nth(4)).toHaveText(item.start_date);
  await expect(cells.nth(5)).toHaveText(item.end_date);
  expect(Number((await cells.nth(6).innerText()).replace(/,/g,''))).toBe(Number(item.budget));
  await expect(row.locator('input.MuiSwitch-input')).toBeChecked({checked:Number(item.status)===1});
 }
});

