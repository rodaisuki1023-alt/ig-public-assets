/* あとこれ v12.5h - 操作処理の最終統合（このファイルだけが在庫・買い物操作を管理） */
(()=>{
  let idSequence=0;
  const Core={
    uniqueId(){return Date.now()*1000+(idSequence++%1000)},
    // A stock ID survives edits. It cannot by itself identify the product that was
    // put on the shopping list before a size/series/form/unit change.
    // Older shopping records have no category: keep those records compatible.
    sameProduct(a,b){
      return a.name===b.name&&(a.unit||'個')===(b.unit||'個')&&(!a.cat||!b.cat||a.cat===b.cat);
    },
    addStockToBuy(list,item,qty=1){
      if(!item||!Array.isArray(list))return false;
      const unit=item.unit||'個';
      const amount=Math.max(1,Number(qty)||1);
      let found=list.find(v=>Core.sameProduct(v,item));
      if(found)found.qty=(Number(found.qty)||0)+amount;
      else {const age=Number(item.babyFoodMonth);const ageField=Number.isInteger(age)&&age>=1&&age<=48?{babyFoodMonth:age}:{};list.push({id:Core.uniqueId(),name:item.name,qty:amount,unit,stockId:item.id,cat:item.cat||'',...ageField})}
      return true;
    },
    // A typed shopping entry: "トマト 3", "トマト×3", "卵 10個" -> name + quantity (1-99). The name is
    // kept exactly as typed apart from the quantity part; anything else ("単3電池", "水 2L") stays a name.
    parseTyped(text){
      const raw=String(text??'').replace(/[\s\u3000]+$/,'').replace(/^[\s\u3000]+/,'');
      const m=/^(.*?\S)(?:[\s\u3000]*[×✕＊*][\s\u3000]*|[\s\u3000]+[xX][\s\u3000]*|[\s\u3000]+)([0-9０-９]{1,2})(個|本|袋|パック|箱|枚|玉|房|缶|丁|つ|点)?$/.exec(raw)
        ||/^(.*?[^0-9０-９\s\u3000])([0-9０-９]{1,2})(個|本|袋|パック|箱|玉|房|缶|丁|つ|点)$/.exec(raw);
      if(!m)return {name:raw,qty:1,unit:null};
      const qty=Number(m[2].normalize('NFKC'));
      if(!(qty>=1&&qty<=99))return {name:raw,qty:1,unit:null};
      return {name:m[1].replace(/[\s\u3000]+$/,''),qty,unit:m[3]==='つ'||m[3]==='点'?'個':(m[3]||null)};
    },
    // Unit for a typed shopping entry: an explicit unit wins; then the unit of the same name already on
    // the list, then the unit of the same name in stock (so "牛乳" joins the stock's 牛乳 本 instead of
    // becoming a second 牛乳 パック that "買った" would add as a new stock row); then the usual guess.
    // When the same name has several units the guess is used, as before. The category is copied only
    // from the one stock row that matches, so "買った" adds to that row.
    typedBuy(list,stock,typed,guess=()=> '個'){
      const name=typed.name,same=x=>x&&x.name===name,units=a=>[...new Set(a.map(x=>x.unit||'個'))];
      const onList=units((Array.isArray(list)?list:[]).filter(same)),inStock=(Array.isArray(stock)?stock:[]).filter(same);
      const unit=typed.unit||(onList.length===1?onList[0]:null)||(units(inStock).length===1?units(inStock)[0]:null)||guess(name)||'個';
      const match=inStock.filter(x=>(x.unit||'個')===unit);
      return {name,qty:typed.qty,unit,cat:match.length===1&&match[0].cat?match[0].cat:''};
    },
    removeByIds(list,ids){
      const selected=new Set([...ids].map(Number).filter(Number.isFinite));
      return (Array.isArray(list)?list:[]).filter(x=>!selected.has(Number(x.id)));
    },
    purchase(stock,list,ids,inferCat=()=> '食料品'){
      const selected=new Set([...ids].map(Number).filter(Number.isFinite));
      const picked=(Array.isArray(list)?list:[]).filter(x=>selected.has(Number(x.id)));
      for(const bought of picked){
        let target=bought.stockId!=null?stock.find(x=>Number(x.id)===Number(bought.stockId)&&Core.sameProduct(x,bought)):null;
        if(!target)target=stock.find(x=>Core.sameProduct(x,bought));
        if(target)target.qty=(Number(target.qty)||0)+(Number(bought.qty)||1);
        else {const details={};for(const k of ['place','expType','exp','memo','minQty','qtyBasis','inUse','babyFoodMonth'])if(bought[k]!==undefined)details[k]=bought[k];stock.push({id:Core.uniqueId(),name:bought.name,cat:bought.cat||inferCat(bought.name),qty:Number(bought.qty)||1,unit:bought.unit||'個',place:'その他',expType:'期限なし',exp:'',usage:1,...details})}
      }
      return {count:picked.length,remaining:(Array.isArray(list)?list:[]).filter(x=>!selected.has(Number(x.id)))};
    }
  };
  globalThis.__atokoreCoreV125H=Core;
  if(typeof document==='undefined')return;

  const ACTION_OWNER='stability-v125h';
  const buySelected=new Set();
  const CAT={
    '食料品':['#E87520','#FFF3E8','#FFD8B5','🍚'],'日用品':['#2878C8','#EAF4FF','#C9E2FA','🧻'],'衛生・薬':['#D64A55','#FFF0F1','#F6CDD1','✚'],'ベビー':['#D65A92','#FFF0F7','#F7CDE0','👶'],'子ども':['#A76A00','#FFF8D9','#F4E29A','🧸'],'衣類':['#7755C7','#F3EFFF','#DDD2FA','👕'],'家電・生活用品':['#596579','#F0F2F5','#D8DDE5','🔋'],'防災':['#27835A','#EAF8F0','#C9EAD7','🛟'],'その他':['#596579','#F0F2F5','#D8DDE5','•']
  };

  const style=document.createElement('style');
  style.id='atokore-actions-v125h';
  style.textContent=`
    .stableManage{border:1px solid #d7e0eb;background:#f8fbff;border-radius:15px;padding:9px;margin:7px 0 9px}.stableManageHead{display:flex;align-items:center;justify-content:space-between;gap:8px}.stableManageTitle{font-weight:950}.stableManageBtns{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:7px}.stableManageBtns .btn{min-width:0;padding:8px 5px;font-size:11px}.stableDanger{background:#fff0f0!important;color:#b42318!important}.stableDone{background:#eaf7ef!important;color:#23724d!important}.stableBuyActions{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:7px}.stableBuyStock{width:48px;flex:0 0 48px;padding:0 4px;background:#eaf7ef!important;color:#23724d!important;border:1px solid #c9ead7!important;font-size:11px;font-weight:950}.stableStockBuy{background:#edf6ff!important;color:#1268b3!important;border:1px solid #cde2f7!important}.stableCat{display:inline-flex;align-items:center;gap:3px;padding:2px 6px;border-radius:999px;font-size:11px;line-height:1.35;font-weight:900;margin-top:3px;max-width:100%;overflow-wrap:anywhere}.stableStockRow{border-left:4px solid var(--cc)!important}.stableSelected{box-shadow:0 0 0 2px #1677ff22 inset;border-color:#1677ff!important}.stableCheck{width:22px;height:22px;flex:0 0 auto}.stableEmptyManage{display:none}.stableToast{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);background:#172033;color:#fff;padding:9px 13px;border-radius:14px;font-size:12px;line-height:1.5;font-weight:850;z-index:100;opacity:0;transition:opacity .16s;max-width:calc(100vw - 24px);white-space:normal;overflow-wrap:anywhere;text-align:center;pointer-events:none}.stableToast.on{opacity:1}body.atk-density-ultra .stableManage{padding:5px;border-radius:9px;margin:4px 0}.atk-density-ultra .stableManageBtns{gap:3px;margin-top:4px}.atk-density-ultra .stableManageBtns .btn{padding:5px 3px;font-size:9px}.atk-density-ultra .stableBuyActions{margin-top:4px}`;
  style.textContent+=`.stableManageBtns.hide{display:none!important}.stableManageBtns .btn:disabled{opacity:.42;cursor:not-allowed;filter:grayscale(.2)}`;
  document.head.appendChild(style);

  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const color=cat=>CAT[cat]||CAT['その他'];
  const vars=cat=>{const c=color(cat);return `--cc:${c[0]};--cbg:${c[1]};--cbd:${c[2]}`};
  const numberId=value=>Number(value);
  const validId=value=>Number.isFinite(numberId(value));

  function inferCategory(name){
    try{for(const [cat,values] of Object.entries(C||{}))if(Array.isArray(values)&&values.includes(name))return cat}catch(e){}
    if(/オムツ|おむつ|おしりふき|ミルク|離乳食|ベビー/.test(name))return 'ベビー';
    if(/洗剤|柔軟剤|ティッシュ|トイレット|キッチンペーパー|ラップ|スポンジ|ゴミ袋|シャンプー|ソープ|掃除/.test(name))return '日用品';
    if(/薬|マスク|歯ブラシ|歯磨|ナプキン|消毒|絆創膏|湿布/.test(name))return '衛生・薬';
    if(/電池|電球|ケーブル|フィルター|カセットボンベ/.test(name))return '家電・生活用品';
    if(/非常|防災|簡易トイレ|アルファ米/.test(name))return '防災';
    // Unrecognized free-text shopping entries can be notes; never label them food by default.
    return 'その他';
  }

  let lastSaveOk=true;
  function saveState(){try{lastSaveOk=save()!==false}catch(e){lastSaveOk=false;console.error('あとこれ: 保存に失敗しました',e)}return lastSaveOk}
  // extra: {refs:[{id,kind,name,unit}], change} — see history.js add().
  const ref=(x,kind='item')=>({id:x.id,kind,name:x.name,unit:x.unit});
  function logHistory(title,detail,type='other',icon='✎',extra){
    if(!lastSaveOk)return;
    if(window.AtokoreHistory?.add){void window.AtokoreHistory.add(title,detail,type,icon,extra);return}
    if(window.AtokoreDataSafety){window.AtokoreDataSafety.notify('操作履歴を保存できません。画面を開き直してください。','error');return}
    try{const key='atokoreHistoryV1',history=JSON.parse(localStorage.getItem(key)||'[]');history.unshift({id:Core.uniqueId(),ts:Date.now(),title,detail,type,icon,...(extra?.refs?{refs:extra.refs}:{}),...(extra?.change!=null?{change:String(extra.change)}:{})});localStorage.setItem(key,JSON.stringify(history.slice(0,200)))}catch(e){}
  }
  function toast(message){
    let node=document.getElementById('stableToastV125h');
    if(!node){node=document.createElement('div');node.id='stableToastV125h';node.className='stableToast';document.body.appendChild(node)}
    node.textContent=message;window.AtokoreNotices.show(node,1600);
  }
  function stateSignature(){
    try{return JSON.stringify({items,buys,routines})}catch(e){return ''}
  }
  function showPage(page,{draw=true}={}){
    const previous=document.querySelector('.page.on')?.id;
    document.querySelectorAll('.page').forEach(node=>node.classList.remove('on'));
    document.getElementById('pg-'+page)?.classList.add('on');
    // go() draws the page itself right after; any other caller gets the hidden lists drawn here.
    if(draw)drawStale(page);
    document.querySelectorAll('.tab').forEach(node=>node.classList.toggle('on',node.dataset.p===page));
    if(previous!=='pg-'+page)document.dispatchEvent(new CustomEvent('atokore-page-changed'));
  }
  function cleanSelections(){
    const stockIds=new Set(items.map(x=>numberId(x.id))),buyIds=new Set(buys.map(x=>numberId(x.id)));
    for(const id of [...stockSelected])if(!stockIds.has(numberId(id)))stockSelected.delete(id);
    for(const id of [...buySelected])if(!buyIds.has(numberId(id)))buySelected.delete(id);
  }
  // v51 speed: an operation redraws the screen that is shown at once; the other screens' lists are drawn
  // when they are shown (showPage, or any switch of the .page "on" class). The home screen is cheap and also
  // keeps the shopping-tab count, so it is always drawn. Nothing about the data changes: only when a hidden
  // list's HTML is rebuilt.
  const VIEW_PAGE={stock:'stock',buy:'buy',routines:'buy',home:null,packing:'buy'};
  const VIEW_ORDER=['stock','buy','routines','home','packing'];
  const staleViews=new Set();
  let stockDay='';
  function drawView(view){
    if(view==='stock'){try{window.renderStock()}catch(e){console.error('あとこれ: 在庫表示',e)}}
    else if(view==='buy'){try{window.renderBuy()}catch(e){console.error('あとこれ: 買い物表示',e)}}
    else if(view==='routines'){try{if(typeof window.renderRoutines==='function')window.renderRoutines()}catch(e){console.error('あとこれ: いつものリスト表示',e)}}
    else if(view==='home'){try{if(typeof window.renderHome==='function')window.renderHome()}catch(e){console.error('あとこれ: ホーム表示',e)}}
    // The local kit only reads stock/shopping for suggestions; refresh its
    // labels after a confirmed purchase or inventory change without writing data.
    else if(view==='packing'){try{window.AtokorePackingChecklist?.refresh?.()}catch(e){console.warn('あとこれ: 持ち物候補の更新',e)}}
  }
  function shownPage(){const id=document.querySelector('.page.on')?.id||'';return id.startsWith('pg-')?id.slice(3):null}
  function renderAllViews(){
    redrawToken++;
    cleanSelections();
    const focus=rowFocus();
    const page=shownPage();
    for(const view of VIEW_ORDER){
      if(!page||!VIEW_PAGE[view]||VIEW_PAGE[view]===page){staleViews.delete(view);drawView(view)}
      else staleViews.add(view);
    }
    restoreRowFocus(focus);
  }
  // A redraw rebuilds the rows: the row (or its n-th button) that had the keyboard / VoiceOver focus gets it
  // back in the new row, so Enter or the next swipe acts on the same product (also after the redraw that
  // follows −／＋ one frame later).
  function rowFocus(){
    const el=document.activeElement,row=el?.closest?.('#stockList [data-stock-id],#buyList [data-buy-id]');if(!row)return null;
    const attr=row.hasAttribute('data-stock-id')?'data-stock-id':'data-buy-id',list=row.closest('#stockList,#buyList');
    const index=el===row?-1:[...row.querySelectorAll('button,input,select,textarea,[tabindex]')].indexOf(el);
    return {list:list?.id,attr,id:row.getAttribute(attr),index};
  }
  function restoreRowFocus(f){
    if(!f||document.activeElement&&document.activeElement!==document.body)return;
    const row=document.querySelector('#'+f.list+' ['+f.attr+'="'+(window.CSS&&CSS.escape?CSS.escape(f.id):String(f.id).replace(/[^0-9A-Za-z_-]/g,''))+'"]');if(!row)return;
    const target=f.index<0?row:[...row.querySelectorAll('button,input,select,textarea,[tabindex]')][f.index];
    try{(target||row).focus({preventScroll:true})}catch(_){}
  }
  function staleOthers(page){for(const view of VIEW_ORDER)if(VIEW_PAGE[view]&&VIEW_PAGE[view]!==page)staleViews.add(view)}
  // A list on a hidden page is not built (many modules redraw it while starting and after each change); it
  // is emptied so the decorations that run after it have nothing stale to decorate, and drawn when shown.
  function deferHidden(view,listId){
    const page=shownPage();
    if(!page||page===VIEW_PAGE[view])return false;
    staleViews.add(view);
    const list=document.getElementById(listId);if(list&&list.firstChild)list.textContent='';
    return true;
  }
  function drawStale(page){
    if(!staleViews.size)return;
    for(const view of VIEW_ORDER)if(staleViews.has(view)&&VIEW_PAGE[view]===page){staleViews.delete(view);drawView(view)}
  }
  // Pages switched by other code than showPage (or by a test) are drawn before the next paint.
  if(typeof MutationObserver==='function'&&document.body)new MutationObserver(records=>{
    for(const r of records)if(r.target.classList?.contains('on')&&r.target.id?.startsWith('pg-'))drawStale(r.target.id.slice(3));   // nothing left to draw after go()
  }).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
  window.AtokoreViews=Object.freeze({stale:()=>[...staleViews],drawAll:()=>{for(const v of [...staleViews]){staleViews.delete(v);drawView(v)}}});
  // Keep the rows (and their focus) when only a quantity has changed. Rebuild the current view when
  // the change can affect estimate badges, sorting or low-stock status. Several taps share one refresh.
  let redrawToken=0,quantityRedrawToken=0,redrawPending=false,fullQuantityRedraw=false;
  function redrawAfterPaint(full){
    if(quantityRedrawToken!==redrawToken)fullQuantityRedraw=false;
    quantityRedrawToken=redrawToken;
    fullQuantityRedraw=fullQuantityRedraw||full;
    if(redrawPending)return;
    redrawPending=true;
    const later=()=>setTimeout(()=>{
      const rebuild=fullQuantityRedraw;redrawPending=false;fullQuantityRedraw=false;
      if(quantityRedrawToken!==redrawToken)return;
      if(rebuild){renderAllViews();return}
      drawView('home');
      if(shownPage()==='buy')drawView('packing');
    },0);
    if(typeof requestAnimationFrame==='function')requestAnimationFrame(later);else later();
  }
  function patchQty(listId,attr,id,item,step=1){
    const b=document.querySelector('#'+listId+' ['+attr+'="'+numberId(id)+'"] .qty b');
    if(!b)return false;
    b.textContent=String(item.qty)+String(item.unit||'');
    const plus=b.nextElementSibling;
    if(plus?.matches('button')){
      const disabled=atLimit(item,step);
      plus.disabled=disabled;
      if(disabled){plus.setAttribute('aria-disabled','true');plus.title=Rules().limitMessage(item.unit)}
      else{plus.removeAttribute('aria-disabled');plus.removeAttribute('title')}
    }
    const count=listId==='stockList'?b.closest('[data-stock-id]')?.querySelector('.bf-stock-count'):null;
    if(count)count.textContent=Number(item.qty)>0?'残り '+item.qty+(item.unit||'個'):'在庫なし';
    return true;
  }
  function finish({page,message}={}){renderAllViews();if(page)showPage(page);if(message&&lastSaveOk)toast(message);lastSaveOk=true}

  function syncStockSelectionFromDom(){
    const boxes=[...document.querySelectorAll('#stockList input.stockPickV125h[type="checkbox"]')];
    for(const box of boxes){const id=numberId(box.value);if(!validId(id))continue;stockSelected.delete(id);if(box.checked)stockSelected.add(id)}
    cleanSelections();return [...stockSelected].map(numberId).filter(Number.isFinite);
  }
  function syncBuySelectionFromDom(){
    const boxes=[...document.querySelectorAll('#buyList input.buyCheck[type="checkbox"]')];
    if(boxes.length){buySelected.clear();for(const box of boxes)if(box.checked&&validId(box.value))buySelected.add(numberId(box.value))}
    cleanSelections();return [...buySelected];
  }
  function updateStockBulkUI(){
    const count=stockSelected.size;
    const move=document.getElementById('stockBulkMove');if(move)move.textContent=`🛒 選択した${count}件を買い物へ`;
    const del=document.getElementById('stockBulkDelete');if(del)del.textContent=`🗑 選択した${count}件を削除`;
  }
  function updateBuyUI(){
    const count=buySelected.size;
    const label=document.getElementById('buyManageCountV125h');if(label)label.textContent=`${count}件選択中`;
    const del=document.getElementById('buyDeleteV125h');if(del){del.textContent=`🗑 選択${count?` ${count}件`:''}を削除`;del.disabled=!count}
    const done=document.getElementById('buyDoneV125h');if(done){done.textContent=`📦 選択${count?` ${count}件`:''}を買った`;done.disabled=!count}
  }

  window.visibleStock=function(){
    const query=(document.getElementById('stockSearch')?.value||'').trim();
    // W2: forgiving search (kana/width/case, AND words, sizes kept apart) when search-v48.js is loaded.
    const hit=window.AtokoreSearch?window.AtokoreSearch.matches:(name,q)=>String(name).includes(q);
    return items.filter(x=>(filter==='すべて'||x.cat===filter)&&(!query||hit(String(x.name),query)));
  };
  window.setFilter=category=>{filter=category;window.renderStock()};
  // Keep the user's filtering choices. A contextual action explains why a newly
  // purchased item may be present in storage but absent from the filtered view.
  window.resetStockViewV50=()=>{
    filter='すべて';
    const search=document.getElementById('stockSearch');
    if(search)search.value='';
    window.renderStock();
  };
  window.renderStock=function(){
    if(deferHidden('stock','stockList'))return;
    stockDay=new Date().toDateString();
    cleanSelections();
    const cats=['すべて',...new Set(items.map(x=>x.cat||'その他'))],chips=document.getElementById('catChips');
    window.__atokoreStableCats=cats;if(chips)chips.innerHTML=cats.map(cat=>{const c=color(cat);return `<button class="chip ${cat===filter?'on':''}" style="${cat==='すべて'?'':`border-color:${c[2]};background:${cat===filter?c[0]:c[1]};color:${cat===filter?'#fff':c[0]}`}" data-filter-index="${cats.indexOf(cat)}" onclick="setFilter(window.__atokoreStableCats[this.dataset.filterIndex])">${esc(cat)}</button>`}).join('');
    const toggle=document.getElementById('stockSelectToggle');if(toggle)toggle.textContent=stockSelectMode?'選択を終了':'☑ 複数選択';
    const bulk=document.getElementById('stockBulkActions');if(bulk){bulk.classList.toggle('hide',!stockSelectMode);bulk.classList.add('stableManageBtns')}
    const list=document.getElementById('stockList'),visible=window.visibleStock();
    if(list)list.innerHTML=visible.length?visible.map(item=>{
      const id=numberId(item.id),picked=stockSelected.has(id),left=days(item.exp),near=item.exp&&left<=3,c=color(item.cat);
      const check=stockSelectMode?`<input class="stableCheck stockPickV125h" type="checkbox" value="${id}" ${picked?'checked':''} onclick="event.stopPropagation()" onchange="setStockPickV125H(${id},this.checked)">`:'';
      const controls=stockSelectMode?`<div class="qty"><b>${esc(item.qty)}${esc(item.unit)}</b></div>`:`<div class="qty"><button class="icon" onclick="adj(${id},-1)">−</button><b>${esc(item.qty)}${esc(item.unit)}</b><button class="icon" onclick="adj(${id},1)"${plusAttrs(item,1)}>＋</button></div><button class="icon stableStockBuy" onclick="addStockOneToBuyV125H(${id})" aria-label="買い物リストへ追加">🛒</button><button class="icon danger" onclick="delItem(${id})" aria-label="削除">🗑</button>`;
      return `<div class="row stableStockRow ${picked?'stableSelected':''} ${near?'expiryNear':''}" data-stock-id="${id}" style="${vars(item.cat)}" onclick="toggleStockRowV125H(event,${id})"><div style="width:4px"></div>${check}<div class="grow"><div class="name">${esc(item.name)}</div><span class="stableCat" style="background:${c[1]};color:${c[0]};border:1px solid ${c[2]}">${c[3]} ${esc(item.cat||'その他')}</span><div class="meta">${esc(item.place||'未設定')}${item.exp?'・'+esc(item.expType)+' '+esc(item.exp):''}</div>${item.exp?`<span class="expiryBadge ${left<0?'expiryExpired':''}">${esc(window.AtokoreDates.label(item.exp))}</span>`:''}</div>${controls}</div>`;
    }).join(''):'<div class="empty">該当なし</div>';
    const hiddenNotice=document.getElementById('atkStockFilterNotice');
    if(hiddenNotice)hiddenNotice.hidden=!(filter!=='すべて'||!!document.getElementById('stockSearch')?.value?.trim());
    updateStockBulkUI();
  };
  window.setStockPickV125H=(id,on)=>{
    id=numberId(id);if(!validId(id)||!stockSelectMode)return;
    if(on)stockSelected.add(id);else stockSelected.delete(id);
    const checkbox=document.querySelector(`#stockList input.stockPickV125h[value="${id}"]`);if(checkbox)checkbox.checked=!!on;
    checkbox?.closest('.row')?.classList.toggle('stableSelected',!!on);updateStockBulkUI();
  };
  window.toggleStockRowV125H=(event,id)=>{if(event?.target?.closest('button,input,select,textarea,a'))return;if(stockSelectMode)window.setStockPickV125H(id,!stockSelected.has(numberId(id)));else window.atkShowDetail?.(id)};
  window.toggleStockPick=id=>window.setStockPickV125H(id,!stockSelected.has(numberId(id)));
  window.toggleStockSelect=()=>{stockSelectMode=!stockSelectMode;stockSelected.clear();window.renderStock()};
  window.selectAllVisible=()=>{window.visibleStock().forEach(x=>stockSelected.add(numberId(x.id)));window.renderStock()};
  window.clearBulkSelection=()=>{stockSelected.clear();window.renderStock()};
  window.addStockOneToBuyV125H=id=>{
    const item=items.find(x=>numberId(x.id)===numberId(id));if(!item)return;
    Core.addStockToBuy(buys,item,1);saveState();logHistory('買い物リストへ追加',`${item.name}を追加`,'buy','🛒',{refs:[ref(item)],change:'買い物リストに1'+(item.unit||'個')+'追加'});finish({message:`${item.name}を買い物へ追加しました`});
  };
  window.moveSelectedToBuy=()=>{
    const ids=syncStockSelectionFromDom();if(!ids.length){alert('買い物へ追加する商品を選んでください');return}
    const selected=new Set(ids),picked=items.filter(x=>selected.has(numberId(x.id)));if(!picked.length){alert('選択した商品を取得できませんでした');return}
    picked.forEach(item=>Core.addStockToBuy(buys,item,1));stockSelected.clear();stockSelectMode=false;saveState();logHistory('買い物リストへ追加',`${picked.length}件をまとめて追加`,'buy','🛒',{refs:picked.map(x=>ref(x)),change:'買い物リストに各1点追加'});finish({page:'buy',message:`${picked.length}件を買い物リストへ追加しました`});
  };
  function deleteStock(ids){
    const selected=new Set(ids.map(numberId)),picked=items.filter(x=>selected.has(numberId(x.id))),count=picked.length,names=picked.map(x=>x.name).join('、');
    if(!count){toast('対象の商品はすでに削除されています');return}
    window.AtokoreConfirm.open('ストックから'+count+'商品を削除しますか？',names+'を保存済みのストックから削除します。買い物リストは変わりません。','削除する',()=>{
      items=Core.removeByIds(items,ids);
      if(!saveState()){finish();return false}
      stockSelected.clear();stockSelectMode=false;window.closeM?.();
      logHistory('ストックを削除',names+'（'+count+'商品）を削除','stock','🗑',{refs:picked.map(x=>ref(x)),change:'ストックから削除'});finish({page:'stock',message:count+'商品を削除しました'});
      return true;
    });
  }
  window.deleteSelectedStock=()=>{
    const ids=syncStockSelectionFromDom();if(!ids.length){toast('削除する商品を選んでください');return}deleteStock(ids);
  };
  // W2 item 8: ＋ stops at the unit limit (999個 / 9,999枚 / 99,999g); a quantity already above it is kept and can be reduced.
  const Rules=()=>window.AtokoreStockRules;
  const atLimit=(item,step=1)=>!!Rules()&&!Rules().canIncrease(item.qty,item.unit,step);
  const plusAttrs=(item,step)=>atLimit(item,step)?` disabled aria-disabled="true" title="${esc(Rules().limitMessage(item.unit))}"`:'';
  window.adj=(id,delta)=>{
    const item=items.find(x=>numberId(x.id)===numberId(id));if(!item)return;
    if(Number(delta)>0&&atLimit(item,Number(delta))){toast(Rules().limitMessage(item.unit));return}
    const before=Number(item.qty)||0,wasLow=window.atokoreIsLow?.(item);
    item.qty=Math.max(0,before+Number(delta||0));if(Number(delta)<0)item.usage=(item.usage||0)+1;
    saveState();logHistory('在庫数を変更',`${item.name} ${before}${item.unit} → ${item.qty}${item.unit}`,'stock','📦',{refs:[ref(item)],change:`${before}${item.unit} → ${item.qty}${item.unit}`});
    if(lastSaveOk&&shownPage()==='stock'&&patchQty('stockList','data-stock-id',id,item)){
      const unusualLimit=item.minQty!=null&&!Number.isSafeInteger(Number(item.minQty));
      const full=!!(item.track||item.level)||unusualLimit||stockDay!==new Date().toDateString()
        ||(before===0)!==(item.qty===0)||wasLow!==window.atokoreIsLow?.(item)||window.AtokoreStockSort?.mode()==='refill';
      staleOthers('stock');redrawAfterPaint(full);return
    }
    finish();
  };
  window.delItem=id=>{if(items.some(x=>numberId(x.id)===numberId(id)))deleteStock([numberId(id)])};

  function ensureBuyManage(){
    const list=document.getElementById('buyList');if(!list)return null;
    let panel=document.getElementById('buyManageV125h');
    if(!panel){
      panel=document.createElement('div');panel.id='buyManageV125h';panel.className='stableManage';
      panel.innerHTML=`<div class="stableManageHead"><div><div class="stableManageTitle">買い物リストをまとめて操作</div><div class="meta">一括選択は削除やまとめて「買った」に使えます</div></div><div id="buyManageCountV125h" class="meta">0件選択中</div></div><div class="stableManageBtns"><button class="btn ghost" onclick="selectAllBuy()">☑ 全選択</button><button class="btn ghost" onclick="clearBuySelection()">選択解除</button><button id="buyDeleteV125h" class="btn stableDanger" onclick="deleteSelectedBuy()">🗑 選択を削除</button><button id="buyDoneV125h" class="btn stableDone" onclick="bought()">📦 選択を買った</button></div>`;
      list.before(panel);
    }
    return panel;
  }
  window.renderBuy=function(){
    if(deferHidden('buy','buyList'))return;
    cleanSelections();const list=document.getElementById('buyList');if(!list)return;
    const panel=ensureBuyManage();if(panel)panel.classList.toggle('stableEmptyManage',!buys.length);
    list.innerHTML=buys.length?buys.map(item=>{const id=numberId(item.id);return `<div class="row stableBuyRow" data-buy-id="${id}"><label class="atk-bulk-pick"><input aria-label="${esc(item.name)}を一括操作用に選択" class="buyCheck stableCheck" type="checkbox" value="${id}" ${buySelected.has(id)?'checked':''} onchange="setBuyPickV125H(${id},this.checked)"><span>一括選択</span></label><div class="grow"><div class="stableBuyHead"><div class="name">${esc(item.name)}</div><button class="icon stableBuyMore" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="buyMenu${id}" aria-label="${esc(item.name)}のその他の操作" onclick="toggleBuyMenuV48(${id},this)">…</button></div><div class="stableBuyMenu" id="buyMenu${id}" role="menu" hidden><button type="button" role="menuitem" class="danger" onclick="closeBuyMenusV48();bdel(${id})">買い物リストから削除</button></div><div class="meta">${item.stockId!=null?'在庫から追加':''}</div><div class="meta">買う数量（ストックからは1点ずつ追加）</div><div class="stableBuyActions"><div class="qty"><button class="icon" onclick="badj(${id},-1)" aria-label="${esc(item.name)}の買う数量を減らす">−</button><b>${esc(item.qty)}${esc(item.unit)}</b><button class="icon" onclick="badj(${id},1)" aria-label="${esc(item.name)}の買う数量を増やす"${plusAttrs(item,(item.unit==='g'||item.unit==='ml')?100:1)}>＋</button></div><button class="icon stableBuyStock" onclick="buyOneToStockV125H(${id})" aria-label="${esc(item.name)}を買った" title="買った">✓ 買った</button></div></div></div>`}).join(''):'<div class="empty">買うものはありません</div>';
    updateBuyUI();
  };
  window.setBuyPickV125H=(id,on)=>{id=numberId(id);if(!validId(id))return;if(on)buySelected.add(id);else buySelected.delete(id);updateBuyUI()};
  window.selectedBuyIds=syncBuySelectionFromDom;
  window.updateBuyBulkCount=updateBuyUI;
  window.selectAllBuy=()=>{buys.forEach(item=>buySelected.add(numberId(item.id)));window.renderBuy()};
  window.clearBuySelection=()=>{buySelected.clear();window.renderBuy()};
  window.addBuy=()=>{
    const input=document.getElementById('buyName'),typed=Core.parseTyped(input?.value||'');if(!typed.name)return;
    const {name,qty,unit,cat}=Core.typedBuy(buys,items,typed,n=>{try{return unitOf(n)}catch(e){return '個'}});
    const found=buys.find(x=>x.name===name&&x.unit===unit);
    if(found&&atLimit(found,qty)){toast(Rules().limitMessage(unit));return}
    if(found)found.qty=(Number(found.qty)||0)+qty;else buys.push({id:Core.uniqueId(),name,qty,unit,...(cat?{cat}:{})});
    const added=buys.find(x=>x.name===name&&x.unit===unit);
    if(input)input.value='';saveState();logHistory('買い物を追加',qty>1?`${name} ${qty}${unit}を追加`:`${name}を追加`,'buy','🛒',added?{refs:[ref(added,'buy')],change:'買い物リストに追加'}:undefined);finish({page:'buy',message:found?`${name}は買い物リストにあるので、数量を${found.qty}${unit}にしました`:undefined});
  };
  window.badj=(id,delta)=>{
    const item=buys.find(x=>numberId(x.id)===numberId(id));if(!item)return;
    const step=(item.unit==='g'||item.unit==='ml')?100:1;
    if(Number(delta)>0&&atLimit(item,step*Number(delta))){toast(Rules().limitMessage(item.unit));return}
    const before=Number(item.qty)||1;item.qty=Math.max(step,before+Number(delta||0)*step);
    saveState();logHistory('買い物数量を変更',`${item.name} ${before}${item.unit} → ${item.qty}${item.unit}`,'buy','🛒',{refs:[ref(item,'buy')],change:`買う数量 ${before}${item.unit} → ${item.qty}${item.unit}`});
    if(lastSaveOk&&shownPage()==='buy'&&patchQty('buyList','data-buy-id',id,item,step)){staleOthers('buy');redrawAfterPaint(false);return}
    finish({page:'buy'});
  };
  window.buyOneToStockV125H=id=>{
    const item=buys.find(x=>numberId(x.id)===numberId(id));if(!item)return;
    const result=Core.purchase(items,buys,[id],inferCategory);if(!result.count){alert('「買った」を完了できませんでした');return}
    buys=result.remaining;buySelected.delete(numberId(id));saveState();logHistory('「買った」でストックに追加',`${item.name} ${item.qty}${item.unit}を買った`,'stock','📦',{refs:[ref(item,'buy')],change:`${item.qty}${item.unit}をストックに追加`});finish({page:'buy',message:`${item.name}を「買った」にしました`});
  };
  function deleteBuy(ids){
    const picked=buys.filter(x=>ids.includes(numberId(x.id)));if(!picked.length)return;
    window.AtokoreConfirm.open('買い物リストから'+picked.length+'商品を削除しますか？',picked.map(x=>x.name).join('、')+'を削除します。ストックの数量は変わりません。','削除する',()=>{
      buys=Core.removeByIds(buys,ids);if(!saveState()){finish();return false}
      ids.forEach(id=>buySelected.delete(id));logHistory('買い物を削除',picked.map(x=>x.name).join('、')+'を削除','buy','🗑',{refs:picked.map(x=>ref(x,'buy')),change:'買い物リストから削除'});finish({page:'buy',message:picked.length+'商品を削除しました'});return true;
    });
  }
  window.bdel=id=>deleteBuy([numberId(id)]);
  // Delete lives in each row's "…" menu, away from the main "✓ 買った" action.
  window.closeBuyMenusV48=()=>{document.querySelectorAll('.stableBuyMenu').forEach(m=>{m.hidden=true});document.querySelectorAll('.stableBuyMore[aria-expanded="true"]').forEach(b=>b.setAttribute('aria-expanded','false'))};
  window.toggleBuyMenuV48=(id,button)=>{
    const menu=document.getElementById('buyMenu'+numberId(id));if(!menu)return;
    const open=menu.hidden;window.closeBuyMenusV48();
    if(open){menu.hidden=false;button?.setAttribute('aria-expanded','true');menu.querySelector('button')?.focus()}
  };
  // Outside click and Escape close the menu (skipped where the page offers no event listeners).
  if(typeof document.addEventListener==='function'){
  document.addEventListener('click',e=>{if(!e.target.closest?.('.stableBuyMore,.stableBuyMenu'))window.closeBuyMenusV48()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.querySelector('.stableBuyMenu:not([hidden])')){const b=document.querySelector('.stableBuyMore[aria-expanded="true"]');window.closeBuyMenusV48();b?.focus()}});
  }
  window.deleteSelectedBuy=()=>{const ids=syncBuySelectionFromDom();if(!ids.length){toast('削除する商品を選んでください');return}deleteBuy(ids)};
  window.bought=()=>{
    const ids=syncBuySelectionFromDom();if(!ids.length){alert('「買った」にする商品を選んでください');return}
    const boughtRows=buys.filter(x=>ids.includes(numberId(x.id)));
    const result=Core.purchase(items,buys,ids,inferCategory);if(!result.count){alert('「買った」を完了できませんでした');return}
    buys=result.remaining;buySelected.clear();saveState();logHistory('「買った」でストックに追加',`${result.count}件を買った`,'stock','📦',{refs:boughtRows.map(x=>ref(x,'buy')),change:'ストックに追加'});finish({page:'stock',message:`${result.count}件を「買った」にしました`});
  };
  window.premiumBuy=id=>{
    const item=items.find(x=>numberId(x.id)===numberId(id));if(!item)return;
    Core.addStockToBuy(buys,item,1);saveState();logHistory('買い物リストへ追加',`${item.name}を追加`,'buy','🛒',{refs:[ref(item)],change:'買い物リストに1'+(item.unit||'個')+'追加'});finish({message:`${item.name}を買い物へ追加しました`});
  };

  // v50 value hypothesis: from a packing checklist to an actual shopping line.
  // Only the existing stock/shopping action owner writes data; a checklist tick
  // remains purely local and NEVER consumes stock. No billing or new DB columns.
  function kitChoices(label){
    const name=String(label||'').trim().slice(0,60),norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    const target=norm(name);
    const knownFamily=name==='おむつ'?/おむつ|オムツ/:name==='おしりふき'?/おしりふき/:null;
    const matches=items.filter(x=>x&&typeof x.name==='string'&&
      // v51: a brand-only name (パンパース, メリーズ …) is still a diaper (Muse E3).
      (norm(x.name)===target||(knownFamily&&(knownFamily.test(x.name)||window.AtokoreUnits?.kind?.(x.name)===(name==='おむつ'?'diaper':'wipes'))))&&
      typeof x.id!=='undefined').slice(0,16);
    const queued=buys.filter(x=>x&&typeof x.name==='string'&&
      (norm(x.name)===target||matches.some(m=>Core.sameProduct(x,m))));
    return {stocks:matches.map(x=>({id:x.id,name:x.name,qty:Number(x.qty)||0,unit:x.unit||'個',queued:buys.some(b=>Core.sameProduct(b,x))})),
      queued:queued.map(x=>x.name),name};
  }
  window.AtokoreKitShoppingV50=Object.freeze({
    choices:kitChoices,
    add(label,selectedStockId){
      const options=kitChoices(label);
      if(!options.name)return {status:'invalid'};
      const hasSelection=selectedStockId!==undefined&&selectedStockId!==null&&selectedStockId!=='';
      const stock=hasSelection?items.find(x=>String(x.id)===String(selectedStockId)&&
        options.stocks.some(o=>String(o.id)===String(x.id))):null;
      if(hasSelection&&!stock)return {status:'invalid'};
      // Multiple real diaper/wipes variants must be explicitly selected. A
      // generic "おむつ" stock row would lose the size/brand distinction.
      if(options.stocks.length>1&&!stock)return {status:'choose'};
      const selected=stock||(options.stocks.length===1?items.find(x=>String(x.id)===String(options.stocks[0].id)):null);
      const name=selected?.name||options.name,unit=selected?.unit||unitOf(name);
      if(buys.some(x=>x&&x.name===name&&(x.unit||'個')===unit))return {status:'already',name};
      const row={id:Core.uniqueId(),name,qty:1,unit,
        ...(selected?{stockId:selected.id,cat:selected.cat||inferCategory(name)}:{cat:inferCategory(name)})};
      buys.push(row);
      const saved=saveState();
      // Legacy save() swallows quota exceptions and can return undefined even
      // when writing failed. Never tell a parent an item was queued until the
      // actual local record contains the new id.
      let verified=false;
      try{
        const persisted=JSON.parse(localStorage.getItem('atokoreTrialV4')||'null');
        verified=Array.isArray(persisted?.buys)&&persisted.buys.some(x=>String(x.id)===String(row.id));
      }catch(e){}
      if(!saved||!verified){
        const index=buys.findIndex(x=>x.id===row.id);
        if(index>=0)buys.splice(index,1);
        lastSaveOk=true;
        return {status:'failed'};
      }
      logHistory('持ち物から買い物に追加',name+'を買い物リストへ追加','buy','🎒',{refs:[ref(row,'buy')],change:'持ち物チェックから買い物へ'});
      finish({message:name+'を買い物リストへ追加しました'});
      return {status:'added',name};
    }
  });

  window.goCatV11=category=>{filter=category;showPage('stock');window.renderStock()};
  window.render=renderAllViews;
  window.go=page=>{showPage(page,{draw:false});renderAllViews();if(page==='add'&&typeof window.renderCatalog==='function')window.renderCatalog()};
  window.refreshAtokoreUiV125H=page=>{renderAllViews();if(page)showPage(page)};
  window.notifyAtokoreV125H=toast;
  // The category a shopping item gets in stock when it is bought (used to label shopping rows saved without one).
  window.atokoreInferCategory=inferCategory;
  window.__atokoreActionOwner=ACTION_OWNER;

  /*
   * Legacy features are kept as focused modules, but their success alerts used to
   * block Safari before the freshly rendered DOM could be painted.  Run those
   * mutations through one final adapter: validation alerts remain blocking, while
   * a successful state change is rendered synchronously and reported as a toast.
   */
  function adaptLegacyMutation(name){
    const original=window[name];
    if(typeof original!=='function'||original.__atokoreV125HAdapted)return;
    const adapted=function(...args){
      const before=stateSignature(),failuresBefore=window.__atokoreSaveFailures||0,notices=[],nativeAlert=window.alert;
      let result;
      window.alert=message=>notices.push(String(message));
      try{result=original.apply(this,args)}finally{window.alert=nativeAlert}
      if((window.__atokoreSaveFailures||0)>failuresBefore){renderAllViews();return result}
      const changed=stateSignature()!==before;
      if(changed){
        renderAllViews();
        if(notices.length)toast(notices[notices.length-1]);
      }else{
        notices.forEach(message=>nativeAlert.call(window,message));
      }
      return result;
    };
    adapted.__atokoreV125HAdapted=true;
    window[name]=adapted;
  }
  [
    'registerItem','commitBulkAddV9','receiptApplyV7','applyReceipt',
    'createRoutine','confirmSaveCurrentBuy','saveRoutineName','routineAddItem',
    'routineAdjust','routineRemoveItem','deleteRoutine','addWholeRoutine','addSelectedRoutine'
  ].forEach(adaptLegacyMutation);

  const buyInput=document.getElementById('buyName');
  if(buyInput&&!buyInput.__atokoreEnter){buyInput.__atokoreEnter=true;buyInput.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();window.addBuy()}})}
  renderAllViews();
  const badge=document.querySelector('.badge');if(badge)badge.textContent='試用版 v12.5h';
})();
