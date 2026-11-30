import {Page} from '../../helpers/test';

const escape=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export const costCenterType=(page:Page)=>page.getByRole('dialog').getByRole('combobox',{name:/^Cost center type\s*\*?$/});
export const costCenterMain=(page:Page)=>page.getByRole('dialog').getByRole('combobox',{name:/^Main cost center\s*\*?$/});
export const costCenterParentOption=(page:Page,name:string,number:string)=>page.getByRole('option',{
 name:new RegExp('^(?:'+escape(name)+'\\s+'+escape(number)+'|'+escape(number)+'\\.\\s*'+escape(name)+')(?:\\s*#\\s*\\d+)?$'),
});
