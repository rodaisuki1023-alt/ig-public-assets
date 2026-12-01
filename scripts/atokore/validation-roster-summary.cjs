#!/usr/bin/env node
'use strict';
// Local analysis only. Anonymous start roster is authoritative; a missing export is not a zero outcome.
// 第21回 (統括の統合候補 → Claude Code で第20回と統合): the single entry for the 14-day totals. Added from 第20回: the
// distribution of the final answers with 未回答・未提出 over the whole roster, the answering rate per week, and a clear
// refusal of the retired CSV ledger.
const fs = require('node:fs'), path = require('node:path');
const V = require('../../atokore-validation-v51/validation-core-v51.js');
const { parse, THRESHOLDS, DECISION, ANSWERS, PRICE_KEYS, LEGACY_PRICE } = require('./validation-summary.cjs');
const ID = /^H[0-9]{3,5}$/;
const MIN_PAIR_DAYS = 4;
const KEEP = ['準備','補充','両方','なし','未回答'];
const count = x => Number.isSafeInteger(x) && x >= 0;
const dayLine = /^(\d+)日目 (\d{4}-\d{2}-\d{2}) \/ 準備画面:(\d+)回 \/ 補充画面:(\d+)回 \/ 買い物候補へ:(\d+)件 \/ 忘れ物:(.*?) \/ 買い忘れ:(.*?) \/ 準備の分:(.*?) \/ 役立ち:(.*)$/;
// 第35回: receivedOn (YYYY-MM-DD, JST) is the day the OPERATOR received the original (validation-receipt.cjs), recorded on the
// operator's side and never read from the text. When it is given, the export date written in the text must exist and
// must not be later than the day it was received (an export "from the future" is refused).
function readExport(text, start, receivedOn = null) {
  const ls = String(text).split(/\r?\n/), r = parse(text);
  const exactly = re => ls.filter(l=>re.test(l)).length===1;
  if (ls.filter(l=>/^途中でやめた:/.test(l)).length>1 || !r.started || r.start !== start || !exactly(/^開始日（0日目）:/) || !exactly(/^1〜7日目/) || !exactly(/^8〜14日目/) || !exactly(/^最終:/)) throw Error('invalid or mismatched record');
  const h = ls.find(l=>l.startsWith('開始日（0日目）:'));
  if (!h.includes('期間:1〜14日目（'+V.addDays(start,1)+'〜'+V.addDays(start,14)+'）')) throw Error('invalid period');
  const end = r.today === '期間終了' ? 15 : Number((r.today.match(/^(\d+)日目$/)||[])[1]);
  // 第32回: when the export date is written, it must agree with the day shown (a changed clock or an edited text is refused).
  if (r.exported && (r.exported < start || (r.today === '期間終了' ? V.addDays(start,14) >= r.exported : V.addDays(start,end) !== r.exported))) throw Error('export date does not match the day');
  if (receivedOn !== null) {
    if (!V.isDay(receivedOn)) throw Error('invalid receipt date');
    if (!r.exported) throw Error('no export date (cannot be checked against the receipt)');
    if (r.exported > receivedOn) throw Error('export date after the receipt');
  }
  if (!count(end) || end>15 || (r.stopped && (!count(r.stopped.day)||r.stopped.day>Math.min(end,14)))) throw Error('invalid day or stop');
  const f=r.final;
  if (!KEEP.includes(f.keep)||(f.prices?!PRICE_KEYS.every(k=>[...ANSWERS,'未回答'].includes(f.prices[k])):![...LEGACY_PRICE,'未回答'].includes(f.legacyPrice))) throw Error('invalid final answers');
  const days={};
  for(const l of ls.filter(l=>/^\d+日目 /.test(l))) {
    const m=l.match(dayLine); if(!m) throw Error('invalid daily record');
    const i=+m[1], date=m[2], junbi=+m[3], hoju=+m[4], added=+m[5], forgot=m[6], missed=m[7], minutes=m[8]==='未回答'?null:Number(m[8]), useful=m[9];
    if(i<1||i>Math.min(14,end)||date!==V.addDays(start,i)||days[date]||![junbi,hoju,added].every(count)||!['なし','あり','分からない','登園なし','未回答'].includes(forgot)||!['なし','あり','分からない','未回答'].includes(missed)||!['使わなかった','役立たず','少し','とても','未回答'].includes(useful)||(minutes!==null&&(!/^(0|[1-9]\d*)$/.test(m[8])||!count(minutes)||minutes>180))) throw Error('invalid/duplicate daily values');
    days[date]={junbi,hoju,added,forgot:forgot==='未回答'?null:forgot,missed:missed==='未回答'?null:missed,minutes,useful:useful==='未回答'?null:useful};
  }
  if(Object.keys(days).length!==Math.min(14,end)) throw Error('missing daily rows');
  const rec={start,days,stop:r.stopped?{date:V.addDays(start,r.stopped.day)}:null};
  const s=V.summarize(rec,V.addDays(start,end));
  for(const [i,w] of [[1,s.week1],[2,s.week2]]) {
    const actual=r.weeks[i]; if(!actual) throw Error('missing weekly total');
    for(const key of ['days','answered','unanswered','noSchool','junbiDays','junbiOpens','hojuDays','hojuOpens','forgotDays','missedDays','minutesMedian','minutesDays']) if(actual[key]!==w[key]) throw Error('weekly total mismatch: '+key);
  }
  const last=Math.min(14,end,r.stopped?.day??14);
  const week=(a,b)=>Object.entries(days).filter(([date])=>date>=V.addDays(start,a)&&date<=V.addDays(start,Math.min(b,last))).map(([,d])=>d);
  const w1=week(1,7),w2=week(8,14);
  const stats=w=>({days:w.length,answeredDays:w.filter(d=>d.forgot!==null||d.missed!==null||d.minutes!==null||d.useful!==null).length,schoolAnswered:w.filter(d=>['あり','なし'].includes(d.forgot)).length, schoolForgot:w.filter(d=>d.forgot==='あり').length, missedAnswered:w.filter(d=>['あり','なし'].includes(d.missed)).length, missed:w.filter(d=>d.missed==='あり').length, anyUseDays:w.filter(d=>d.junbi>0||d.hoju>0).length, prepUseDays:w.filter(d=>d.junbi>0).length, refillUseDays:w.filter(d=>d.hoju>0).length,bothUseDays:w.filter(d=>d.junbi>0&&d.hoju>0).length, minutes:w.filter(d=>Number.isFinite(d.minutes)&&d.forgot!=='登園なし').map(d=>d.minutes)});
  // An export made before day 14, or after a stop before day 14, is not a completed final survey.
  // Keep its ordinary daily record and start denominator, but separate its premature answers.
  // 第32回: the answer itself must have been SAVED on day 14 or later and not after the export date (回答日 / 出力日);
  // otherwise an early answer would become valid just by exporting again later. Without both dates the answer is
  // counted apart as undated (第30〜31回 format); dates that contradict each other (e.g. a changed phone clock) too.
  const hasAnswer=f.keep!=='未回答'||(f.prices?PRICE_KEYS.some(k=>ANSWERS.includes(f.prices[k])):LEGACY_PRICE.includes(f.legacyPrice));
  const periodOk=end>=14&&(!r.stopped||r.stopped.day>=14);
  const dated=!!f.prices&&V.isDay(f.answeredOn)&&V.isDay(r.exported);
  const answeredDay=dated?Math.round((Date.parse(f.answeredOn+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000):null;
  const dateOk=dated&&answeredDay>=14&&f.answeredOn<=r.exported;
  const eligible=periodOk&&dateOk;
  // 第35回: a final answer counts only when it is complete (続けたい機能 and all three prices answered; 分からない is an
  // answer). A partial one is counted apart (finalPartial) and used for nothing; the household stays in the denominator.
  const complete=f.keep!=='未回答'&&!!f.prices&&PRICE_KEYS.every(k=>ANSWERS.includes(f.prices[k]));
  const finalIssue=!hasAnswer?null:!eligible?(!periodOk?'early':!dated?'undated':answeredDay<14?'early':'date_conflict'):complete?null:'partial';
  const final=eligible&&complete?f:{keep:'未回答',prices:Object.fromEntries(PRICE_KEYS.map(k=>[k,'未回答']))};
  // An answer to the earlier single price question is listed for reference only (it has no saved date, so it is never
  // counted in any indicator); the household stays in the denominator.
  const legacyPrice=!f.prices&&LEGACY_PRICE.includes(f.legacyPrice)&&periodOk?f.legacyPrice:null;
  return { stopped:!!r.stopped, final, legacyPrice, earlyFinal:finalIssue==='early', finalIssue, w1:stats(w1),w2:stats(w2) };
}
function summarizeRoster(roster, submissions){
  if(!Array.isArray(roster)||!roster.length||roster.some(r=>!r||!ID.test(r.id)||!V.isDay(r.start)||(r.withdrawn!==undefined&&typeof r.withdrawn!=='boolean'))||new Set(roster.map(r=>r.id)).size!==roster.length) throw Error('invalid/duplicate start roster');
  const known=new Set(roster.map(r=>r.id)), found=new Map(), errors=[];
  for(const row of submissions){ if(!known.has(row.id)){errors.push({error:'unknown submission ID (not displayed)'});continue;} if(found.has(row.id)){found.set(row.id,null);errors.push({id:row.id,error:'duplicate submission'});continue;} try{found.set(row.id,readExport(row.text,roster.find(r=>r.id===row.id).start,row.receivedOn??null));}catch(e){found.set(row.id,null);errors.push({id:row.id,error:e.message});} }
  // Exact duplicate exports under distinct IDs are flagged; retain both IDs in the start denominator.
  const fingerprints=new Map();
  for(const row of submissions){if(!found.get(row.id))continue;const key=String(row.text).replace(/\r\n/g,'\n').trim();const ids=fingerprints.get(key)||new Set();ids.add(row.id);fingerprints.set(key,ids);}
  for(const ids of fingerprints.values())if(ids.size>1)for(const id of ids){found.set(id,null);errors.push({id,error:'identical export submitted under multiple IDs; confirm independently'});}
  const accepted=[...found.values()].filter(Boolean), n=roster.length, num=f=>accepted.filter(f).length, pct=(a,b)=>b?Math.round(a/b*1000)/10:null;
  // 第30回: the price indicators read only the three new questions; a record with the earlier single question is listed
  // under legacyPrice and stays in the denominator like any household that did not answer them.
  const yes=(r,k)=>r.final.prices?.[k]==='使う';
  const freeOnly=r=>!!r.final.prices&&PRICE_KEYS.every(k=>r.final.prices[k]==='使わない');
  const counts={continuation:num(r=>r.w2.anyUseDays>=4),value:num(r=>['準備','補充','両方'].includes(r.final.keep)),payment:num(r=>yes(r,'m330')||yes(r,'y3300')),seeOff:num(r=>r.final.keep==='なし'||freeOnly(r))};
  const med=a=>{const x=a.slice().sort((a,b)=>a-b);return x.length?(x[(x.length-1)>>1]+x[x.length>>1])/2:null;};
  const pair=(key,den)=>{const rows=accepted.filter(r=>r.w1[den]>=MIN_PAIR_DAYS&&r.w2[den]>=MIN_PAIR_DAYS);return {households:rows.length,week1Pct:med(rows.map(r=>100*r.w1[key]/r.w1[den])),week2Pct:med(rows.map(r=>100*r.w2[key]/r.w2[den])),medianPairedChangePct:med(rows.map(r=>100*(r.w2[key]/r.w2[den]-r.w1[key]/r.w1[den])))};};
  const answering=k=>{const a=accepted.reduce((n,r)=>n+r[k].answeredDays,0),d=accepted.reduce((n,r)=>n+r[k].days,0);return {answeredDays:a,days:d,percent:pct(a,d)};};
  const dist=(list,key)=>Object.fromEntries([...list.filter(x=>x!=='未回答'),'未回答・未提出'].map(x=>[x,x==='未回答・未提出'?n-num(r=>r.final[key]!=='未回答'):num(r=>r.final[key]===x)]));
  const timePairs=accepted.filter(r=>r.w1.minutes.length>=MIN_PAIR_DAYS&&r.w2.minutes.length>=MIN_PAIR_DAYS);
  const legacy=accepted.filter(r=>r.legacyPrice);
  const priceDist=k=>Object.fromEntries([...ANSWERS.map(a=>[a,num(r=>r.final.prices?.[k]===a)]),['旧形式で回答',legacy.length],['未回答・未提出',n-num(r=>ANSWERS.includes(r.final.prices?.[k]))-legacy.length]]);
  const finalNew=num(r=>r.final.keep!=='未回答'&&!!r.final.prices&&PRICE_KEYS.every(k=>ANSWERS.includes(r.final.prices[k])));
  const criteria=Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,{count:v,of:n,percent:pct(v,n),threshold:THRESHOLDS[k]*100,met:v/n>=THRESHOLDS[k]}]));
  // Order matters: too small or too thin a sample decides nothing; then "rethink" if most explicitly see no paid use.
  const reasons=[];
  if(n<DECISION.minHouseholds)reasons.push('started households '+n+' < '+DECISION.minHouseholds);
  if(finalNew/n<DECISION.minFinalAnswerRate)reasons.push('final answers (new questions) '+finalNew+'/'+n+' < '+DECISION.minFinalAnswerRate*100+'%');
  const decision=reasons.length?{status:'hold',reasons}:criteria.seeOff.met?{status:'review',reasons:['free only / no use '+criteria.seeOff.percent+'% >= '+criteria.seeOff.threshold+'%']}
   :['continuation','value','payment'].every(k=>criteria[k].met)?{status:'met',reasons:[]}:{status:'not-met',reasons:['continuation','value','payment'].filter(k=>!criteria[k].met)};
  return {households:n,pairMinAnsweredDays:MIN_PAIR_DAYS,submitted:found.size,valid:accepted.length,missing:n-found.size,invalid:found.size-accepted.length,stopped:roster.filter(r=>r.withdrawn===true||found.get(r.id)?.stopped===true).length,withdrawnOnRoster:roster.filter(r=>r.withdrawn===true).length,finalAnswered:finalNew,earlyFinalExcluded:num(r=>r.finalIssue==='early'),finalUndated:num(r=>r.finalIssue==='undated'),finalDateConflict:num(r=>r.finalIssue==='date_conflict'),finalPartial:num(r=>r.finalIssue==='partial'),decision,criteria,keep:dist(KEEP,'keep'),prices:{m330:priceDist('m330'),y3300:priceDist('y3300'),m398:priceDist('m398')},payment:{m330Only:num(r=>yes(r,'m330')&&!yes(r,'y3300')),y3300Only:num(r=>yes(r,'y3300')&&!yes(r,'m330')),both:num(r=>yes(r,'m330')&&yes(r,'y3300')),either:counts.payment,m398Comparison:num(r=>yes(r,'m398'))},legacyPrice:{households:legacy.length,answers:Object.fromEntries(LEGACY_PRICE.map(a=>[a,legacy.filter(r=>r.legacyPrice===a).length]).filter(([,v])=>v>0))},answering:{week1:answering('w1'),week2:answering('w2')},featureUse:{prep4days:num(r=>r.w2.prepUseDays>=4),refill4days:num(r=>r.w2.refillUseDays>=4),either4DistinctDays:counts.continuation,both4SameDays:num(r=>r.w2.bothUseDays>=4)},paired:{forgot:pair('schoolForgot','schoolAnswered'),missed:pair('missed','missedAnswered'),minutes:{households:timePairs.length,week1:med(timePairs.map(r=>med(r.w1.minutes))),week2:med(timePairs.map(r=>med(r.w2.minutes)))}}, errors};
}
if(require.main===module){const [ledger,dir]=process.argv.slice(2);if(!ledger||!dir){console.error('usage: validation-roster-summary.cjs started.json records-dir');process.exit(2);}if(!/\.json$/i.test(ledger)){console.error('The start roster is JSON ([{"id":"H001","start":"YYYY-MM-DD"}]); the 第20回 CSV ledger was retired in 第21回.');process.exit(2);}const roster=JSON.parse(fs.readFileSync(ledger,'utf8'));const inputs=fs.readdirSync(dir).filter(f=>f.endsWith('.txt')).map(f=>({id:f.slice(0,-4),text:fs.readFileSync(path.join(dir,f),'utf8')}));console.log(JSON.stringify(summarizeRoster(roster,inputs),null,2));}
module.exports={readExport,summarizeRoster};
