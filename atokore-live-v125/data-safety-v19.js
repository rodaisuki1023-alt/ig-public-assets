/* Atokore v19 data safety — loaded right after the inline app script, before every other module.
 * - save() returns false instead of pretending to succeed, and puts the in-memory state back to
 *   what is actually stored, so nothing on screen claims a change that will vanish on reload.
 * - Backup to a JSON file and restore from it (the current data is set aside first).
 * Everything is built with DOM APIs and textContent; no user data is parsed as HTML here.
 */
(function(root){
'use strict';
const KEY='atokoreTrialV4',HISTORY='atokoreHistoryV1',BEFORE_RESTORE=KEY+'BeforeRestore';
const HISTORY_CLEARED_TEXT='復元は確定しました。仕上げ中に操作履歴を消去したため、復元した履歴は表示されません。';
const PHOTO_BACKUP_WARNING='写真がすべてそろっているか確認できません。';
const doc=typeof document==='undefined'?null:document;
// The browser entry always includes the journal. Standalone library evaluations can use local storage.
const journalExpected=!!doc?.currentScript;
const valid=s=>!!s&&typeof s==='object'&&Array.isArray(s.items)&&Array.isArray(s.buys)&&Array.isArray(s.routines);
function storage(){try{return root.localStorage||null}catch(e){return null}}
function current(){return {items,buys,routines}}
function assign(state){items=state.items;buys=state.buys;routines=state.routines}
// Used only when nothing was ever persisted (first launch): the state the app started with.
let firstState=null;try{firstState=JSON.stringify(current())}catch(e){}

function storedState(){
 let raw=null;try{raw=storage()?.getItem(KEY)??null}catch(e){}
 try{const s=JSON.parse(raw);if(valid(s))return s}catch(e){}
 try{const s=JSON.parse(firstState);if(valid(s))return s}catch(e){}
 return null;
}

function banner(message,kind){
 if(!doc)return;
 let node=doc.getElementById('atkSafetyBanner');
 if(!node){
  node=doc.createElement('div');node.id='atkSafetyBanner';node.setAttribute('role','alert');
  const text=doc.createElement('span');text.className='atk-safety-text';
  const close=doc.createElement('button');close.type='button';close.className='atk-safety-close';close.textContent='閉じる';
  close.addEventListener('click',()=>node.classList.remove('on'));
  // 第59回 (UX P1): when saving is stopped, the warning leads to the recovery steps instead of only 「閉じる」.
  const action=doc.createElement('button');action.type='button';action.className='atk-safety-action';action.textContent='復旧の手順を開く';action.hidden=true;
  action.addEventListener('click',()=>{node.classList.remove('on');showState();openBackup(doc.querySelector('#atkSaveStopped:not([hidden]) .atk-save-stopped-action'))});
  const body=doc.createElement('div');body.className='atk-safety-body';body.append(text,action);
  node.append(body,close);doc.body.appendChild(node);
 }
 node.dataset.kind=kind||'error';
 node.querySelector('.atk-safety-text').textContent=message;
 const action=node.querySelector('.atk-safety-action');
 if(action){let stopped=false;try{stopped=kind!=='info'&&(recoveryRequired()||locked())}catch(e){}action.hidden=!stopped}
 node.classList.add('on');
 // 第59回 (UX P1): an error stays until it is closed (it used to vanish after 8 s); only information fades.
 clearTimeout(banner.timer);if(kind==='info')banner.timer=setTimeout(()=>node.classList.remove('on'),4500);
 // The persistent warning is decided by the save state, never by which notice came last (第61回 Muse B-1).
 if(kind!=='info')try{showState()}catch(e){}
}

// Set by storage-bootstrap-v19.js when the saved data could neither be read nor set aside:
// writing now would overwrite the only copy, so every save path refuses until reload.
const LOCK_MESSAGE='以前の保存データを読み込めず、退避もできなかったため、元のデータを守るために保存を止めています。端末の空き容量を増やしてから再読み込みしてください。マイページ「データのバックアップ」から元のデータをファイルに保存できます。';
const locked=()=>!!root.__atokoreStorageLock;
function assertWritable(){
 if(locked())throw Error(LOCK_MESSAGE);
 if(journalMissing())throw Error(journalCheckMessage());
}

// ---- Several tabs (Work 9th): saving goes through the atomic journal (local-journal-v51.js, IndexedDB
// transactions). The Work 8th three-way merge on re-read localStorage was removed: it could not be atomic.
function save(){
 const store=storage();
 try{
  assertWritable();
  if(!store)throw Error('storage unavailable');
  const j=root.AtokoreJournal?.capture?.(current());
  if(j===true){showState();return true}
  if(j===false)throw Error('journal refused');
  store.setItem(KEY,JSON.stringify(current()));
  return true;
 }catch(e){
  root.__atokoreSaveFailures=(root.__atokoreSaveFailures||0)+1;
  const stored=storedState();
  if(stored)assign(stored);
  banner(locked()?LOCK_MESSAGE:'保存できませんでした。変更は取り消し、保存済みの内容に戻しました。端末の空き容量やプライベートブラウズ設定を確認してください。','error');
  setTimeout(()=>{try{root.render?.()}catch(_){}} ,0);
  try{root.console?.error?.('あとこれ: 保存に失敗しました',e)}catch(_){}
  showState();
  return false;
 }
}
root.save=save;

function cleanList(list,keep){
 let dropped=0;const out=[];
 for(const x of Array.isArray(list)?list:[]){if(keep(x))out.push(x);else dropped++}
 return {out,dropped};
}
const okName=x=>!!x&&typeof x==='object'&&typeof x.name==='string'&&x.name.trim()&&x.name.length<=120;
const okRecord=x=>okName(x)&&Number.isFinite(Number(x.qty))&&Number.isFinite(Number(x.id));
const okRoutine=x=>okName(x)&&Number.isFinite(Number(x.id))&&Array.isArray(x.items)&&x.items.every(okRecord);

// Controls compare IDs as numbers. Never renumber colliding rows: stock links and
// product photos may refer to those IDs, so reject the whole file before restore.
function assertUniqueIds(list,label){
 const ids=new Set();
 for(const row of list){
  const id=Number(row.id);
  if(ids.has(id))throw Error(label+'に同じIDの行が複数あります。安全のため復元を中止しました。元のファイルを確認してください。');
  ids.add(id);
 }
}

function parseBackup(text){
 let data;try{data=JSON.parse(text)}catch(e){throw Error('ファイルを読み込めませんでした（JSON形式ではありません）')}
 // An incomplete export uses an envelope that pre-v68 restore readers reject.
 const partial=data?.app==='atokore-partial-backup';
 if(partial){
  if(data.format!==3||data.photoCompleteness!=='partial')throw Error('この部分バックアップの形式には対応していません');
  data=data.backup;
 }
 if(data?.app==='atokore'&&data.format>3)throw Error('このバックアップの形式には対応していません');
 const state=data&&data.app==='atokore'&&data.data?data.data:data;
 if(!valid(state))throw Error('あとこれのバックアップファイルではありません');
 const a=cleanList(state.items,okRecord),b=cleanList(state.buys,okRecord),c=cleanList(state.routines,okRoutine);
 assertUniqueIds(a.out,'ストック');assertUniqueIds(b.out,'買い物リスト');assertUniqueIds(c.out,'いつものリスト');
 const history=Array.isArray(data?.history)?data.history.filter(h=>h&&typeof h==='object'&&typeof h.title==='string').slice(0,200):null;
 const createdAt=typeof data?.exportedAt==='string'&&!Number.isNaN(Date.parse(data.exportedAt))?data.exportedAt:null;
 const photos=Array.isArray(data?.photos)?data.photos:[];
 const photoCompleteness=partial?'partial':data?.app==='atokore'&&data.format===3&&
  data.photoCompleteness==='complete'&&Array.isArray(data.photos)&&data.photoCount===photos.length?'complete':'unknown';
 return {state:{items:a.out,buys:b.out,routines:c.out},history,dropped:a.dropped+b.dropped+c.dropped,createdAt,photos,photoCompleteness};
}

const photosApi=()=>root.AtokoreProductPhotos;
// Product photos are part of the backup (format 2). A ready shared household can export a backup.
const JOURNAL_CHECK_MESSAGE='保存データを確認中です。確認が終わるまでお待ちください。';
const RECOVERY_BACKUP_MESSAGE='保存順序を確認できないため、通常のバックアップは作成できません。復旧調査用データを保存してください。';
async function exportBackup(status){
 const canExport=()=>{
  if(journalInitializing()){status.textContent=journalCheckMessage();return false}
  if(J()?.historyStatus?.().pending){status.textContent='操作履歴を保存中です。少し待ってから保存してください。';return false}
  if(!recoveryRequired()&&!J()?.historyStatus?.().failed)return true;
  status.textContent=RECOVERY_BACKUP_MESSAGE;
  return false;
 };
 if(!canExport())return;
 let history=[];
 try{history=(await J()?.readHistory?.())?.entries||J()?.history?.()||[]}
 catch(e){status.textContent='操作履歴を確認できないため、バックアップを作成できません。少し待ってからやり直してください。';banner(status.textContent,'error');return}
 const data=JSON.parse(JSON.stringify(current()));
 let photos=[],missing=0;
 // 第65回 (H64-2): without the photo module the photos cannot be read: said so, never a silent "0 photos".
 const P=photosApi(),noModule=typeof P?.exportPhotos!=='function';
 try{if(!noModule)({photos,missing}=await P.exportPhotos(data.items))}catch(e){missing=-1}
 if(!canExport())return;
 const partial=noModule||missing!==0;
 const backup={app:'atokore',format:3,exportedAt:new Date().toISOString(),data,history,photos};
 const payload=partial?{app:'atokore-partial-backup',format:3,photoCompleteness:'partial',backup}
  :{...backup,photoCompleteness:'complete',photoCount:photos.length};
 const stamp=backup.exportedAt.slice(0,10).replace(/-/g,'');
 download(JSON.stringify(payload,null,1),'atokore-backup-'+(partial?'photos-incomplete-':'')+stamp+'.json','application/json');
 if(partial){
  banner((photos.length?'一部の写真は含まれていません。':'写真は含まれていません。')+'在庫などのバックアップファイルを作成しました。写真も保存するには、通信と端末の空き容量を確認してから、再読み込みして保存し直してください。','error');
  return;
 }
 banner('バックアップファイルを作成しました（写真'+photos.length+'枚を含みます）。「ファイル」アプリなど安全な場所に保存してください。','info');
}

function download(body,name,type){
 const url=URL.createObjectURL(new Blob([body],{type}));
 const a=doc.createElement('a');a.href=url;a.download=name;
 doc.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),4000);
}

