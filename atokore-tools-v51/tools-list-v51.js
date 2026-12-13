/* Atokore free tool (draft, not published): the daycare packing list to print or copy.
 * The list has the same shape as the app's 保育園セット (prep-sets-v51.js: children, week[child][0-6],
 * events[child][date] = {label, rows}), so a later, approved hand-over needs no conversion.
 * Pure functions only: no storage, no network. Item names are the visitor's own (the examples on the page
 * are marked as examples; what a 園 asks for differs by 園). */
(function(root){
'use strict';
const MAX_CHILDREN=4,MAX_ROWS=30,MAX_NAME=40,DAYS=['日','月','火','水','木','金','土'];
const isDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(Date.parse(s+'T00:00:00Z')).toISOString().slice(0,10)===s;
const addDays=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const weekday=s=>new Date(Date.parse(s+'T00:00:00Z')).getUTCDay();
// 第38回: 12/5, not 12/05 (the old form only dropped the month's leading zero).
const md=s=>isDay(s)?Number(s.slice(5,7))+'/'+Number(s.slice(8,10)):'';
const name=x=>typeof x==='string'&&x.trim().length>0&&x.length<=MAX_NAME;
const rows=a=>Array.isArray(a)&&a.length<=MAX_ROWS&&a.every(r=>r&&typeof r.id==='string'&&r.id.length<=60&&name(r.name));

/** Strict shape check. Anything else is treated as unreadable (the page then never overwrites it). */
function valid(s){
 if(!s||s.v!==1||!Array.isArray(s.children)||s.children.length<1||s.children.length>MAX_CHILDREN)return false;
 if(!s.children.every(c=>c&&typeof c.id==='string'&&c.id.length<=60&&name(c.name)))return false;
 const ids=new Set(s.children.map(c=>c.id));if(ids.size!==s.children.length)return false;
 for(const [cid,w] of Object.entries(s.week||{})){if(!ids.has(cid)||!w||typeof w!=='object')return false;for(const [d,r] of Object.entries(w))if(!/^[0-6]$/.test(d)||!rows(r))return false}
 for(const [cid,e] of Object.entries(s.events||{})){if(!ids.has(cid)||!e||typeof e!=='object')return false;for(const [d,ev] of Object.entries(e))if(!isDay(d)||!ev||!rows(ev.rows)||(ev.label!=null&&!name(ev.label)))return false}
 return true;
}
/** The rows of one date, per child: the weekday's rows, then that date's event rows (an event adds to the
 * week). The same name twice for one child is shown once, with every reason it is needed. */
function dayList(state,date){
 if(!valid(state)||!isDay(date))return [];
 const d=String(weekday(date));
 return state.children.map(c=>{
  const out=new Map();
  const add=(r,why)=>{const k=r.name.trim();const x=out.get(k);if(x){if(!x.why.includes(why))x.why.push(why)}else out.set(k,{name:k,why:[why]})};
  for(const r of state.week?.[c.id]?.[d]||[])add(r,DAYS[d]+'曜');
  const ev=state.events?.[c.id]?.[date];for(const r of ev?.rows||[])add(r,ev.label||'行事');
  return {childId:c.id,child:c.name,rows:[...out.values()]};
 });
}
/** The days a 園 week holds: Monday to Friday, plus Saturday with {saturday:true} (第38回: 土曜保育). Never Sunday. */
const schoolDays=opts=>opts&&opts.saturday===true?[1,2,3,4,5,6]:[1,2,3,4,5];
/** Week table for printing (月〜金, or 月〜土 with {saturday:true}): one table per child, a mark where the item is needed. */
function weekTable(state,monday,opts){
 if(!valid(state)||!isDay(monday)||weekday(monday)!==1)return [];
 const dates=schoolDays(opts).map(d=>addDays(monday,d-1));
 const per=dates.map(dt=>dayList(state,dt));
 return state.children.map((c,ci)=>{
  const names=[];for(const day of per)for(const r of day[ci].rows)if(!names.includes(r.name))names.push(r.name);
  return {childId:c.id,child:c.name,dates,rows:names.map(n=>({name:n,on:per.map(day=>day[ci].rows.some(r=>r.name===n))}))};
 });
}
/** Plain text to paste into a memo or a message. */
function toText(list,date){
 const head=isDay(date)?md(date)+'（'+DAYS[weekday(date)]+'）の持ち物':'持ち物';
 const body=list.map(c=>(list.length>1?'【'+c.child+'】\n':'')+(c.rows.length?c.rows.map(r=>'□ '+r.name).join('\n'):'（なし）')).join('\n');
 return head+'\n'+body;
}
/** Next school day after `date` (Mon-Fri, or Mon-Sat with {saturday:true}) that is not in `off` (days the 園 is closed or
 * the child stays home). */
function nextSchoolDay(date,off=[],opts){
 if(!isDay(date))return null;
 const skip=new Set((off||[]).filter(isDay)),days=new Set(schoolDays(opts));
 for(let i=1;i<=31;i++){const dt=addDays(date,i),w=weekday(dt);if(days.has(w)&&!skip.has(dt))return dt}
 return null;
}
/** Monday of the week of `date` (Sunday counts to the week that follows, as a 園 week starts on Monday). */
function mondayOf(date){if(!isDay(date))return null;const w=weekday(date);return addDays(date,w===0?1:1-w)}
const api=Object.freeze({valid,dayList,weekTable,toText,nextSchoolDay,mondayOf,schoolDays,md,isDay,addDays,DAYS,MAX_CHILDREN,MAX_ROWS,MAX_NAME});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreDaycareList=api;
})(typeof globalThis!=='undefined'?globalThis:this);
