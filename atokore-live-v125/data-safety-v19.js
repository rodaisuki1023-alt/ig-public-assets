/* Atokore v19 data safety — loaded right after the inline app script, before every other module.
 * - save() returns false instead of pretending to succeed, and puts the in-memory state back to
 *   what is actually stored, so nothing on screen claims a change that will vanish on reload.
 * - Backup to a JSON file and restore from it (the current data is set aside first).
 * Everything is built with DOM APIs and textContent; no user data is parsed as HTML here.
 */
(function(root){
'use strict';
const KEY='atokoreTrialV4',HISTORY='atokoreHistoryV1',BEFORE_RESTORE=KEY+'BeforeRestore';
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
  action.addEventListener('click',()=>{node.classList.remove('on');openBackup()});
  node.append(text,action,close);doc.body.appendChild(node);
 }
 node.dataset.kind=kind||'error';
 node.querySelector('.atk-safety-text').textContent=message;
 const action=node.querySelector('.atk-safety-action');
 if(action){let stopped=false;try{stopped=kind!=='info'&&(recoveryRequired()||locked())}catch(e){}action.hidden=!stopped}
 node.classList.add('on');
 // 第59回 (UX P1): an error stays until it is closed (it used to vanish after 8 s); only information fades.
 clearTimeout(banner.timer);if(kind==='info')banner.timer=setTimeout(()=>node.classList.remove('on'),4500);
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
  if(j===true)return true;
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
 const state=data&&data.app==='atokore'&&data.data?data.data:data;
 if(!valid(state))throw Error('あとこれのバックアップファイルではありません');
 const a=cleanList(state.items,okRecord),b=cleanList(state.buys,okRecord),c=cleanList(state.routines,okRoutine);
 assertUniqueIds(a.out,'ストック');assertUniqueIds(b.out,'買い物リスト');assertUniqueIds(c.out,'いつものリスト');
 const history=Array.isArray(data?.history)?data.history.filter(h=>h&&typeof h==='object'&&typeof h.title==='string').slice(0,200):null;
 const createdAt=typeof data?.exportedAt==='string'&&!Number.isNaN(Date.parse(data.exportedAt))?data.exportedAt:null;
 return {state:{items:a.out,buys:b.out,routines:c.out},history,dropped:a.dropped+b.dropped+c.dropped,createdAt,photos:Array.isArray(data?.photos)?data.photos:[]};
}