// Both file restore and its undo replace the whole local list. Check again after
// an asynchronous confirmation: sharing may have started while it was open.
function journalMissing(){return journalExpected&&!root.AtokoreJournal}
function journalInitializing(){return journalMissing()||J()?.initializing?.()===true||J()?.historyStatus?.().initializing===true}
function journalCheckMessage(){
 return journalMissing()&&doc.readyState==='complete'
  ? '保存データを確認できません。ページを開き直してください。'
  : JOURNAL_CHECK_MESSAGE;
}
function recoveryRequired(){return root.AtokoreJournal?.failed?.()===true&&root.AtokoreJournal?.committedRev?.()===null}
function restoreAllowed(){
 if(journalInitializing()){banner(journalCheckMessage(),'info');return false}
 if(J()?.historyStatus?.().failed||(journalExpected&&J()&&!J().changeHistory)){banner(refusalMessage({code:'history-version'},'復元'),'error');return false}
 if(recoveryRequired()){banner('保存順序を確認できないため復元を止めています。先に復旧調査用データを保存してください。','error');return false}
 if(locked()){banner(LOCK_MESSAGE,'error');return false}
 if(root.AtokoreHousehold?.homeState?.().joined){banner('家族共有に参加している間は、バックアップの復元・復元前に戻す操作はできません。共有中の一覧が置き換わるためです。','error');return false}
 return true;
}
// ---- 第61回 (Work High/Medium): restore and its undo are committed by the journal in ONE IndexedDB transaction
// together with the undo copy (local-journal-v51.js wholeTx). Nothing is written before that commit, so a refused
// or interrupted restore needs no write-back: the stock, shopping list, routines, the previous undo copy, the history
// and the photos are all exactly as they were. The undo copy no longer lives in localStorage (BEFORE_RESTORE is read
// once to import an older version's copy, see migrateLegacyUndo).
// Photos are staged before the commit and moved in after it, history is written after it; both are recorded in the
// journal's `post` record by the same commit and rolled forward until done (rollForward, also at every start).
const uid=()=>{try{return root.crypto.randomUUID()}catch(e){return 'r-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,12)}};
const J=()=>root.AtokoreJournal;
const NOT_CHANGED='（何も変更していません。以前の「復元前に戻す」の控えもそのままです）';
const UNDO_UNPROVEN={
 'undo-unverified':'この控えが、どの復元の前の状態なのかを確認できないため、',
 'undo-superseded':'この控えを作った復元のあとに、家族共有の同期や古い版の画面などで全体の置き換えが行われたため、',
 'undo-older-write':'この控えを作った復元のあとに、古い版の画面で保存された変更があり、全体の置き換えかどうかを確かめられないため、',
 'undo-app-mixed':'アプリの更新の途中で、画面の部品の版がそろっていないため（再読み込みすると直ります）、',
 'undo-app-unknown':'アプリの更新の途中で、画面の部品の版がそろっていないため、復元前の控えがあるかどうかを確かめられません（再読み込みすると直ります）。そのため、',
 'undo-conflict':'古い版の画面で別の「復元前の控え」が作られ、どちらに戻すべきか決められないため、',
 'history-unproven':'この控えに対応する操作履歴を確認できないため、'};
const UNDO_RECOVERY_HINT='今のデータ・操作履歴・写真もそのままです。必要なときは「データのバックアップ」の「復旧調査用データを保存」で、今のデータと控えをこの端末に保存できます。';
function refusalMessage(e,what){
 const code=e&&e.code;
 if(code==='history-version')return '操作履歴を確認できないため、'+what+'を中止しました'+NOT_CHANGED+'。画面を開き直してください。';
 if(code==='conflict')return '確認している間に、ほかの画面などで内容が保存されたため、'+what+'を中止しました'+NOT_CHANGED+'。もう一度お試しください。';
 if(code==='post-pending')return '前回の復元の仕上げ（写真・変更履歴の反映）が終わっていないため、'+what+'を中止しました'+NOT_CHANGED+'。仕上げを続けています。画面上部に案内が出たときはそれに従い、出ないときはもう一度お試しください。';
 if(code==='pending'||code==='failed')return '保存待ちの変更を確定できないため、'+what+'を中止しました'+NOT_CHANGED+'。空き容量を確認してから再読み込みしてください。';
 if(code==='revoked')return '写真の準備データが整理されたため、'+what+'を中止しました'+NOT_CHANGED+'。もう一度お試しください。';
 if(code==='inactive')return 'この端末では保存領域（IndexedDB）を使えないため、'+what+'できません'+NOT_CHANGED+'。';
 if(code==='no-undo')return '戻せる控えがありません'+NOT_CHANGED+'。';
 // 第78回 (Work R77 High): a copy whose restore, or whose history, cannot be proven is never used.
 if(UNDO_UNPROVEN[code])return UNDO_UNPROVEN[code]+what+'を中止しました'+NOT_CHANGED+'。'+UNDO_RECOVERY_HINT;
 return what+'を保存できませんでした'+NOT_CHANGED+'。端末の空き容量を確認してください。';
}
// Save state shown to the person and read by tests (data-atk-save-state on <html>):
// saving 保存処理中 / restore-pending 復元受付済み・確定待ち / saved 保存確定 / failed 保存失敗 / recovery 復旧が必要.
const STATE_TEXT={saving:'保存処理中',['restore-pending']:'復元を受け付けました（確定待ち）',saved:'保存確定',failed:'保存失敗',recovery:'復旧が必要'};
let wholeBusy=null,finishing=null,stateTimer=null,postPending=false;
function saveState(){
 if(locked()||recoveryRequired())return 'recovery';
 if(wholeBusy)return 'restore-pending';
 const j=J();
 if(j?.failed?.())return 'failed';
 if(finishing==='failed'||finishing==='photo-missing'||j?.historyStatus?.().failed)return 'recovery';
 if(postPending)return 'restore-pending';
 if(journalInitializing()||j?.historyStatus?.().pending||(j?.pendingCount?.()||0)>0)return 'saving';
 if(root.__atokoreSaveFailures&&!j?.active?.())return 'failed';
 return 'saved';
}
let statusRead=0;
async function refreshPost(){
 const j=J();
 if(!j?.readWholeMeta||journalInitializing())return;
 const seq=++statusRead;
 try{
  const meta=await j.readWholeMeta();
  if(seq===statusRead){
   postPending=!!meta.post;
   if(!postPending)finishing=null;
   showState();
  }
 }catch(e){if(seq===statusRead&&j.active?.()){finishing='failed';showState()}}
}
function showState(){
 if(!doc)return;
 const st=saveState();
 doc.documentElement.dataset.atkSaveState=st;
 for(const n of doc.querySelectorAll('.atk-save-state'))n.textContent='保存の状態：'+STATE_TEXT[st];
 persistentWarning(st);
 clearTimeout(stateTimer);
 if(postPending)stateTimer=setTimeout(refreshPost,500);
 else if(st==='saving'||st==='restore-pending')stateTimer=setTimeout(showState,250);
}
// 第61回 (Muse B-1, Work Low): the save-stopped warning is its own element, separate from the notices. Notices
// (#atkSafetyBanner) come and go; this one stays in the page flow at the top of the content (it pushes the content
// down instead of covering controls, also at 320 px) for as long as saving is failing or a recovery is needed, and no
// timer or redraw removes it. Its button opens the recovery steps and the focus comes back to it when they close.
const STOPPED_TEXT={
 failed:'保存を確定できていません。変更はこの端末に残っています。空き容量を確認してから再読み込みしてください。',
 recovery:'保存の確認が必要です。サイトデータを消したり、古いバックアップを復元したりせず、復旧の手順をご確認ください。'};
// 第63回 (H62-1): a restore whose staged photos are gone is not finished silently; it is shown here until the person
// finishes it without the photos (the data and history of the restore are already committed).
const PHOTO_MISSING_TEXT='復元は確定しましたが、復元する写真のデータが見つからないため、写真の反映を止めています。今の写真はそのままです。「写真を除いて仕上げる」で仕上げると、次の復元ができるようになります。';
function persistentWarning(st){
 if(!doc?.body)return;
 let node=doc.getElementById('atkSaveStopped');
 const missing=!locked()&&finishing==='photo-missing';
 const history=J()?.historyStatus?.();
 const historyMessage=history?.oldWrite?'古い版の画面で操作履歴が変更されました。この画面の履歴は保護されています。必要な内容を控えて古い画面を閉じ、最新版を開いてください。'
  :history?.legacyPending?'更新前に中断された操作履歴があります。端末に表示されていた履歴を引き継ぎ、中断された復元履歴は復旧調査用データに残しました。'
  :history?.failed?'操作履歴を保存できませんでした。空き容量を確認し、必要に応じて復旧の手順を開いてください。':history?.clearedDuring?HISTORY_CLEARED_TEXT:'';
 const text=locked()?LOCK_MESSAGE:missing?PHOTO_MISSING_TEXT:(history?.failed?historyMessage:STOPPED_TEXT[st])||
  (postPending?'復元の仕上げ中です。写真の反映が終わるまでお待ちください。':historyMessage);
 if(!text){if(node)node.hidden=true;return}
 if(!node){
  node=el('div',{id:'atkSaveStopped',class:'atk-save-stopped',role:'alert'},[el('p',{class:'atk-save-stopped-text'})]);
  const open=el('button',{type:'button',class:'atk-save-stopped-action',text:'復旧の手順を開く'});
  open.addEventListener('click',()=>openBackup(open));
  node.append(open);
  const main=doc.querySelector('main.content');
  if(main)main.prepend(node);else doc.body.prepend(node);
 }
 const p=node.querySelector('.atk-save-stopped-text');if(p.textContent!==text)p.textContent=text;
 let finish=node.querySelector('.atk-save-stopped-finish');
 if(missing&&!finish){
  finish=el('button',{type:'button',class:'atk-save-stopped-action atk-save-stopped-finish',text:'写真を除いて仕上げる'});
  finish.addEventListener('click',()=>{void finishWithoutPhotos()});
  node.append(finish);
 }
 if(finish)finish.hidden=!missing;
 node.querySelector('.atk-save-stopped-action').hidden=st==='restore-pending'||text===HISTORY_CLEARED_TEXT;
 if(node.hidden)node.hidden=false;
}
// ---- 第63回 (統括 H62-1 / H62-2): one finisher at a time, fenced by generation -------------------------------
// H62-2: several tabs could read the same post record; a delayed one then wrote an older restore's history over a
// newer restore (and its photo step removed newer photos). Now:
//  - the post-commit work runs under ONE exclusive Web Lock for the whole origin (all tabs), and inside it the post
//    record is read again. While a post record exists no restore or undo can commit (wholeTx: post-pending), so the
//    record read under the lock stays the current one until this worker finishes it: a worker can only ever finish
//    the newest operation;
//  - every photo step carries the journal revision of its post record and is fenced by it in the photo store
//    (product-photos-v30.js GEN), and the history carries its revision in HISTORY_GEN: a delayed older step changes
//    nothing even where the lock is not available;
//  - finishPost answers false when the record is no longer this operation's: that is never reported as done.
// H62-1: staged photos are removed only per operation, and only after the journal said that operation is finished or
// revoked (AtokoreJournal.settleStage). The restoring tab holds its own per-operation lock from before staging until
// the commit has been decided, so another tab never revokes a restore that is still being prepared or committed;
// a set staged by this version whose operation lock is free is settled at once. Only without Web Locks, or for a set
// staged by an older version, is a staged set left alone while it is younger than STAGE_LEASE_MS. The clock is only a
// liveness hint there: the decision itself is always the journal's (revoked = can never commit).
const POST_LOCK='atokore-v63-post',OP_LOCK='atokore-v63-op:',HISTORY_GEN=HISTORY+':gen';
const STAGE_LEASE_MS=10*60*1000;   // an older-version tab (no lock) finishes a restore within seconds; 10 min is ample
let localChain=Promise.resolve();
function withLock(name,fn){
 const locks=root.navigator?.locks;
 const local=()=>{const run=localChain.then(()=>fn());localChain=run.catch(()=>{});return run};
 if(!locks?.request)return local();
 // No Web Locks (very old browsers), or the request itself refused (e.g. a sandboxed document): one at a time within
 // this tab; across tabs the generation fences still apply. A failure of fn itself is passed on, never retried.
 let started=false;
 let req;try{req=locks.request(name,{mode:'exclusive'},()=>{started=true;return fn()})}catch(e){return local()}
 return Promise.resolve(req).catch(e=>{if(started)throw e;root.console?.error?.('あとこれ: Web Locks を使えません',e);return local()});
}
let acceptMissingFor=null;
async function rollForward(){return withLock(POST_LOCK,rollForwardLocked)}
async function rollForwardLocked(){
 const j=J();if(!j?.readWholeMeta)return 'none';
 let meta;try{meta=await j.readWholeMeta()}catch(e){root.console?.error?.('あとこれ: 復元の仕上げ記録を読めません',e);finishing='failed';showState();return 'failed'}
 const post=meta&&meta.post;postPending=!!post;
 if(!post){finishing=null;showState();return 'none'}
 showState();
 if(Object.hasOwn(post,'history')){
  try{
   if(!j.preserveLegacyHistory)throw Error('history protocol mismatch');
   await j.preserveLegacyHistory(post);
  }catch(e){
   root.console?.error?.('あとこれ: 中断された旧版の操作履歴を退避できません',e);
   finishing='failed';showState();
   banner('古い版で中断された操作履歴を退避できません。復元の仕上げを止めています。空き容量を確認して再読み込みしてください。','error');
   return 'partial';
  }
 }
 const photos=photosApi();let photoProblem=false,outcome=null;
 try{
  if(post.photos==='activate'&&photos?.activateRestore){
   outcome=await photos.activateRestore(post.opId,post.rev);
   if(outcome==='missing'&&acceptMissingFor===post.opId&&photos.acceptMissingPhotos){
    outcome=await photos.acceptMissingPhotos(post.opId,post.rev);
    if(outcome==='present')outcome=await photos.activateRestore(post.opId,post.rev);
   }
  }
  else if(post.photos==='undo'&&photos?.undoRestorePhotos)outcome=await photos.undoRestorePhotos(post.undoOf,post.rev);
 }catch(e){photoProblem=true;root.console?.error?.('あとこれ: 復元した写真の反映',e)}
 // A photo step the record asks for but this page cannot run (photo module not loaded) is not done: kept pending.
 if(outcome===null&&(post.photos==='activate'||post.photos==='undo'))photoProblem=true;
 if(outcome==='stale'){
  // A newer photo step is already recorded than this post record. Nothing is changed. When the record is no longer
  // this operation's, a newer one already finished it (a delayed worker without Web Locks): not an error, not done.
  let now=null;try{now=(await j.readWholeMeta())?.post||null}catch(e){}
  if(!now||now.opId!==post.opId){if(finishing!=='failed')finishing=null;showState();return 'superseded'}
  // The same record is pending yet a newer photo step is recorded: the stores disagree. Shown, never hidden.
  root.console?.error?.('あとこれ: 復元の仕上げの順序が一致しません',post.opId,post.rev);
  finishing='failed';showState();return 'stale';
 }
 if(outcome==='missing'){
  // The staged photos of this restore are gone. The post-commit work is NOT marked done: the record stays, the earlier
  // photos stay as they are, and the person decides (finishWithoutPhotos) — never silently.
  finishing='photo-missing';showState();
  banner('在庫・買い物リスト・いつものリストと変更履歴は保存を確定しました。復元する写真のデータが見つからないため、写真の反映を止めています。今の写真はそのままです。','error');
  return 'photo-missing';
 }
 if(photoProblem){
  finishing='failed';showState();
  banner('在庫・買い物リスト・いつものリストは保存を確定しました。写真の反映が終わっていません。空き容量を確認して再読み込みすると、続きから反映します。','error');
  return 'partial';
 }
 let finished=false;
 try{finished=await j.finishPost(post.opId)}catch(e){finishing='failed';showState();return 'partial'}
 if(!finished){
  // The record is no longer this operation's: someone else finished it. Not reported as done by this worker.
  root.console?.error?.('あとこれ: 復元の仕上げ記録が別の処理で更新されていました',post.opId);
  if(finishing!=='failed')finishing=null;showState();return 'superseded';
 }
 if(acceptMissingFor===post.opId)acceptMissingFor=null;
 finishing=null;postPending=false;showState();
 try{root.render?.()}catch(e){}
 if(finished==='history-cleared'){
  banner(HISTORY_CLEARED_TEXT,'error');
  return 'history-cleared';
 }
 return outcome==='accepted'?'photo-missing-accepted':'done';
}
// The person's confirmed way out of a restore whose staged photos are gone: finish it, keeping the current photos.
async function finishWithoutPhotos(){
 const j=J();let meta=null;try{meta=await j?.readWholeMeta?.()}catch(e){}
 const post=meta&&meta.post;if(!post){postPending=false;finishing=null;showState();return 'none'}
 const ok=await root.AtokoreConfirm?.ask?.('写真を除いて仕上げますか？','復元した在庫・買い物リスト・いつものリストと変更履歴はそのまま確定します。写真は今のまま（復元前の写真）になります。あとで写真を設定し直せます。','写真を除いて仕上げる');
 if(!ok)return 'cancelled';
 acceptMissingFor=post.opId;
 const r=await rollForward();
 if(r==='done'||r==='photo-missing-accepted'||r==='none')banner('復元の仕上げを終えました（写真は今のままです）。','info');
 return r;
}
// Removes the staged photos of an operation the journal says are no longer needed. `own`: this tab's own restore,
// whose fate is decided now (it holds its operation lock, so it is not alive anywhere else).
async function releaseStage(op,own){
 const j=J(),photos=photosApi();if(!j?.settleStage||!photos?.discardStage)return false;
 const decide=async()=>{
  const fate=await j.settleStage(op,{revoke:true});
  if(fate==='finished'||fate==='revoked'){await photos.discardStage(op);return true}
  return false;
 };
 if(own)return decide();
 const locks=root.navigator?.locks;
 if(!locks?.request)return decide();
 // Another tab's restore: only when its operation lock is free (that tab finished or is gone), and decided while
 // holding that lock, so the operation cannot be in the middle of its commit.
 return locks.request(OP_LOCK+op,{mode:'exclusive',ifAvailable:true},lock=>lock?decide():false);
}
// Start-up clean-up of staged photos that are no longer needed (refused or abandoned restores).
async function cleanStages(){
 const photos=photosApi();if(!photos?.listStages)return 0;
 let n=0;
 const locks=!!root.navigator?.locks?.request;
 for(const s of await photos.listStages()){
  // A set staged by this version is guarded by its operation lock: whether it is in use is answered by the lock, not by
  // its age (a free lock = its tab finished or is gone). Only a set from an older version (no lock) or a browser without
  // Web Locks falls back to the age, and even then the journal's revocation decides.
  if(!(locks&&s.v>=63)&&Date.now()-s.at<STAGE_LEASE_MS)continue;
  try{if(await releaseStage(s.op,false))n++}catch(e){root.console?.error?.('あとこれ: 写真の準備データの整理',e)}
 }
 return n;
}
// 第65回 (統括 H64-2): a restore needs the photo module. Without it (its script failed, is late or is gone) the photos of
// the backup could not be staged, and the restore used to commit as if the backup had no photos and report it done.
// The restore is now refused before anything is changed, and the one module seen at the start is used throughout.
const photoRestoreApi=()=>{const p=photosApi();return p&&typeof p.parsePhotos==='function'&&typeof p.stageRestore==='function'&&typeof p.activateRestore==='function'?p:null};
const PHOTO_MODULE_MISSING='写真の機能を読み込めていないため、復元を中止しました（何も変更していません）。写真を含めて正しく復元するため、ページを再読み込みしてから、もう一度お試しください。';
function inspectPhotos(parsed,P){
 const photos=P.parsePhotos(parsed.photos,parsed.state.items)||[];
 const complete=parsed.photoCompleteness==='complete'&&photos.length===parsed.photos.length&&
  new Set(photos.map(p=>p.k)).size===photos.length;
 return {photos,complete};
}
async function applyRestore(parsed,ifRev,{acceptIncompletePhotos=false}={}){
 const store=storage();
 if(!restoreAllowed())return false;
 const j=J();
 if(!j?.restoreWhole||!j.active?.()){banner(refusalMessage({code:'inactive'},'復元'),'error');return false}
 if(!Number.isSafeInteger(ifRev)){banner(refusalMessage({code:'pending'},'復元'),'error');return false}
 if(!store){banner('この端末では保存領域を使えないため復元できません。','error');return false}
 const P=photoRestoreApi();
 if(!P){banner(PHOTO_MODULE_MISSING,'error');return false}
 const op=uid();
 // The operation lock is held from before the photos are staged until the commit is decided (H62-1).
 const committed=await withLock(OP_LOCK+op,async()=>{
  wholeBusy=op;showState();
  try{
   const {photos,complete}=inspectPhotos(parsed,P);
   if(!complete&&!acceptIncompletePhotos){
    banner(PHOTO_BACKUP_WARNING+'写真が置き換わることを確認してから復元してください。','error');
    return false;
   }
   // 1) Photos first: a restore whose photos cannot be staged is refused before anything is changed.
   try{await P.stageRestore(op,photos)}
   catch(e){banner('写真を準備できなかったため、復元を中止しました'+NOT_CHANGED+'。端末の空き容量を確認してください。','error');await releaseStage(op,true).catch(()=>{});return false}
   // Sharing may have started while the photos were staged.
   if(!restoreAllowed()){await releaseStage(op,true).catch(()=>{});return false}
   // 2) The one commit: data + undo copy + post-commit work, or nothing.
   try{
    await J().restoreWhole({opId:op,data:parsed.state,ifRev,historyProtocol:68,history:parsed.history,
     undo:{at:Date.now(),photos:'set-aside'},post:{photos:'activate'}});
   }catch(e){
    root.console?.error?.('あとこれ: 復元の確定',e);
    // Another restore is still being finished: finish it here too, so this tab shows its state (and, when its
    // photos are missing, the 「写真を除いて仕上げる」 way out) instead of only "try again".
    if(e&&e.code==='post-pending')rollForward().catch(err=>root.console?.error?.('あとこれ: 復元の仕上げ',err));
    // Only THIS restore's staged photos, and only once the journal says it can never commit (H62-1).
    await releaseStage(op,true).catch(err=>root.console?.error?.('あとこれ: 写真の準備データの整理',err));
    banner(refusalMessage(e,'復元'),'error');return false;
   }
   return true;
  }finally{wholeBusy=null;showState()}
 });
 if(!committed)return false;
 // 3) Committed. From here the restore is real; photos and history are finished (again at the next start if cut).
 try{root.render?.()}catch(e){}
 const finished=await rollForward();
 const done='復元しました（保存を確定しました。ストック'+parsed.state.items.length+'件・買い物'+parsed.state.buys.length+'件・いつものリスト'+parsed.state.routines.length+'件）。'+(parsed.dropped?'形式が正しくない'+parsed.dropped+'件は読み込みませんでした。':'');
 if(finished==='done'||finished==='none'||finished==='superseded')banner(done,'info');
 else if(finished==='photo-missing')banner(done+'ただし、写真のデータが見つからないため写真の反映を止めています。画面上部の案内から仕上げてください。','error');
 return true;
}

// 第79回 (統括 R79-4): offline, the worker may serve an older cached copy of a script next to this one (its fallback
// ignores ?v=). The rule that proves an undo copy lives in the journal; an older journal (without this round's rule)
// cannot prove what this round refuses, so no undo is offered or run until both parts are of this round.
const UNDO_RULE=79;
// 第82回 (Work L81-2): an older journal may not have undoCheck at all (176a938). Then whether a copy exists is read
// from what that journal does have (its whole-state record, or the older localStorage copy): a copy that exists is
// refused with the reason and the recovery file; no copy stays silent; a copy that cannot be looked for is said so.
async function checkUndo(){
 const j=J();if(!j)return null;
 if(j.undoCheck){
  const check=await j.undoCheck();
  if(j.undoRule!==UNDO_RULE&&check&&check.code!=='no-undo')return {ok:false,code:'undo-app-mixed'};
  return check;
 }
 if(j.undoRule===UNDO_RULE)return null;
 let ls;try{ls=storage()?.getItem(BEFORE_RESTORE)??null}catch(_){ls=undefined}
 if(ls)return {ok:false,code:'undo-app-mixed'};
 if(typeof j.readWholeMeta!=='function')return ls===undefined?{ok:false,code:'undo-app-unknown'}:null;
 try{const meta=await j.readWholeMeta();return meta?.undo?{ok:false,code:'undo-app-mixed'}:ls===undefined?{ok:false,code:'undo-app-unknown'}:null}
 catch(_){return {ok:false,code:'undo-app-unknown'}}
}
async function undoRestore(event){
 if(!restoreAllowed())return;
 const j=J();let check=null,ifRev=null;
 // 第78回: the copy is judged (which restore it belongs to, which history goes with it) before anything is asked,
 // and the same judgement is repeated inside the commit (undoWhole), so a copy that changes meanwhile is refused.
 try{ifRev=await j.wholeRev();check=await checkUndo()}catch(e){banner(refusalMessage(e,'復元前に戻す操作'),'error');return}
 if(!check?.ok||!valid(check.data)){banner(refusalMessage(check?.ok?{code:'no-undo'}:check||{code:'no-undo'},'復元前に戻す操作'),'error');return}
 const when=check.at?new Date(check.at).toLocaleString('ja-JP'):'記録なし';
 const history=check.basis!=='keep'?'操作履歴も、退避した時点の内容（'+check.historyCount+'件）に戻ります。'
  :check.kind==='legacy-ls'?'操作履歴は今のまま残ります（この控えは古い版で作られたもので、操作履歴を含みません）。'
  :'操作履歴は今のまま残ります（この復元では操作履歴は変わっていません）。';
 const ok=await root.AtokoreConfirm.ask('復元する前の状態に戻しますか？','端末内に退避していた、復元前の内容（'+when+'に退避・ストック'+check.data.items.length+'件・買い物'+check.data.buys.length+'件）に戻します。'+history+'復元のあとに変えた内容は残りません。','元に戻す');
 if(ok)await undoRestoreConfirmed(check,ifRev);
}
async function undoRestoreConfirmed(check,ifRev){
 if(!restoreAllowed())return false;
 const j=J(),op=uid();
 wholeBusy=op;showState();
 try{await j.undoWhole({opId:op,undoId:check.opId,ifRev,historyProtocol:68,expect:{basis:check.basis},ifHistorySeq:check.historySeq})}
 catch(e){root.console?.error?.('あとこれ: 復元前に戻す',e);if(e&&e.code==='post-pending')rollForward().catch(err=>root.console?.error?.('あとこれ: 復元の仕上げ',err));banner(refusalMessage(e,'復元前に戻す操作'),'error');return false}
 finally{wholeBusy=null;showState()}
 try{root.render?.()}catch(e){}
 root.closeM?.();
 const finished=await rollForward();
 if(finished==='done'||finished==='none'||finished==='superseded')banner('復元前の状態に戻しました（保存を確定しました）。','info');
 return true;
}
// An older version kept the undo copy in localStorage. It is imported into the journal once (only when no copy is
// committed there), then the old key is removed. Its photos are the older "beforeRestore:" set (op 'legacy').
async function migrateLegacyUndo(){
 const store=storage(),j=J();if(!store||!j?.importUndo)return;
 let raw=null;try{raw=store.getItem(BEFORE_RESTORE)}catch(e){return}
 if(raw===null)return;
 let old=null;try{old=JSON.parse(raw)}catch(e){}
 if(!old||!valid(old.data))return;               // unreadable: left as it is, never deleted
 try{
  const imported=await j.importUndo({opId:'legacy',at:Number(old.at)||null,data:old.data,photos:'legacy',legacy:true});
  const meta=await j.readWholeMeta();
  // 第79回 (R79-4): an older screen may write a newer copy while this one is imported; only the copy that was read
  // and imported is removed. A newer one stays where it is (and judgeUndo refuses an undo it cannot tell apart).
  if((imported||(meta.undo&&meta.undo.opId==='legacy'&&JSON.stringify(meta.undo.data)===JSON.stringify(old.data)))&&store.getItem(BEFORE_RESTORE)===raw)store.removeItem(BEFORE_RESTORE);
 }catch(e){root.console?.error?.('あとこれ: 以前の控えの移行',e)}
}
// Start: finish a restore that was cut after its commit, drop staged photos of restores that never committed,
// import an older undo copy, and show the save state.
let checked=null;
async function startCheck(){
 const j=J();if(!j?.ready)return;
 try{await j.ready}catch(e){}
 if(!j.active?.()||j.failed?.()){showState();return}
 await rollForward();
 // 第63回 (H62-1): never "every staged set but the post's": only sets the journal says are finished or revoked.
 try{await cleanStages()}catch(e){root.console?.error?.('あとこれ: 写真の準備データの整理',e)}
 await migrateLegacyUndo();
 showState();
}

function el(tag,props,children){
 const node=doc.createElement(tag);
 for(const [k,v] of Object.entries(props||{})){if(k==='text')node.textContent=v;else if(k==='class')node.className=v;else node.setAttribute(k,v)}
 for(const c of children||[])node.append(c);
 return node;
}

// Read-only recovery evidence, not a restorable backup. Preserve the exact strings
// without interpreting whether a legacy operation was already applied.
// 第78回: also the older version's undo copy (localStorage) and, when given, the journal's committed state, undo copy,
// unfinished post record and history record, read in one transaction (AtokoreJournal.recoveryDump).
function recoverySnapshot(store,journal,extra){
 if(!store)throw Error('保存領域を読み出せません');
 const allowed=k=>typeof k==='string'&&(k===KEY||k===HISTORY||k===HISTORY+':gen'||k===KEY+':jsum'||k===KEY+':journal-seed-v51'||k===KEY+'OldTabWrite'||k===BEFORE_RESTORE||k.startsWith(KEY+':wal:'));
 const read=()=>{
  const keys=[];for(let i=0;i<store.length;i++){const k=store.key(i);if(allowed(k))keys.push(k)}
  return [...new Set(keys)].sort().map(key=>{const raw=store.getItem(key);if(raw===null)throw Error('保存内容が変化しました');return {key,raw}});
 };
 const entries=read();
 if(!entries.length||JSON.stringify(entries)!==JSON.stringify(read()))throw Error('保存内容を確認できません。ほかの画面を閉じてから再試行してください。');
 return {app:'atokore-journal-recovery',format:1,entries,...(J()?.historyRecovery?.()?{history:J().historyRecovery()}: {}),...(journal?{journal}:{}),...(extra||{})};
}
// 第79回 (統括 R79-3): the journal part of a recovery file (the authoritative committed state, the undo copy, an
// unfinished restore, the history record). It is read when the sheet opens and read again whenever this or another
// tab changes the store, so a tap still writes the file at once (Safari keeps a download only inside the tap) without
// an old copy:
//  - while a read is running nothing is written; the person is asked to tap again;
//  - when it cannot be read (no store, a read error, a read that does not finish), the file and the screen say the
//    authoritative part is missing: it is never written as if it were the latest state;
//  - after the download the store is read once more; when it changed in between, the screen says this file is not
//    the latest and asks for another save (the next tap uses what was just read).
const RECOVERY_READ_LIMIT_MS=4000;
const RECOVERY_DONE='復旧調査用ファイルを作成しました。「ファイル」で保存を確認してください。';
const RECOVERY_FAILED='復旧調査用データを保存できませんでした。元のデータは変更していません。';
let recoverySheet=0,recoveryOpen=null;
function recoveryReader(alive){
 const r={state:'reading',dump:null,readAt:null,reason:null,seq:0,save:0,buttons:[],closed:false};
 const timers=new Set(),offs=[];
 const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);fn()},ms);timers.add(id);return id};
 const stop=id=>{clearTimeout(id);timers.delete(id)};
 const busy=()=>{for(const b of r.buttons)if(r.state==='reading'&&!r.closed)b.setAttribute('aria-busy','true');else b.removeAttribute('aria-busy')};
 // 第82回 (Work L81-1): everything the sheet started is released the moment it is closed (close button, Esc, the
 // background, another sheet replacing it, reopening), not on the next change of the store. Idempotent; a read that
 // settles later is ignored (r.seq/r.save move on).
 r.close=()=>{
  if(r.closed)return;r.closed=true;r.seq++;r.save++;
  offs.splice(0).forEach(f=>{try{f()}catch(_){}});
  for(const id of timers)clearTimeout(id);timers.clear();
  try{r.observer?.disconnect()}catch(_){}r.observer=null;
  busy();
 };
 r.watch=(...nodes)=>{
  const MO=root.MutationObserver;if(!MO||r.closed)return;
  r.observer=new MO(()=>{if(!alive())r.close()});
  for(const n of nodes)if(n)r.observer.observe(n,{attributes:true,attributeFilter:['class'],childList:true});
 };
 r.read=()=>{
  if(r.closed)return Promise.resolve();
  const seq=++r.seq,j=J();
  if(typeof j?.recoveryDump!=='function'){r.state='missing';r.reason='no-journal';r.dump=null;busy();return Promise.resolve()}
  r.state='reading';busy();
  const late=later(()=>{if(seq===r.seq&&r.state==='reading'){r.state='missing';r.reason='unfinished';r.dump=null;busy()}},RECOVERY_READ_LIMIT_MS);
  return Promise.resolve().then(()=>j.recoveryDump()).then(d=>{
   if(seq!==r.seq||r.closed)return;stop(late);
   // A read that finishes after the limit is still the newest read (no other read started since): it is used.
   if(!d){r.state='missing';r.reason='not-open';r.dump=null}else{r.state='ready';r.dump=d;r.readAt=Date.now();r.reason=null}
   busy();
  },e=>{
   if(seq!==r.seq||r.closed)return;stop(late);
   r.state='missing';r.reason='read-failed';r.dump=null;busy();
   try{root.console?.error?.('あとこれ: 復旧調査用データの読み出し',e)}catch(_){}
  });
 };
 r.later=later;r.stop=stop;
 const changed=e=>{if(e?.leader)return;if(!alive()){r.close();return}void r.read()};
 try{const j=J();if(j?.onChange)offs.push(j.onChange(changed));if(j?.onHistory)offs.push(j.onHistory(changed))}catch(_){}
 void r.read();
 return r;
}
const RECOVERY_CHECKING='作成したファイルが最新か確認しています…';
const RECOVERY_RETRY='もう一度押して保存し直してください。元のデータは変更していません。';
const RECOVERY_POST={
 changed:'保存しているあいだに、ほかの画面などで内容が変わりました。いま作成したファイルは最新ではありません。'+RECOVERY_RETRY,
 failed:'作成したファイルが最新か確認できませんでした（保存領域の読み出しに失敗しました）。'+RECOVERY_RETRY,
 missing:'作成したファイルが最新か確認できませんでした（保存領域を読み出せませんでした）。'+RECOVERY_RETRY,
 timeout:'作成したファイルが最新か、時間内に確認できませんでした。'+RECOVERY_RETRY,
 superseded:'このあとに押した保存で、もう一度確認しています。'};
