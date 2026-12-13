/* Trial v44: reversible counters, category rows and explicit replenishment. */
(function(root){
'use strict';
const doc=typeof document==='undefined'?null:document;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DATA='atokoreTrialV4',PREF='atokoreDisplayPrefsV1';
const CATS=['ベビー','離乳食','食料品','日用品','衛生・薬','子ども','衣類','家電・生活用品','防災','その他'];
const copy=v=>JSON.parse(JSON.stringify(v));
function snapshot(){try{return copy({items,buys,routines})}catch(_){return {items:[],buys:[],routines:[]}}}
function stockLabel(x){return (x.qtyBasis==='unopened'?'未開封 ':'残り ')+x.qty+(x.unit||'個')+(x.qtyBasis==='unopened'&&x.inUse?'・使用中あり':'')}
// v51: a purchase of a product with a detailed estimate also stored that purchase in its own field
// (tp…, see stock-levels-v51.js). Undo clears exactly that field when it still holds that purchase;
// a purchase already counted into a later correction cannot be taken apart, so it asks to check.
const ENTRY=/^tp[0-9a-z]{1,13}$/;
function addedEntries(a,b){
 if(!a||!b)return [];
 return Object.keys(b).filter(f=>ENTRY.test(f)&&b[f]&&typeof b[f]==='object'&&b[f].k&&(!a[f]||a[f].k!==b[f].k)).map(f=>({field:f,k:b[f].k}));
}
function undoEntries(row,c){
 if(!row||!c.entries)return;
 for(const {field,k} of c.entries){
  if(!row[field]||row[field].k!==k)continue;
  delete row[field];
  const t=row.track;
  if(t&&typeof t==='object'&&Array.isArray(t.seen)&&t.seen.includes(k))row.track={...t,check:'purchase_undo'};
 }
}
function inverseCounters(current,changes){
 const next=copy(current);
 for(const c of changes){
  const row=next[c.key].find(x=>String(x.id)===String(c.id));
  if(!row||row.name!==c.name||row.unit!==c.unit||Number(row.qty)-c.delta<0||Number(row.qty)-c.delta>99999)throw Error('商品が変更されたため、その操作を戻せません。現在の内容をご確認ください。');
  // A row the undone action created is removed whole (never left behind at 0), but only while it
  // is exactly as that action left it; otherwise nothing is changed.
  if(c.created){
   if(Number(row.qty)!==c.delta)throw Error('商品が変更されたため、その操作を戻せません。現在の内容をご確認ください。');
   next[c.key]=next[c.key].filter(x=>x!==row);continue;
  }
  row.qty=Number(row.qty)-c.delta;
  if(c.usage)row.usage=Math.max(0,(Number(row.usage)||0)-c.usage);
  undoEntries(row,c);
 }
 return next;
}
// Presentation-only age parsing: ambiguous labels are never guessed.
function foodMonth(name){
 const n=String(name??'').normalize('NFKC');
 const pattern=/(\d+)\s*[歳才](?:\s*(\d+)\s*[かカケヶヵ箇]月|\s*(半))?|(\d+)(?:\s*[〜~、-]\s*(\d+))?\s*[かカケヶヵ箇]月/g;
 const hits=[...n.matchAll(pattern)]; if(hits.length!==1)return null;
 const m=hits[0],value=m[1]?Number(m[1])*12+(m[2]?Number(m[2]):m[3]?6:0):Number(m[4]);
 return Number.isInteger(value)&&value>0&&value<=48?value:null;
}
function foodMonthLabel(month){if(month==null)return '月齢未設定';if(month<12)return month+'か月頃から';const y=Math.floor(month/12),m=month%12;return y+'歳'+(m?m+'か月':'')+'頃から'}
function foodMonthFor(item){
 const explicit=Number(item?.babyFoodMonth);
 if(Number.isInteger(explicit)&&explicit>=1&&explicit<=48)return explicit;
 const d=root.AtokoreBabyFood?.describe?.(item);
 return d?.id&&Number.isInteger(d.month)?d.month:foodMonth(item?.name);
}
// 第25回 1行表示: a long name is cut after two lines, so the words that tell sizes apart (テープ M / パンツ L,
// 45L 50枚, 80枚×3) are kept apart and always shown at the end. Display only: the saved name is never changed and
// head + tail is exactly the name. Fonts differ between phones, so this does not depend on how wide letters are.
const SIZE_WORD=/^(?:新生児|NB|S|M|L|LL|XL|XXL|XXXL|BIG|ビッグ|ビッグより大きい(?:サイズ)?|\d+(?:[.,]\d+)?(?:cm|mm|m|g|kg|mg|ml|mL|ML|l|L|枚|個|袋|本|缶|ロール|パック|入り?|錠|包|食|回分|組|足)(?:[×xX＊*]\d+[^\s]*)?)$/;
function sizeTail(name){
 const text=String(name??''),words=text.split(/(\s+)/);
 if(words.length<3)return [text,''];
 const last=words[words.length-1],prev=words[words.length-3];
 let start=words.length-1;
 const pair=prev&&words.length>3&&(prev+' '+last).length<=8;   // a longer tail would leave too little for the brand
 if(!SIZE_WORD.test(last)){
  // A short word after the size (810g 大缶) stays with it.
  if(!(pair&&SIZE_WORD.test(prev)&&last.length<=3))return [text,''];
  start-=2;
 }else if(pair&&(SIZE_WORD.test(prev)||prev.length<=4))start-=2;
 const tail=words.slice(start).join(''),head=words.slice(0,start).join('');
 return head.trim()?[head,tail]:[text,''];
}
const api={stockLabel,inverseCounters,foodMonth,foodMonthLabel,foodMonthFor,sizeTail,distinctTail,VIEWS:['cards','list','row']};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokorePolish=api;
if(!doc)return;
// 第24回 (owner-approved mock): three stock views, 写真3列 (cards) / 詳細一覧 (list) / 1行表示 (row). A saved choice is
// always kept. Without one, a person who already has products keeps the 写真3列 they have been seeing; a new person
// (no products yet) starts with 1行表示, and that choice is saved so it does not change when products are added.
const VIEWS=['cards','list','row'];
let undo=null,undoTimer=null,mode=null;
try{const v=JSON.parse(root.localStorage.getItem(PREF)||'{}').stockView;if(VIEWS.includes(v))mode=v}catch(_){}
function savePref(m){try{const p=JSON.parse(root.localStorage.getItem(PREF)||'{}');root.localStorage.setItem(PREF,JSON.stringify({...p,stockView:m}));return true}catch(_){return false}}
function currentMode(){
 if(mode)return mode;
 // Decided only once the products are known; until then nothing is saved (an existing person is never taken for new).
 let has=null;try{if(Array.isArray(items))has=items.length>0}catch(_){}
 if(has===null)return 'cards';
 mode=has?'cards':'row';if(mode==='row')savePref(mode);
 return mode;
}
function message(t){root.notifyAtokoreV125H?.(t)}
function persist(next){
 root.AtokoreDataSafety?.assertWritable?.();
 const raw=JSON.stringify(next);root.localStorage.setItem(DATA,raw);
 if(root.localStorage.getItem(DATA)!==raw)throw Error('保存結果を確認できませんでした');
 items=next.items;buys=next.buys;routines=next.routines;
 root.render?.();
}
function log(title,detail,extra){root.AtokoreHistory?.add(title,detail,'stock','↶',extra)}
// v51 (Work: shared undo race): every bar belongs to one action. A late answer for an older action
// clears only its own bar (clearUndo(run)), never the bar of a purchase made meanwhile.
function clearUndo(run){if(run&&undo!==run)return;undo=null;clearTimeout(undoTimer);doc.getElementById('atkUndoBar')?.remove()}
// v51 (Muse N-3): the last purchase can still be undone after leaving the screen, from a button on
// the shopping page, for at most LAST_PURCHASE_MS and only once. The same undo runs as from the
// bar: it refuses when the products changed, checks the shared ticket on the server while sharing,
// and also takes the purchase out of the estimate. Kept in memory only (a reload ends it).
// v51 (Work P1): the deadline is decided when the undo starts, by both the bar and the button, not
// only when the button is drawn, so a screen left open (or frozen in the background) cannot undo
// after 10:00. Undo is allowed while elapsed < 10:00; 10:00 itself is refused. An undo that started
// before the deadline is finished, never stopped half-way: stopping after the server answered would
// leave the stock and the estimate out of step. Elapsed time is the larger of the wall clock and the
// monotonic clock, so setting the phone's clock back cannot extend the window (setting it forward
// only ends it early). While sharing, the server applies the same window to its own receive time
// (proposal atokore-purchase-undo-window-v51.sql), which is the strict guarantee across phones.
const LAST_PURCHASE_MS=10*60*1000;
const EXPIRED_TEXT='「買った」から10分を過ぎたため、取り消せません。ストックの数量を直接直してください。';
const mono=()=>root.performance&&typeof root.performance.now==='function'?root.performance.now():NaN;
function stamp(){return {wall:Date.now(),mono:mono()}}
function elapsed(at){const w=Date.now()-at.wall,m=mono()-at.mono;return Number.isFinite(m)?Math.max(w,m):w}
function withinUndo(at){const e=elapsed(at);return e>=0&&e<LAST_PURCHASE_MS}
let lastPurchase=null,lastTimer=null,lastSeq=0;   // lastSeq: each purchase's own identity on the shopping page
function renderLastPurchase(){
 clearTimeout(lastTimer);lastTimer=null;
 const anchor=doc.getElementById('buyList');let b=doc.getElementById('atkLastPurchaseUndo');
 // An undo already running is drawn as busy until it finishes, even across the deadline. Busy and
 // errors belong to that purchase only (a newer purchase starts clean).
 const lastBusy=!!lastPurchase?.busy;
 const live=lastPurchase&&(lastBusy||withinUndo(lastPurchase.at));
 if(!live){if(lastPurchase&&undo===lastPurchase.run)clearUndo();lastPurchase=null}
 if(!anchor||!live){b?.remove();return}
 // 第38回: the panel is built once and then only updated. Rebuilding it with innerHTML replaced the 取り消す button, so a
 // redraw between the press and the release (the minute tick, a return to the app) lost the tap: no click reached it.
 if(!b){b=doc.createElement('div');b.id='atkLastPurchaseUndo';b.className='atk-last-purchase';
  const k=doc.createElement('button');k.type='button';k.setAttribute('data-atk-last-undo','');b.append(doc.createElement('span'),k);anchor.before(b)}
 // Which purchase this panel is (Work 7th, WebKit): A's late answer can never redraw it as A.
 b.dataset.atkLastFor=String(lastPurchase.seq);
 // 第61回 (Muse P3): right after a purchase it said 「約1分前」; under a minute it now says 「たった今」.
 const e=elapsed(lastPurchase.at),min=Math.max(1,Math.round(e/60000)),ago=e<60000?'たった今':'約'+min+'分前';
 const label=b.querySelector('span'),k=b.querySelector('[data-atk-last-undo]');
 // 第41回 (WebKit CI): write a text only when it changes. Assigning textContent replaces the text node even when the text
 // is the same, and WebKit does not deliver a click whose pressed node was removed: a redraw during a press lost the tap.
 const setText=(el,t)=>{if(el.textContent!==t)el.textContent=t};
 setText(label,'直前の「買った」：'+lastPurchase.label+'（'+ago+'・あと'+Math.max(1,Math.ceil((LAST_PURCHASE_MS-e)/60000))+'分取り消せます）');
 if(k.disabled!==lastBusy)k.disabled=lastBusy;setText(k,lastBusy?'取り消し中…':'取り消す');
 let alert=b.querySelector('p[role="alert"]');
 if(lastPurchase.error){if(!alert){alert=doc.createElement('p');alert.setAttribute('role','alert');b.append(alert)}setText(alert,lastPurchase.error)}else alert?.remove();
 // Redraw at the deadline (and each minute for the label). Timers stall in the background, so
 // returning to the page also redraws (visibilitychange/pageshow below), and the start re-checks.
 if(!lastBusy)lastTimer=setTimeout(renderLastPurchase,Math.max(50,Math.min(e<60000?60000-e:60000,LAST_PURCHASE_MS-e)));
}
// 第39回 / 第40回: the button is reused across redraws (第38回), so a click must be tied to the purchase it was PRESSED on.
// Presses come from Pointer Events only (pointerId, pointerType). On touch, the compatibility mousedown/mouseup arrive
// only after the finger is lifted, so a mousedown must never re-target a press (第39回 C did, and B was undone: found by
// the coordinator's touch check). Browsers without Pointer Events use touch events, and a mousedown right after a touch is
// ignored. A keyboard or assistive-technology activation (detail 0, no press) acts on the purchase shown.
const HAS_POINTER=typeof root.PointerEvent==='function';
let presses=[],lastTouchAt=0;   // {id, seq, up, cancelled}: presses made on the 取り消す button since its last click
function pressDown(id,e){
 presses=presses.filter(p=>!p.up);   // a released press that got no click (the finger slid off) is forgotten
 if(e.target?.closest?.('[data-atk-last-undo]'))presses.push({id,seq:lastPurchase?lastPurchase.seq:null,up:false,cancelled:false});
}
function pressEnd(id,cancelled){for(const p of presses)if(p.id===id){p.up=true;if(cancelled)p.cancelled=true}}
if(HAS_POINTER){
 doc.addEventListener('pointerdown',e=>pressDown('p'+e.pointerId,e),true);
 doc.addEventListener('pointerup',e=>pressEnd('p'+e.pointerId,false),true);
 doc.addEventListener('pointercancel',e=>pressEnd('p'+e.pointerId,true),true);
}else{
 doc.addEventListener('touchstart',e=>{lastTouchAt=Date.now();for(const t of e.changedTouches||[])pressDown('t'+t.identifier,e)},true);
 doc.addEventListener('touchend',e=>{lastTouchAt=Date.now();for(const t of e.changedTouches||[])pressEnd('t'+t.identifier,false)},true);
 doc.addEventListener('touchcancel',e=>{for(const t of e.changedTouches||[])pressEnd('t'+t.identifier,true)},true);
 doc.addEventListener('mousedown',e=>{if(Date.now()-lastTouchAt>=1000)pressDown('m',e)},true);
 doc.addEventListener('mouseup',()=>pressEnd('m',false),true);
}
// 'ok' only when every press behind a physical click was made on `lp` and none was cancelled. A click whose press is
// unknown, cancelled or made on another purchase undoes nothing (the safe side: the person taps again).
function pressVerdict(e,lp){
 const mine=presses;presses=[];
 if(e.detail===0)return 'ok';
 if(!mine.length)return 'unknown';
 if(mine.some(p=>p.cancelled))return 'cancelled';
 return mine.every(p=>p.seq===lp.seq)?'ok':'changed';
}
doc.addEventListener('click',async e=>{
 const t=e.target.closest?.('[data-atk-last-undo]');const lp=lastPurchase;if(!t||!lp||lp.busy)return;
 const verdict=pressVerdict(e,lp);
 if(verdict==='changed'){message('表示が「'+lp.label+'」に変わったため、取り消していません。取り消す場合は、もう一度押してください。');return}
 if(verdict!=='ok'){if(verdict==='unknown')message('取り消していません。取り消す場合は、もう一度押してください。');return}
 if(!withinUndo(lp.at)){renderLastPurchase();message(EXPIRED_TEXT);return}
 lp.busy=true;lp.error=null;renderLastPurchase();
 // Whatever happens, only THIS purchase's state is touched when the answer comes back.
 try{const focus=await lp.run();if(lastPurchase===lp)lastPurchase=null;clearUndo(lp.run);if(focus&&doc.activeElement===doc.body)focus();message('直前の「買った」を取り消しました')}
 catch(err){lp.error=err.message||'取り消せませんでした。'}
 finally{lp.busy=false;if(lastPurchase===lp||!lastPurchase)renderLastPurchase()}
});
doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')renderLastPurchase()});
root.addEventListener?.('pageshow',()=>renderLastPurchase());
doc.addEventListener('atokore-page-changed',()=>clearUndo());
doc.addEventListener('atokore-page-changed',()=>renderLastPurchase());
// v51 estimate after a shared undo (Work 7th). Where the reviewed undo SQL runs (trial households:
// AtokoreHousehold.serverUndoEstimate()), the server removes this purchase's estimate entries in the SAME
// transaction as the stock and the shopping row; the phone only syncs, nothing is inferred or repaired here.
// Elsewhere the phone removes them itself, only after the server CONFIRMED the undo. If that save fails,
// the confirmed repair is kept (persisted) and applied on the next start, sync or return to the app,
// idempotently (only while the field still holds that purchase). An undo whose outcome is unknown is never
// repaired by guess (no time limits, no shopping-row inference).
const REPAIR='atokoreUndoRepairV1';
function revertEstimate(changes){const cur=snapshot();for(const c of changes)undoEntries(cur.items.find(x=>String(x.id)===String(c.id)),c);persist(cur)}
function readRepairs(){
 try{const v=JSON.parse(root.localStorage.getItem(REPAIR)||'[]');return Array.isArray(v)?v.filter(r=>r&&typeof r.id==='string'&&r.state==='confirmed'&&Array.isArray(r.changes)):[]}
 catch(e){console.error('あとこれ: 見積もりの修復記録を読めません',e);return []}
}
function writeRepairs(list){
 const raw=JSON.stringify(list);
 if(list.length){root.localStorage.setItem(REPAIR,raw);if(root.localStorage.getItem(REPAIR)!==raw)throw Error('verify')}
 else root.localStorage.removeItem(REPAIR);
}
function keepConfirmedRepair(r){try{writeRepairs([...readRepairs().filter(x=>x.id!==r.id),r]);return true}catch(e){console.error('あとこれ: 見積もりの修復記録',e);return false}}
let reconciling=false;
function applyConfirmedRepairs(){
 if(reconciling)return;
 const list=readRepairs();if(!list.length)return;
 const hh=root.AtokoreHousehold;
 reconciling=true;
 try{
  const left=[];let fixed=0;
  for(const r of list){
   // Only in the household (and as the person) that confirmed it; never applied to another household.
   if(!hh?.homeState?.().joined||r.household!==hh.householdId?.()||r.user!==hh.myId?.()){left.push(r);continue}
   // Applied again on every pass (idempotent) and kept until a synced state with nothing pending shows
   // the entries gone: a sync that wrote the server's view meanwhile cannot lose the repair.
   try{revertEstimate(r.changes)}catch(e){console.error('あとこれ: 見積もりの取り消し（再試行）',e);left.push(r);continue}
   const st=hh.status?.()||{},cur=snapshot();
   const gone=r.changes.every(c=>{const row=cur.items.find(x=>String(x.id)===String(c.id));return !row||c.entries.every(e=>!row[e.field]||row[e.field].k!==e.k)});
   if(gone&&st.state==='synced'&&!st.pending){fixed++;continue}
   left.push(r);
  }
  try{writeRepairs(left)}catch(e){console.error('あとこれ: 見積もりの修復記録',e)}
  if(fixed)message('見積もりも取り消しました');
 }finally{reconciling=false}
}
doc.addEventListener('atokore-household-updated',applyConfirmedRepairs);
doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')applyConfirmedRepairs()});
root.addEventListener?.('pageshow',()=>applyConfirmedRepairs());
// 第61回 (Muse C-1): a fast double tap on 「✓ 買った」 must buy once. After the first tap the row leaves the list and the
// undo bar / last-purchase panel or the next row's 「買った」 can land under the same finger, so the second tap undid the
// purchase or bought another product (reproduced at 80/250/500 ms on L). For a short time after a purchase, a second
// pointer activation on the SAME spot is not delivered, touch or mouse. Keyboard and assistive-technology activations
// (detail 0) still act at once, other places on the screen still work, and a deliberate tap after the guard (buying the
// next row, or 元に戻す) works as before. The guard is longer than the 500 ms double tap Muse measured, short enough
// not to feel like a lock; the undo bar stays for 20 s, so a deliberate undo right after the window still lands.
// 第76回 refined how "the same spot" is judged (press origin and pointer travel, guarded controls only); see below.
// 第76回: the guard now separates the tail of a double tap from a deliberate press by WHERE the press
// started, not by time and radius alone. Measured in a real browser (390x844): the 「買った」 button centre
// and the undo bar's 元に戻す centre are only 28 px apart, and a deliberate press on 元に戻す lands 82 ms
// after the purchase click, so an 800 ms / 48 px blanket block also swallowed deliberate undos, next
// purchases and unrelated controls (23 CI tests). A double tap's tail presses the SAME spot again
// (distance ~0, and for a mouse no pointer travel), while a deliberate press aims at another button:
// its press starts 28 px away (the neighbouring button centre) and a mouse travels to get there.
// The block therefore applies only to the two controls a tail can harm (the bar's 元に戻す and the
// purchase buttons), only when the press began within a small radius of the purchase spot (mouse 12 px,
// touch 20 px — both below the 28 px button-centre distance) and, for a mouse, without pointer travel.
// Everything else passes inside the window: the shopping-page 取り消す keeps its own press-origin
// protection (pressVerdict) and stays usable at once, navigation and unrelated controls work, and
// keyboard / assistive-technology activations (detail 0) still act at once. A press that began before
// the bar existed cannot target its button, so it never undoes through the bar. A deliberate guarded
// press that passes ends the guard, so buy -> undo -> buy the same row again works inside the window.
// The remaining ambiguous case (a touch press landing within 20 px of the purchase spot on purpose)
// is absorbed by the two undo routes: the shopping-page button at once, the bar after the window.
// 第78回 (Muse R77 B1): such a blocked press on the bar is no longer silent. The bar itself says, in its own status
// line (read by screen readers, no other notice or warning is replaced), that the press was stopped to prevent a
// double tap and what to do. Nothing else happens: no undo, the bar's 20 s and the purchase's undo deadline are
// unchanged, and the guard is not ended (a second tail is still stopped).
// 第78回 (Work R77 Low): a mouse that travelled away and came back to the purchase spot no longer counts as aiming
// elsewhere: only where the press begins decides (a bounce back within 12 px inside the window is a tail).
// 第78回 (Muse R77 P3): the bar's × is closed by a pointer only after the window (a tail 22 px off the purchase spot
// landed on it and closed the bar); keyboard and assistive technology close it at once, as before.
const TAP_GUARD_MS=800,TAP_GUARD_MOUSE_PX=12,TAP_GUARD_TOUCH_PX=20;
let tapNow=null,tapGuard=null,lastTouch=0,lastPress=null;
// The input that produced a click: a touch is seen as pointerdown(pointerType touch) or touchstart just before it.
root.addEventListener?.('pointerdown',e=>{if(e.pointerType==='touch')lastTouch=Date.now()},true);
root.addEventListener?.('touchstart',()=>{lastTouch=Date.now()},{capture:true,passive:true});
// Press origin of the next click (where and how the press began), mirroring the press tracking above.
function notePress(x,y,type){lastPress={x,y,t:Date.now(),type}}
if(HAS_POINTER){
 root.addEventListener?.('pointerdown',e=>notePress(e.clientX,e.clientY,e.pointerType||'mouse'),true);
}else{
 root.addEventListener?.('touchstart',e=>{const t=e.changedTouches?.[0];if(t)notePress(t.clientX,t.clientY,'touch')},{capture:true,passive:true});
 root.addEventListener?.('mousedown',e=>notePress(e.clientX,e.clientY,'mouse'),true);
}
// Only these controls can be harmed by a double tap's tail: undoing through the bar, or buying again.
const guardedTarget=e=>e.target?.closest?.('[data-atk-undo-run],.stableBuyStock,#buyDoneV125h,[data-ft-bought]')||null;
const UNDO_BLOCKED_HINT='二度押しを防ぐため、いまの押下は止めました。取り消すときは、もう一度「元に戻す」を押してください。';
function blockedHint(){
 const label=doc.querySelector('#atkUndoBar [role="status"]');if(!label)return;
 let hint=label.querySelector('.atk-undo-hint');
 if(!hint){hint=doc.createElement('span');hint.className='atk-undo-hint';label.append(hint)}
 hint.textContent=UNDO_BLOCKED_HINT;
 // It covers a little of the list above the bar, so it goes after a few seconds (the bar and its deadline stay).
 clearTimeout(hint._atkTimer);hint._atkTimer=setTimeout(()=>hint.remove(),5000);
 // The hint is drawn just above the bar (its buttons stay exactly where the finger is); a notice already shown above
 // the bar moves up above the hint instead of being covered.
 const top=hint.getBoundingClientRect().top;
 doc.querySelectorAll('#qaNotice.on,#stableToastV125h.on').forEach(n=>{n.style.bottom=(root.innerHeight-top+8)+'px'});
}
const isTouch=()=>Date.now()-lastTouch<1000;
root.addEventListener?.('click',e=>{
 const press=lastPress;lastPress=null;
 if(tapGuard&&Date.now()<tapGuard.until&&e.detail>0&&guardedTarget(e)){
  const type=press?.type||(isTouch()?'touch':'mouse');
  const px=press?press.x:e.clientX,py=press?press.y:e.clientY;
  const dist=Math.hypot(px-tapGuard.x,py-tapGuard.y);
  const aimed=type==='touch'?dist>TAP_GUARD_TOUCH_PX:dist>TAP_GUARD_MOUSE_PX;
  if(!aimed){e.preventDefault();e.stopImmediatePropagation();tapNow=null;if(e.target.closest('[data-atk-undo-run]'))blockedHint();return}
  tapGuard=null;   // a deliberate guarded press ends the guard (buy -> undo -> buy again)
 }
 // The bar's × inside the window: a pointer press there is a tail (nobody closes a bar 0.8 s after it appeared).
 if(tapGuard&&Date.now()<tapGuard.until&&e.detail>0&&e.target?.closest?.('[data-atk-undo-close]')){e.preventDefault();e.stopImmediatePropagation();tapNow=null;blockedHint();return}
 tapNow=e.detail>0?{x:e.clientX,y:e.clientY,t:Date.now(),touch:isTouch()}:null;
},true);
doc.addEventListener('atokore-page-changed',()=>{tapGuard=null});
function guardSameSpot(){if(tapNow&&Date.now()-tapNow.t<1000)tapGuard={x:tapNow.x,y:tapNow.y,touch:tapNow.touch,until:Date.now()+TAP_GUARD_MS}}
function offerUndo(label,run){
 clearUndo();root.AtokoreNotices.hide();undo=run;
 const node=doc.createElement('div');node.id='atkUndoBar';node.className='atk-undo-bar';
 const text=doc.createElement('span');text.setAttribute('role','status');text.textContent=label;
 const button=doc.createElement('button');button.type='button';button.textContent='元に戻す';button.setAttribute('data-atk-undo-run','');
 button.addEventListener('click',async()=>{
  if(button.disabled||undo!==run)return;button.disabled=true;clearTimeout(undoTimer);
  try{const focus=await run();clearUndo(run);if(focus&&doc.activeElement===doc.body)focus();message('直前の操作を元に戻しました')}
  catch(e){
   // Only this bar shows the error and gets more time; a newer bar is left as it is.
   if(undo!==run)return;
   text.textContent=e.message||'戻せませんでした。通信状態をご確認ください。';button.disabled=false;clearTimeout(undoTimer);undoTimer=setTimeout(()=>clearUndo(run),30000)}
 });
 const close=doc.createElement('button');close.type='button';close.className='atk-undo-close';close.setAttribute('data-atk-undo-close','');close.textContent='×';close.setAttribute('aria-label','取り消し案内を閉じる');close.addEventListener('click',()=>clearUndo(run));
 node.append(text,button,close);doc.body.append(node);undoTimer=setTimeout(()=>clearUndo(run),20000);
}
function rememberCounter(before,after,key){
 const changes=[];
 for(const a of before[key]){const b=after[key].find(x=>String(x.id)===String(a.id));if(b&&a.qty!==b.qty)changes.push({key,id:a.id,name:a.name,unit:a.unit,delta:Number(b.qty)-Number(a.qty),usage:(Number(b.usage)||0)-(Number(a.usage)||0)})}
 if(!changes.length)return;
 // 第78回 (Muse R77 P3): the bar appears where a − / ＋ near the bottom was pressed; a double tap's tail on its
 // 元に戻す undid the first change. The same double-tap guard as after a purchase stops such a tail (and says so).
 guardSameSpot();
 offerUndo(changes.length===1?changes[0].name+'の数量を変更しました':'数量を変更しました',()=>{
  persist(inverseCounters(snapshot(),changes));log('数量変更を取り消し',changes.map(c=>c.name).join('、'),{refs:changes.map(c=>({id:c.id,kind:c.key==='buys'?'buy':'item',name:c.name,unit:c.unit})),change:changes.length===1?'数量を'+(changes[0].delta>0?'−':'＋')+Math.abs(changes[0].delta)+(changes[0].unit||'個')+'戻した':undefined});
 });
}
for(const [name,key] of [['adj','items'],['badj','buys']]){
 const original=root[name];if(typeof original!=='function')continue;
 root[name]=function(...args){const before=snapshot(),result=original.apply(this,args),after=snapshot();rememberCounter(before,after,key);return result};
}
for(const name of ['buyOneToStockV125H','bought']){
 const original=root[name];if(typeof original!=='function')continue;
 root[name]=function(...args){
  const focused=doc.activeElement;
  const keyboardRow=focused?.matches('.stableBuyStock:focus-visible')?focused.closest('[data-buy-id]'):null;
  const before=snapshot(),result=original.apply(this,args),after=snapshot();
  const removed=before.buys.filter(x=>!after.buys.some(y=>String(y.id)===String(x.id)));
  if(!removed.length)return result;
  guardSameSpot();
  // Rows that did not exist before were created by this purchase; undo removes them entirely.
  const changes=after.items.flatMap(b=>{const a=before.items.find(x=>String(x.id)===String(b.id));const delta=Number(b.qty)-(Number(a?.qty)||0);
   const e=addedEntries(a,b),track=e.length?{entries:e}:{};
   return delta>0?[{key:'items',id:b.id,name:b.name,unit:b.unit,delta,usage:0,...(a?{}:{created:true}),...track}]:[]});
  const hh=root.AtokoreHousehold,shared=hh?.homeState?.().joined,ticket=shared?hh.capturePurchases?.(removed.map(x=>x.id)):null;
  let done=false,running=false;const at=stamp();
  const finish=()=>{done=true;if(lastPurchase?.run===runUndo)lastPurchase=null;renderLastPurchase()};
  const runUndo=async()=>{
   // One undo per purchase, from the bar or the shopping-page button, never twice or at once, and
   // only before the deadline. Checked here, before any change, so every entry point obeys it.
   if(done)throw Error('この購入はすでに取り消しました。');
   if(running)throw Error('取り消しを処理しています。');
   if(!withinUndo(at)){if(lastPurchase?.run===runUndo)lastPurchase=null;renderLastPurchase();throw Error(EXPIRED_TEXT)}
   running=true;try{return await undoOnce()}finally{running=false}
  };
  const undoOnce=async()=>{
   if(shared){
    if(!ticket?.length)throw Error('共有先を確認できませんでした。履歴から現在の内容をご確認ください。');
    await hh.undoPurchases(ticket);          // throws when refused or unconfirmed: nothing is repaired then
    finish();
    const tracked=changes.filter(c=>c.entries).map(c=>({id:c.id,entries:c.entries}));
    if(tracked.length&&!hh.serverUndoEstimate?.()){
     // Confirmed by the server: the phone removes this purchase's estimate entries (idempotent).
     try{revertEstimate(changes)}
     catch(e){
      console.error('あとこれ: 見積もりの取り消し',e);
      keepConfirmedRepair({id:ticket.map(x=>x.op).join(','),household:ticket[0].household,user:ticket[0].user,changes:tracked,state:'confirmed'});
      throw Error('「買った」は取り消しましたが、見積もりの保存に失敗しました。次の同期で自動的にやり直します。');
     }
    }
    return;
   }
   if(root.AtokoreHousehold?.homeState?.().joined)throw Error('家族共有の開始後は、この端末だけの購入を戻せません。');
   const next=inverseCounters(snapshot(),changes);
   for(const b of removed){
    if(next.buys.some(x=>String(x.id)===String(b.id)))throw Error('買い物リストが変わったため戻せません。');
    const at=before.buys.indexOf(b);
    const later=new Set(before.buys.slice(at+1).map(x=>String(x.id)));
    const index=next.buys.findIndex(x=>later.has(String(x.id)));
    next.buys.splice(index<0?next.buys.length:index,0,copy(b));
   }
   persist(next);log('「買った」を取り消し',removed.map(x=>x.name).join('、'),{refs:removed.map(x=>({id:x.id,kind:'buy',name:x.name,unit:x.unit})),change:'買い物リストに戻した'});
   finish();
   return ()=>{
    if(!doc.getElementById('pg-buy')?.classList.contains('on'))return;
    const row=[...doc.querySelectorAll('[data-buy-id]')].find(n=>n.dataset.buyId===String(removed[0].id));
    (row?.querySelector('.stableBuyStock')||doc.getElementById('buyName'))?.focus();
   };
  };
  offerUndo(removed.length+'商品を「買った」にしました',runUndo);
  lastPurchase={label:removed.map(x=>x.name).slice(0,2).join('、')+(removed.length>2?' ほか'+(removed.length-2)+'商品':''),run:runUndo,at,seq:++lastSeq};
  renderLastPurchase();
  if(keyboardRow&&!keyboardRow.isConnected&&doc.getElementById('pg-buy')?.classList.contains('on')){
   const index=before.buys.findIndex(b=>String(b.id)===keyboardRow.dataset.buyId);
   const controls=doc.querySelectorAll('#buyList .stableBuyStock');
   (controls[Math.min(index,controls.length-1)]||doc.getElementById('buyName'))?.focus();
  }
  return result;
 };
}
function inShopping(item){return snapshot().buys.some(x=>root.__atokoreCoreV125H.sameProduct(x,item))}
function replenish(id){
 const item=snapshot().items.find(x=>String(x.id)===String(id));if(!item||inShopping(item))return;
 // Unlike the stock list's quantity-add action, this button is idempotent per existing product.
 root.addStockOneToBuyV125H?.(item.id);root.renderHome?.();
 doc.querySelectorAll('[data-atk-replenish]').forEach(b=>{if(b.dataset.atkReplenish===String(id)){b.disabled=true;b.textContent='買い物に追加済み'}});
}
// 第24回: the top of the stock screen in one order — search, categories, the three views (one row), then 並び順 and
// 複数選択 side by side. The bulk card's explanation moves into the selection bar, where it applies. Nothing is
// removed: the same elements (ids, handlers) are only placed.
// 第25回: each element is placed once and never moved again. Moving the view buttons on a later redraw (e.g. when the
// category sub-filters appear under the categories) could land in the middle of a tap, and WebKit then drops the tap.
function arrangeTop(page,toggle){
 const chips=doc.getElementById('catChips');
 if(chips&&!toggle.dataset.atkPlaced){chips.after(toggle);toggle.dataset.atkPlaced='1'}
 let tools=doc.getElementById('atkStockTools');
 if(!tools){tools=doc.createElement('div');tools.id='atkStockTools';tools.className='atk-stock-tools'}
 if(!tools.isConnected){const compact=doc.getElementById('atkCompactPlenty');(compact&&compact.previousElementSibling===toggle?compact:toggle).after(tools)}
 const sort=doc.getElementById('atkStockSort'),select=doc.getElementById('stockSelectToggle');
 if(sort&&sort.parentElement!==tools)tools.prepend(sort);
 if(select&&select.parentElement!==tools){
  const card=select.closest('.row'),bar=doc.getElementById('stockBulkActions');
  tools.append(select);
  const note=card&&card.querySelector('.grow');
  if(note&&bar){note.classList.add('atk-bulk-note');bar.prepend(note)}
  if(card&&!card.querySelector('button,input,select'))card.hidden=true;
 }
}
// Names are first written whole; only those that are then cut after two lines (on this phone, with its letters) are
// split, so a name that fits is shown exactly as it is. All writes, then all reads, then the few splits: one layout.
// 第78回 (Muse R77 B2): products whose names start alike (same maker and series, another size, count or 増量) looked the
// same in 1行表示 and 写真3列 once the name was cut. When another product in the list shares the first words, the words
// from the first one that differs from any of them to the end are the part that tells them apart; a cut name then shows the shared
// words on one line and that part, whole and wrapping, under it (nothing is abbreviated or guessed: only the words of
// the name, in their order). Names that fit, and names no other product shares, are shown exactly as before.
function distinctTail(text,names){
 const words=String(text??'').trim().split(/\s+/).filter(Boolean);
 // The split is at the shortest start shared with another name: the words after it include everything that tells
 // this product from every other one starting the same way (S / 新生児, then 82枚 / 増量 102枚).
 let k=0;
 for(const other of names){
  if(other===text)continue;
  const o=String(other??'').trim().split(/\s+/);let i=0;
  while(i<words.length&&i<o.length&&words[i]===o[i])i++;
  if(i&&(!k||i<k))k=i;
 }
 if(!k||k>=words.length)return null;
 return [words.slice(0,k).join(' ')+' ',words.slice(k).join(' ')];
}
function rowName(el,text,row,cut,names){
 el.classList.remove('atk-nm-split','atk-nm-distinct');el.textContent=text;
 const distinct=distinctTail(text,names);
 if(distinct||row&&sizeTail(text)[1])cut.push([el,text,distinct]);
}
// 写真3列 keeps the card's own short label (series, e.g. さらさらケア; type and size are on the line under it). Only when
// another card would look exactly the same (same label, same line under it) are the words of the full name that tell
// them apart added after the label (82枚 / 増量 102枚); every other card is unchanged. The full name stays the card's
// title and its accessible name.
// A label that is cut after its two lines and starts like another card's label is split like a 1行表示 name (the words
// that differ are kept visible); a label that fits is shown exactly as before.
function cardLabel(el){return el?(el.dataset.atkLabel??(el.dataset.atkLabel=el.textContent)):''}
function cardKey(row){return cardLabel(row.querySelector('.name'))+'\n'+(row.querySelector('.meta')?.textContent||'')}
function cardName(el,full,twins,labels,cut){
 const label=cardLabel(el);
 el.classList.remove('atk-nm-split','atk-nm-distinct');el.textContent=label;
 const tail=distinctTail(full,twins)?.[1];
 if(!tail||tail.split(/\s+/).every(w=>label.includes(w))){const d=distinctTail(label,labels);if(d)cut.push([el,label,d]);return}
 const h=doc.createElement('span'),t=doc.createElement('span');
 h.className='atk-nm-head';h.textContent=label+' ';t.className='atk-nm-tail';t.textContent=tail;
 el.classList.add('atk-nm-split','atk-nm-distinct');el.replaceChildren(h,t);if(!el.title)el.title=full;
}
function splitCut(cut){
 const over=cut.filter(([el,text])=>el.isConnected&&el.textContent===text&&el.scrollHeight>el.clientHeight+1);
 for(const [el,text,distinct] of over){
  const [head,tail]=distinct||sizeTail(text),h=doc.createElement('span'),t=doc.createElement('span');
  h.className='atk-nm-head';h.textContent=head;t.className='atk-nm-tail';t.textContent=tail;
  el.classList.add('atk-nm-split');if(distinct)el.classList.add('atk-nm-distinct');el.replaceChildren(h,t);
 }
}
function renderList(){
 const page=doc.getElementById('pg-stock'),list=doc.getElementById('stockList');if(!page||!list)return;
 const m=currentMode();
 let toggle=doc.getElementById('atkStockView');
 if(!toggle){toggle=doc.createElement('div');toggle.id='atkStockView';toggle.className='atk-stock-view';toggle.setAttribute('role','group');toggle.setAttribute('aria-label','ストックの表示方法');toggle.innerHTML='<button type="button" data-atk-view="cards">写真3列</button><button type="button" data-atk-view="list">詳細一覧</button><button type="button" data-atk-view="row">1行表示</button>';doc.getElementById('stockSearch')?.insertAdjacentElement('beforebegin',toggle)}
 arrangeTop(page,toggle);
 toggle.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.atkView===m)));
 page.classList.toggle('atk-stock-list-mode',m==='list'||m==='row');
 page.classList.toggle('atk-stock-row-mode',m==='row');
 const data=snapshot().items;
 const rows=[...list.querySelectorAll('[data-stock-id]')],cut=[];
 const names=data.filter(x=>!root.AtokoreBabyFood?.isRecord(x)).map(x=>x.name);
 // 写真3列: cards that would look the same (same label and same line under it), by their full names.
 const twins=new Map(),labels=[];
 if(m==='cards')for(const row of rows){const item=data.find(x=>String(x.id)===row.dataset.stockId);if(!item||root.AtokoreBabyFood?.isRecord(item))continue;const k=cardKey(row);twins.set(k,[...(twins.get(k)||[]),item.name]);labels.push(cardLabel(row.querySelector('.name')))}
 for(const row of rows){
  const item=data.find(x=>String(x.id)===row.dataset.stockId);if(!item)continue;
  const count=row.querySelector('.bf-stock-count');if(count)count.textContent=stockLabel(item);
  if(m==='cards'){const title=row.querySelector('.name');if(title&&!root.AtokoreBabyFood?.isRecord(item))cardName(title,item.name,twins.get(cardKey(row))||[],labels,cut);continue}
  const title=row.querySelector('.name'),meta=row.querySelector('.meta');
  if(title){const food=root.AtokoreBabyFood?.isRecord(item);const d=food?root.AtokoreBabyFood.describe(item):null;const text=d?.id?[d.maker,d.name,(root.AtokoreStockSort?.mode?.()||'category')==='category'?'':d.age,d.amount,d.format].filter(Boolean).join(' '):item.name;rowName(title,text,m==='row',cut,d?.id?[]:names);title.title=item.name}
  if(meta){meta.textContent=item.qtyBasis==='unopened'?'未開封の予備'+(item.inUse?'・使用中あり':''):'';meta.hidden=!meta.textContent}
  const expiry=row.querySelector('.expiryBadge'),type=item.expType;
  if(expiry&&type&&type!=='期限なし'&&!expiry.textContent.startsWith(type+'：'))expiry.textContent=type+'：'+expiry.textContent;
  const qty=row.querySelector('.qty b');if(qty)qty.textContent=item.qty+(item.unit||'個');
 }
 // Measured after the whole redraw (the level chip is added after this), still on the same turn before painting.
 if(cut.length)queueMicrotask(()=>splitCut(cut));
 // W2 item 8: category headings only for the category order; priority orders run across categories.
 for(const h of list.querySelectorAll('.atk-stock-category'))h.remove();
 if(m!=='cards'&&(root.AtokoreStockSort?.mode?.()||'category')==='category'){
  const groups=new Map();
  for(const row of rows){const item=data.find(x=>String(x.id)===row.dataset.stockId);const category=root.AtokoreBabyFood?.isRecord(item)?'離乳食':item?.cat||'その他';if(!groups.has(category))groups.set(category,[]);groups.get(category).push(row)}
  for(const h of list.querySelectorAll('.atk-stock-category'))h.remove();
  for(const cat of [...CATS,...groups.keys()].filter((c,i,a)=>a.indexOf(c)===i)){
   if(!groups.has(cat))continue;
   const heading=doc.createElement('h3');heading.className='atk-stock-category';heading.textContent=cat+'（'+groups.get(cat).length+'商品）';list.append(heading);
   if(cat!=='離乳食'){list.append(...groups.get(cat));continue}
   const ageGroups=new Map();
   for(const row of groups.get(cat)){const item=data.find(x=>String(x.id)===row.dataset.stockId);const month=foodMonthFor(item);if(!ageGroups.has(month))ageGroups.set(month,[]);ageGroups.get(month).push(row)}
   for(const month of [...ageGroups.keys()].sort((a,b)=>a==null?1:b==null?-1:a-b)){const h=doc.createElement('h4');h.className='atk-food-month';h.textContent=foodMonthLabel(month);list.append(h,...ageGroups.get(month))}
  }
 }
}
for(const name of ['renderStock']){
 const original=root[name];if(typeof original==='function')root[name]=function(...args){const result=original.apply(this,args);renderList();return result};
}
doc.addEventListener('click',e=>{
 const view=e.target.closest?.('[data-atk-view]');
 if(view){const selected=view.dataset.atkView;if(!VIEWS.includes(selected)||selected===mode)return;mode=selected;
  if(!savePref(mode))message('表示は切り替えましたが、次回のために保存できませんでした');
  root.renderStock?.();return;
 }
 const add=e.target.closest?.('[data-atk-replenish]');if(add){e.preventDefault();e.stopPropagation();replenish(add.dataset.atkReplenish)}
});
// All successful quantity edits, including the detail editor, become concrete local activity.
doc.addEventListener('atokore-stock-edited',e=>{
 const {before,after}=e.detail||{};if(!before||!after)return;
 const detail=before.qty!==after.qty?before.name+' '+before.qty+(before.unit||'個')+' → '+after.qty+(after.unit||'個'):after.name+'の商品情報を変更';
 root.AtokoreHistory?.add('商品情報を変更',detail,'stock','✎',{refs:[{id:after.id,kind:'item',name:after.name,unit:after.unit}],change:before.qty!==after.qty?before.qty+(before.unit||'個')+' → '+after.qty+(after.unit||'個'):before.name!==after.name?'名前を「'+after.name+'」に変更':'商品情報を変更'});
 if(before.qty!==after.qty)rememberCounter({items:[before]},{items:[after]},'items');
});
doc.addEventListener('atokore-household-updated',()=>{if(undo&&root.AtokoreHousehold?.status?.().state==='removed')clearUndo()});
renderList();
})(typeof globalThis!=='undefined'?globalThis:this);
