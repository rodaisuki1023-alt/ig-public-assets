/* Product photos. JPEGs (256px, metadata stripped) are kept in IndexedDB.
 * Family photo transfer requires the explicitly enabled protected gateway.
 * While disabled, changes are retained locally, never sent through legacy Storage.
 * Local records: {bytes, pending} — pending:true means "not yet sent to the family";
 * {removed:true, pending:true} means "removal not yet sent". Backups include the photos.
 */
(function(root){
'use strict';
const DB='atokorePreviewProductPhotosV19',STORE='photos',MAX_INPUT=20*1024*1024,MAX_OUTPUT=80*1024;
const doc=typeof document==='undefined'?null:document;
const storageError=()=>Error('写真を保存できませんでした。空き容量やブラウザの設定を確認してください。変更前の写真と在庫は残っています。');
function key(item){return JSON.stringify([String(item.id),String(item.name||''),String(item.unit||'個')])}
function validBlob(blob){return !!blob&&blob.type==='image/jpeg'&&blob.size>0&&blob.size<=MAX_OUTPUT}
function recordBlob(record){
 const bytes=record?.bytes;
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_OUTPUT||fileKind(bytes.slice(0,32))!=='jpeg')return null;
 return new root.Blob([bytes],{type:'image/jpeg'});
}
function fileKind(bytes){
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpeg';
 if([137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))return 'png';
 const text=String.fromCharCode(...bytes);
 if(text.slice(0,4)==='RIFF'&&text.slice(8,12)==='WEBP')return 'webp';
 if(text.slice(4,8)==='ftyp'&&/heic|heix|hevc|hevx|mif1/.test(text.slice(8)))return 'heic';
 return null;
}
function readItem(id){try{return items.find(x=>String(x.id)===String(id))||null}catch(_){return null}}
let connection=null;
function database(){
 if(connection)return connection;
 connection=new Promise((resolve,reject)=>{
  let req,settled=false;
  const fail=()=>{if(!settled){settled=true;reject(Error('写真の保存領域を開けませんでした。ほかのタブを閉じて再読み込みしてください。'))}};
  try{req=root.indexedDB.open(DB,1)}catch(_){fail();return}
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};
  req.onerror=fail;req.onblocked=fail;
  req.onsuccess=()=>{
   const db=req.result;if(settled){db.close();return}settled=true;
   db.onversionchange=()=>{db.close();connection=null};resolve(db);
  };
 }).catch(error=>{connection=null;throw error});
 return connection;
}
async function transaction(mode,work){
 const db=await database();
 return new Promise((resolve,reject)=>{
  let tx,result;
  try{tx=db.transaction(STORE,mode);work(tx.objectStore(STORE),value=>{result=value})}
  catch(error){try{tx?.abort()}catch(_){}reject(storageError());return}
  tx.oncomplete=()=>resolve(result);
  tx.onerror=tx.onabort=()=>reject(storageError());
 });
}
const cache=new Map(),pending=new Map(),originals=new WeakMap();
function cacheBlob(k,blob){
 const old=cache.get(k);if(old)root.URL.revokeObjectURL(old);
 const url=validBlob(blob)?root.URL.createObjectURL(blob):null;cache.set(k,url);return url;
}
async function load(k){
 if(cache.has(k))return cache.get(k);
 if(pending.has(k))return pending.get(k);
 const task=transaction('readonly',(store,done)=>{const req=store.get(k);req.onsuccess=()=>done(req.result)})
  .then(record=>cache.has(k)?cache.get(k):cacheBlob(k,recordBlob(record))).finally(()=>pending.delete(k));
 pending.set(k,task);return task;
}
const sharedCache=new Map(),sharedPending=new Map();let photoHousehold='',sharedEpoch=0;
function scopeKey(){const hh=root.AtokoreHousehold;return hh?.homeState?.().joined?hh.receiptScope?.()||'':''}
function resetShared(){sharedEpoch++;for(const url of sharedCache.values())if(url)root.URL.revokeObjectURL(url);sharedCache.clear();sharedPending.clear()}
async function loadFor(item){
 const hh=root.AtokoreHousehold,scope=hh?.photoScope?.(item.id);
 if(!scope||!item.photoPath||hh?.photoSharingEnabled?.()===false)return load(key(item));
 const path=item.photoPath;
 const sk=scope.household+':'+scope.user+':'+path;
 if(sharedCache.has(sk))return sharedCache.get(sk);
 if(sharedPending.has(sk))return sharedPending.get(sk);
 const epoch=sharedEpoch;
 const stillActive=()=>{
  const current=readItem(item.id),now=hh.photoScope(item.id);
  return epoch===sharedEpoch&&current?.photoPath===path
   &&now?.household===scope.household&&now?.user===scope.user&&now?.sid===scope.sid;
 };
 const task=hh.fetchPhoto(item.id,path).then(async blob=>{
  if(!blob||!validBlob(blob)||!stillActive())return null;
  if(fileKind(new Uint8Array(await blob.slice(0,32).arrayBuffer()))!=='jpeg'||!stillActive())return null;
  const url=root.URL.createObjectURL(blob);
  if(!stillActive()){root.URL.revokeObjectURL(url);return null}
  sharedCache.set(sk,url);return url;
 }).finally(()=>{if(sharedPending.get(sk)===task)sharedPending.delete(sk)});
 sharedPending.set(sk,task);return task;
}
async function compress(file){
 if(!file||!file.size||file.size>MAX_INPUT)throw Error('写真は20MB以下のJPEG・PNG・WebP・HEICを選んでください。');
 const bytes=new Uint8Array(await file.slice(0,32).arrayBuffer());
 if(!fileKind(bytes))throw Error('対応していない画像です。JPEG・PNG・WebPの写真を選んでください。');
 const url=root.URL.createObjectURL(file),image=new root.Image();
 try{
  await new Promise((resolve,reject)=>{
   const fail=()=>{clearTimeout(timer);reject(Error('写真を読み込めませんでした。HEICの場合はJPEGに変換して選び直してください。'))};
   const timer=setTimeout(fail,15000);image.onload=()=>{clearTimeout(timer);resolve()};image.onerror=fail;image.src=url;
  });
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>50000000)throw Error('写真が大きすぎます。サイズを小さくして選び直してください。');
  const canvas=doc.createElement('canvas');canvas.width=256;canvas.height=256;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('このブラウザでは写真を処理できません。');
  const scale=Math.min(256/image.naturalWidth,256/image.naturalHeight);
  const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
  ctx.fillStyle='#fff';ctx.fillRect(0,0,256,256);ctx.drawImage(image,(256-width)/2,(256-height)/2,width,height);
  // Drawing into a fresh canvas strips original EXIF/location metadata.
  for(const quality of [.82,.65,.45]){
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
   if(validBlob(blob))return blob;
  }
  throw Error('写真を小さくできませんでした。別の写真を選んでください。');
 }finally{image.onload=image.onerror=null;image.src='';root.URL.revokeObjectURL(url)}
}
function element(tag,cls,text){const el=doc.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el}
function picture(badge,url){
 if(!badge)return;
 if(!originals.has(badge))originals.set(badge,[...badge.childNodes].map(n=>n.cloneNode(true)));
 if(!url){if(badge.classList.contains('atk-has-photo')){badge.replaceChildren(...originals.get(badge).map(n=>n.cloneNode(true)));badge.classList.remove('atk-has-photo')}return}
 if(badge.querySelector('.atk-user-photo')?.getAttribute('src')===url)return;
 const label=badge.querySelector('.bf-baby-brand,.atk-photo-brand')?.textContent||badge.textContent.trim();
 const img=element('img','atk-user-photo');img.alt='';img.src=url;img.width=256;img.height=256;
 img.addEventListener('error',()=>{if(badge.querySelector('.atk-user-photo')===img)picture(badge,null)},{once:true});
 badge.replaceChildren(img);if(label)badge.append(element('span','atk-photo-brand',label));badge.classList.add('atk-has-photo');
}
// A row may be painted several times while sync and image requests are in
// flight. An older null/error or an older photo must not clear or replace a
// newer render. Capture the actual DOM target, item identity and reference.
const renderTickets=new WeakMap();
function beginPhotoRender(target,item){
 const token={},identity=key(item),path=item.photoPath??null,epoch=sharedEpoch;
 renderTickets.set(target,token);
 return ()=>{
  const current=readItem(item.id);
  return renderTickets.get(target)===token&&target.isConnected&&epoch===sharedEpoch&&
   !!current&&key(current)===identity&&(current.photoPath??null)===path;
 };
}
function decorate(){
 for(const row of doc.querySelectorAll('#stockList [data-stock-id],#pg-home [data-atk-open],#buyList [data-buy-id]')){
  let item=readItem(row.dataset.stockId||row.dataset.atkOpen);
  if(row.dataset.buyId){try{const buy=buys.find(x=>String(x.id)===row.dataset.buyId);item=items.find(x=>root.__atokoreCoreV125H.sameProduct(x,buy))}catch(_){}}
  if(!item)continue;
  const badge=row.querySelector('.atk-row-brand,.atk-brand');if(!badge)continue;
  const current=beginPhotoRender(badge,item);
  loadFor(item).then(url=>{if(current()&&row.contains(badge))picture(badge,url)}).catch(()=>{if(current()&&row.contains(badge))picture(badge,null)});
 }
}
let editor=null;
function dispose(){if(editor){editor.serial++;if(editor.preview)root.URL.revokeObjectURL(editor.preview);editor=null}}
function detailPhoto(){
 const head=doc.querySelector('#sheet [data-atk-detail-id]');if(!head)return;
 const item=readItem(head.dataset.atkDetailId);if(!item)return;
 if(!head.querySelector('.atk-photo-open')){
  const button=element('button','atk-photo-open','写真を設定');button.type='button';
  button.addEventListener('click',()=>openEditor(item.id));head.append(button);
 }
 const current=beginPhotoRender(head,item);
 loadFor(item).then(url=>{
  if(!current())return;
  let image=head.querySelector('.atk-detail-photo');
  if(url){if(!image){image=element('img','atk-detail-photo');image.alt='商品の写真';head.prepend(image)}image.src=url}
  else image?.remove();
  const button=head.querySelector('.atk-photo-open');if(button)button.textContent=url?'写真を変更':'写真を設定';
  // 第61回 (Muse C-2): the device photo can be seen large from the detail screen.
  let zoom=head.querySelector('.atk-photo-zoom');
  if(url&&!zoom){zoom=element('button','atk-photo-zoom','写真を大きく見る');zoom.type='button';zoom.addEventListener('click',()=>{const img=head.querySelector('.atk-detail-photo');if(img?.src)openViewer(img.src,item.name,zoom)});button?button.before(zoom):head.append(zoom)}
  else if(!url)zoom?.remove();
  if(image&&!image.dataset.atkZoomBound){image.dataset.atkZoomBound='1';image.addEventListener('click',()=>{if(image.src)openViewer(image.src,item.name,head.querySelector('.atk-photo-zoom')||image)})}
 }).catch(()=>{});
}
// 第61回 (Muse C-2): a full-screen view of a photo already on this device (the same object URL: nothing is sent or
// fetched, and the photo's permission, removal and expiry rules are untouched). It is a dialog: the focus goes to its
// close button, Tab stays inside, Esc / either 閉じる / a tap on the dark area closes it, and the focus returns to
// the control that opened it. A second 閉じる sits at the bottom for one-handed use; pinch zoom stays allowed on the
// photo itself (data-atk-zoomable, see zoom-guard-v51.js).
function openViewer(src,name,opener){
 doc.getElementById('atkPhotoViewer')?.remove();
 const box=element('div','atk-photo-viewer');box.id='atkPhotoViewer';box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','「'+name+'」の写真');
 const top=element('button','atk-photo-viewer-close','閉じる');top.type='button';
 const img=element('img','atk-photo-viewer-img');img.alt='「'+name+'」の写真（この端末に保存されている写真）';img.src=src;img.setAttribute('data-atk-zoomable','');
 const bottom=element('button','atk-photo-viewer-close atk-photo-viewer-bottom','閉じる');bottom.type='button';
 const close=()=>{box.remove();doc.removeEventListener('keydown',keys,true);if(opener?.isConnected)try{opener.focus()}catch(_){}};
 const keys=e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
  if(e.key==='Tab'){e.preventDefault();(doc.activeElement===top?bottom:top).focus()}
 };
 top.addEventListener('click',close);bottom.addEventListener('click',close);
 box.addEventListener('click',e=>{if(e.target===box)close()});
 box.append(top,img,bottom);doc.body.append(box);doc.addEventListener('keydown',keys,true);
 top.focus();
}
function openEditor(id){
 const item=readItem(id);if(!item)return;
 root.openM?.('');
 const sheet=doc.getElementById('sheet');if(!sheet)return;
 const panel=element('div','atk-photo-editor');panel.id='atkPhotoEditor';
 const close=element('button','close','閉じる');close.type='button';close.addEventListener('click',()=>{if(!editor?.busy){dispose();root.atkShowDetail?.(id)}});
 const title=element('h2','','商品の写真'),name=element('p','',item.name);
 const preview=element('img','atk-photo-preview');preview.alt='設定する写真のプレビュー';preview.hidden=true;
 const pick=element('button','atk-photo-pick','撮影・写真を選ぶ');pick.type='button';
 const file=element('input');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';file.hidden=true;file.setAttribute('aria-label','商品の写真を選択');
 const status=element('p','atk-photo-status');status.setAttribute('role','status');
 const save=element('button','atk-photo-save','この写真にする');save.type='button';save.disabled=true;
 const reset=element('button','atk-photo-reset','元のアイコンに戻す');reset.type='button';reset.hidden=true;
 const joined=!!root.AtokoreHousehold?.homeState?.().joined;
 const note=element('p','atk-photo-note',root.AtokoreHousehold?.photoSharingEnabled?.()===false?'写真の家族共有は現在停止中です。端末内の写真は保存・バックアップできます。':joined?'写真は家族と自動で共有され、バックアップにも含まれます。参加者を外すと新しい取得は拒否されますが、以前に見たり保存した写真・バックアップのコピーは回収できません。':'写真はこの端末とバックアップに保存されます。家族共有を始めると写真も自動共有され、相手が取得・保存したコピーは後から回収できません。');
 // v51: shared-photo counter before adding (the server enforces the household limit).
 const count=element('p','atk-photo-count');count.id='atkPhotoCount';
 const paintCount=()=>{try{
  const hh=root.AtokoreHousehold,E=root.AtokoreEntitlements,list=(()=>{try{return Array.isArray(items)?items:[]}catch(_){return []}})();
  const raw=hh?.entitlements?.();
  const c=E?.photoCounter?.({joined:!!hh?.homeState?.().joined,sharing:hh?.photoSharingEnabled?.()===true,used:list.filter(x=>x&&x.photoPath).length,ent:raw?E.fromServer(raw):null,hasShared:!!item.photoPath});
  if(c){count.textContent=c.text;count.dataset.tone=c.tone;count.hidden=false}else count.hidden=true;
  const realShared=!!hh?.homeState?.().joined&&hh?.photoSharingEnabled?.()===true;
  if(!realShared&&previewPlan())paintPreview();
 }catch(e){count.hidden=true;console.error('あとこれ: 写真の枚数',e)}};
 // Trial display (Muse P2-8): with the お試し setting on and no real sharing, the device's own
 // photos are counted AS IF shared under the chosen plan, so 5/20, full, replace and "plan ended"
 // can be checked from the normal photo screen. Clearly labelled; nothing is sent or enforced.
 const paintPreview=async()=>{
  const plan=previewPlan(),E=root.AtokoreEntitlements;if(!plan||!E)return;
  const list=(()=>{try{return Array.isArray(items)?items:[]}catch(_){return []}})();
  let used=null,has=false;
  try{used=await countPhotos(list);const r=await readRecord(key(item));has=!!(r&&!r.removed&&recordBlob(r))}catch(_){used=null}
  if(!count.isConnected||previewPlan()!==plan)return;
  const ent=plan==='premium'?E.fromServer({plan:'premium'}):E.fromServer({plan:'free'});
  const c=E.photoCounter({joined:true,sharing:true,used,ent,hasShared:has});
  count.textContent='【試用表示・合成データ'+(plan==='ended'?'：有料プラン終了後':'')+'】'+c.text+' ※実際の家族共有・契約・サーバーの上限ではありません。';
  count.dataset.tone=c.tone;count.dataset.preview=plan;count.hidden=false;
 };
 paintCount();
 // The trial switch right here, under the counter, when nothing is really shared: the person can
 // check free 5 / paid 20 / full / replace / after the paid plan from the normal photo screen.
 let trial=null;
 const realSharedNow=!!root.AtokoreHousehold?.homeState?.().joined&&root.AtokoreHousehold?.photoSharingEnabled?.()===true;
 if(!realSharedNow&&root.AtokorePhotoPreview){
  trial=element('details','atk-photo-trial');if(previewPlan())trial.open=true;
  const sum=element('summary','','写真枠の試用表示（合成データ）');
  const help=element('p','atk-photo-note','この端末の写真を「家族と共有している」とみなして、枠の表示だけを確かめます。実際の家族共有・契約・サーバーの上限は変わりません。');
  const sel=element('select','atk-photo-trial-plan');sel.setAttribute('aria-label','写真枠の試用表示');
  for(const [v,t] of [['','オフ（この端末だけの表示）'],['free','無料プラン（5枚）として表示'],['premium','有料プラン（20枚）として表示'],['ended','有料プラン終了後（5枚）として表示']]){const o=element('option','',t);o.value=v;sel.append(o)}
  sel.value=previewPlan()||'';
  sel.addEventListener('change',()=>{if(!root.AtokorePhotoPreview.set(sel.value))sel.value=previewPlan()||'';delete count.dataset.preview;paintCount()});
  trial.append(sum,help,sel);
 }
 if(root.AtokoreHousehold?.homeState?.().joined&&root.AtokoreHousehold?.photoSharingEnabled?.()===true)
  root.AtokoreHousehold.refreshEntitlements?.().then(()=>{if(count.isConnected)paintCount()}).catch(()=>{});
 panel.append(close,title,name,count,...(trial?[trial]:[]),preview,pick,file,status,save,reset,note);sheet.append(panel);
 const shared=!!(item.photoPath&&root.AtokoreHousehold?.photoScope?.(id));
 const session={panel,serial:0,busy:false,preview:null,blob:null,key:key(item),clearSharedPreview(){
  if(!shared||session.blob)return; // A newly chosen local file is still the user's draft.
  preview.hidden=true;preview.removeAttribute('src');reset.hidden=true;
 }};editor=session;
 const active=()=>editor===session&&panel.isConnected;
 const busy=value=>{session.busy=value;pick.disabled=close.disabled=reset.disabled=value;save.disabled=value||!session.blob};
 const message=text=>{if(active())status.textContent=text};
 pick.addEventListener('click',()=>file.click());
 file.addEventListener('change',async()=>{
  const chosen=file.files?.[0];file.value='';if(!chosen)return;
  const serial=++session.serial;busy(true);message('写真を準備しています…');
  try{
   const blob=await compress(chosen);if(!active()||serial!==session.serial)return;
   if(session.preview)root.URL.revokeObjectURL(session.preview);
   session.blob=blob;session.preview=root.URL.createObjectURL(blob);preview.src=session.preview;preview.hidden=false;
   message('この写真でよければ保存してください。');
  }catch(error){message(error.message)}finally{if(active()&&serial===session.serial)busy(false)}
 });
 async function commit(remove){
  if(!active()||session.busy||(!remove&&!session.blob))return;
  if(remove&&!await root.AtokoreConfirm.ask('写真を外しますか？','写真を外して元のアイコンに戻します。','写真を外す'))return;
  if(remove&&(!active()||session.busy))return; // closed or busy while the question was open
  busy(true);message('保存しています…');
  try{
   root.AtokoreDataSafety?.assertWritable?.();
   const current=readItem(id);if(!current||key(current)!==session.key)throw Error('商品情報が変わりました。閉じてから選び直してください。');
   // Typed bytes avoid Blob cloning differences in WebKit's IndexedDB implementations.
   const bytes=remove?null:new Uint8Array(await session.blob.arrayBuffer());
   const sharing=!!root.AtokoreHousehold?.homeState?.().joined;
   // While sharing, the change is marked "not yet sent" until the family has it.
   const record=remove?(sharing&&current.photoPath?{removed:true,pending:true}:null):(sharing?{bytes,pending:true}:{bytes});
   // Bind pending family changes to the exact household and actor before saving.
   // Never silently send a pending change into a later, different household.
   if(record&&sharing&&root.AtokoreHousehold?.photoProtocolManaged?.()===true){
    const bound=root.AtokoreHousehold.receiptScope?.();
    if(bound)record.boundScope=bound;
   }
   await transaction('readwrite',store=>record?store.put(record,session.key):store.delete(session.key));
   cacheBlob(session.key,remove?null:session.blob);
   resetShared();
   // Local commit is complete. Do not hold the editor open for network sync.
   // A single queue owns automatic sends (including writes made in the editor).
   dispose();root.renderHome?.();root.renderStock?.();root.atkShowDetail?.(id);
   if(sharing&&record&&root.AtokoreHousehold?.photoSharingEnabled?.()===true){
    root.notifyAtokoreV125H?.('写真は端末に保存しました。家族への共有は同期時に行います。');
    limitHoldUntil=0;void shareWaiting(true).catch(()=>{});
   }
  }catch(error){message('端末に保存できた写真は残っています。'+error.message);busy(false)}
 }
 save.addEventListener('click',()=>commit(false));reset.addEventListener('click',()=>commit(true));
 loadFor(item).then(url=>{if(active()&&!session.blob){if(url){preview.src=url;preview.hidden=false;reset.hidden=false}}}).catch(()=>message('写真の保存領域を読み込めませんでした。再読み込みしてお試しください。'));
}
// ---------------------------------------------------------------- sharing with the family
async function readRecord(k){return transaction('readonly',(store,done)=>{const r=store.get(k);r.onsuccess=()=>done(r.result)})}
async function allRecords(){
 return transaction('readonly',(store,done)=>{
  const out=[];const r=store.openCursor();
  r.onsuccess=()=>{const c=r.result;if(!c){done(out);return}if(typeof c.key==='string'&&c.key.startsWith('['))out.push([c.key,c.value]);c.continue()};
 });
}
// Sends one local photo change to the family. True when the family has it.
async function sendOne(item,record){
 const hh=root.AtokoreHousehold;if(!hh?.homeState?.().joined||hh.photoSharingEnabled?.()!==true)return false;
 const k=key(item);
 const blob=record.removed?null:recordBlob(record);if(!record.removed&&!blob)return false;
 // Throws when the upload or the record could not be made; once it returns, the photo's place is
 // recorded in the product and reaches the family with the next sync.
 let transfer=null;
 if(hh.photoGeneralEnabled?.()===true){
  const bound=hh.receiptScope?.();
  if(!bound||!canSendManagedPhoto(record,bound))return false;
  transfer=await hh.photoTransferPlan(item.id,blob,record.transfer||null);
  const persisted=await transaction('readwrite',(store,done)=>{const req=store.get(k);req.onsuccess=()=>{
   const latest=req.result;
   const same=latest&&latest.removed===record.removed&&(record.removed||
     (latest.bytes?.length===record.bytes?.length&&latest.bytes?.every((v,i)=>v===record.bytes[i])));
   if(!same||!canSendManagedPhoto(latest,bound)||(latest.transfer&&latest.transfer.operationId!==transfer.operationId)){done(false);return}
   store.put({...latest,boundScope:bound,transfer},k);done(true);
  }});
  if(!persisted)return false;
 }
 // Legacy single-step protocol: remember the uploaded path with these exact bytes so that a retry
 // after an unconfirmed sync only confirms instead of uploading a second copy (new server path).
 const resume=transfer?null:{sentPath:record.removed?null:record.sentPath??null,uploaded:path=>transaction('readwrite',(store,done)=>{
  const req=store.get(k);req.onsuccess=()=>{
   const latest=req.result;
   if(latest&&!latest.removed&&latest.pending===true&&latest.bytes?.length===record.bytes?.length&&latest.bytes?.every((v,i)=>v===record.bytes[i]))store.put({...latest,sentPath:path},k);
   done(true);
  }})};
 const sent=await hh.sharePhoto(item.id,blob,transfer,resume);
 if(sent?.shared!==true)return false;
 // Compare the exact bytes inside the write transaction, not just their length.
 await transaction('readwrite',store=>{const req=store.get(k);req.onsuccess=()=>{
  const latest=req.result;
  if(latest&&(!transfer||latest.transfer?.operationId===transfer.operationId)&&latest.removed===record.removed&&(record.removed||
    (latest.bytes?.length===record.bytes?.length&&latest.bytes?.every((v,i)=>v===record.bytes[i])))){
   if(latest.removed)store.delete(k);else store.put({bytes:latest.bytes,pending:false},k);
  }
 }});
 resetShared();decorate();detailPhoto();
 return true;
}
// Which local photos still have to reach the family: changes made while sharing (pending), and
// photos from before sharing started (no marker) for products that have no family photo yet.
function canSendManagedPhoto(record,bound){
 if(!record||!bound)return false;
 if(record.boundScope!=null)return record.boundScope===bound;
 // Unsent edits from the old protocol are held for explicit reselection.
 // A device-only photo from before joining may follow the confirmed join.
 return record.pending===undefined&&!record.removed&&!record.transfer;
}
function needsSending(item,record){
 if(!item||!record)return false;
 if(record.pending===true)return true;
 return record.pending===undefined&&!record.removed&&!item.photoPath;
}
// A local edit while an existing scan is running requests exactly one rescan.
// Sync paint events never request a rescan: they occur inside sendOne and
// would otherwise create a busy loop after an unavailable network response.
function createPhotoQueue(scan,canRun){
 let running=null,requested=false;
 return function run(localEdit=false){
  if(localEdit)requested=true;
  if(running||!canRun())return running;
  requested=false;
  running=Promise.resolve().then(scan).finally(()=>{
   running=null;
   if(requested&&canRun())void run().catch(()=>{});
  });
  return running;
 };
}
// After the server refuses a photo because the household's shared-photo limit is reached, do not
// retry on every sync (each retry is a server call). A photo change by the person resumes at once.
const LIMIT_HOLD_MS=10*60*1000;let limitHoldUntil=0;
const shareWaiting=createPhotoQueue(async()=>{
 const hh=root.AtokoreHousehold;
 let list=[];try{list=items.slice()}catch(_){}
 const byKey=new Map(list.map(x=>[key(x),x]));
 for(const [k,record] of await allRecords()){
  const item=byKey.get(k);
  if(!needsSending(item,record))continue;
  if(hh.photoGeneralEnabled?.()===true&&!canSendManagedPhoto(record,hh.receiptScope?.()))continue;
  if(!await sendOne(item,record).catch(e=>{if(e?.code==='photo_limit'){if(Date.now()>=limitHoldUntil)root.notifyAtokoreV125H?.(e.message);limitHoldUntil=Date.now()+LIMIT_HOLD_MS}return false}))break;
 }
},()=>{
 const hh=root.AtokoreHousehold,s=hh?.homeState?.();
 return s?.joined&&s.state==='synced'&&hh.photoSharingEnabled?.()===true&&Date.now()>=limitHoldUntil;
});
// ---------------------------------------------------------------- backup
function toBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return root.btoa(s)}
function fromBase64(text){
 if(typeof text!=='string'||text.length>MAX_OUTPUT*2)return null;
 try{const bin=root.atob(text),out=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out}catch(_){return null}
}
// Photos of the given products for a backup file: the device copy, or the family photo when only
// the family has it. missing counts photos that could not be read (e.g. offline).
async function exportPhotos(list){
 const photos=[];let missing=0;
 for(const item of list){
  let bytes=null;
  try{
   const r=await readRecord(key(item));
   if(r&&!r.removed){if(recordBlob(r))bytes=r.bytes;else{missing++;continue}}
  }catch(_){missing++;continue}
  if(!bytes&&item.photoPath&&root.AtokoreHousehold?.homeState?.().joined&&root.AtokoreHousehold?.photoSharingEnabled?.()===true){
   try{const blob=await root.AtokoreHousehold.fetchPhoto(item.id,item.photoPath);if(blob&&validBlob(blob))bytes=new Uint8Array(await blob.arrayBuffer())}catch(_){missing++;continue}
  }
  if(bytes)photos.push({id:String(item.id),name:String(item.name||''),unit:String(item.unit||'個'),jpeg:toBase64(bytes)});
  else if(item.photoPath)missing++;
 }
 return {photos,missing};
}
// Validates photos read from a backup file: only small JPEGs for products in the restored data.
function parsePhotos(list,restoredItems){
 const wanted=new Set((restoredItems||[]).map(x=>key(x)));const out=[];
 for(const p of Array.isArray(list)?list:[]){
  if(!p||typeof p!=='object')continue;
  const k=key({id:p.id,name:p.name,unit:p.unit}),bytes=fromBase64(p.jpeg);
  if(!wanted.has(k)||!bytes||!bytes.length||bytes.length>MAX_OUTPUT||fileKind(bytes.slice(0,32))!=='jpeg')continue;
  out.push({k,bytes});
 }
 return out;
}
// お試し: photo-slot trial display (off by default; this device only; changes nothing else). The
// switch itself lives in build-info-v51.js: photo code never writes to localStorage.
const PREVIEW_KEY='atokorePhotoCounterPreviewV1';
function previewPlan(){try{const v=root.localStorage.getItem(PREVIEW_KEY);return ['free','premium','ended'].includes(v)?v:null}catch(_){return null}}
async function countPhotos(list){
 let n=0;
 for(const item of list){
  if(item.photoPath){n++;continue}
  try{const r=await readRecord(key(item));if(r&&!r.removed&&recordBlob(r))n++}catch(_){}
 }
 return n;
}
const ASIDE='beforeRestore:';
// Restore replaces the photos as well; the current ones are set aside so "復元前に戻す" brings them back.
// Snapshot the cursor before writing "beforeRestore:" keys. Writing while scanning the
// same store lets the cursor visit (and delete) newly inserted keys, losing undo photos.
// Keep all deletion and writes in ONE readwrite transaction, so quota/errors roll back
// both the original photos and the previous undo snapshot atomically.
async function replaceAll(parsed){
 await transaction('readwrite',store=>{
  const current=[],r=store.openCursor();
  r.onsuccess=()=>{
   const c=r.result;
   if(c){
    if(typeof c.key==='string'&&!c.key.startsWith(ASIDE))current.push([c.key,c.value]);
    c.continue();
    return;
   }
   store.clear();
   for(const [k,v] of current)store.put(v,ASIDE+k);
   for(const p of parsed)store.put({bytes:p.bytes},p.k);
  };
 });
 for(const url of cache.values())if(url)root.URL.revokeObjectURL(url);cache.clear();
}
async function undoReplace(){
 await transaction('readwrite',store=>{
  const keep=[],r=store.openCursor();
  r.onsuccess=()=>{
   const c=r.result;
   if(!c){for(const [k,v] of keep)store.put(v,k);return}
   if(typeof c.key==='string'){if(c.key.startsWith(ASIDE))keep.push([c.key.slice(ASIDE.length),c.value]);c.delete()}
   c.continue();
  };
 });
 for(const url of cache.values())if(url)root.URL.revokeObjectURL(url);cache.clear();
}
// 第61回 (Work High): the restore no longer replaces the photos in one step after the data is saved. The photos of a
// restore are STAGED here before the data is committed (a restore whose photos cannot be staged is refused, nothing
// changed); the journal commits the data, the undo copy and a `post` record together; then activateRestore moves the
// staged photos in and sets the current ones aside for "復元前に戻す", in ONE photo transaction. Every step is
// idempotent (markers), so the roll-forward that runs again at the next start after a crash can never apply twice.
// Live photos are the keys that start with "["; nothing else in this store is a live photo.
const R61='r61:',STAGE=R61+'stage:',ASIDE61=R61+'aside:',DONE=R61+'done:',UNDONE=R61+'undone:';
const isLive=k=>typeof k==='string'&&k.startsWith('[');
const asidePrefix=op=>op==='legacy'?ASIDE:ASIDE61+op+':';
async function stageRestore(op,parsed){
 if(typeof op!=='string'||!op||op.includes(':'))throw storageError();
 await transaction('readwrite',store=>{
  for(const p of parsed)store.put({bytes:p.bytes},STAGE+op+':'+p.k);
  store.put({n:parsed.length,at:Date.now(),v:63},STAGE+op);   // the manifest last: present = every staged photo is written
 });
 const n=await transaction('readonly',(store,done)=>{const r=store.get(STAGE+op);r.onsuccess=()=>done(r.result?.n)});
 if(n!==parsed.length)throw storageError();
}
function scan(store,then){
 const all=[],r=store.openCursor();
 r.onsuccess=()=>{const c=r.result;if(c){if(typeof c.key==='string')all.push([c.key,c.value]);c.continue();return}then(all)};
}
// 第63回 (H62-2): a generation fence IN the photo store. Every photo step of a restore or an undo names the journal
// revision it belongs to (the post record's rev) and records it as GEN in the same photo transaction. A step whose
// revision is not newer than GEN is stale (a delayed worker of an older restore or undo): it changes nothing.
// A step already done (its DONE / UNDONE marker) is reported as such first, so a retry of the same step is harmless.
const GEN='r63:gen';
const fenced=(all,rev)=>{const g=all.find(([k])=>k===GEN);return Number.isSafeInteger(rev)&&g&&Number(g[1])>=rev};
const setGen=(store,rev)=>{if(Number.isSafeInteger(rev))store.put(rev,GEN)};
async function activateRestore(op,rev){
 let outcome='done';
 await transaction('readwrite',store=>scan(store,all=>{
  const has=k=>all.some(([x])=>x===k);
  if(has(DONE+op)){outcome='already';return}
  if(fenced(all,rev)){outcome='stale';return}
  // 第63回 (H62-1): the staged set is gone. Nothing is changed and nothing is marked: the restore's post-commit work
  // stays pending (the person is told; see AtokoreDataSafety.finishWithoutPhotos for the confirmed way out).
  if(!has(STAGE+op)){outcome='missing';return}
  for(const [k,v] of all){
   if(isLive(k)){store.put(v,ASIDE61+op+':'+k);store.delete(k)}
   // The previous undo copy of the photos is superseded: the journal's undo copy already names this restore.
   else if(k.startsWith(ASIDE)||(k.startsWith(ASIDE61)&&!k.startsWith(ASIDE61+op+':'))||(k.startsWith(DONE)||k.startsWith(UNDONE)))store.delete(k);
  }
  const prefix=STAGE+op+':';
  for(const [k,v] of all)if(k.startsWith(prefix)){store.put(v,k.slice(prefix.length));store.delete(k)}
  store.delete(STAGE+op);store.put('activated',DONE+op);setGen(store,rev);
 }));
 for(const url of cache.values())if(url)root.URL.revokeObjectURL(url);cache.clear();
 return outcome;
}
// The person confirmed finishing a restore whose staged photos are gone: the photos stay as they are (the earlier
// ones), and the restore is marked so that "復元前に戻す" leaves them alone. 'present' = the staged set is there after
// all (activate instead).
async function acceptMissingPhotos(op,rev){
 let outcome='accepted';
 await transaction('readwrite',store=>scan(store,all=>{
  const has=k=>all.some(([x])=>x===k);
  if(has(DONE+op)){outcome='already';return}
  if(fenced(all,rev)){outcome='stale';return}
  if(has(STAGE+op)){outcome='present';return}
  store.put('missing',DONE+op);setGen(store,rev);
 }));
 return outcome;
}
async function undoRestorePhotos(op,rev){
 let outcome='done';
 await transaction('readwrite',store=>scan(store,all=>{
  if(all.some(([k])=>k===UNDONE+op)){outcome='already';return}
  if(fenced(all,rev)){outcome='stale';return}
  // The restore's photos were never moved in (its staged set was missing): the live photos are still the earlier ones.
  if(all.some(([k,v])=>k===DONE+op&&v==='missing')){outcome='none';store.delete(DONE+op);store.put('undone',UNDONE+op);setGen(store,rev);return}
  const prefix=asidePrefix(op);
  for(const [k] of all)if(isLive(k))store.delete(k);
  for(const [k,v] of all)if(k.startsWith(prefix)){store.put(v,k.slice(prefix.length));store.delete(k)}
  store.delete(DONE+op);store.put('undone',UNDONE+op);setGen(store,rev);
 }));
 for(const url of cache.values())if(url)root.URL.revokeObjectURL(url);cache.clear();
 return outcome;
}
// 第63回 (H62-1): staged photos are listed and removed PER OPERATION only. There is no "remove every staged set"
// any more: the caller (AtokoreDataSafety) removes a set only after the journal said that operation is finished or
// revoked (AtokoreJournal.settleStage), so the staged photos of another tab's restore are never removed.
async function listStages(){
 return transaction('readonly',(store,done)=>scan(store,all=>done(all.filter(([k])=>k.startsWith(STAGE)&&!k.slice(STAGE.length).includes(':'))
  .map(([k,v])=>({op:k.slice(STAGE.length),at:Number(v&&v.at)||0,n:Number(v&&v.n)||0,v:Number(v&&v.v)||0})))));
}
async function discardStage(op){
 if(typeof op!=='string'||!op||op.includes(':'))return 0;
 let n=0;
 await transaction('readwrite',store=>scan(store,all=>{for(const [k] of all)if(k===STAGE+op||k.startsWith(STAGE+op+':')){store.delete(k);n++}}));
 return n;
}
// A rename keeps the device photo. Only a product that has a photo here is reported: a product
// without a photo is never told that "the photo" could not be carried over.
async function moveIdentity(before,after){
 const previous=key(before),next=key(after);if(previous===next)return;
 let record;
 try{record=await readRecord(previous)}
 catch(_){if(cache.get(previous))root.notifyAtokoreV125H?.('商品は保存しました。写真だけ引き継げませんでした。写真を設定し直してください。');return}
 if(!record){cache.delete(previous);return}
 try{
  await transaction('readwrite',store=>{store.put(record,next);store.delete(previous)});
  const old=cache.get(previous);if(old)root.URL.revokeObjectURL(old);cache.delete(previous);cache.delete(next);
  decorate();detailPhoto();
 }catch(_){root.notifyAtokoreV125H?.('商品は保存しました。写真だけ引き継げませんでした。写真を設定し直してください。')}
}
function photoReferences(){
 try{return JSON.stringify(items.map(x=>[key(x),x.photoPath??null]))}catch(_){return ''}
}
function install(){
 // Never enable this UI in the normal app. Decided by the build, not by where it is served (Work 5th:
 // a trial served from another path silently had no photos): only a trial build stamps #atkBuildInfo
 // (build-preview.py / build-safe-trial.py); the production copy keeps the unreplaced placeholder.
 // Each trial build has its own photo database name, so trials on one origin never share photos.
 const stamp=doc.getElementById('atkBuildInfo')?.dataset.build||'';
 if(!/^trial-v[0-9]+-([0-9a-f]{7}|local)$/.test(stamp))return;
 for(const name of ['renderHome','renderStock','renderBuy']){
  const prior=root[name];if(typeof prior==='function')root[name]=function(...args){const result=prior.apply(this,args);decorate();return result};
 }
 const priorOpen=root.openM,priorClose=root.closeM;
 root.openM=function(...args){dispose();const result=priorOpen.apply(this,args);detailPhoto();return result};
 root.closeM=function(...args){if(editor?.busy)return;dispose();return priorClose.apply(this,args)};
 doc.addEventListener('atokore-stock-edited',event=>moveIdentity(event.detail.before,event.detail.after));
 let priorReferences=photoReferences();
 doc.addEventListener('atokore-household-updated',()=>{
  const next=scopeKey(),refs=photoReferences(),changed=refs!==priorReferences;
  priorReferences=refs;
  if(next!==photoHousehold){photoHousehold=next;resetShared();editor?.clearSharedPreview();decorate();detailPhoto()}
  else if(changed){decorate();detailPhoto()}
  shareWaiting();
 });
 decorate();detailPhoto();
 root.addEventListener('pagehide',()=>{dispose();resetShared();for(const url of cache.values())if(url)root.URL.revokeObjectURL(url);cache.clear()});
 root.addEventListener('pageshow',event=>{if(event.persisted){if(doc.getElementById('atkPhotoEditor'))root.closeM?.();root.renderHome?.();root.renderStock?.();detailPhoto()}});
}
const api=Object.freeze({key,fileKind,validBlob,compress,canSendManagedPhoto,createPhotoQueue,needsSending,exportPhotos,parsePhotos,countPhotos,replaceAll,undoReplace,stageRestore,activateRestore,acceptMissingPhotos,undoRestorePhotos,listStages,discardStage,shareWaiting});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.AtokoreProductPhotos=api;
if(doc)install();
})(typeof globalThis!=='undefined'?globalThis:this);