// One tap on a 復旧調査用データを保存 button: writes the file within the tap, then says honestly what it holds.
// 第82回 (Work M81-2): the check after the download also ends within RECOVERY_READ_LIMIT_MS. Only the newest tap's check
// may change what is shown (an earlier tap's late answer, or one after the sheet closed, changes nothing), and only a
// read equal to the file is reported as the latest; a timeout, a failed or missing read and a difference each say so.
function saveRecovery(r,status){
 const j=J();
 if(r.closed)return;
 // This tab already knows a newer committed revision than the copy read: read again, write nothing.
 if(r.state==='ready'&&Number.isSafeInteger(j?.committedRev?.())&&Number.isSafeInteger(r.dump?.rev)&&r.dump.rev<j.committedRev())void r.read();
 if(r.state==='reading'){status.textContent='最新の保存内容を読み込んでいます。少し待ってから、もう一度押してください。元のデータは変更していません。';return}
 const ready=r.state==='ready',used=ready?JSON.stringify(r.dump):null,at=new Date();
 try{
  const extra=ready?{journalReadAt:new Date(r.readAt).toISOString()}:{journalMissing:{reason:r.reason||'unknown'}};
  download(JSON.stringify(recoverySnapshot(storage(),ready?r.dump:null,extra),null,1),'atokore-recovery-'+at.toISOString().slice(0,10).replace(/-/g,'')+'.json','application/json');
 }catch(e){status.textContent=RECOVERY_FAILED;return}
 // The previous tap's check (another button's line) is handed over to this one.
 const prior=r.checking;
 if(prior&&prior!==status&&prior.isConnected&&prior.textContent===RECOVERY_CHECKING)prior.textContent=RECOVERY_POST.superseded;
 const token=++r.save;r.checking=null;
 if(!ready){
  status.textContent=RECOVERY_DONE+'ただし、'+(r.reason==='no-journal'?'アプリの部品の版がそろっていないなどの理由で、この端末の保存領域（IndexedDB）を読み出す部品がないため':'この端末の保存領域（IndexedDB）を読み出せなかったため')+'、確定済みの最新の内容は入っていません（画面側の保存記録だけです）。';
  void r.read();return;
 }
 status.textContent=RECOVERY_CHECKING;r.checking=status;
 const seq=r.seq;
 const finish=(text,adopt)=>{
  if(token!==r.save||r.closed)return;
  r.stop(limit);r.save++;r.checking=null;
  if(adopt&&seq===r.seq&&r.state!=='reading'){r.state='ready';r.dump=adopt;r.readAt=Date.now();r.reason=null}
  if(status.isConnected)status.textContent=text;
 };
 const limit=r.later(()=>finish(RECOVERY_POST.timeout),RECOVERY_READ_LIMIT_MS);
 Promise.resolve().then(()=>j.recoveryDump()).then(d=>{
  if(!d){finish(RECOVERY_POST.missing);return}
  if(JSON.stringify(d)===used){finish(RECOVERY_DONE+'（'+at.toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})+' 時点の保存内容）');return}
  finish(RECOVERY_POST.changed,d);
 },()=>finish(RECOVERY_POST.failed));
}
// 第59回 (UX P1): the backup / recovery sheet is a dialog. Focus moves into it when it opens (the title, so the reason
// is read first), Tab stays inside, Esc closes it, and the focus goes back to the control that opened it.
function backupDialog(modal,title,opener,reason){
 if(!modal||!title)return;
 if(!title.id)title.id='atkBackupTitle';
 title.setAttribute('tabindex','-1');
 modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby',title.id);
 const described=[].concat(reason||[]).filter(n=>n?.id).map(n=>n.id).join(' ');
 if(described)modal.setAttribute('aria-describedby',described);else modal.removeAttribute('aria-describedby');
 if(!modal.__atkBackupDialog){
  const state={opener:opener||null};
  const keys=e=>{
   if(e.key==='Escape'){e.preventDefault();root.closeM?.();return}
   if(e.key!=='Tab')return;
   const list=[...modal.querySelectorAll('button,[href],input:not(.atk-backup-file),select,textarea,[tabindex]:not([tabindex="-1"])')].filter(n=>!n.disabled&&n.offsetParent!==null);
   if(!list.length)return;
   const first=list[0],last=list[list.length-1];
   if(e.shiftKey&&(doc.activeElement===first||doc.activeElement===title)){e.preventDefault();last.focus()}
   else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first.focus()}
  };
  const watch=new MutationObserver(()=>{
   if(modal.classList.contains('on'))return;
   watch.disconnect();modal.removeEventListener('keydown',keys);delete modal.__atkBackupDialog;
   modal.removeAttribute('role');modal.removeAttribute('aria-modal');modal.removeAttribute('aria-labelledby');modal.removeAttribute('aria-describedby');
   const back=state.opener;if(back&&back.isConnected&&typeof back.focus==='function')try{back.focus()}catch(e){}
  });
  watch.observe(modal,{attributes:true,attributeFilter:['class']});
  modal.addEventListener('keydown',keys);
  modal.__atkBackupDialog=state;
 }
 try{title.focus({preventScroll:false})}catch(e){}
}
function openBackup(from){
 // The sheet explains the stop itself: a notice left at the top would cover its title.
 doc.getElementById('atkSafetyBanner')?.classList.remove('on');
 const modalEl=doc.getElementById('modal'),reopening=!!modalEl?.__atkBackupDialog&&modalEl.classList.contains('on');
 // 第61回 (Work Low): the control that opened the sheet gets the focus back. A control that is hidden when the sheet
 // opens (the notice's button) is replaced by the page's own warning button, or the backup card.
 const usable=n=>!!n&&n.isConnected&&typeof n.focus==='function'&&!n.closest('#atkSafetyBanner,[hidden]');
 const asked=from&&typeof from==='object'&&'nodeType' in from?from:null;
 const opener=reopening?modalEl.__atkBackupDialog.opener:(usable(asked)?asked:usable(doc.activeElement)&&doc.activeElement!==doc.body?doc.activeElement:doc.querySelector('#atkSaveStopped:not([hidden]) .atk-save-stopped-action')||doc.getElementById('atkBackupCard'));
 root.openM?.('');
 const sheet=doc.getElementById('sheet');if(!sheet)return;
 const close=el('button',{type:'button',class:'close',text:'閉じる'});close.addEventListener('click',()=>root.closeM?.());
 const counts=current();
 // 第78回: read when the sheet opens, so the recovery file is written within the tap (no wait before the download).
 // 第79回: and read again on every change of the store while the sheet is open (recoveryReader).
 const sheetNo=++recoverySheet;
 recoveryOpen?.close();
 const recoveryRead=recoveryReader(()=>sheetNo===recoverySheet&&!!modalEl?.classList.contains('on')&&!!close.isConnected);
 const exportBtn=el('button',{type:'button',class:'atk-backup-primary',text:'バックアップファイルを保存'});
 const file=el('input',{type:'file',accept:'application/json,.json',class:'atk-backup-file','aria-label':'バックアップファイルを選択'});
 const pick=el('button',{type:'button',class:'atk-backup-secondary',text:'バックアップから復元'});
 const status=el('p',{class:'atk-backup-status',role:'status'});
 exportBtn.addEventListener('click',()=>exportBackup(status));
 // While sharing, restoring a file on one device would overwrite what the family shares.
 const shared=!!root.AtokoreHousehold?.homeState?.().joined;
 const blocked=el('div',{class:'atk-backup-blocked',hidden:''},[
  el('p',{text:'家族共有に参加している間は、この端末のファイルから復元できません。共有している在庫や写真が、家族の端末でも置き換わってしまうためです。'}),
  el('p',{text:'共有の内容を取り戻したいときは「共有に再接続する」、ファイルの内容に戻したいときは、共有を抜けてから復元してください。バックアップの保存はいつでもできます。'})]);
 const reconnect=el('button',{type:'button',class:'atk-backup-secondary',text:'共有に再接続する'});
 reconnect.addEventListener('click',()=>{root.closeM?.();root.AtokoreHousehold?.syncNow?.();root.AtokoreHousehold?.open?.()});
 const leaveFirst=el('button',{type:'button',class:'atk-backup-secondary',text:'共有を抜けてから復元する'});
 leaveFirst.addEventListener('click',()=>{root.closeM?.();root.AtokoreHousehold?.open?.()});
 blocked.append(reconnect,leaveFirst);
 pick.addEventListener('click',()=>{if(shared){blocked.hidden=false;status.textContent='';return}file.click()});
 file.addEventListener('change',()=>{
  const f=file.files&&file.files[0];if(!f)return;
  if(root.AtokoreHousehold?.homeState?.().joined){blocked.hidden=false;file.value='';return}
  if(f.size>20*1024*1024){status.textContent='ファイルが大きすぎます（20MBまで）';return}
  f.text().then(async text=>{
   const parsed=parseBackup(text);
   // 第61回: the revision the person confirms against. Everything this tab recorded is committed first; if any tab
   // saves before the restore commits, the restore is refused (nothing is overwritten unseen).
   // While the journal starts, or saving is stopped, no revision is read (that would wait): the restore is then
   // refused after the confirmation by restoreAllowed(), with the reason, exactly as before.
   let ifRev=null,revError=null;
   if(!journalInitializing()&&!recoveryRequired()&&!locked())try{ifRev=await root.AtokoreJournal?.wholeRev?.()}catch(e){revError=e}
   // 第65回 (H64-2): never asked to confirm a restore that would leave the photos out (shown as "0 photos").
   const P=photoRestoreApi();
   if(!P){
    status.textContent='写真の機能を読み込めていないため、復元できません（何も変更していません）。ページを再読み込みしてから、もう一度お試しください。';
    banner(status.textContent,'error');return;
   }
   const {photos,complete}=inspectPhotos(parsed,P);
   let nowPhotos=null;try{nowPhotos=await P.countPhotos?.(counts.items)}catch(e){}
   const line=(label,a,b,u)=>label+'：現在 '+a+u+' → 復元後 '+b+u;
   const message=[
    ...(!complete?[PHOTO_BACKUP_WARNING+'ファイルに含まれない写真はストックに表示されなくなります。写真を含めた控えを残してから進めたい場合は、一度中止してください。']:[]),
    'バックアップの作成日時：'+(parsed.createdAt?new Date(parsed.createdAt).toLocaleString('ja-JP'):'記録なし'),
    line('ストック',counts.items.length,parsed.state.items.length,'件'),
    line('買い物リスト',counts.buys.length,parsed.state.buys.length,'件'),
    line('いつものリスト',counts.routines.length,parsed.state.routines.length,'件'),
    line('写真',nowPhotos==null?'?':nowPhotos,photos.length,'枚')+'（写真もバックアップの内容に置き換わります）',
    '件数が同じでも中身が異なる場合があります。',
    '今の内容は端末内に控えとして残し、「復元する前の状態に戻す」で戻せます。'].join('\n');
   const ok=await root.AtokoreConfirm.ask('バックアップの内容に置き換えますか？',message,complete?'置き換えて復元する':'写真の警告を確認して復元する');
   if(!ok){status.textContent='復元を中止しました';return}
   if(revError&&restoreAllowed()){banner(refusalMessage(revError,'復元'),'error');status.textContent='復元を中止しました。何も変更していません。';return}
   status.textContent='復元を受け付けました。保存の確定を待っています…';
   if(await applyRestore(parsed,ifRev,{acceptIncompletePhotos:!complete}))root.closeM?.();
   else status.textContent='復元を中止しました。何も変更していません。';
  }).catch(e=>{status.textContent=e?.message||'読み込みに失敗しました'}).finally(()=>{file.value=''});
 });
 const children=[close,el('h2',{text:'データのバックアップ'}),
  el('p',{class:'atk-save-state',role:'status',text:'保存の状態：'+STATE_TEXT[saveState()]}),
  el('p',{class:'atk-backup-note',text:'在庫・買い物リスト・いつものリスト・商品の写真を、ひとつのファイルに保存します。機種変更やデータ消去に備えて、ときどきファイルに保存してください。'}),
  el('p',{class:'atk-backup-count',text:'現在：在庫'+counts.items.length+'件・買い物'+counts.buys.length+'件・セット'+counts.routines.length+'件'}),
  exportBtn,
  el('p',{class:'atk-backup-warning',text:'復元すると、今の内容がバックアップの内容に置き換わります。バックアップに入っていない商品やリストは残りません。'}),
  pick,blocked,file,status];
 if(locked()){
  // The unreadable original is still in place: let the user take it out as a file.
  const raw=el('button',{type:'button',class:'atk-backup-secondary',text:'読み込めなかった元のデータをファイルに保存'});
  raw.addEventListener('click',()=>{
   let text=null;try{text=storage()?.getItem(KEY)??null}catch(e){}
   if(text===null){status.textContent='この端末では元のデータを読み出せませんでした';return}
   download(text,'atokore-unreadable-'+new Date().toISOString().slice(0,10).replace(/-/g,'')+'.txt','text/plain');
  });
  // 第82回 (Muse R81 P3): its own id; with saving also stopped both reasons are shown and both describe the dialog.
  children.splice(3,0,el('p',{class:'atk-backup-status',id:'atkLockReason',text:LOCK_MESSAGE}),raw);
 }
 if(recoveryRequired()||J()?.historyStatus?.().failed||J()?.historyStatus?.().legacyPending||J()?.historyStatus?.().oldWrite){
  const stopped=recoveryRequired()||J()?.historyStatus?.().failed;
  exportBtn.disabled=stopped;
  pick.disabled=stopped;
  if(stopped)status.textContent=RECOVERY_BACKUP_MESSAGE;
  // 第59回 (UX P1/P2): what to save comes first — a heading, why, where the file goes and what it holds — then the
  // button and its own result line right under it (the result used to appear below the screen). The normal backup
  // follows under its own heading, so its text (「写真を…ひとつのファイルに」) is not read as describing this file.
  const recovery=el('button',{type:'button',class:'atk-backup-primary atk-recovery-save',text:'復旧調査用データを保存（復元用ではありません）'});
  const recoveryStatus=el('p',{class:'atk-backup-status atk-recovery-status',role:'status'});
  recoveryRead.buttons.push(recovery);if(recoveryRead.state==='reading')recovery.setAttribute('aria-busy','true');
  recovery.addEventListener('click',()=>{
   saveRecovery(recoveryRead,recoveryStatus);
   try{recoveryStatus.scrollIntoView({block:'nearest'})}catch(e){}
  });
  const where=el('p',{class:'atk-backup-note',text:'保存先：この端末の「ファイル」（ダウンロード）。中身：この端末に保存されている在庫と操作履歴などのデータ、保存待ちの変更の記録。写真は含みません。'});
  // 第61回 (Muse P3): the wording says what happened, what is safe, and what to do — in that order.
  children.splice(2,0,el('h3',{class:'atk-recovery-title',id:'atkRecoveryTitle',text:'保存の確認が必要です'}),el('p',{class:'atk-backup-status',id:'atkRecoveryReason',text:stopped?'保存の順番を確認できません。データは消えていません。サイトデータを消したり古いバックアップを復元したりせず、まず下のファイルを保存してください。個人情報を含むため、共有せず安全な場所に保管してください。':'古い画面の操作履歴が確認に必要な場合は、下のボタンで保存してください。この端末の情報が含まれるため、安全な場所に保管してください。'}),where,recovery,recoveryStatus,el('h3',{class:'atk-backup-normal-title',text:stopped?'通常のバックアップ（いまは停止中）':'通常のバックアップ'}));
 }
 // 第59回 (UX P2): while the data is locked, choosing a file is refused before the picker opens, with the reason.
 if(locked()){pick.disabled=true;if(!status.textContent)status.textContent='保存を止めているため、いまは復元できません。先に元のデータをファイルに保存してください。'}
 // 第61回 (Muse B-1): why restoring is not possible is shown when the sheet opens, not only after a tap.
 const journalStopped=!recoveryRequired()&&root.AtokoreJournal?.failed?.()===true;
 if(journalStopped){pick.disabled=true;if(!status.textContent)status.textContent='保存待ちの変更を確定できないため、いまは復元できません。空き容量を確認してから再読み込みしてください。'}
 if(shared)blocked.hidden=false;
 // The undo copy is the journal's committed copy (one transaction with the restore), read when the sheet opens.
 const undoSlot=el('div',{class:'atk-backup-undo-slot'});children.push(undoSlot);
 // 第78回: a copy that cannot be proven (which restore it belongs to, which history goes with it) is not offered;
 // the sheet says why, that nothing was changed, and how to keep the data and the copy on this device.
 Promise.resolve(checkUndo()).then(check=>{
  if(!check||!undoSlot.isConnected||check.code==='no-undo')return;
  if(check.ok&&valid(check.data)){
   const undo=el('button',{type:'button',class:'atk-backup-undo',text:'復元する前の状態に戻す'});undo.addEventListener('click',undoRestore);
   undoSlot.replaceChildren(undo);return;
  }
  const note=el('p',{class:'atk-backup-status atk-undo-unproven',id:'atkUndoUnproven',
   text:(UNDO_UNPROVEN[check.code]||'この控えを確認できないため、')+'「復元する前の状態に戻す」は使えません。今のデータ・操作履歴・写真・控えはそのまま残しています。下のボタンで、今のデータと控えをこの端末に保存できます（復元用のファイルではありません。写真は含みません）。'});
  const save=el('button',{type:'button',class:'atk-backup-secondary atk-undo-recovery','aria-describedby':'atkUndoUnproven',text:'復旧調査用データを保存（復元用ではありません）'});
  const done=el('p',{class:'atk-backup-status atk-undo-recovery-status',role:'status'});
  recoveryRead.buttons.push(save);if(recoveryRead.state==='reading')save.setAttribute('aria-busy','true');
  save.addEventListener('click',()=>saveRecovery(recoveryRead,done));
  // 第82回 (Muse R81 P3): the refusal has its own visible heading, is part of the dialog's name and description, and
  // sits above the normal backup (it was at the very end, below the screen at 320px), so the reason and the next step
  // are seen when the sheet opens. The sheet's focus stays where it was (on the title).
  const head=el('h3',{class:'atk-undo-title',id:'atkUndoTitle',text:'「復元する前の状態に戻す」は使えません'});
  const anchor=sheet.querySelector(':scope>.atk-backup-normal-title')||[...sheet.children].find(n=>n.classList.contains('atk-backup-note'));
  if(anchor)sheet.insertBefore(undoSlot,anchor);
  // 第82回 (L81-2): parts of two versions: reloading loads matching parts (then the copy is judged again).
  if(/^undo-app-/.test(check.code)){
   const reload=el('button',{type:'button',class:'atk-backup-secondary atk-undo-reload',text:'再読み込みする'});
   reload.addEventListener('click',()=>{try{root.location.reload()}catch(_){}});
   undoSlot.replaceChildren(head,note,reload,save,done);
  }
  else undoSlot.replaceChildren(head,note,save,done);
  if(modalEl?.classList.contains('on')&&modalEl.contains(undoSlot)){
   const by=modalEl.getAttribute('aria-labelledby')||'';
   if(by==='atkBackupTitle')modalEl.setAttribute('aria-labelledby','atkBackupTitle atkUndoTitle');
   const desc=(modalEl.getAttribute('aria-describedby')||'').split(' ').filter(Boolean);
   if(!desc.includes('atkUndoUnproven'))modalEl.setAttribute('aria-describedby',[...desc,'atkUndoUnproven'].join(' '));
  }
 }).catch(e=>root.console?.error?.('あとこれ: 復元前の控えの確認',e));
 sheet.replaceChildren(...children);
 // 第82回: the reader is released as soon as this sheet is closed or replaced (see recoveryReader).
 recoveryOpen=recoveryRead;recoveryRead.watch(modalEl,sheet);
 // The dialog is named after what it is for: the recovery title when saving is stopped, else the sheet title.
 const named=doc.getElementById('atkRecoveryTitle')||children[1];
 backupDialog(modalEl,named,opener,[doc.getElementById('atkRecoveryReason'),doc.getElementById('atkLockReason')]);
 if(journalInitializing()){
  exportBtn.disabled=true;
  pick.disabled=true;
  status.textContent=journalCheckMessage();
  const refresh=()=>{
   if(exportBtn.isConnected&&doc.getElementById('modal')?.classList.contains('on'))openBackup();
  };
  const journalReady=root.AtokoreJournal?.ready;
  if(journalReady)journalReady.then(refresh,()=>{status.textContent=RECOVERY_BACKUP_MESSAGE});
  else if(doc.readyState!=='complete')root.addEventListener('load',refresh,{once:true});
 }
}

