/* Atokore free tool (draft, not published; v51 第32回): きょうだいの持ち物の数をまとめる.
 * Each row is an item: either for each child (個別: a number per child) or shared by the children (共用: one number).
 * With what the family has at home, it shows what is short. Nothing is assumed: an item whose home count is blank is
 * "確認" (check), never "short"; the examples on the page are marked 例. Pure functions only: no storage, no network. */
(function(root){
'use strict';
const MAX_CHILDREN=4,MAX_ROWS=30,MAX_NAME=40,MAX_QTY=999;
const okName=x=>typeof x==='string'&&x.trim().length>0&&x.length<=MAX_NAME;
const okQty=x=>x===null||(Number.isInteger(x)&&x>=0&&x<=MAX_QTY);
/** Strict shape check; anything else is unreadable (the page then never overwrites it). */
function valid(s){
 if(!s||s.v!==1||!Array.isArray(s.children)||s.children.length<2||s.children.length>MAX_CHILDREN||!Array.isArray(s.rows)||s.rows.length>MAX_ROWS)return false;
 const ids=new Set();for(const c of s.children){if(!c||typeof c.id!=='string'||!c.id||ids.has(c.id)||!okName(c.name))return false;ids.add(c.id)}
 const names=new Set();
 for(const r of s.rows){
  if(!r||typeof r.id!=='string'||!okName(r.name)||names.has(r.name.trim())||typeof r.shared!=='boolean'||typeof r.ex!=='boolean'||!okQty(r.have))return false;
  names.add(r.name.trim());
  if(r.shared){if(!okQty(r.need)||r.need===null)return false}
  else{if(!r.per||typeof r.per!=='object'||Object.keys(r.per).some(k=>!ids.has(k))||![...ids].every(k=>okQty(r.per[k]??0)))return false}
 }
 return true;
}
/** Per row: the total needed (shared: one number; per child: the sum), what is at home, and the result. */
function totals(s){
 if(!valid(s))return [];
 return s.rows.map(r=>{
  const need=r.shared?r.need:s.children.reduce((n,c)=>n+(r.per[c.id]??0),0);
  const status=need===0?'none':r.have===null?'check':r.have>=need?'enough':'short';
  return {id:r.id,name:r.name,shared:r.shared,need,have:r.have,short:status==='short'?need-r.have:0,status,
   byChild:r.shared?null:s.children.map(c=>({child:c.name,qty:r.per[c.id]??0}))};
 });
}
/** Text for a memo: what to buy first, then what to check; per-child lines for the individual items. */
function toText(s){
 const t=totals(s);if(!t.length)return '';
 const short=t.filter(x=>x.status==='short'),check=t.filter(x=>x.status==='check');
 const lines=['きょうだいの持ち物（'+s.children.map(c=>c.name).join('・')+'）'];
 lines.push(short.length?'■ 足りない物':'■ 足りない物はありません');
 for(const x of short)lines.push('□ '+x.name+' あと'+x.short+'（必要'+x.need+'・家に'+x.have+'）');
 if(check.length){lines.push('■ 家にある数を確認');for(const x of check)lines.push('□ '+x.name+'（必要'+x.need+'）')}
 return lines.join('\n');
}
const api=Object.freeze({valid,totals,toText,MAX_CHILDREN,MAX_ROWS,MAX_NAME,MAX_QTY});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreSiblings=api;
})(typeof globalThis!=='undefined'?globalThis:this);
