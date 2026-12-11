/* Atokore demand validation mocks (第14回, isolated, not published): 明日の保育園準備 and 補充のお知らせ.
 * Pure functions only. No notification, network, payment or app data is used: a participant types (or
 * reads from the free list tool on the same phone, read-only) their own items, and the mock shows what
 * the paid candidate would show. Nothing is bought, counted down or sent automatically. */
(function(root){
'use strict';
const isDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(Date.parse(s+'T00:00:00Z')).toISOString().slice(0,10)===s;
const addDays=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=99999;
const num=x=>typeof x==='number'&&Number.isFinite(x);

/** 補充のお知らせ: one line per item. The rule (shown to the person with its numbers):
 *  days left = floor(quantity ÷ daily use); a reminder candidate when days left ≤ delivery days + spare days.
 *  Unknown amounts are never guessed: they ask to check the remaining amount instead. A candidate already
 *  put on the list, snoozed to a later day, or switched off is not shown again. */
function refillCandidates(items,today,state={}){
 if(!Array.isArray(items)||!isDay(today))throw Error('invalid input');
 const snoozed=state.snoozed||{},muted=state.muted||{},added=state.added||{};
 return items.map(it=>{
  const base={id:it.id,name:it.name,unit:it.unit};
  if(muted[it.id])return {...base,status:'off'};
  if(!count(it.qty)||!num(it.perDay)||it.perDay<=0||!count(it.leadDays)||!count(it.spareDays??0))return {...base,status:'check',reason:'残りの量か1日に使う量が分からないため、見積もりを出していません。残りを確認してください。'};
  const daysLeft=Math.floor(it.qty/it.perDay),threshold=it.leadDays+(it.spareDays??0);
  const runOut=addDays(today,daysLeft),reason='残り'+it.qty+(it.unit||'')+'、1日'+it.perDay+(it.unit||'')+'で約'+daysLeft+'日。届くまで'+it.leadDays+'日＋余裕'+(it.spareDays??0)+'日＝'+threshold+'日以内';
  if(daysLeft>threshold)return {...base,status:'ok',daysLeft,threshold,runOut};
  // Put on the list within the reminder window: not repeated (the purchase itself is the person's step).
  if(isDay(added[it.id])&&added[it.id]<=today&&added[it.id]>=addDays(today,-threshold))return {...base,status:'added',daysLeft,threshold,runOut};
  if(isDay(snoozed[it.id])&&snoozed[it.id]>today)return {...base,status:'snoozed',until:snoozed[it.id],daysLeft,threshold,runOut};
  return {...base,status:'notify',daysLeft,threshold,runOut,reason};
 });
}
/** 明日の保育園準備: the next school day's rows (the app's planDay), and for rows tied to a stock, the
 * app's shortagePlan against the participant's stock and shopping list. `core` is AtokorePrepProposal. */
function prepSummary(core,model,date){
 if(!core||!isDay(date)||!model||!Array.isArray(model.children))throw Error('invalid input');
 const day=String(new Date(date+'T00:00:00Z').getUTCDay()),stocks=Array.isArray(model.stocks)?model.stocks:[];
 const byName=new Map(stocks.map(s=>[s.name,s]));
 const profiles=model.children.map(c=>{
  const rows=[...(model.week?.[c.id]?.[day]||[]),...(model.events?.[c.id]?.[date]?.rows||[])];
  const seen=new Set();
  return {id:c.id,week:{[day]:rows.filter(r=>!seen.has(r.name)&&seen.add(r.name)).map((r,i)=>{const s=byName.get(r.name);
   return {id:'r'+i,name:r.name,required:s&&count(s.perDay)&&s.perDay>0?s.perDay:1,unit:s?.unit||'点',...(s?{stockId:String(s.id)}:{})}})}};
 });
 const rows=core.planDay(profiles,date),names=new Map(model.children.map(c=>[c.id,c.name]));
 const linked=rows.filter(r=>r.stockId);
 const plan=core.shortagePlan(linked,stocks.map(s=>({id:String(s.id),name:s.name,unit:s.unit,qty:s.qty})),Array.isArray(model.buys)?model.buys:[]);
 const event=c=>model.events?.[c]?.[date]?.label||null;
 return {date,children:model.children.map(c=>({id:c.id,name:names.get(c.id),event:event(c.id),rows:rows.filter(r=>r.profileId===c.id).map(r=>({instanceId:r.instanceId,name:r.name,stock:!!r.stockId}))})),
  stock:plan.items.map(i=>({stockId:i.stockId,name:i.name,unit:i.unit,available:i.available,required:i.required,queued:i.queued,status:i.status,add:i.additional})),
  // Counted per stock, not per child: the wipes of two children are one thing to check.
  unresolved:new Set(plan.unresolved.map(u=>linked.find(r=>r.instanceId===u.instanceId)?.stockId??u.instanceId)).size};
}
/* 14-day record (第14回 → 通常CI再開の回で精度を直した). Day 0 is the day the person presses 「検証を始める」 and
 * answers the questions about before; days 1-14 are the trial. The denominators are fixed in advance: days
 * 1-7 (as usual) and 8-14 (with the mocks). "Days used" (a page opened at least once that day) is kept apart
 * from "times opened". A day with no answer, a day without 登園, a blank time and 0 minutes stay different. */
const PERIOD=14;
const dayIndex=(start,date)=>Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000);
const median=a=>{if(!a.length)return null;const b=a.slice().sort((x,y)=>x-y),m=b.length>>1;return b.length%2?b[m]:(b[m-1]+b[m])/2};
const answered=d=>!!d&&(d.forgot!=null||d.missed!=null||Number.isFinite(d.minutes)||d.useful!=null);
function summarize(rec,today){
 if(!rec||!isDay(rec.start)||!isDay(today))return {started:false};
 const now=dayIndex(rec.start,today),stopDay=rec.stop&&isDay(rec.stop.date)?dayIndex(rec.start,rec.stop.date):null;
 const last=Math.min(PERIOD,now,stopDay??PERIOD);                      // the last day that has begun
 const week=(from,to)=>{
  const ds=[];for(let i=from;i<=Math.min(to,last);i++)ds.push(addDays(rec.start,i));
  const rows=ds.map(d=>rec.days?.[d]||{}),done=ds.filter(d=>d<today||answered(rec.days?.[d]));   // today counts once answered
  const mins=rows.filter(r=>Number.isFinite(r.minutes)).map(r=>r.minutes);
  return {days:ds.length,completeDays:done.length,answered:rows.filter(answered).length,unanswered:done.filter(d=>!answered(rec.days?.[d])).length,
   noSchool:rows.filter(r=>r.forgot==='登園なし').length,forgotDays:rows.filter(r=>r.forgot==='あり').length,missedDays:rows.filter(r=>r.missed==='あり').length,
   junbiDays:rows.filter(r=>(r.junbi|0)>0).length,hojuDays:rows.filter(r=>(r.hoju|0)>0).length,junbiOpens:rows.reduce((n,r)=>n+(r.junbi|0),0),hojuOpens:rows.reduce((n,r)=>n+(r.hoju|0),0),
   added:rows.reduce((n,r)=>n+(r.added|0),0),minutesMedian:median(mins),minutesDays:mins.length};
 };
 return {started:true,start:rec.start,end:addDays(rec.start,PERIOD),dayNumber:now,phase:now<=0?'day0':now<=PERIOD?'trial':'over',
  stopped:stopDay!=null?{day:stopDay,reason:rec.stop.reason||null}:null,week1:week(1,7),week2:week(8,14)};
}
function recordText(rec,today){
 const s=summarize(rec,today),out=['あとこれ 需要検証の記録（端末内で作成）'];
 if(!s.started)return out.concat('まだ開始していません。').join('\n');
 // 第32回: the export date is written too, so the totals can check when the final answer was saved against it.
 out.push('開始日（0日目）:'+s.start+' / 期間:1〜14日目（'+addDays(s.start,1)+'〜'+s.end+'） / 今日:'+(s.dayNumber>PERIOD?'期間終了':s.dayNumber+'日目')+' / 出力日:'+today);
 const p=rec.pre;out.push('事前:今の準備='+(p?.how||'-')+' / 準備の分='+(Number.isFinite(p?.minutes)?p.minutes:'-')+' / 直近2週の忘れ物='+(p?.forgot||'-')+' / 直近2週の買い忘れ='+(p?.missed||'-'));
 for(let i=1;i<=Math.min(PERIOD,s.dayNumber);i++){const date=addDays(s.start,i),d=rec.days?.[date]||{};
  out.push([i+'日目 '+date,'準備画面:'+(d.junbi|0)+'回','補充画面:'+(d.hoju|0)+'回','買い物候補へ:'+(d.added|0)+'件','忘れ物:'+(d.forgot||'未回答'),'買い忘れ:'+(d.missed||'未回答'),'準備の分:'+(Number.isFinite(d.minutes)?d.minutes:'未回答'),'役立ち:'+(d.useful||'未回答')].join(' / '))}
 for(const [k,w] of [['1〜7日目（いつもどおり）',s.week1],['8〜14日目（模擬画面）',s.week2]])
  out.push(k+': 経過'+w.days+'日中 回答'+w.answered+'日・未回答'+w.unanswered+'日・登園なし'+w.noSchool+'日 / 準備画面を使った日'+w.junbiDays+'日（'+w.junbiOpens+'回） / 補充画面を使った日'+w.hojuDays+'日（'+w.hojuOpens+'回） / 忘れ物あり'+w.forgotDays+'日 / 買い忘れあり'+w.missedDays+'日 / 準備の分の中央値'+(w.minutesMedian==null?'-':w.minutesMedian)+'（'+w.minutesDays+'日分）');
 if(s.stopped)out.push('途中でやめた:'+s.stopped.day+'日目'+(s.stopped.reason?'（'+s.stopped.reason+'）':''));
 // 第30回: the price is asked as three separate questions (月330円・年3,300円・比較の月398円), each 使う/使わない/分からない.
 // A record saved with the earlier single question keeps its own line, so it is counted apart and never mixed in.
 // 第35回: the free text is written as one JSON string (line breaks and " / " stay inside it), so it can never add a line,
 // a field or a date to the record; '-' when empty. Records written before keep their raw text and are still read.
 const f=rec.final,w=String(f?.why||'').slice(0,200),why=' / 理由='+(w.trim()&&w.trim()!=='-'?JSON.stringify(w):'-');
 if(f&&f.price!=null&&!f.prices)out.push('最終:続けたい機能='+(f.keep||'未回答')+' / 価格への回答='+f.price+why);
 // 第32回: the day the answer was saved (回答日). An answer counts only if it was saved on day 14 or later (the totals check it).
 else out.push('最終:続けたい機能='+(f?.keep||'未回答')+' / 月330円='+(f?.prices?.m330||'未回答')+' / 年3300円='+(f?.prices?.y3300||'未回答')+' / 月398円='+(f?.prices?.m398||'未回答')+' / 回答日='+(f&&isDay(f.date)?f.date:'未回答')+why);
 return out.join('\n');
}
const api=Object.freeze({refillCandidates,prepSummary,summarize,recordText,isDay,addDays,PERIOD});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreValidation=api;
})(typeof globalThis!=='undefined'?globalThis:this);
