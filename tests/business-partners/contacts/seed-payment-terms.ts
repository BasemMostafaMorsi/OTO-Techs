import {expect, Page, test} from '../../helpers/test';
import {openList} from '../../helpers/open-list';

// Explicit opt-in only: retained QA data, never modify existing business terms.
export async function seedPaymentTerms(page:Page) {
  const names=Array.from({length:12},(_,i)=>`QA Scroll Payment Term ${String(i+1).padStart(2,'0')}`);
  const created:Array<{id:number,name:string}>=[];
  for (const name of names) {
    await openList(page,'/en/finance/sales-invoices/configuration/payment-terms','/payment_terms');
    const search=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/v1.0/payment_terms'&&new URL(r.url()).searchParams.get('search')===name);
    await page.getByPlaceholder('Search',{exact:true}).fill(name);
    const found=await search;expect(found.ok()).toBeTruthy();
    const data=(await found.json()).data;
    if (data.collection.some((term:{name:string})=>term.name===name)) continue;
    await page.getByRole('button',{name:'Create',exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('textbox',{name:/^Name(?: \(en\))? \*$/}).fill(name);
    await dialog.locator('[name=description]').fill('QA dropdown scrolling fixture; cash 100%. Retained by user request.');
    await dialog.getByRole('combobox').click();
    await page.getByRole('option',{name:'Cash',exact:true}).click();
    await dialog.locator('[name=percentage_0]').fill('100');
    const saving=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/v1.0/payment_terms');
    await dialog.getByRole('button',{name:'Submit',exact:true}).click();
    const response=await saving;expect(response.ok()).toBeTruthy();
    const body=await response.json();expect(body.data?.id).toBeTruthy();
    created.push({id:body.data.id,name});
    await test.info().attach('retained-payment-term',{body:JSON.stringify(created.at(-1)),contentType:'application/json'});
    await expect(dialog).toBeHidden();
  }
}
