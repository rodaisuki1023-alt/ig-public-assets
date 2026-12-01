/* The demand validation record on this phone only (第14回). One key for the three pages. An unreadable
 * record is never overwritten: the page says so and works without saving. Only counts and the person's own
 * answers are kept; nothing is sent. "すべて消す" removes the key. */
(function(root){
'use strict';
// V2: the start is a choice the person makes (day 0), not the first visit. V1 was never handed out.
const KEY='atokoreValidationV2';
const V=root.AtokoreValidation;
// 第35回: the day is the JST date (UTC+9, no daylight saving), whatever the phone's time zone setting is.
const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const fresh=()=>({v:2,start:null,pre:null,stop:null,days:{},junbi:null,hoju:null,final:null});
function shape(r){return r&&r.v===2&&(r.start===null||V.isDay(r.start))&&r.days&&typeof r.days==='object'&&Object.keys(r.days).every(V.isDay)}
let rec,locked=false;
try{const raw=root.localStorage.getItem(KEY);rec=raw===null?fresh():JSON.parse(raw);if(!shape(rec))throw Error('invalid')}
catch(_){rec=fresh();locked=true}
function save(){if(locked)return false;try{root.localStorage.setItem(KEY,JSON.stringify(rec));return true}catch(_){return false}}
function day(d=today()){return rec.days[d]||(rec.days[d]={})}
/** Counts one opening of a mock page per page load (how often the person looked, not what they saw). */
function opened(page){const d=day();d[page]=(d[page]|0)+1;save()}
function erase(){try{root.localStorage.removeItem(KEY)}catch(_){}rec=fresh();locked=false}
root.AtokoreValidationStore=Object.freeze({get:()=>rec,save,day,opened,erase,today,locked:()=>locked});
})(typeof globalThis!=='undefined'?globalThis:this);
