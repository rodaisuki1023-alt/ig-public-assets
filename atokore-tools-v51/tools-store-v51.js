/* Atokore free tools (draft, not published; v51 第35回): keeps the visitor's own numbers on THIS device so a calculation
 * can be redone without typing everything again. Nothing is sent. Only the field values (as typed: '' and '0' differ)
 * and the time they were saved are kept; no names. A saved set that cannot be read is never overwritten silently:
 * the page says so and keeps working without saving until the person chooses 「入力を消す」. */
(function(root){
'use strict';
const VALUE=/^(\d{1,6}(\.\d{1,2})?)?$/;
/** Pure check of a stored object for the given field names. */
function valid(o,fields){
 if(!o||o.v!==1||typeof o.savedAt!=='string'||!Number.isFinite(Date.parse(o.savedAt))||!o.values||typeof o.values!=='object')return false;
 return Object.entries(o.values).every(([k,v])=>fields.includes(k)&&typeof v==='string'&&VALUE.test(v));
}
/** "12月1日 9:05" in JST. */
function jstLabel(iso){const d=new Date(Date.parse(iso)+9*3600000);return (d.getUTCMonth()+1)+'月'+d.getUTCDate()+'日 '+d.getUTCHours()+':'+String(d.getUTCMinutes()).padStart(2,'0')}
function open(key,fields,storage=root.localStorage){
 let locked=false,saved=null;
 try{const raw=storage.getItem(key);if(raw!==null){const o=JSON.parse(raw);if(valid(o,fields))saved=o;else locked=true}}catch(_){locked=true}
 return {
  saved:()=>saved,locked:()=>locked,
  /** values: {field: string}. Only valid strings are kept (an invalid one is stored as ''). false when not saved. */
  save(values,now=Date.now()){
   if(locked)return false;
   const v={};for(const f of fields){const x=String(values[f]??'').trim();v[f]=VALUE.test(x)?x:''}
   const o={v:1,savedAt:new Date(now).toISOString(),values:v};
   try{storage.setItem(key,JSON.stringify(o));saved=o;return true}catch(_){return false}
  },
  clear(){try{storage.removeItem(key)}catch(_){return false}saved=null;locked=false;return true},
 };
}
const api=Object.freeze({open,valid,jstLabel,VALUE});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreToolStore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
