import { test, expect } from '../../../helpers/test';
import { login } from '../../../helpers/auth';
import { openList } from '../../../helpers/open-list';

test.describe('Material Request conversion', () => {
  test('@smoke product data is populated in a Purchase Order', async ({ page }) => {
    test.setTimeout(180_000);
    let requestId:number|undefined;
    let primaryError=false;

    const now = new Date();
    const date = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(
      now.getDate(),
    ).padStart(2, '0')}/${now.getFullYear()}`;
    const reuseId=process.env.MATERIAL_REQUEST_ID;
    const description = process.env.MATERIAL_REQUEST_DESCRIPTION ?? `AUTO material request ${Date.now()}`;

    await login(page);
    await openList(page,'/en/finance/inventory/inventory-managment/products-services','/inventory/products');
    const productSearch=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0/inventory/products'&&new URL(r.url()).searchParams.get('search')==='gold');
    await page.getByPlaceholder('Search',{exact:true}).fill('gold');
    const searchResponse=await productSearch;
    expect(searchResponse.ok()).toBeTruthy();
    const searchBody=await searchResponse.json().catch(()=>null);
    const goldRecord=(searchBody?.data?.collection??[]).find((p:any)=>(p?.product_translates?.[0]?.name??p?.name)==='gold')??(searchBody?.data?.collection??[])[0];
    const goldCode=goldRecord?.sku??goldRecord?.code??'P-0006';
    await page.getByRole('row').filter({hasText:'#'+goldCode}).getByText('gold',{exact:true}).click();
    const sourceUnit = page.getByRole('combobox', {name:'Unit of measure *',exact:true});
    await expect(sourceUnit).not.toHaveValue('');
    const expectedUnit = await sourceUnit.inputValue();
    await test.info().attach('source-product-unit', {body:JSON.stringify({product:'gold',unit:expectedUnit}),contentType:'application/json'});
    if(reuseId){
      requestId=Number(reuseId);expect(Number.isSafeInteger(requestId)&&requestId>0).toBeTruthy();
      expect(description).toMatch(/^AUTO material request \d+$/);
      await page.goto('/en/finance/purchase-invoices/request-material/edit/'+requestId);
      await expect(page.locator('textarea[name=description]')).toHaveValue(description);
    }
    try{
    if(!reuseId){
    await page.goto('/en/finance/purchase-invoices/request-material/create');

    await page.locator('input[placeholder="MM/DD/YYYY"]').fill(date);
    await page.locator('input[placeholder="MM/DD/YYYY"]').press('Escape');
    await page.locator('textarea[name="description"]').fill(description);

    const product = page.getByRole('combobox',{name:'Select Product',exact:true});
    await product.fill('gold');
    await page.getByRole('option').filter({ hasText: /gold/i }).first().click();
    await page.locator('input[name="quantity_0"]').fill('20');

    await page.getByRole('button', { name: 'Submit' }).click();
    const saveResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().includes('/purchase_material_requests'),
    );
    await page.getByRole('menuitem',{name:'New',exact:true}).click();

    const saveResponse = await saveResponsePromise;
    const saved = await saveResponse.json();
    requestId = saved.data?.id;
    expect(saveResponse.ok()).toBeTruthy();
    expect(requestId).toBeTruthy();
    await test.info().attach('created-material-request',{body:JSON.stringify({id:requestId,description}),contentType:'application/json'});
    }

    await openList(page,'/en/finance/purchase-invoices/request-material','/sales_purchase/purchase_material_requests');
    await page.getByRole('button',{name:'Optimize',exact:true}).click();
    await page.getByRole('checkbox',{name:'Description',exact:true}).check();
    await page.getByRole('button',{name:'Submit',exact:true}).click();
    await expect(page.getByRole('columnheader',{name:'Description',exact:true})).toBeVisible();
    const searchResponse=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0/sales_purchase/purchase_material_requests'&&new URL(r.url()).searchParams.get('search')===description);
    await page.getByPlaceholder('Search',{exact:true}).fill(description);
    expect((await searchResponse).ok()).toBeTruthy();
    const requestRow = page
      .getByRole('row')
      .filter({ has:page.locator('td:nth-child(2)').getByText(`#${requestId}`,{exact:true}) });
    await expect(requestRow).toHaveCount(1);
    await expect(requestRow).toContainText(description.slice(0, 20));

    await requestRow.getByLabel('more').click();
    await page
      .getByRole('menuitem', { name: 'Convert to order' })
      .filter({ visible: true })
      .click();

    await page.waitForURL(/\/orders\/create\?from_materialReq=true/);
    await page
      .getByText('Loading form lists...')
      .waitFor({ state: 'hidden', timeout: 30_000 });

    const productInput = page.locator('input[placeholder="Select Product"]').first();
    const unitInput = page.getByRole('row').filter({has: page.locator('input[placeholder="Select Product"]')}).first().getByRole('combobox').nth(1);
    const numberInputs = page.locator('input[type="number"]');
    const quantityInput = numberInputs.nth(0);
    const priceInput = numberInputs.nth(1);

    await expect(productInput).toHaveValue('gold');
    await expect(quantityInput).toHaveValue('20');

    const evidence = test.info().outputPath('purchase-order-converted-unit.png');
    await page.screenshot({path:evidence,fullPage:true});
    await test.info().attach('converted-order-screen',{path:evidence,contentType:'image/png'});
    await test.info().attach('unit-conversion-comparison',{body:JSON.stringify({requestId,product:'gold',expectedUnit,actualUnit:await unitInput.inputValue(),quantity:await quantityInput.inputValue(),displayedPrice:await priceInput.inputValue()}),contentType:'application/json'});
    await expect(unitInput, 'Converted UOM must match the source product unit').toHaveValue(expectedUnit);
    }catch(error){primaryError=true;throw error;}
    finally{
      if(requestId&&!reuseId){
        try{
          await page.goto('/en/finance/purchase-invoices/request-material/edit/'+requestId);
          await expect(page.locator('textarea[name=description]')).toHaveValue(description);
          if(!await page.getByRole('button',{name:'Delete',exact:true}).isVisible()){
            await test.info().attach('retained-material-request',{body:JSON.stringify({requestId,description,reason:'No Delete action is available after New; retain for reuse, do not bypass lifecycle restrictions.'}),contentType:'application/json'});
          }else{
          await page.getByRole('button',{name:'Delete',exact:true}).click();
          const deletion=page.waitForResponse(r=>r.request().method()==='DELETE'&&new URL(r.url()).pathname==='/api/v1.0/sales_purchase/purchase_material_requests/'+requestId);
          await page.getByRole('dialog').getByRole('button',{name:'Delete',exact:true}).click();
          expect((await deletion).ok()).toBeTruthy();
          }
        }catch(error){
          await test.info().attach('owned-request-cleanup-failure',{body:JSON.stringify({requestId,description,error:String(error)}),contentType:'application/json'});
          if(!primaryError)throw error;
        }
      }
    }
  });
});
