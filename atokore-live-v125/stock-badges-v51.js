/* Atokore v51 stock list: the 3-level mark on every product, changeable from the list.
 * - 横1列: 余裕あり / そろそろ / 買う are three small buttons; one tap sets the level.
 * - 写真付き3列: a small text label on the picture (cards keep their compact height); the level is
 *   changed in 横1列 or in the product sheet (かんたん管理).
 * - The mark always says where the level comes from: 自分 (set by the person), 見積 (estimate),
 *   在庫数 (count rule) or 要確認. Text, not only colour. Nothing here changes the count (qty).
 * - A level set long ago, or 余裕あり while the count is 0, shows 要確認 instead of deciding.
 */
(function(root){
'use strict';
const doc=typeof document!=='undefined'?document:null,L=root.AtokoreStockLevels,UI=root.AtokoreStockLevelsUI;
if(!doc||!L||!UI)return;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let open=null,recent=null,recentTimer=0,menu=null;
const UNDO_MS=8000;
// Display setting (Muse 4th; was a comparison prototype): in 横1列, products judged 余裕あり may be
// shown as ONE short line; そろそろ／買う／要確認 keep the three one-tap buttons. Off by default (the
// standard keeps one tap for every product), remembered on this device, offered next to the
// 写真付き3列／横1列 switch. Long names are cut to one line there; the detail shows the full name.
const COMPACT_KEY='atokoreStockCompactPlentyV1';
function compactOn(){try{return root.localStorage.getItem(COMPACT_KEY)==='1'}catch(_){return false}}
function list(){try{return Array.isArray(items)?items:[]}catch(_){return []}}
const SRC={manual:'自分',estimate:'見積',count:'在庫数',none:''};
// 第24回 1行表示: one chip with the current level (text, not only colour). Tapping it opens a small menu with the
// three levels to choose from explicitly; nothing cycles and nothing changes until a level is chosen. Choosing the
// level that is already set just closes the menu; a chosen level can be returned to the automatic one (在庫数／見積).
function chip(x){
 const t=UI.today(),d=L.displayLevel(x,t),check=d.source==='manual'?UI.manualState(x,t):null;
 const level=d.level==='unknown'||check?'unknown':d.level,src=check?'要確認':d.level==='unknown'?'要確認':SRC[d.source]||'';
 const id=Number(x.id),name=String(x.name||'商品'),label=d.level==='unknown'?'確認':d.label;
 const say=name+'の残りの目安：'+label+(src?'（'+src+'）':'');
 const undo=recent&&recent.id===id?'<button type="button" class="atk-lv-undo atk-lv-row-undo" data-atk-lv-undo aria-label="'+esc(name+'の目安の変更を元に戻す')+'">戻す</button>':'';
 const isOpen=menu===id;
 const item=lv=>'<button type="button" role="menuitemradio" class="atk-lv-menu-item atk-lv-'+lv+'" data-atk-lv-pick="'+lv+'" aria-checked="'+(x.level===lv)+'">'+(x.level===lv?'✓ ':'')+esc(L.LABEL[lv])+'</button>';
 const auto=L.LEVELS.includes(x.level)?'<button type="button" role="menuitem" class="atk-lv-menu-item atk-lv-menu-auto" data-atk-lv-pick="auto">自動（在庫数・見積）に戻す</button>':'';
 const list=isOpen?'<div class="atk-lv-menu" role="menu" aria-label="'+esc(name+'の残りの目安を選ぶ')+'"><p class="atk-lv-menu-now">いま：'+esc(label+(src?'（'+src+'）':''))+'</p>'+L.LEVELS.map(item).join('')+auto+'</div>':'';
 return '<div class="atk-lv atk-lv-row" data-atk-lv="'+id+'"><button type="button" class="atk-lv-chip atk-lv-'+level+'" data-atk-lv-menu aria-haspopup="menu" aria-expanded="'+isOpen+'" aria-label="'+esc(say+'。タップで変更')+'">'+esc(label)+'</button>'+undo+list+'</div>';
}
function mark(x,listMode){
 const t=UI.today(),d=L.displayLevel(x,t),check=d.source==='manual'?UI.manualState(x,t):null;
 const level=d.level==='unknown'||check?'unknown':d.level,src=check?'要確認':d.level==='unknown'?'要確認':SRC[d.source]||'';
 const id=Number(x.id),name=String(x.name||'商品');
 const label=d.level==='unknown'?'確認':d.label;
 const say=name+'の残りの目安：'+label+(src?'（'+src+'）':'');
 const btn=lv=>'<button type="button" class="atk-lv-choice" data-atk-lv-set="'+lv+'" aria-pressed="'+(x.level===lv)+'" aria-label="'+esc(name+'を「'+L.LABEL[lv]+'」にする')+'">'+esc(L.LABEL[lv])+'</button>';
 if(!listMode)return '<span class="atk-lv-tag atk-lv-'+level+'" data-atk-lv="'+id+'" role="note" aria-label="'+esc(say)+'">'+esc(label)+'</span>';
 // A level just changed by mistake can be put back for a few seconds (Muse N-2).
 const undo=recent&&recent.id===id?'<button type="button" class="atk-lv-undo" data-atk-lv-undo aria-label="'+esc(name+'の目安の変更を元に戻す')+'">元に戻す</button>':'';
 if(listMode&&compactOn()&&level==='plenty'&&open!==id&&!undo)
  return '<div class="atk-lv atk-lv-compact" data-atk-lv="'+id+'"><span class="atk-lv-src atk-lv-plenty">'+esc(label+(src?'（'+src+'）':''))+'</span><button type="button" class="atk-lv-more" data-atk-lv-open aria-label="'+esc(say+'。タップで3つの目安を表示')+'">余裕<span class="atk-lv-more-long">あり</span> ▾</button></div>';
 if(listMode||open===id)return '<div class="atk-lv atk-lv-open" data-atk-lv="'+id+'" role="group" aria-label="'+esc(say)+'"><span class="atk-lv-src atk-lv-'+level+'">'+esc(src||label)+'</span>'+L.LEVELS.map(btn).join('')+undo+'</div>';
 return '<div class="atk-lv" data-atk-lv="'+id+'"><button type="button" class="atk-lv-mark atk-lv-'+level+'" data-atk-lv-open aria-label="'+esc(say+'。タップで変更')+'">'+esc(label)+(src?'<small>'+esc(src)+'</small>':'')+'</button></div>';
}
// The setting sits under the 写真付き3列／横1列 switch and is shown in 横1列 only (it changes nothing
// in the 3-column view). A labelled checkbox: the whole 44px row is the touch target.
function toggleHTML(){
 const page=doc.getElementById('pg-stock'),view=doc.getElementById('atkStockView');if(!page||!view)return;
 let t=doc.getElementById('atkCompactPlenty');
 if(!t){t=doc.createElement('label');t.id='atkCompactPlenty';t.className='atk-compact-toggle';
  t.innerHTML='<input type="checkbox" data-atk-compact><span><b>「余裕あり」を1行で短く表示</b><small>多くの商品を1画面で見られます。「余裕あり」の商品の変更は2タップになります。</small></span>'}
 if(t.previousElementSibling!==view)view.after(t);
 // Shown in 詳細一覧 only: 1行表示 already lists every product on one line (第24回).
 t.hidden=!page.classList.contains('atk-stock-list-mode')||page.classList.contains('atk-stock-row-mode');
 t.querySelector('input').checked=compactOn();
 page.classList.toggle('atk-stock-compact',compactOn()&&!t.hidden);
}
function decorate(){
 toggleHTML();
 const page=doc.getElementById('pg-stock'),listMode=page?.classList.contains('atk-stock-list-mode'),rowMode=!!page?.classList.contains('atk-stock-row-mode');
 if(!rowMode)menu=null;
 const data=new Map(list().map(x=>[String(x.id),x]));
 for(const row of doc.querySelectorAll('#stockList [data-stock-id]')){
  const x=data.get(row.dataset.stockId);row.querySelectorAll(':scope > .atk-lv, .atk-lv-tag').forEach(n=>n.remove());if(!x)continue;
  const w=doc.createElement('div');w.innerHTML=rowMode?chip(x):mark(x,listMode);
  const art=listMode?null:row.querySelector('.atk-row-brand');
  row.classList.toggle('atk-row-compact',listMode&&!rowMode&&!!w.querySelector('.atk-lv-compact'));
  row.classList.toggle('atk-row-menu-open',rowMode&&menu===Number(x.id));
  if(art)art.append(w.firstElementChild);else row.append(w.firstElementChild);
  days(row,x);
 }
}
// The estimate's days left on the card itself, so a tracked product does not have to be opened to see
// it (the same range as the product sheet, and labelled 見積 like the mark: it is not a count).
function daysText(e){
 if(!e||e.status!=='estimate')return '';
 if(!(e.remaining>0))return '見積 もうない可能性';
 const [a,b]=e.range;return '見積 あと'+(a===b?a:a+'〜'+b)+'日';
}
function days(row,x){
 row.querySelectorAll('.atk-lv-days').forEach(n=>n.remove());
 let e=null;try{e=L.estimate(x,UI.today())}catch(_){}
 const text=daysText(e);if(!text)return;
 const n=doc.createElement('span');n.className='atk-lv-days';n.setAttribute('role','note');
 n.setAttribute('aria-label',String(x.name||'商品')+'の'+text.replace(/^見積 /,'見積もり：'));n.textContent=text;
 const host=row.querySelector('.bf-stock-count')||row.querySelector('.grow .meta')||row.querySelector('.grow');
 if(host&&host.classList.contains('bf-stock-count'))host.after(n);else if(host)host.append(n);else row.append(n);
}
// 1行表示 chip and menu (第24回). The same setLevelFor and the same undo as the 横1列 buttons.
function pick(id,lv){
 const x=list().find(i=>Number(i.id)===id);menu=null;if(!x){decorate();return}
 const prev=L.LEVELS.includes(x.level)?x.level:null,next=lv==='auto'?null:lv;
 if(next===prev){decorate();return}                     // the level already chosen: nothing changes
 clearTimeout(recentTimer);recent={id,prev,prevAt:x.levelAt,now:next||undefined};
 recentTimer=setTimeout(()=>{recent=null;decorate()},UNDO_MS);
 if(!UI.setLevelFor(id,next)){recent=null;decorate()}
}
doc.addEventListener('click',e=>{
 const m=e.target.closest?.('[data-atk-lv-menu],[data-atk-lv-pick]');
 if(m&&m.closest('#stockList')){
  e.stopPropagation();
  const id=Number(m.closest('[data-atk-lv]').dataset.atkLv);
  if(m.hasAttribute('data-atk-lv-menu')){
   menu=menu===id?null:id;decorate();
   if(menu===id){
    // Near the bottom of the screen (under it sits the tab bar) the menu opens upwards, so all three choices show.
    const box=doc.querySelector('[data-atk-lv="'+id+'"]'),list=box?.querySelector('.atk-lv-menu');
    if(box&&list&&box.getBoundingClientRect().bottom>root.innerHeight*0.55)list.classList.add('atk-lv-menu-up');
    box?.querySelector('[data-atk-lv-pick]')?.focus({preventScroll:true});
   }
   return;
  }
  pick(id,m.dataset.atkLvPick);doc.querySelector('[data-atk-lv="'+id+'"] [data-atk-lv-menu]')?.focus();return;
 }
 // A tap anywhere else closes an open menu without changing anything.
 if(menu!==null&&!e.target.closest?.('.atk-lv-menu')){menu=null;decorate()}
},true);
doc.addEventListener('keydown',e=>{
 if(e.key!=='Escape'||menu===null)return;
 const id=menu;menu=null;decorate();doc.querySelector('[data-atk-lv="'+id+'"] [data-atk-lv-menu]')?.focus();
});
doc.addEventListener('click',e=>{
 const t=e.target.closest?.('[data-atk-lv-open],[data-atk-lv-set],[data-atk-lv-undo]');if(!t)return;
 const box=t.closest('[data-atk-lv]');if(!box||!box.closest('#stockList'))return;
 e.stopPropagation();
 const id=Number(box.dataset.atkLv);
 if(t.hasAttribute('data-atk-lv-open')){open=id;decorate();doc.querySelector('[data-atk-lv="'+id+'"] [data-atk-lv-set]')?.focus();return}
 const x=list().find(i=>Number(i.id)===id);if(!x)return;
 if(t.hasAttribute('data-atk-lv-undo')){
  const r=recent;recent=null;clearTimeout(recentTimer);
  if(!r||r.id!==id||x.level!==r.now){decorate();return}   // changed again since: nothing to put back
  if(!UI.restoreLevel(id,r.prev,r.prevAt))decorate();
  return;
 }
 const lv=t.dataset.atkLvSet;
 const prev=L.LEVELS.includes(x.level)?x.level:null,next=x.level===lv?null:lv;
 // Tapping the level that is already set removes the person's own choice (back to estimate/count).
 open=null;
 clearTimeout(recentTimer);recent={id,prev,prevAt:x.levelAt,now:next||undefined};
 recentTimer=setTimeout(()=>{recent=null;decorate()},UNDO_MS);
 if(!UI.setLevelFor(id,next)){recent=null;decorate()}
},true);
doc.addEventListener('change',e=>{
 if(!e.target.matches?.('[data-atk-compact]'))return;
 try{if(e.target.checked)root.localStorage.setItem(COMPACT_KEY,'1');else root.localStorage.removeItem(COMPACT_KEY)}
 catch(_){e.target.checked=compactOn();root.notifyAtokoreV125H?.('表示の設定を保存できませんでした');return}
 open=null;decorate();
});
const base=root.renderStock;
if(typeof base==='function')root.renderStock=function(...args){const r=base.apply(this,args);try{decorate()}catch(err){console.error('あとこれ: 残りの目安',err)}return r};
decorate();
root.AtokoreStockBadges=Object.freeze({refresh:decorate,daysText});
})(typeof globalThis!=='undefined'?globalThis:this);