function installEntry(){
 const page=doc.getElementById('pg-premium');
 if(!page||doc.getElementById('atkBackupCard'))return;
 const card=el('button',{type:'button',id:'atkBackupCard',class:'row atk-backup-card'},[
  el('span',{class:'grow'},[el('span',{class:'name',text:'データのバックアップ'}),el('span',{class:'meta',text:'ファイルに保存・ファイルから復元'})]),
  el('span',{'aria-hidden':'true',text:'›'})]);
 card.addEventListener('click',openBackup);
 const heading=page.querySelector('.section');
 if(heading)heading.after(card);else page.prepend(card);
}

function bootNotices(){
 const notes=root.__atokoreBootNotes||[];
 for(const n of notes){
  if(n.type==='unreadable')banner('以前の保存データを読み込めなかったため、削除せずに別の場所へ退避しました。','error');
  if(n.type==='migrated')banner('前の試用版のデータ（在庫'+n.items+'件）をコピーしました。前の試用版のデータはそのまま残っています。','info');
  if(n.type==='migration-failed')banner('前の試用版のデータをコピーできませんでした。前の試用版のデータは変更していません。','error');
  if(n.type==='migration-skipped')banner('前の試用版のデータを読み込めなかったため、コピーしていません。前の試用版のデータは変更していません。','error');
  if(n.type==='locked')banner(LOCK_MESSAGE,'error');
 }
}

const api=Object.freeze({parseBackup,recoverySnapshot,valid,save,assertWritable,notify:(m,k)=>banner(m,k),saveState,rollForward,applyRestore,finishWithoutPhotos,startChecked:()=>checked||Promise.resolve()});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreDataSafety=api;
root.atkOpenBackup=openBackup;
if(doc){installEntry();bootNotices();
 const hook=()=>{
  J()?.onChange?.(()=>{showState();void refreshPost()});
  J()?.onHistory?.(showState);
  checked=startCheck();
 };
 root.addEventListener('focus',refreshPost);
 root.addEventListener('online',refreshPost);
 root.addEventListener('offline',refreshPost);
 doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='visible')void refreshPost()});
 if(root.AtokoreJournal)hook();else if(doc.readyState!=='complete')root.addEventListener('load',hook,{once:true});
 doc.addEventListener('atokore-page-changed',()=>showState());
}
})(typeof globalThis!=='undefined'?globalThis:this);
