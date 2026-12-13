/* Atokore free tool (draft, not published; v51 第29回): a baby / toddler outing checklist.
 * The age presets are EXAMPLES the visitor edits, not advice on what a child needs: every example row is marked
 * 例 on the page, nothing is said about amounts, and the page tells the visitor to adjust for the place, the
 * season and the child. Pure functions only: no storage, no network. */
(function(root){
'use strict';
const MAX_ROWS=40,MAX_NAME=40;
const AGES=Object.freeze({m0:'0〜5か月',m6:'6〜11か月',y1:'1〜2歳',y3:'3歳〜'});
// Rows that most families list for any age (as examples). Every old 健康保険証 expired on 2025-12-01; at a clinic
// one shows the マイナ保険証 or a 資格確認書 (厚生労働省 https://www.mhlw.go.jp/stf/newpage_50657.html, read 2026-11-30).
const COMMON=['母子健康手帳','マイナ保険証または資格確認書・子どもの医療証','着替え（ひと組）','ガーゼ・タオル','ティッシュ・ウェットティッシュ','ビニール袋'];
const DIAPER=['おむつ（外出の時間に合わせて）','おしりふき','おむつ替えシート'];
const BY_AGE=Object.freeze({
 m0:[...DIAPER,'授乳ケープ、またはミルク用品（粉ミルク・哺乳びん・お湯）','抱っこひも'],
 m6:[...DIAPER,'授乳・ミルク用品','離乳食・スプーン','スタイ（よだれかけ）','抱っこひも・ベビーカー'],
 y1:[...DIAPER,'飲み物・マグ','おやつ','スタイ・食事用エプロン','小さなおもちゃ・絵本'],
 y3:['トイレ用の替えパンツ（必要なら）','飲み物・水筒','おやつ','小さなおもちゃ・絵本'],
});
const LONG=['着替えをもう1組','帽子・羽織るもの（季節に合わせて）','食事・ミルクの回数分の用意'];
const okName=x=>typeof x==='string'&&x.trim().length>0&&x.length<=MAX_NAME;

/** The example rows for an age; `long` adds rows for half a day or more. Unknown age: none (never a guess). */
function exampleList(age,long=false){
 if(!Object.hasOwn(AGES,age))return [];
 const out=[];for(const n of [...COMMON,...BY_AGE[age],...(long===true?LONG:[])])if(!out.includes(n))out.push(n);
 return out;
}
/** Strict shape check of the saved list; anything else is unreadable and the page never overwrites it. */
function valid(s){
 if(!s||s.v!==1||(s.age!==null&&!Object.hasOwn(AGES,s.age))||typeof s.long!=='boolean'||!Array.isArray(s.rows)||s.rows.length>MAX_ROWS)return false;
 const names=new Set();
 for(const r of s.rows){if(!r||!okName(r.n)||typeof r.ex!=='boolean'||typeof r.done!=='boolean'||names.has(r.n.trim()))return false;names.add(r.n.trim())}
 return true;
}
/** A fresh list for an age: the examples (marked ex), then the visitor's own rows kept as they were. */
function rebuild(s,age,long){
 const own=valid(s)?s.rows.filter(r=>!r.ex):[];
 const rows=exampleList(age,long).map(n=>({n,ex:true,done:false}));
 for(const r of own)if(!rows.some(x=>x.n===r.n)&&rows.length<MAX_ROWS)rows.push({...r});
 return {v:1,age:Object.hasOwn(AGES,age)?age:null,long:long===true,rows};
}
/** Adds the visitor's own rows (comma or line separated). Returns {state, added, duplicate, full}. */
function addRows(s,text){
 const rows=s.rows.map(r=>({...r}));let added=0,duplicate=[],full=false;
 for(const raw of String(text).split(/[、,，\n]/)){const n=raw.trim().slice(0,MAX_NAME);if(!n)continue;
  if(rows.some(r=>r.n===n)){duplicate.push(n);continue}
  if(rows.length>=MAX_ROWS){full=true;break}
  rows.push({n,ex:false,done:false});added++}
 return {state:{...s,rows},added,duplicate,full};
}
/** Plain text for a memo or a message: unchecked rows first, as boxes. */
function toText(s){
 if(!valid(s))return '';
 const head='お出かけの持ち物'+(s.age?'（'+AGES[s.age]+(s.long?'・長め':'')+'）':'');
 const left=s.rows.filter(r=>!r.done),done=s.rows.filter(r=>r.done);
 return [head,...left.map(r=>'□ '+r.n),...done.map(r=>'☑ '+r.n)].join('\n');
}
const api=Object.freeze({AGES,MAX_ROWS,MAX_NAME,exampleList,valid,rebuild,addRows,toText});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreOuting=api;
})(typeof globalThis!=='undefined'?globalThis:this);
