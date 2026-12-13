/* Atokore v51 (Work 9th, P0): atomic persistence of stock, shopping list and routines across tabs.
 *
 * Why: two tabs overwrote each other's localStorage snapshot (a three-way merge on top of re-reading
 * localStorage cannot be atomic: another process may write between the read and the write).
 *
 * How (the technical basis of the atomicity):
 *  - Every save turns this tab's change into OPERATIONS with unique ids (create / delete / add a quantity /
 *    set a field), computed against what this tab last saw. Quantities are deltas, so concurrent changes add up.
 *  - The operations are first written synchronously to this tab's own write-ahead log in localStorage
 *    (a key only this tab writes: no other writer, so no lost update), then committed in ONE IndexedDB
 *    readwrite transaction over the stores `state`, `applied` and `log`: the transaction reads the committed
 *    state, applies the operations whose ids are not yet in `applied`, and writes the new state, the applied
 *    ids and the log entry together. IndexedDB serializes readwrite transactions whose scopes overlap, across
 *    all tabs of the origin, and a transaction commits all of its writes or none (IndexedDB 3.0, "transaction
 *    lifecycle"; durability is the browser's default). So two tabs' operations can never overwrite each other,
 *    and an operation is applied exactly once (its id is committed with its effect).
 *  - Crash / tab closed before the commit: the operations are still in that tab's write-ahead log; the next
 *    start of any tab commits every log it finds (idempotent by id), then removes it.
 *  - Other tabs show a commit only after it is committed (BroadcastChannel message after `oncomplete`); they
 *    re-read the committed state and put their own not-yet-committed operations on top (never the reverse).
 *  - A state written as a whole (the family sync's server view, a restore) is a `replace` operation that names
 *    the revision it was computed from; operations committed after that revision are re-applied on top in the
 *    same transaction, so a replace can never drop another tab's change.
 *  - The family sync runs in ONE tab only (Web Locks; a lock is released by the browser when its tab closes or
 *    crashes, and the next tab takes it). Without Web Locks the shared sync does not run in this tab.
 *  - Without IndexedDB (e.g. a test harness) this module is inactive and saving works as before. If IndexedDB
 *    exists but cannot be opened or a commit fails, the operations stay in the write-ahead log (nothing shown
 *    as saved is lost) and the person is told that saving could not be confirmed.
 * A tab of an older version writes the data key directly: that write is never adopted silently; it is kept
 * aside (KEY + 'OldTabWrite') and the person is told.
 */
