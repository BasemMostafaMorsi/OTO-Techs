import {expect, Page} from '../../../helpers/test';
import {openList} from '../../../helpers/open-list';
import type {Response} from '@playwright/test';

export const base='/en/finance/purchase-invoices/invoices';
export const endpoint='/sales_purchase/purchase_invoices';
export async function openPurchaseList(page:Page):Promise<Response>{
 let response:Response|undefined;
 const capture=(r:Response)=>{const u=new URL(r.url());if(r.request().method()==='GET'&&u.pathname.endsWith(endpoint)&&u.searchParams.get('page')==='1'&&!u.searchParams.get('search')&&!u.searchParams.get('status'))response=r;};
 page.on('response',capture);
 try{await openList(page,base,endpoint);expect(response,'Initial Purchase Invoice response').toBeDefined();return response!;}
 finally{page.off('response',capture);}
}
export async function openPurchaseInvoice(page:Page){
 await openPurchaseList(page);
 await page.getByRole('button',{name:'Create',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Purchase Invoice',exact:true})).toBeVisible();
 await expect(page.locator('input[name=invoice_number]')).toBeVisible();
}
