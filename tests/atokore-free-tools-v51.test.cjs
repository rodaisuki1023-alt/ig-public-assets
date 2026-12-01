// v51 第14回: free SEO tools (packing list to print, diaper days and order date) and the demand validation
// mocks (明日の保育園準備, 補充のお知らせ, 14-day record). Isolated drafts: nothing is sent or published.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const L=require('../atokore-tools-v51/tools-list-v51.js');
const T=require('../atokore-tools-v51/tools-calc-v51.js');
const V=require('../atokore-validation-v51/validation-core-v51.js');
const core=require('../atokore-live-v125/family-prep-v51.js');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

const state=()=>({v:1,children:[{id:'a',name:'上の子'},{id:'b',name:'下の子'}],
 week:{a:{1:[{id:'1',name:'着替え'},{id:'2',name:'お昼寝布団のカバー'}],2:[{id:'3',name:'着替え'}]},b:{1:[{id:'4',name:'おむつ'}]}},
 events:{a:{'2026-12-01':{label:'プール',rows:[{id:'5',name:'水着'},{id:'6',name:'着替え'}]}}}});

test('packing list: weekday rows plus the date\'s event rows per child; a repeated name is shown once with both reasons',()=>{
 const tue=L.dayList(state(),'2026-12-01');                      // 2026-12-01 is a Tuesday
 assert.deepEqual(tue[0].rows,[{name:'着替え',why:['火曜','プール']},{name:'水着',why:['プール']}]);
 assert.deepEqual(tue[1].rows,[]);
 const mon=L.dayList(state(),'2026-11-30');
 assert.deepEqual(mon.map(c=>c.rows.map(r=>r.name)),[['着替え','お昼寝布団のカバー'],['おむつ']]);
 assert.deepEqual(L.dayList(state(),'2026-02-30'),[]);
 assert.deepEqual(L.dayList({...state(),v:2},'2026-11-30'),[]);
});
test('packing list: the week table marks each weekday; text for a memo; next school day skips weekends and days off',()=>{
 const t=L.weekTable(state(),'2026-11-30');
 assert.deepEqual(t[0].dates,['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04']);
 assert.deepEqual(t[0].rows.find(r=>r.name==='着替え').on,[true,true,false,false,false]);
 assert.deepEqual(t[0].rows.find(r=>r.name==='水着').on,[false,true,false,false,false]);
 assert.deepEqual(L.weekTable(state(),'2026-12-01'),[],'not a Monday');
 assert.equal(L.toText(L.dayList(state(),'2026-11-30'),'2026-11-30'),'11/30（月）の持ち物\n【上の子】\n□ 着替え\n□ お昼寝布団のカバー\n【下の子】\n□ おむつ');
 assert.equal(L.nextSchoolDay('2026-11-27'),'2026-11-30');      // Friday -> Monday
 assert.equal(L.nextSchoolDay('2026-11-27',['2026-11-30']),'2026-12-01');
 assert.equal(L.mondayOf('2026-11-29'),'2026-11-30');            // Sunday counts to the coming week
 assert.equal(L.mondayOf('2026-12-03'),'2026-11-30');
});
test('packing list: shapes the app would not accept are refused (children, names, rows)',()=>{
 const s=state();
 assert.equal(L.valid(s),true);
 assert.equal(L.valid({...s,children:[]}),false);
 assert.equal(L.valid({...s,children:[...s.children,{id:'c',name:'c'},{id:'d',name:'d'},{id:'e',name:'e'}]}),false);
 assert.equal(L.valid({...s,week:{x:{1:[]}}}),false);
 assert.equal(L.valid({...s,week:{a:{1:[{id:'1',name:'x'.repeat(41)}]}}}),false);
 assert.equal(L.valid({...s,events:{a:{'2026-13-01':{rows:[]}}}}),false);
});
test('diaper order date: run-out minus delivery and spare days; late and same-day cases; bad input explained',()=>{
 const r=T.daysLeft({bags:2,perBag:60,loose:10,perDay:6});            // 130 sheets, 21 days
 assert.deepEqual(T.orderBy({days:r.days,today:'2026-11-28',leadDays:2,spareDays:2}),{runOut:'2026-12-19',orderDate:'2026-12-15',margin:17,status:'later'});
 assert.equal(T.orderBy({days:4,today:'2026-11-28',leadDays:2,spareDays:2}).status,'today');
 const late=T.orderBy({days:1,today:'2026-11-28',leadDays:2,spareDays:0});
 assert.equal(late.status,'late');assert.equal(late.orderDate,'2026-11-28');
 assert.equal(T.orderBy({days:5,today:'2026-11-28',leadDays:2}).status,'later','spare days default to 0');
 assert.ok(T.orderBy({days:5,today:'2026-11-28',leadDays:''}).error);
 assert.ok(T.orderBy({days:5,today:'2026-11-28',leadDays:1.5}).error);
 assert.ok(T.orderBy({days:-1,today:'2026-11-28',leadDays:1}).error);
});
test('refill reminder mock: the rule with its reason; unknown amounts ask to check; added, snoozed and off are quiet',()=>{
 const items=[{id:'d',name:'おむつ',unit:'枚',qty:40,perDay:6,leadDays:2,spareDays:2},{id:'w',name:'おしりふき',unit:'パック',qty:1,perDay:0.34,leadDays:2,spareDays:1},{id:'m',name:'粉ミルク',unit:'g',qty:null,perDay:null,leadDays:2,spareDays:2}];
 const r=V.refillCandidates(items,'2026-11-28');
 assert.deepEqual(r.map(x=>x.status),['ok','notify','check']);
 assert.equal(r[1].daysLeft,2);assert.equal(r[1].threshold,3);assert.equal(r[1].runOut,'2026-11-30');
 assert.match(r[1].reason,/残り1パック、1日0.34パックで約2日。届くまで2日＋余裕1日＝3日以内/);
 assert.equal(V.refillCandidates(items,'2026-11-28',{added:{w:'2026-11-28'}})[1].status,'added');
 assert.equal(V.refillCandidates(items,'2026-11-28',{added:{w:'2026-11-20'}})[1].status,'notify','an old add does not silence it');
 assert.equal(V.refillCandidates(items,'2026-11-28',{snoozed:{w:'2026-11-29'}})[1].status,'snoozed');
 assert.equal(V.refillCandidates(items,'2026-11-29',{snoozed:{w:'2026-11-29'}})[1].status,'notify','the next day it is shown again');
 assert.equal(V.refillCandidates(items,'2026-11-28',{muted:{w:true}})[1].status,'off');
 assert.equal(V.refillCandidates([{...items[0],perDay:0}],'2026-11-28')[0].status,'check','no use recorded: never a guess');
});
test('tomorrow\'s preparation mock: the app\'s planDay and shortagePlan; nothing is added to the list by itself',()=>{
 const model={children:[{id:'a',name:'上の子'},{id:'b',name:'下の子'}],
  week:{a:{1:[{name:'着替え'},{name:'おしりふき'}]},b:{1:[{name:'おむつ'},{name:'着替え'},{name:'おむつ'}]}},
  events:{a:{'2026-11-30':{label:'プール',rows:[{name:'水着'}]}}},
  stocks:[{id:'s1',name:'おむつ',unit:'枚',qty:3,perDay:5},{id:'s2',name:'おしりふき',unit:'パック',qty:null,perDay:1}],buys:[]};
 const s=V.prepSummary(core,model,'2026-11-30');
 assert.deepEqual(s.children.map(c=>c.rows.map(r=>r.name)),[['着替え','おしりふき','水着'],['おむつ','着替え']]);
 assert.equal(s.children[0].event,'プール');
 assert.deepEqual(s.stock.map(i=>[i.name,i.required,i.available,i.status,i.add]),[['おむつ',5,3,'shortage',2]]);
 assert.equal(s.unresolved,1,'the wipes count is unknown: asked, not guessed');
 const queued=V.prepSummary(core,{...model,buys:[{stockId:'s1',name:'おむつ',unit:'枚',qty:2}]},'2026-11-30');
 assert.equal(queued.stock[0].status,'queued');
 assert.equal(V.prepSummary(core,model,'2026-11-29').children.every(c=>c.rows.length===0),true,'Sunday: no weekly rows');
});
test('14-day record: day 0 is the chosen start; weeks 1-7 and 8-14 with fixed denominators; used days apart from opens',()=>{
 const rec={v:2,start:'2026-12-01',pre:{how:'紙',minutes:15,forgot:'1〜2回',missed:'0回'},stop:null,final:null,days:{
  '2026-11-30':{junbi:3},                                              // before the start: not counted
  '2026-12-02':{forgot:'なし',minutes:10,useful:'使わなかった'},          // day 1
  '2026-12-03':{forgot:'登園なし'},                                      // day 2
  '2026-12-04':{minutes:0,forgot:'あり'},                                // day 3: 0 minutes is an answer
  '2026-12-10':{junbi:2,hoju:1,added:1,forgot:'なし',minutes:6},         // day 9
  '2026-12-11':{junbi:1}}};                                             // day 10: opened, no answer
 const s=V.summarize(rec,'2026-12-11');
 assert.equal(s.dayNumber,10);assert.equal(s.phase,'trial');
 assert.deepEqual([s.week1.days,s.week1.answered,s.week1.unanswered,s.week1.noSchool,s.week1.forgotDays,s.week1.minutesMedian,s.week1.minutesDays],[7,3,4,1,1,5,2]);
 assert.deepEqual([s.week2.days,s.week2.completeDays,s.week2.unanswered,s.week2.junbiDays,s.week2.junbiOpens,s.week2.hojuDays,s.week2.added],[3,2,1,2,3,1,1],'today (day 10) is not yet missing');
 assert.equal(V.summarize(rec,'2026-12-01').phase,'day0');
 assert.equal(V.summarize(rec,'2026-12-20').phase,'over');assert.equal(V.summarize(rec,'2026-12-20').week2.days,7);
 assert.deepEqual(V.summarize({...rec,start:null},'2026-12-11'),{started:false});
 const stopped=V.summarize({...rec,stop:{date:'2026-12-05',reason:'忙しい'}},'2026-12-11');
 assert.deepEqual(stopped.stopped,{day:4,reason:'忙しい'});assert.equal(stopped.week1.days,4,'no days counted after stopping');assert.equal(stopped.week2.days,0);
 const t=V.recordText(rec,'2026-12-11');
 assert.match(t,/開始日（0日目）:2026-12-01 \/ 期間:1〜14日目（2026-12-02〜2026-12-15） \/ 今日:10日目/);
 assert.match(t,/事前:今の準備=紙 \/ 準備の分=15 \/ 直近2週の忘れ物=1〜2回/);
 assert.match(t,/2日目 2026-12-03 \/ 準備画面:0回 \/ 補充画面:0回 \/ 買い物候補へ:0件 \/ 忘れ物:登園なし \/ 買い忘れ:未回答 \/ 準備の分:未回答/);
 assert.match(t,/3日目 2026-12-04 .*準備の分:0 /);
 assert.match(t,/1〜7日目（いつもどおり）: 経過7日中 回答3日・未回答4日・登園なし1日/);
 assert.match(t,/8〜14日目（模擬画面）: 経過3日中 .* 準備画面を使った日2日（3回）/);
 assert.match(t,/最終:続けたい機能=未回答/);
 assert.doesNotMatch(t,/2026-11-30/);
});
test('draft pages: out of search, send nothing, no notification or payment code, mock pages say what they are',()=>{
 const pages=['atokore-tools-v51/hoikuen-mochimono/index.html','atokore-tools-v51/omutsu-nokori/index.html','atokore-validation-v51/index.html','atokore-validation-v51/junbi/index.html','atokore-validation-v51/hoju/index.html'];
 const scripts=['atokore-tools-v51/tools-list-v51.js','atokore-tools-v51/tools-calc-v51.js','atokore-validation-v51/validation-core-v51.js','atokore-validation-v51/validation-store-v51.js'];
 for(const p of [...pages,...scripts]){
  const s=read(p);
  assert.doesNotMatch(s,/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|<script src="https?:|<link[^>]+href="https?:/,p);
  assert.doesNotMatch(s,/Notification\.|PushManager|showNotification|serviceWorker\.register|stripe|checkout/i,p);
  assert.doesNotMatch(s,/新生児は|平均\d+枚|必ず|No\.?1|日本一|業界初/,p);
 }
 for(const p of pages)assert.match(read(p),/<meta name="robots" content="noindex,nofollow">/,p);
 for(const p of pages.slice(2))assert.match(read(p),/class="mock"/,p);
 assert.match(read(pages[0]),/持ち物は園によって違う/);
 assert.match(read(pages[1]),/計算のしかた/);
 assert.match(read(pages[3]),/atokore-live-v125\/family-prep-v51\.js/,'the mock uses the app\'s own planDay');
 // The free tools never write into the app's keys; the mock reads the tool's key and never writes it.
 for(const p of [...pages,...scripts])assert.doesNotMatch(read(p),/setItem\(['"]atokore(PreviewTrial|Prep|TrialV4)/,p);
 assert.doesNotMatch(read(pages[3]),/setItem\('atokoreToolsDaycareV2'/);
});

// 第38回: Saturday care (土曜保育). Off by default (Mon-Fri as before); on, Saturday joins the week table and the
// next school day. Sunday never does.
test('packing list (第38回): Saturday joins the week table and the next school day only when switched on',()=>{
 const s=state();s.week.a[6]=[{id:'7',name:'土曜の着替え'}];
 assert.deepEqual(L.weekTable(s,'2026-11-30')[0].dates.length,5,'off: Mon-Fri as before');
 const t=L.weekTable(s,'2026-11-30',{saturday:true});
 assert.deepEqual(t[0].dates,['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05']);
 assert.deepEqual(t[0].rows.find(r=>r.name==='土曜の着替え').on,[false,false,false,false,false,true]);
 assert.deepEqual(t[1].rows.map(r=>r.on.length),[6]);
 assert.equal(L.nextSchoolDay('2026-12-04'),'2026-12-07');                        // Friday -> Monday (off)
 assert.equal(L.nextSchoolDay('2026-12-04',[],{saturday:true}),'2026-12-05');     // Friday -> Saturday (on)
 assert.equal(L.nextSchoolDay('2026-12-05',[],{saturday:true}),'2026-12-07');     // Saturday -> Monday, never Sunday
 assert.equal(L.nextSchoolDay('2026-12-04',['2026-12-05'],{saturday:true}),'2026-12-07');   // a Saturday off is skipped
 assert.equal(L.mondayOf('2026-12-05'),'2026-11-30');                             // Saturday belongs to its own week
 assert.deepEqual(L.dayList(s,'2026-12-05')[0].rows,[{name:'土曜の着替え',why:['土曜']}]);
 assert.equal(L.toText(L.dayList(s,'2026-12-05').slice(0,1),'2026-12-05'),'12/5（土）の持ち物\n□ 土曜の着替え');
});
