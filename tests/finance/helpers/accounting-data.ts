import {costCenterType} from './cost-center-ui';
import {expect, Page, test} from '../../helpers/test';
import {openAccountingList} from './accounting-ui';

export const costCenterParent={name:'QA Accounting Parent',number:'987654'};
// Only creates the named QA prerequisite when absent, during the user's run.
// Existing financial accounts, employees and company settings are never replaced.
export async function ensureCostCenterParent(page:Page) {
  const route='/en/finance/accounting/cost-centers',api='/api/v1.0/finance/cost_centers';
  await openAccountingList(page,route,'/finance/cost_centers');
  const pending=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname===api&&new URL(r.url()).searchParams.get('search')===costCenterParent.name);
  await page.getByPlaceholder('Search',{exact:true}).fill(costCenterParent.name);
  const response=await pending;expect(response.ok()).toBeTruthy();
  const found=(await response.json()).data.collection.filter((r:any)=>(r.name??r.cost_center_name)===costCenterParent.name);
  if(found.length){expect(found).toHaveLength(1);expect(String(found[0].account_number)).toBe(costCenterParent.number);return;}
  await page.getByRole('button',{name:'Create',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await costCenterType(page).click();
  await page.getByRole('option',{name:'Primary',exact:true}).click();
  await dialog.locator('[name=single_account_number]').fill(costCenterParent.number);
  await dialog.locator('[name=name]').fill(costCenterParent.name);
  await dialog.locator('[name=notes]').fill('Retained QA parent for accounting automation.');
  const saving=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===api);
  await dialog.getByRole('button',{name:'Submit',exact:true}).click();
  const saved=await saving;const body=await saved.json();expect(saved.ok(),body.message).toBeTruthy();expect(body.data?.id).toBeTruthy();
  await test.info().attach('retained-qa-cost-center',{body:JSON.stringify({id:body.data.id,...costCenterParent}),contentType:'application/json'});
  await expect(dialog).toBeHidden();
}