(function(root){
'use strict';
const KEY='atokoreTrialV4',DB=KEY+':journal-v51',WAL_PREFIX=KEY+':wal:',OLD_TAB=KEY+'OldTabWrite',SUM=KEY+':jsum',SEED=KEY+':journal-seed-v51',MARK='_jrev';
const LEGACY_HISTORY='atokoreHistoryV1',HISTORY_RECORD='history-v68';
// 第78回 (Work R77 High): the protocol of the undo copy and of the log entries this version writes. See wholeTx.
const UNDO_V=78,LEGACY_UNDO=KEY+'BeforeRestore';
const COLS=['items','buys','routines'],COUNTERS=['qty','usage'],LOG_KEEP=500;
const idb=(()=>{try{return root.indexedDB||null}catch(_){return null}})();
const ls=()=>{try{return root.localStorage||null}catch(_){return null}};
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const uid=()=>{try{return root.crypto.randomUUID()}catch(_){return 'j-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,12)}};
const TAB=uid();
const valid=s=>!!s&&typeof s==='object'&&COLS.every(k=>Array.isArray(s[k]));
const strip=s=>{const o={...s};delete o[MARK];return o};

// ---- operations ------------------------------------------------------------------------------------
function diffOps(prev,next){
 const ops=[];
 for(const c of COLS){
  const A=new Map((prev?.[c]||[]).filter(x=>x&&x.id!=null).map(x=>[String(x.id),x])),B=new Map((next?.[c]||[]).filter(x=>x&&x.id!=null).map(x=>[String(x.id),x]));
  for(const [id,row] of B){
   const old=A.get(id);
   if(!old){
    const before=c==='buys'?next.buys.slice(next.buys.indexOf(row)+1).find(x=>A.has(String(x?.id))):null;
    ops.push({id:uid(),c,r:id,t:'create',row:clone(row),...(before?{before:String(before.id)}:{})});
    continue;
   }
   for(const f of new Set([...Object.keys(old),...Object.keys(row)])){
    if(f==='id')continue;
    if(COUNTERS.includes(f)&&Number.isFinite(+old[f])&&Number.isFinite(+row[f])&&typeof row[f]!=='string'){const d=+row[f]-(+old[f]);if(d)ops.push({id:uid(),c,r:id,t:'add',f,d});continue}
    if(!same(old[f],row[f]))ops.push({id:uid(),c,r:id,t:'set',f,v:row[f]===undefined?null:clone(row[f]),u:row[f]===undefined});
   }
  }
  for(const id of A.keys())if(!B.has(id))ops.push({id:uid(),c,r:id,t:'delete'});
 }
 for(const f of new Set([...Object.keys(prev||{}),...Object.keys(next||{})])){
  if(COLS.includes(f)||f===MARK)continue;
  if(!same(prev?.[f],next?.[f]))ops.push({id:uid(),t:'top',f,v:next?.[f]===undefined?null:clone(next[f]),u:next?.[f]===undefined});
 }
 return ops;
}
function applyOp(s,op){
 if(op.t==='top'){if(op.u)delete s[op.f];else s[op.f]=clone(op.v);return}
 const list=s[op.c];if(!Array.isArray(list))return;
 const i=list.findIndex(x=>x&&String(x.id)===op.r);
 if(op.t==='create'){
  if(i<0){
   const before=op.before==null?-1:list.findIndex(row=>String(row?.id)===op.before);
   list.splice(before<0?list.length:before,0,clone(op.row));
  }
  return;
 }
 if(i<0)return;                                  // removed meanwhile: a removal wins
 if(op.t==='delete'){list.splice(i,1);return}
 const row=list[i];
 if(op.t==='add'){row[op.f]=Math.max(0,Math.round(((+row[op.f]||0)+op.d)*1000)/1000);return}
 if(op.t==='set'){if(op.u)delete row[op.f];else row[op.f]=clone(op.v)}
}
function applyAll(data,ops){const s=clone(data);for(const o of ops)if(o.t!=='replace')applyOp(s,o);return s}

// ---- state of this tab -------------------------------------------------------------------------------
let db=null,active=false,failed=false,committed=null,pending=[],base=null,flushing=null,timer=null,leader=null;
let initialized=false,startupBase=null;
const listeners=new Set(),historyListeners=new Set();
let historyView=null,historyPending=0,historyFailed=false;
function publishHistory(update=false){
 if(update)try{channel?.postMessage({tab:TAB,history:true})}catch(_){}
 for(const f of historyListeners)try{f()}catch(_){}
}
function adoptHistory(record){
 if(record&&(!historyView||record.seq>historyView.seq)){
  historyView=record;
  publishHistory();
 }
}
function parseLegacyHistory(raw){
 const entries=raw===null?[]:JSON.parse(raw);
 if(!Array.isArray(entries))throw Error('invalid history');
 return entries.slice(0,200);
}
// 第78回: `bind` says since which committed revision the history entries have not changed ({rev, seq}; valid only
// while seq is still the record's seq: an older version that changes the history bumps seq without knowing bind).
// It is what proves, for an older version's undo copy, which history belonged to the state the copy holds.
function bindHistory(prev,next,rev,changed){
 const ok=!!prev&&isBound(prev);
 return {...next,bind:{rev:changed||!ok?rev:prev.bind.rev,seq:next.seq}};
}
function isBound(r){return !!r&&!!r.bind&&r.bind.seq===r.seq&&Number.isSafeInteger(r.bind.rev)}
async function initHistory(){
 const result=await metaTx('readwrite',(st,done,abort)=>{
  const old=st.get(HISTORY_RECORD),post=st.get('post'),main=st.get('main');
  main.onsuccess=()=>{
   const rev=main.result?main.result.rev:0;
   if(old.result){
    // A record of an older version (or one it changed): from now on its entries are known to be unchanged.
    if(isBound(old.result)){done(old.result);return}
    const stamped=bindHistory(null,old.result,rev,true);st.put(stamped,HISTORY_RECORD);done(stamped);return;
   }
   try{
    const store=ls(),raw=store.getItem(LEGACY_HISTORY),legacy=post.result;
    const gen=store.getItem(LEGACY_HISTORY+':gen');
    // A legacy in-flight write is ambiguous. Keep both the visible history and the older intent
    // for recovery, and never replay that intent over the visible history.
    const ambiguous=legacy&&Object.hasOwn(legacy,'history')&&
     !(gen!==null&&/^\d+$/.test(gen)&&Number(gen)>=legacy.rev);
    const record=bindHistory(null,{seq:1,entries:parseLegacyHistory(raw),legacyRaw:raw,createdRev:rev,
     ...(ambiguous?{legacyPending:{opId:legacy.opId,rev:legacy.rev,history:legacy.history}}:{})},rev,true);
    st.put(record,HISTORY_RECORD);
    done(record);
   }catch(e){abort(e)}
  };
 });
 adoptHistory(result);
}
async function preserveLegacyHistory(post){
 if(!Object.hasOwn(post,'history'))return;
 if(!historyView)throw Error('history migration unavailable');
 const update=await metaTx('readwrite',(st,done,abort)=>{
  const h=st.get(HISTORY_RECORD),p=st.get('post'),m=st.get('main');
  m.onsuccess=()=>{
   const current=h.result;
   if(!current){abort(Error('history migration unavailable'));return}
   if(p.result?.opId!==post.opId||current.legacyPending?.opId===post.opId||current.latestLegacyPost?.opId===post.opId){
    done(current);return;
   }
   const gen=ls()?.getItem(LEGACY_HISTORY+':gen');
   if(gen&&/^\d+$/.test(gen)&&Number(gen)>=post.rev){done(current);return}
   const record={opId:post.opId,rev:post.rev,history:post.history};
   const next=bindHistory(current,{...current,seq:current.seq+1,
    ...(current.legacyPending?{latestLegacyPost:record}:{legacyPending:record})},m.result?m.result.rev:0,false);
   st.put(next,HISTORY_RECORD);done(next);
  };
 });
 adoptHistory(update);publishHistory(true);
}
async function readHistory(){
 if(!historyView)await ready;
 const record=await metaTx('readonly',(st,done)=>{
  const request=st.get(HISTORY_RECORD);
  request.onsuccess=()=>done(request.result);
 });
 if(!record)throw Error('history unavailable');
 return record;
}
async function refreshHistory(){
 if(!db||!historyView)return;
 try{adoptHistory(await readHistory())}
 catch(e){root.console?.error?.('あとこれ: 操作履歴を確認できません',e)}
}
async function changeHistory(entry){
 historyPending++;publishHistory();
 try{
  await ready;
  if(!historyView||!db)throw Error('history unavailable');
  const result=await metaTx('readwrite',(st,done,abort)=>{
   const h=st.get(HISTORY_RECORD),p=st.get('post'),m=st.get('main');
   m.onsuccess=()=>{
    const current=h.result;
    if(!current){abort(Error('history unavailable'));return}
    const post=p.result;
    const next=bindHistory(current,{...current,seq:current.seq+1,
     entries:entry?[entry,...current.entries].slice(0,200):[],
     ...(entry||!post?{}:{clearedDuring:post.opId})},m.result?m.result.rev:0,true);
    st.put(next,HISTORY_RECORD);done(next);
   };
  });
  historyFailed=false;adoptHistory(result);publishHistory(true);
  return true;
 }catch(e){
  historyFailed=true;
  root.console?.error?.('あとこれ: 操作履歴を保存できません',e);
  return false;
 }finally{historyPending--;publishHistory()}
}
function historyStatus(){
 let oldWrite=false;
 try{oldWrite=!!historyView&&ls().getItem(LEGACY_HISTORY)!==historyView.legacyRaw}catch(_){}
 return {initializing:active&&!failed&&!historyView&&!historyFailed,pending:historyPending,failed:historyFailed,oldWrite,legacyPending:!!historyView?.legacyPending,clearedDuring:historyView?.clearedDuring||null};
}
const channel=(()=>{try{return new root.BroadcastChannel('atokore-journal-v51')}catch(_){return null}})();
// While the first database read is pending, pin the unedited base before exposing
// a newer cache. The seed is needed only until IndexedDB holds a committed state.
function pinStartupBase(){
 if(initialized)return;
 const store=ls(),existing=store.getItem(SEED);
 if(existing!==null){if(!valid(JSON.parse(existing)))throw Error('invalid journal seed');return}
 // Old WAL without a seed can already be included in the display cache. Never pin that cache.
 if(walKeys().length)throw Error('unverified journal seed');
 const raw=JSON.stringify(startupBase);
 store.setItem(SEED,raw);
 if(store.getItem(SEED)!==raw)throw Error('journal seed not saved');
}
function writeWal(){
 const store=ls();if(!store)throw Error('storage unavailable');
 const k=WAL_PREFIX+TAB;
 if(pending.length){const raw=JSON.stringify({tab:TAB,at:Date.now(),ops:pending});store.setItem(k,raw);if(store.getItem(k)!==raw)throw Error('verify')}
 else store.removeItem(k);
}
let writingCache=false;
// The cache other code reads synchronously. Its digest is written FIRST (SUM), so a tab receiving the storage
// event of the cache can tell a write of this version (digest matches) from an older version's write.
function digest(raw){let h=0x811c9dc5;for(let i=0;i<raw.length;i++){h^=raw.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}return raw.length+'.'+h.toString(36)}
// strict: a failure is reported (the save that produced it is then refused, as before the journal).
function writeCache(data,{strict=false,onlyIfPresent=false}={}){
 const store=ls();if(!store){if(strict)throw Error('storage unavailable');return}
 writingCache=true;
 try{
  if(onlyIfPresent&&store.getItem(KEY)===null)return;     // a first run stays a first run until something is saved
  const raw=JSON.stringify(strip(data));
  if(store.getItem(KEY)!==raw){store.setItem(SUM,digest(raw));store.setItem(KEY,raw);if(strict&&store.getItem(KEY)!==raw)throw Error('verify')}
 }catch(e){if(strict)throw e;root.console?.warn?.('あとこれ 表示用の保存',e)}
 finally{writingCache=false}
}
function replayView(){
 // committed + this tab's pending (a pending replace stands for the whole state, then what follows it)
 let s=clone(committed?committed.data:base||{items:[],buys:[],routines:[]});
 for(const o of pending){if(o.t==='replace')s=clone(o.data);else applyOp(s,o)}
 return s;
}
// The app keeps items / buys / routines as script-level bindings of the page (shared by classic scripts).
function assignMemory(s){try{items=s.items;buys=s.buys;routines=s.routines}catch(_){}}
function memory(){try{return {items,buys,routines}}catch(_){return null}}
function banner(msg){try{root.AtokoreDataSafety?.notify?.(msg,'error')}catch(_){}}

// ---- IndexedDB -------------------------------------------------------------------------------------------
function open(){
 return new Promise((resolve,reject)=>{
  const r=idb.open(DB,1);
  r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore('state');d.createObjectStore('applied');d.createObjectStore('log')};
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('idb open'));r.onblocked=()=>reject(Error('idb blocked'));
 });
}
// The one atomic step: apply operations (by id, once) to the committed state, in one readwrite transaction.
function commit(ops,{init=null}={}){
 return new Promise((resolve,reject)=>{
  let tx;try{tx=db.transaction(['state','applied','log'],'readwrite')}catch(e){reject(e);return}
  const st=tx.objectStore('state'),ap=tx.objectStore('applied'),lg=tx.objectStore('log');
  let result=null;
  const g=st.get('main');
  g.onsuccess=()=>{
   let cur=g.result;
   if(!cur){cur={rev:0,data:init&&valid(init)?strip(clone(init)):{items:[],buys:[],routines:[]}};}
   const ids=ops.map(o=>o.id),seen=new Set();let i=0;const fresh=[];
   const next=()=>{
    if(i<ids.length){const q=ap.get(ids[i]);q.onsuccess=()=>{if(q.result!==undefined)seen.add(ids[i]);i++;next()};return}
    let data=clone(cur.data);
    const todo=ops.filter(o=>!seen.has(o.id));
    const finish=()=>{
     const rev=cur.rev+(todo.length||!g.result?1:0);
     st.put({rev,data},'main');
     for(const o of todo)ap.put(rev,o.id);
     // 第78回: `by` marks a commit of this version; a whole replacement by an older version is then recognisable.
     if(todo.length)lg.put({rev,ops:todo.filter(o=>o.t!=='replace'),by:UNDO_V,...(todo.some(o=>o.t==='replace')?{replace:true}:{})},rev);
     if(rev>LOG_KEEP)lg.delete(IDBKeyRange.upperBound(rev-LOG_KEEP));
     result={rev,data};
    };
    // A replace names the revision it was computed from; what was committed after it is applied on top.
    const step=k=>{
     if(k>=todo.length){finish();return}
     const o=todo[k];
     if(o.t!=='replace'){applyOp(data,o);step(k+1);return}
     data=strip(clone(o.data));
     if(!(Number.isSafeInteger(o.ifRev)&&o.ifRev<cur.rev)){step(k+1);return}
     // ...except the operations the replaced state already contained (this tab's, named by the replace).
     const skip=new Set(Array.isArray(o.has)?o.has:[]);
     const q=lg.getAll(IDBKeyRange.lowerBound(o.ifRev+1));
     q.onsuccess=()=>{for(const e of q.result||[])for(const x of e.ops||[])if(!skip.has(x.id))applyOp(data,x);step(k+1)};
    };
    step(0);
   };
   next();
  };
  tx.oncomplete=()=>resolve(result);
  tx.onabort=tx.onerror=()=>reject(tx.error||Error('idb commit'));
 });
}
function readCommitted(){
 return new Promise((resolve,reject)=>{
  let tx;try{tx=db.transaction(['state'],'readonly')}catch(e){reject(e);return}
  const g=tx.objectStore('state').get('main');
  g.onsuccess=()=>resolve(g.result||null);g.onerror=()=>reject(g.error);
 });
}
function walKeys(){const store=ls();if(!store)return [];return Object.keys(store).filter(k=>k.startsWith(WAL_PREFIX))}
function schedule(){
 if(!initialized)return;   // init schedules any edits still pending after the saved state is imported
 clearTimeout(timer);timer=setTimeout(()=>{if(!flushing)void flushOnce();else void flush()},0);
}
// Resolves when everything this tab recorded so far is committed (or the commit failed).
async function flush(){
 if(active&&!initialized)await ready;
 for(;;){
  if(!active||!db)return committed;
  if(flushing){await flushing;if(!pending.length||failed)return committed;continue}
  if(!pending.length)return committed;
  await flushOnce();
  if(failed)return committed;
 }
}
function flushOnce(){
 flushing=(async()=>{
  try{
   while(pending.length){
    const batch=pending.slice();
    const res=await commit(batch);
    committed=res;
    const done=new Set(batch.map(o=>o.id));
    pending=pending.filter(o=>!done.has(o.id));
    writeWal();
    failed=false;
    try{channel?.postMessage({rev:committed.rev,tab:TAB})}catch(_){}
    for(const f of listeners)try{f({own:true,rev:committed.rev})}catch(_){}
   }
   // This tab now shows the committed state (with what other tabs committed) plus its own uncommitted work.
   const v=replayView();
   if(!same(v,memory())){base=clone(v);assignMemory(v);setTimeout(()=>{try{root.render?.()}catch(_){}} ,0)}
   writeCache(v,{onlyIfPresent:true});
  }catch(e){
   failed=true;
   root.console?.error?.('あとこれ: 保存の確定',e);
   banner('保存を確定できませんでした（変更はこの端末に残っています）。空き容量を確認してください。次の操作または再読み込みでやり直します。');
  }finally{flushing=null}
  return committed;
 })();
 return flushing;
}
async function refreshFromOther(){
 if(!active||!db)return;
 const cur=await readCommitted();
 if(!cur||(committed&&cur.rev<=committed.rev))return;
 committed=cur;
 const s=replayView();base=clone(s);assignMemory(s);writeCache(s);
 for(const f of listeners)try{f({own:false,rev:cur.rev})}catch(_){}
 setTimeout(()=>{try{root.render?.()}catch(_){}} ,0);
}

// ---- whole-state restore and its undo (第61回, Work High/Medium) ----------------------------------------------
// A file restore and "復元前に戻す" are ONE readwrite transaction over state/applied/log. In that transaction:
//  - the committed revision must still be the one the person confirmed (ifRev); otherwise nothing is written
//    (another tab or this one saved meanwhile: the person is asked to try again, nothing is overwritten);
//  - the operation id must not be in `applied` yet (a retried or replayed request is never applied twice);
//  - no earlier restore may still be finishing (`post`, see below);
//  - the new state, the applied id, the log entry, the UNDO COPY (state key 'undo') and the work left to do
//    after the commit (state key 'post') are written together. The undo copy is the committed state read
//    INSIDE the transaction, so it holds every update other tabs committed before it.
// IndexedDB commits all of these writes or none (transaction lifecycle), so there is exactly one authoritative
// committed state: the previous undo copy is replaced only by a commit, never before it, and a failure needs no
// write-back. The display cache in localStorage is written only after `oncomplete` and is never authoritative
// (init rewrites it from the committed state). History is committed in this same transaction.
// Photos are staged separately and their activation is retried from the post record.
// ---- 第78回 (Work R77 High): which undo copy may be used, decided from the stores, never assumed -----------------
// Older versions share the undo slot ('undo'): their restore writes their own copy there and their undo consumes
// whatever copy is there. A copy of an older version holds no authoritative history (only the old localStorage
// history, which this version does not use), so using it as if it were this version's copy emptied the history.
// Now:
//  - this version's copy keeps the state under `state78` (no `data`): older versions do not see it as undoable,
//    so they can neither show it nor consume it. It names its protocol, its restore (opId, fromRev, toRev), the
//    history it belongs to (historyV68) and the older localStorage copy present when it was made (lsUndo);
//  - before an undo, in the screen AND again inside the commit transaction, judgeUndo proves that the copy is the
//    copy of the restore committed at toRev (applied + log), that nothing replaced the whole state after it (no
//    whole-state commit, no replace of this version, no commit of an older version at all (its log cannot tell a
//    replace from an edit), no older localStorage copy written meanwhile), and
//    which history belongs to it:
//      own / 176a938 copy: the history captured with it;
//      older IndexedDB copy: the current history when the history record has provably not changed since the
//        copy's restore (bind), or the history the copy captured when the record was created after that restore;
//      older localStorage copy: the history stays as it is (that protocol never changed the history on undo);
//    anything else is refused with nothing changed: the data, the history, the photos and the copy stay.
const isRev=v=>Number.isSafeInteger(v)&&v>=0;
function copyKind(c){
 if(!c||typeof c!=='object')return null;
 const op=typeof c.opId==='string'&&!!c.opId,span=isRev(c.fromRev)&&c.toRev===c.fromRev+1;
 if(c.protocol===UNDO_V)return c.legacy?(valid(c.state78)&&isRev(c.importRev)?'legacy-ls':'unknown')
  :(valid(c.state78)&&op&&span&&Array.isArray(c.historyV68)?'v78':'unknown');
 if(c.legacy||c.opId==='legacy')return valid(c.data)?'legacy-ls-unstamped':'unknown';
 if(Array.isArray(c.historyV68))return valid(c.data)&&op&&span?'v68':'unknown';
 return valid(c.data)&&op&&span?'legacy-idb':'unknown';
}
const copyData=c=>!c?null:c.protocol===UNDO_V?c.state78:c.data;
const lsUndoRaw=()=>{try{return ls()?.getItem(LEGACY_UNDO)??null}catch(_){return undefined}};
const lsMark=raw=>raw===null?null:digest(raw);
function judgeUndo({cur,prior,record,appliedRev,logs,lsRaw}){
 const kind=copyKind(prior),no=code=>({ok:false,code,kind});
 if(!prior)return no('no-undo');
 if(kind==='unknown'||kind==='legacy-ls-unstamped')return no('undo-unverified');
 if(!record)return no('history-version');
 if(lsRaw===undefined)return no('undo-unverified');
 const since=kind==='legacy-ls'?prior.importRev:prior.toRev;
 if(!cur||since>cur.rev)return no('undo-unverified');
 if(kind!=='legacy-ls'){
  if(appliedRev!==prior.toRev)return no('undo-unverified');
  const own=logs.find(e=>e&&e.rev===prior.toRev);
  if(!own||own.whole!=='restore'||own.op!==prior.opId)return no('undo-unverified');
 }
 const later=logs.filter(e=>e&&e.rev>since);
 if(later.length!==cur.rev-since)return no('undo-unverified');      // a gap (log pruned): not provable
 // 第79回: any whole replacement after the copy's restore supersedes it — a restore/undo (whole), this version's
 // replace (the family sync's server view, a state rebuilt after the data was reset: replace:true, also when it
 // came with ordinary edits), or an older version's replace. An older version logs a replace with ordinary edits
 // as ordinary edits (no mark), so ANY commit of an older version after the restore leaves the copy unprovable.
 // (A disagreeing older copy in localStorage is named first: the recovery file then holds both copies.)
 if(kind==='v78'?lsMark(lsRaw)!==(prior.lsUndo??null):lsRaw!==null)return no('undo-conflict');
 for(const e of later){
  if(e.whole||e.replace)return no('undo-superseded');
  if(e.by!==UNDO_V)return no(Array.isArray(e.ops)&&!e.ops.length?'undo-superseded':'undo-older-write');
 }
 let basis,history=null;
 if(kind==='v78'||kind==='v68'){basis='snapshot';history=prior.historyV68.slice(0,200)}
 else if(kind==='legacy-ls')basis='keep';
 else if(isBound(record)&&record.bind.rev<=prior.fromRev)basis='keep';
 else if(isRev(record.createdRev)&&record.createdRev>=prior.toRev&&prior.historyCaptured){
  try{history=parseLegacyHistory(prior.history??null);basis='captured'}catch(_){return no('undo-unverified')}
 }
 else return no('history-unproven');
 return {ok:true,kind,basis,history,historySeq:record.seq,opId:prior.opId,at:prior.at??null,fromRev:prior.fromRev??null,toRev:prior.toRev??null,
  historyCount:basis==='keep'?record.entries.length:history.length};
}
// Reads what judgeUndo needs inside the given transaction (state/applied/log), then calls back with the verdict.
function readUndo(st,ap,lg,then){
 const gm=st.get('main'),gu=st.get('undo'),gh=st.get(HISTORY_RECORD);
 gh.onsuccess=()=>{
  const cur=gm.result,prior=gu.result,record=gh.result;
  const lsRaw=lsUndoRaw();
  const base={cur,prior,record,lsRaw,appliedRev:undefined,logs:[]};
  const since=prior?(prior.protocol===UNDO_V&&prior.legacy?prior.importRev:prior.toRev):null;
  if(!cur||!prior||!isRev(since)||since>cur.rev){then(base,judgeUndo(base));return}
  const ga=typeof prior.opId==='string'?ap.get(prior.opId):null;
  const gl=lg.getAll(IDBKeyRange.bound(since,cur.rev));
  gl.onsuccess=()=>{
   const io={...base,appliedRev:ga?ga.result:undefined,logs:gl.result||[]};
   then(io,judgeUndo(io));
  };
 };
}
function wholeTx(kind,{opId,data,ifRev,undoId,undo,post,history,historyProtocol,expect,ifHistorySeq}){
 return new Promise((resolve,reject)=>{
  let tx;try{tx=db.transaction(['state','applied','log'],'readwrite')}catch(e){reject(e);return}
  const st=tx.objectStore('state'),ap=tx.objectStore('applied'),lg=tx.objectStore('log');
  let result=null,refusal=null;
  const refuse=code=>{refusal=code;try{tx.abort()}catch(_){}};
  const gp=st.get('post'),gr=st.get(REVOKED+opId),ga=ap.get(opId);
  readUndo(st,ap,lg,({cur,prior,record:priorHistory,lsRaw},verdict)=>{
   const unfinished=gp.result;
   if(ga.result!==undefined){result={already:true,rev:cur?cur.rev:null,data:cur?cur.data:null};return}
   // 第63回 (H62-1): an operation whose staged photos were released by a clean-up can never commit afterwards.
   if(gr.result!==undefined)return refuse('revoked');
   if(!cur||!valid(cur.data))return refuse('no-state');
   if(unfinished)return refuse('post-pending');
   if(cur.rev!==ifRev)return refuse('conflict');
   if(historyProtocol!==68||!priorHistory)return refuse('history-version');
   let replacement=history;
   if(kind==='undo'){
    if(!prior||prior.opId!==undoId)return refuse('no-undo');
    if(!verdict.ok)return refuse(verdict.code);
    // What the person confirmed must still be what would be done (copy, history basis, history state).
    if(!expect||expect.basis!==verdict.basis||ifHistorySeq!==priorHistory.seq)return refuse('conflict');
    replacement=verdict.basis==='keep'?undefined:verdict.history;
   }
   const rev=cur.rev+1,next=kind==='restore'?strip(clone(data)):clone(copyData(prior));
   const nextHistory=Array.isArray(replacement)
    ?bindHistory(priorHistory,{...priorHistory,seq:priorHistory.seq+1,entries:replacement.slice(0,200),clearedDuring:null},rev,true)
    :priorHistory;
   if(nextHistory!==priorHistory)st.put(nextHistory,HISTORY_RECORD);
   st.put({rev,data:next},'main');
   ap.put(rev,opId);
   lg.put({rev,ops:[],whole:kind,op:opId,by:UNDO_V},rev);
   if(rev>LOG_KEEP)lg.delete(IDBKeyRange.upperBound(rev-LOG_KEEP));
   if(kind==='restore'){
    const copy={at:undo?.at??Date.now(),photos:undo?.photos??'set-aside',protocol:UNDO_V,opId,fromRev:cur.rev,toRev:rev,
     state78:clone(cur.data),historyV68:priorHistory.entries,historySeq:nextHistory.seq,lsUndo:lsMark(lsRaw??null)};
    st.put(copy,'undo');
   }
   else st.delete('undo');                         // one-shot: an undo can never be applied twice
   const p=kind==='restore'?{...post,kind,opId,rev,at:Date.now()}
    :{kind,opId,rev,at:Date.now(),undoOf:prior.opId,photos:prior.photos==='none'?'none':'undo'};
   st.put(p,'post');
   result={rev,data:next,post:p,history:nextHistory};
  });
  tx.oncomplete=()=>resolve(result);
  tx.onabort=tx.onerror=()=>{const e=Error(refusal||'idb whole-state commit');e.code=refusal||'abort';e.cause=tx.error||null;reject(e)};
 });
}
async function prepareWhole(){
 if(!active)throw Object.assign(Error('journal inactive'),{code:'inactive'});
 await ready;
 if(!db)throw Object.assign(Error('journal not open'),{code:'inactive'});
 await flush();
 if(failed)throw Object.assign(Error('journal failed'),{code:'failed'});
 if(pending.length)throw Object.assign(Error('pending'),{code:'pending'});
}
// Revision the person confirms against: everything of this tab is committed first.
async function wholeRev(){await prepareWhole();return committed?committed.rev:null}
async function adoptWhole(res){
 if(res.already){const cur=await readCommitted();if(cur)committed=cur}
 else committed={rev:res.rev,data:res.data};
 adoptHistory(res.history);
 // 第79回: the page's data and `base` must be separate copies. They were one object, so the next in-place edit after a
 // restore or an undo in this tab (＋/−, a new row) changed `base` too: no difference, nothing saved, yet shown.
 const s=replayView();base=clone(s);assignMemory(s);
 writeCache(s);                                     // display copy only; a failure is logged, init rewrites it
 try{channel?.postMessage({rev:committed.rev,tab:TAB})}catch(_){}
 for(const f of listeners)try{f({own:true,rev:committed.rev,whole:true})}catch(_){}
 return res;
}
async function restoreWhole(req){await prepareWhole();return adoptWhole(await wholeTx('restore',req))}
async function undoWhole(req){await prepareWhole();return adoptWhole(await wholeTx('undo',req))}
function metaTx(mode,work){
 return new Promise((resolve,reject)=>{
  if(!db){reject(Object.assign(Error('journal not open'),{code:'inactive'}));return}
  let tx;try{tx=db.transaction(['state'],mode)}catch(e){reject(e);return}
  let out=null,reason=null;
  work(tx.objectStore('state'),v=>{out=v},e=>{reason=e;tx.abort()});
  tx.oncomplete=()=>resolve(out);tx.onabort=tx.onerror=()=>reject(reason||tx.error||Error('idb meta'));
 });
}
/** The undo copy and the unfinished post-commit work, as committed. `undo.data` is the state the copy holds,
 * whichever version wrote it (this version keeps it under state78, see wholeTx). */
async function readWholeMeta(){
 if(active&&!initialized)await ready;
 return metaTx('readonly',(st,done)=>{const u=st.get('undo'),p=st.get('post'),m=st.get('main');m.onsuccess=()=>{
  const c=u.result||null;
  done({undo:c?{...clone(c),data:clone(copyData(c))}:null,post:p.result||null,rev:m.result?m.result.rev:null});
 }});
}
/** 第78回: whether the undo copy may be used now, and with which history (the same judgement as the commit). */
async function undoCheck(){
 if(active&&!initialized)await ready;
 if(!db)throw Object.assign(Error('journal not open'),{code:'inactive'});
 return new Promise((resolve,reject)=>{
  let tx;try{tx=db.transaction(['state','applied','log'],'readonly')}catch(e){reject(e);return}
  let out=null;
  readUndo(tx.objectStore('state'),tx.objectStore('applied'),tx.objectStore('log'),({prior},v)=>{
   out={...v,history:undefined,data:prior?clone(copyData(prior)):null};
  });
  tx.oncomplete=()=>resolve(out);tx.onabort=tx.onerror=()=>reject(tx.error||Error('idb undo check'));
 });
}
/** 第78回: everything needed to recover by hand, read in one transaction (no file of it is ever restorable). */
async function recoveryDump(){
 if(!db)return null;
 return metaTx('readonly',(st,done)=>{
  const m=st.get('main'),u=st.get('undo'),p=st.get('post'),h=st.get(HISTORY_RECORD);
  h.onsuccess=()=>done({rev:m.result?m.result.rev:null,state:m.result?clone(m.result.data):null,undoCopy:clone(u.result||null),
   post:clone(p.result||null),history:clone(h.result||null)});
 });
}
/** The post-commit work of `opId` is done: removed only while it is still that record. */
async function finishPost(opId){
 const result=await metaTx('readwrite',(st,done)=>{
  const p=st.get('post'),h=st.get(HISTORY_RECORD);
  h.onsuccess=()=>{
   if(p.result?.opId!==opId){done(false);return}
   st.delete('post');
   done(h.result?.clearedDuring===opId?'history-cleared':true);
  };
 });
 if(result)try{channel?.postMessage({tab:TAB,post:true})}catch(_){}
 return result;
}
// ---- 第63回 (H62-1): who may remove a restore's staged photos -------------------------------------------------
// Staged photos belong to one restore operation. The journal is the authority on that operation's fate, decided in
// ONE readwrite transaction over state/applied (the same stores the commit uses, so it is ordered with any commit):
//  'keep'      committed and its post-commit work (which moves the staged photos in) is still pending;
//  'finished'  committed and its post-commit work is done (nothing staged is needed any more);
//  'revoked'   never committed, and now never can: with revoke, a REVOKED marker is written so a commit of this
//              operation that arrives later (a slow or resumed tab) is refused by wholeTx with nothing changed;
//  'uncommitted' never committed and not revoked (asked without revoke).
// Only 'finished' and 'revoked' allow the staged photos to be removed. No clock is involved in this decision.
const REVOKED='revoked:';
function settleStage(opId,{revoke=false}={}){
 return new Promise((resolve,reject)=>{
  if(!db){reject(Object.assign(Error('journal not open'),{code:'inactive'}));return}
  if(typeof opId!=='string'||!opId){reject(Object.assign(Error('no operation'),{code:'invalid'}));return}
  let tx;try{tx=db.transaction(['state','applied'],revoke?'readwrite':'readonly')}catch(e){reject(e);return}
  const st=tx.objectStore('state'),ap=tx.objectStore('applied');
  let out=null;
  const gp=st.get('post'),gr=st.get(REVOKED+opId),ga=ap.get(opId);
  ga.onsuccess=()=>{
   if(ga.result!==undefined){out=gp.result&&gp.result.opId===opId?'keep':'finished';return}
   if(gr.result!==undefined){out='revoked';return}
   if(!revoke){out='uncommitted';return}
   st.put({at:Date.now()},REVOKED+opId);out='revoked';
  };
  tx.oncomplete=()=>resolve(out);tx.onabort=tx.onerror=()=>reject(tx.error||Error('idb settle'));
 });
}
/** One-time import of an older version's undo copy (localStorage) when no undo copy is committed yet.
 * 第78回: kept under state78 with the revision it was imported at (older versions can no longer consume it), so
 * judgeUndo can check that nothing replaced the whole state since. */
function importUndo(record){return metaTx('readwrite',(st,done)=>{const g=st.get('undo'),p=st.get('post'),m=st.get('main');m.onsuccess=()=>{
 if(g.result||p.result||!valid(record?.data)||!m.result){done(false);return}
 st.put({opId:'legacy',at:record.at??null,photos:record.photos??'legacy',legacy:true,protocol:UNDO_V,importRev:m.result.rev,state78:clone(record.data)},'undo');done(true);
}})}
// 第78回: a copy imported by 176a938 or older is stamped once at the start. Sound because every whole-state restore of
// any version replaces the undo slot and every undo empties it: while the copy is still there, no whole-state
// operation of those versions happened since it was imported; a newer localStorage copy is caught by judgeUndo.
function stampLegacyUndo(){return metaTx('readwrite',(st,done)=>{const g=st.get('undo'),p=st.get('post'),m=st.get('main');m.onsuccess=()=>{
 const c=g.result;
 if(!c||p.result||!m.result||copyKind(c)!=='legacy-ls-unstamped'){done(false);return}
 st.put({opId:'legacy',at:c.at??null,photos:c.photos??'legacy',legacy:true,protocol:UNDO_V,importRev:m.result.rev,state78:clone(c.data)},'undo');done(true);
}})}

// ---- public: used by data-safety save() and the family sync ------------------------------------------
/** A save of this tab: record the change as operations (durable now), commit soon. false = not saved. */
function capture(current){
 if(!active)return null;                         // inactive: the caller saves as before
 if(failed&&!db)return false;                     // the store cannot be opened: refuse, never pretend
 const ops=diffOps(base,current);
 if(!ops.length){try{writeCache(current,{strict:true});return true}catch(e){return false}}
 const before=pending.slice();
 pending=pending.concat(ops);
 try{pinStartupBase();writeWal()}catch(e){pending=before;return false}
 // The cache other code reads at once must hold the change too; if this device cannot write it, the save is
 // refused and the operations are taken back out of the log (nothing half-saved).
 try{writeCache(current,{strict:true})}
 catch(e){pending=before;try{writeWal()}catch(_){}return false}
 base=clone(current);
 schedule();
 return true;
}
/** What this tab shows: the committed state plus its own uncommitted operations, with the revision and the
 * ids of those operations (a state computed from this view names them, see replace()). */
function view(){return {data:replayView(),rev:committed?committed.rev:null,has:pending.filter(o=>o.t!=='replace').map(o=>o.id)}}
/** A whole state computed from `ifRev` plus the operations `has` (the family sync's server view, a restore).
 * Operations committed after `ifRev` that are not in `has` (other tabs') are applied on top when committed. */
function replace(data,ifRev,has){
 if(!active)return null;
 if(failed&&!db)return false;
 // Without a known revision (the store not open yet) nothing is re-applied: never "everything since revision 0".
 const op={id:uid(),t:'replace',data:strip(clone(data)),ifRev:Number.isSafeInteger(ifRev)?ifRev:(committed?committed.rev:null),has:Array.isArray(has)?has.slice(0,5000):pending.filter(o=>o.t!=='replace').map(o=>o.id)};
 const before=pending.slice();
 pending=pending.concat([op]);
 try{pinStartupBase();writeWal()}catch(e){pending=before;return false}
 const s=replayView();base=clone(s);assignMemory(s);writeCache(s);
 schedule();
 return true;
}
async function init(){
 if(!idb){active=false;return false}
 // The saved data could not be read nor set aside (storage-bootstrap): every save stays refused and nothing
 // here writes anything (data-safety keeps the lock).
 if(root.__atokoreStorageLock){active=false;return false}
 try{
  const store=ls();
  const rawKey=store?.getItem(KEY)??null;
  let legacy=null;try{legacy=JSON.parse(rawKey||'null')}catch(_){legacy=undefined}
  if(rawKey!==null&&!valid(legacy)){active=false;return false}         // unreadable: never overwritten
  db=await open();
  // First start with the journal: the existing data becomes revision 1 (idempotent: only when none exists).
  const cur=await readCommitted();
  if(!cur){
   const rawSeed=store.getItem(SEED);
   const seed=rawSeed===null?null:JSON.parse(rawSeed);
   // A pre-fix interrupted first migration has no trustworthy separation between
   // the cache and the pending edits. Leave both available for recovery.
   if(rawSeed!==null&&!valid(seed)||rawSeed===null&&walKeys().length){
    // Another tab may have committed the original seed between our read and this lookup.
    committed=await readCommitted();
    if(!committed)throw Error('unverified journal seed');
   }else committed=await commit([],{init:seed||(valid(legacy)?legacy:startupBase)});
  }else committed=cur;
  // Once revision one is durable this key cannot participate in recovery.
  try{store.removeItem(SEED)}catch(_){}
  // Operations of tabs that closed or crashed before committing (and this tab's from a previous load).
  const logs=[];
  for(const k of walKeys()){
   if(k===WAL_PREFIX+TAB)continue;   // this tab's early edits are already in pending
   try{const raw=store.getItem(k),w=JSON.parse(raw||'null');if(Array.isArray(w?.ops))logs.push({k,raw,ops:w.ops})}catch(_){}
  }
  if(logs.length){
   committed=await commit(logs.flatMap(l=>l.ops));
   // Only a log that did not change since it was read is removed: a tab still open may have added an
   // operation meanwhile (it stays in its log and is committed by that tab, or here next time; ids make
   // a second commit of the same operation a no-op).
   for(const l of logs)try{if(store.getItem(l.k)===l.raw)store.removeItem(l.k)}catch(_){}
   try{channel?.postMessage({rev:committed.rev,tab:TAB})}catch(_){}     // other open tabs show the recovered change
  }
  // A cache written by an older version of the app (no revision mark) that differs from the committed data
  // is kept aside, never adopted silently.
  // The data key was removed (reset, cleared site data) while the journal still has a state: start from what
  // the page has (a removal is the person's or the app's own decision; nothing else removes the key).
  if(cur&&legacy===null&&!logs.length&&!same(committed.data,startupBase))committed=await commit([{id:uid(),t:'replace',data:startupBase,ifRev:committed.rev}]);
  // A cache written by an older version of the app (its digest does not match) that differs from the committed
  // data is kept aside, never adopted silently.
  // A cache of THIS version that differs is never adopted either: every change it holds was written to a
  // log before the cache (capture/replace) and was committed above, so a difference can only be an older
  // write that arrived late (two tabs saving at once: the slower tab's cache from before the other's
  // commit). Adopting it replaced the newer committed state and lost an operation (Work 10th, CI WebKit);
  // the cache is rewritten from the committed state below instead.
  else if(valid(legacy)&&cur&&!same(strip(legacy),committed.data)){
   const raw=store.getItem(KEY);
   if(store.getItem(SUM)!==digest(raw||''))try{store.setItem(OLD_TAB,raw)}catch(_){}
  }
  const s=replayView(),needsRedraw=!same(memory(),s);
  base=clone(s);assignMemory(s);
  initialized=true;
  if(pending.length)schedule();else writeCache(s,{onlyIfPresent:true});
  // Keep the rendered controls mounted when the journal confirms the state already on screen.
  if(needsRedraw)setTimeout(()=>{try{root.render?.()}catch(_){}} ,0);
  // A failure to migrate history must not disable normal stock or delete the old copy.
  try{await initHistory()}catch(e){historyFailed=true;publishHistory();root.console?.error?.('あとこれ: 操作履歴を移行できません',e)}
  try{await stampLegacyUndo()}catch(e){root.console?.error?.('あとこれ: 以前の控えの確認',e)}
  channel&&(channel.onmessage=e=>{
   if(e.data?.tab===TAB)return;
   void refreshHistory();
   if(e.data?.rev!==undefined)void refreshFromOther();
   if(e.data?.post)for(const f of listeners)try{f({post:true})}catch(_){}
  });
  root.addEventListener?.('focus',()=>{void refreshHistory();publishHistory()});

  // A write of the data key by another tab: if it carries no revision mark it is an older version's write.
  root.addEventListener?.('storage',e=>{
   if(e.key===LEGACY_HISTORY){publishHistory();return}
   if(e.key!==KEY||e.newValue==null)return;
   let v=null;try{v=JSON.parse(e.newValue)}catch(_){return}
   if(valid(v)&&store.getItem(SUM)!==digest(e.newValue)){
    try{store.setItem(OLD_TAB,e.newValue)}catch(_){}
    banner('古い版の画面で保存された変更があります。この画面の内容は変えていません。古い画面を閉じてから、再読み込みしてください。');
    writeCache(replayView());
   }else void refreshFromOther();
  });
  electLeader();
  return true;
 }catch(e){
  failed=true;db=null;
  root.console?.error?.('あとこれ: 保存領域（IndexedDB）を開けません',e);
  banner('この端末の保存領域を開けないため、変更を保存できません。プライベートブラウズや空き容量を確認してください。');
  return false;
 }
}
// The family sync runs in one tab (Web Locks). The lock is held for the life of the tab.
let leaderResolve;const leaderReady=new Promise(r=>leaderResolve=r);
function electLeader(){
 const locks=root.navigator?.locks;
 if(!locks?.request){leader=false;leaderResolve(false);return}
 locks.request('atokore-sync-leader-v51',{ifAvailable:true},lock=>{
  if(!lock){
   leader=false;leaderResolve(false);
   locks.request('atokore-sync-leader-v51',()=>{leader=true;for(const f of listeners)try{f({leader:true})}catch(_){}return new Promise(()=>{})});
   return;
  }
  leader=true;leaderResolve(true);
  return new Promise(()=>{});
 }).catch(()=>{leader=false;leaderResolve(false)});
}
// Any other code of THIS tab that writes the data key directly (not through save()) is recorded the same way.
try{
 const proto=root.Storage?.prototype,orig=proto?.setItem;
 if(idb&&orig&&!orig.__atokoreJournal){
  const observed=function(k,v){
   let data=null;
   if(k===KEY&&!writingCache&&active&&this===ls())try{data=JSON.parse(String(v))}catch(_){}
   if(!valid(data))return orig.apply(this,arguments);
   if(!capture(data))throw Error('journal refused');
   // capture publishes the cache only after the write-ahead log is durable.
  };
  observed.__atokoreJournal=true;proto.setItem=observed;
 }
}catch(_){}
// Active from the first moment (before IndexedDB has opened): saves are recorded against the data the page
// loaded with and committed once the store is open.
if(idb&&!root.__atokoreStorageLock){active=true;startupBase=clone(memory()||{items:[],buys:[],routines:[]});base=clone(startupBase)}
root.addEventListener?.('beforeunload',e=>{
 if(!historyPending&&!pending.length)return;
 e.preventDefault();e.returnValue='';
});
const ready=init();
root.AtokoreJournal=Object.freeze({
 ready,capture,replace,flush,view,
 active:()=>active,failed:()=>failed,
 initializing:()=>active&&!initialized&&!failed,
 committedRev:()=>committed?committed.rev:null,
 committedData:()=>committed?clone(committed.data):null,
 readStored:async()=>{if(!db)return null;const c=await readCommitted();return c?clone(c.data):null},
 pendingCount:()=>pending.length,
 restoreWhole,undoWhole,wholeRev,readWholeMeta,undoCheck,recoveryDump,finishPost,importUndo,settleStage,
 undoRule:79,                                     // 第79回: the undo-copy rule of this round (checked by data-safety)
 history:()=>clone(historyView?.entries)||[], readHistory, changeHistory, historyStatus, preserveLegacyHistory,
 historyRecovery:()=>clone(historyView),
 onHistory:f=>{historyListeners.add(f);return()=>historyListeners.delete(f)},
 isLeader:()=>leader,leaderReady:()=>leaderReady,
 onChange:f=>{listeners.add(f);return()=>listeners.delete(f)},
 _diffOps:diffOps,_applyAll:applyAll,_writingCache:()=>writingCache,tab:TAB,
});
})(typeof globalThis!=='undefined'?globalThis:this);