const photosApi=()=>root.AtokoreProductPhotos;
// Product photos are part of the backup (format 2). A ready shared household can export a backup.
const JOURNAL_CHECK_MESSAGE='保存データを確認中です。確認が終わるまでお待ちください。';
const RECOVERY_BACKUP_MESSAGE='保存順序を確認できないため、通常のバックアップは作成できません。復旧調査用データを保存してください。';
async function exportBackup(status){
 const canExport=()=>{
  if(journalInitializing()){status.textContent=journalCheckMessage();return false}
  if(!recoveryRequired())return true;
  status.textContent=RECOVERY_BACKUP_MESSAGE;
  return false;
 };
 if(!canExport())return;
 const store=storage();let history=[];
 try{history=JSON.parse(store?.getItem(HISTORY)||'[]')}catch(e){}
 const data=JSON.parse(JSON.stringify(current()));
 let photos=[],missing=0;
 try{if(photosApi()?.exportPhotos)({photos,missing}=await photosApi().exportPhotos(data.items))}catch(e){missing=-1}
 if(!canExport())return;
 const body=JSON.stringify({app:'atokore',format:2,exportedAt:new Date().toISOString(),data,history,photos},null,1);
 const stamp=new Date().toISOString().slice(0,10).replace(/-/g,'');
 download(body,'atokore-backup-'+stamp+'.json','application/json');
 banner('バックアップファイルを作成しました（写真'+photos.length+'枚を含みます）。'+(missing?'写真'+(missing>0?missing+'枚':'の一部')+'は読み込めなかったため含めていません（通信を確認してもう一度保存してください）。':'')+'「ファイル」アプリなど安全な場所に保存してください。',missing?'error':'info');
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
function journalInitializing(){return journalMissing()||root.AtokoreJournal?.initializing?.()===true}
function journalCheckMessage(){
 return journalMissing()&&doc.readyState==='complete'
  ? '保存データを確認できません。ページを開き直してください。'
  : JOURNAL_CHECK_MESSAGE;
}
function recoveryRequired(){return root.AtokoreJournal?.failed?.()===true&&root.AtokoreJournal?.committedRev?.()===null}
function restoreAllowed(){
 if(journalInitializing()){banner(journalCheckMessage(),'info');return false}
 if(recoveryRequired()){banner('保存順序を確認できないため復元を止めています。先に復旧調査用データを保存してください。','error');return false}
 if(locked()){banner(LOCK_MESSAGE,'error');return false}
 if(root.AtokoreHousehold?.homeState?.().joined){banner('家族共有に参加している間は、バックアップの復元・復元前に戻す操作はできません。共有中の一覧が置き換わるためです。','error');return false}
 return true;
}
function applyRestore(parsed){
 const store=storage();
 if(!restoreAllowed())return false;
 if(!store){banner('この端末では保存領域を使えないため復元できません。','error');return false}
 const previous=JSON.stringify(current());
 // 第59回: the undo copy of an EARLIER restore is kept until this restore is saved. If the save is refused, the copy
 // written here is taken back, but only while it is still ours: another tab may have written its own copy meanwhile.
 const KEEP_FAILED='現在のデータを退避できなかったため、復元を中止しました（何も変更していません）。';
 let priorUndo=null;try{priorUndo=store.getItem(BEFORE_RESTORE)}catch(e){banner(KEEP_FAILED,'error');return false}
 const undoCopy=JSON.stringify({at:Date.now(),data:JSON.parse(previous)});
 try{store.setItem(BEFORE_RESTORE,undoCopy)}
 catch(e){banner(KEEP_FAILED,'error');return false}
 const before=JSON.parse(previous);
 assign(parsed.state);
 if(!save()){
  assign(before);
  try{if(store.getItem(BEFORE_RESTORE)===undoCopy){if(priorUndo===null)store.removeItem(BEFORE_RESTORE);else store.setItem(BEFORE_RESTORE,priorUndo)}}
  catch(e){banner('復元できませんでした。以前の「復元前に戻す」用の控えを元に戻せなかった可能性があります。','error')}
  return false;
 }
 // 第59回: a history that cannot be written is told, not hidden (the data itself is already saved above).
 let historyFailed=false;
 if(parsed.history){try{store.setItem(HISTORY,JSON.stringify(parsed.history))}catch(e){historyFailed=true;root.console?.error?.('あとこれ: 復元した変更履歴を保存できません',e)}}
 try{root.render?.()}catch(e){}
 const done='復元しました（ストック'+parsed.state.items.length+'件・買い物'+parsed.state.buys.length+'件・いつものリスト'+parsed.state.routines.length+'件）。'+(parsed.dropped?'形式が正しくない'+parsed.dropped+'件は読み込みませんでした。':'')+(historyFailed?'変更履歴だけは保存できませんでした（端末の空き容量を確認してください）。':'');
 banner(done,historyFailed?'error':'info');
 // Photos follow the restored products; the current photos are set aside for "復元前に戻す".
 const photos=photosApi()?.parsePhotos?.(parsed.photos,parsed.state.items)||[];
 Promise.resolve(photosApi()?.replaceAll?.(photos)).then(()=>{try{root.render?.()}catch(e){}})
  .catch(()=>banner(done+'写真だけ復元できませんでした。端末の空き容量を確認してください。','error'));
 return true;
}

function undoRestore(){
 if(!restoreAllowed())return;
 const store=storage();let saved=null;
 try{saved=JSON.parse(store?.getItem(BEFORE_RESTORE)||'null')}catch(e){}
 if(!saved||!valid(saved.data)){banner('戻せる退避データがありません。','error');return}
 root.AtokoreConfirm.ask('復元する前の状態に戻しますか？','端末内に退避していた、復元前の内容に戻します。','元に戻す').then(ok=>{if(ok)undoRestoreConfirmed(saved)});
}
function undoRestoreConfirmed(saved){
 if(!restoreAllowed())return;
 const before=JSON.parse(JSON.stringify(current()));
 assign(saved.data);
 if(!save()){assign(before);return}
 try{root.render?.()}catch(e){}
 root.closeM?.();
 banner('復元前の状態に戻しました。','info');
 Promise.resolve(photosApi()?.undoReplace?.()).then(()=>{try{root.render?.()}catch(e){}}).catch(()=>banner('復元前の状態に戻しました。写真だけ戻せませんでした。','error'));
}

function el(tag,props,children){
 const node=doc.createElement(tag);
 for(const [k,v] of Object.entries(props||{})){if(k==='text')node.textContent=v;else if(k==='class')node.className=v;else node.setAttribute(k,v)}
 for(const c of children||[])node.append(c);
 return node;
}

// Read-only recovery evidence, not a restorable backup. Preserve the exact strings
// without interpreting whether a legacy operation was already applied.
function recoverySnapshot(store){
 if(!store)throw Error('保存領域を読み出せません');
 const allowed=k=>typeof k==='string'&&(k===KEY||k===KEY+':jsum'||k===KEY+':journal-seed-v51'||k===KEY+'OldTabWrite'||k.startsWith(KEY+':wal:'));
 const read=()=>{
  const keys=[];for(let i=0;i<store.length;i++){const k=store.key(i);if(allowed(k))keys.push(k)}
  return [...new Set(keys)].sort().map(key=>{const raw=store.getItem(key);if(raw===null)throw Error('保存内容が変化しました');return {key,raw}});
 };
 const entries=read();
 if(!entries.length||JSON.stringify(entries)!==JSON.stringify(read()))throw Error('保存内容を確認できません。ほかの画面を閉じてから再試行してください。');
 return {app:'atokore-journal-recovery',format:1,entries};
}
// 第59回 (UX P1): the backup / recovery sheet is a dialog. Focus moves into it when it opens (the title, so the reason
// is read first), Tab stays inside, Esc closes it, and the focus goes back to the control that opened it.
function backupDialog(modal,title,opener){
 if(!modal||!title)return;
 if(!title.id)title.id='atkBackupTitle';
 title.setAttribute('tabindex','-1');
 modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby',title.id);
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
   modal.removeAttribute('role');modal.removeAttribute('aria-modal');modal.removeAttribute('aria-labelledby');
   const back=state.opener;if(back&&back.isConnected&&typeof back.focus==='function')try{back.focus()}catch(e){}
  });
  watch.observe(modal,{attributes:true,attributeFilter:['class']});
  modal.addEventListener('keydown',keys);
  modal.__atkBackupDialog=state;
 }
 try{title.focus({preventScroll:false})}catch(e){}
}
function openBackup(){
 // The sheet explains the stop itself: a warning left at the top (errors no longer fade) would cover its title.
 doc.getElementById('atkSafetyBanner')?.classList.remove('on');
 const modalEl=doc.getElementById('modal'),reopening=!!modalEl?.__atkBackupDialog&&modalEl.classList.contains('on');
 const opener=reopening?modalEl.__atkBackupDialog.opener:doc.activeElement;
 root.openM?.('');
 const sheet=doc.getElementById('sheet');if(!sheet)return;
 const close=el('button',{type:'button',class:'close',text:'閉じる'});close.addEventListener('click',()=>root.closeM?.());
 const counts=current();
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
   const photos=photosApi()?.parsePhotos?.(parsed.photos,parsed.state.items)||[];
   let nowPhotos=null;try{nowPhotos=await photosApi()?.countPhotos?.(counts.items)}catch(e){}
   const line=(label,a,b,u)=>label+'：現在 '+a+u+' → 復元後 '+b+u;
   const message=[
    'バックアップの作成日時：'+(parsed.createdAt?new Date(parsed.createdAt).toLocaleString('ja-JP'):'記録なし'),
    line('ストック',counts.items.length,parsed.state.items.length,'件'),
    line('買い物リスト',counts.buys.length,parsed.state.buys.length,'件'),
    line('いつものリスト',counts.routines.length,parsed.state.routines.length,'件'),
    line('写真',nowPhotos==null?'?':nowPhotos,photos.length,'枚')+'（写真もバックアップの内容に置き換わります）',
    '件数が同じでも中身が異なる場合があります。',
    '今の内容は端末内に控えとして残し、「復元する前の状態に戻す」で戻せます。'].join('\n');
   const ok=await root.AtokoreConfirm.ask('バックアップの内容に置き換えますか？',message,'置き換えて復元する');
   if(!ok){status.textContent='復元を中止しました';return}
   if(applyRestore(parsed))root.closeM?.();
  }).catch(e=>{status.textContent=e?.message||'読み込みに失敗しました'}).finally(()=>{file.value=''});
 });
 const children=[close,el('h2',{text:'データのバックアップ'}),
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
  children.splice(3,0,el('p',{class:'atk-backup-status',text:LOCK_MESSAGE}),raw);
 }
 if(recoveryRequired()){
  exportBtn.disabled=true;
  pick.disabled=true;
  status.textContent=RECOVERY_BACKUP_MESSAGE;
  // 第59回 (UX P1/P2): what to save comes first — a heading, why, where the file goes and what it holds — then the
  // button and its own result line right under it (the result used to appear below the screen). The normal backup
  // follows under its own heading, so its text (「写真を…ひとつのファイルに」) is not read as describing this file.
  const recovery=el('button',{type:'button',class:'atk-backup-primary atk-recovery-save',text:'復旧調査用データを保存（復元用ではありません）'});
  const recoveryStatus=el('p',{class:'atk-backup-status atk-recovery-status',role:'status'});
  recovery.addEventListener('click',()=>{
   try{
    const snapshot=recoverySnapshot(storage());
    download(JSON.stringify(snapshot,null,1),'atokore-recovery-'+new Date().toISOString().slice(0,10).replace(/-/g,'')+'.json','application/json');
    recoveryStatus.textContent='復旧調査用ファイルを作成しました。ファイルアプリで保存を確認してください。';
   }catch(e){recoveryStatus.textContent='復旧調査用データを保存できませんでした。元のデータは変更していません。'}
   try{recoveryStatus.scrollIntoView({block:'nearest'})}catch(e){}
  });
  const where=el('p',{class:'atk-backup-note',text:'保存先：この端末の「ファイル」（ダウンロード）。中身：この端末に保存されている在庫などのデータと、保存待ちの変更の記録（そのままの形）。写真は含みません。'});
  children.splice(2,0,el('h3',{class:'atk-recovery-title',text:'保存の確認が必要です'}),el('p',{class:'atk-backup-status',text:'保存の順序を確認できない場合があります。サイトデータを消したり、古いバックアップを復元したりしないでください。復旧調査用ファイルには在庫などの情報が含まれます。端末内の安全な場所に保管し、不用意に共有しないでください。写真の保存領域そのものは読み出しません。'}),where,recovery,recoveryStatus,el('h3',{class:'atk-backup-normal-title',text:'通常のバックアップ（いまは停止中）'}));
 }
 // 第59回 (UX P2): while the data is locked, choosing a file is refused before the picker opens, with the reason.
 if(locked()){pick.disabled=true;if(!status.textContent)status.textContent='保存を止めているため、いまは復元できません。先に元のデータをファイルに保存してください。'}
 let hasUndo=false;try{hasUndo=!!storage()?.getItem(BEFORE_RESTORE)}catch(e){}
 if(hasUndo){const undo=el('button',{type:'button',class:'atk-backup-undo',text:'復元する前の状態に戻す'});undo.addEventListener('click',undoRestore);children.push(undo)}
 sheet.replaceChildren(...children);
 backupDialog(modalEl,children[1],opener);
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

const api=Object.freeze({parseBackup,recoverySnapshot,valid,save,assertWritable,notify:(m,k)=>banner(m,k)});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreDataSafety=api;
root.atkOpenBackup=openBackup;
if(doc){installEntry();bootNotices()}
})(typeof globalThis!=='undefined'?globalThis:this);
