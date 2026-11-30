/* あとこれ v51 第26回 (owner request): no unintended page zoom while using the app.
 *
 * - Double-tap / quick repeated taps (for example on − ＋): `touch-action: manipulation` on the page. Panning and
 *   scrolling are unchanged, and taps are not delayed or merged.
 * - Two-finger pinch: Safari's gesture events (the Safari tab and the home-screen app both send them) are
 *   cancelled, and the controls (buttons, − ＋, rows, tabs, fields) also carry touch-action: pan-x pan-y, so the
 *   browser itself does not start a pinch on them. Nothing listens to touchmove, so scrolling stays on the fast path. A pinch that starts on a photo
 *   shown for viewing (product photo, photo preview, whole receipt, or anything marked data-atk-zoomable) still
 *   zooms, so details can be seen.
 * - Text fields zooming in on focus: iOS zooms when a field's text is under 16px; display.js already keeps every
 *   field at 16px or more at every text size (checked by the E2E test), so nothing is needed here.
 *
 * The viewport is NOT changed (no maximum-scale / user-scalable=no), so the phone's own accessibility zoom and
 * Safari's page zoom (aA) keep working. A person can allow pinch zoom again in 表示設定 → 画面の拡大; the choice is
 * kept on this device with the other display settings. Browsers cannot promise every zoom is blocked.
 */
(function(root){
'use strict';
const doc=root.document;if(!doc)return;
const KEY='atokoreDisplayPrefsV1';
const ZOOMABLE='[data-atk-zoomable],.atk-detail-photo,.atk-photo-preview,.receiptWhole img,.receiptWhole canvas';
function read(){try{const v=JSON.parse(root.localStorage.getItem(KEY)||'{}');return v&&typeof v==='object'?v:{}}catch(_){return {}}}
function allowed(){return read().allowZoom===true}
function apply(){doc.documentElement.classList.toggle('atk-zoom-guard',!allowed())}
function setAllowed(on){
 let saved=true;
 try{root.localStorage.setItem(KEY,JSON.stringify({...read(),allowZoom:!!on}))}catch(_){saved=false}
 // The choice still applies now when it cannot be saved (private mode); the page says so.
 doc.documentElement.classList.toggle('atk-zoom-guard',!on);
 if(!saved)root.notifyAtokoreV125H?.('切り替えましたが、次回のために保存できませんでした');
 return saved;
}
function guarded(target){
 if(!doc.documentElement.classList.contains('atk-zoom-guard'))return false;
 const el=target&&target.nodeType===1?target:target?.parentElement;
 return !el?.closest?.(ZOOMABLE);
}
const stop=e=>{if(guarded(e.target))e.preventDefault()};
for(const type of ['gesturestart','gesturechange','gestureend'])doc.addEventListener(type,stop,{passive:false});
const style=doc.createElement('style');style.id='atokoreZoomGuardStyles';
// The controls also say "pan only" (no pinch) to the browser itself, in case a Safari version does not let the
// gesture events be cancelled. Scrolling (pan) stays on them; a photo shown for viewing is never one of them.
const CONTROLS=['button','[role=button]','a','label','input','select','textarea','.qty','.tabs','.top','.chip','.chips','#stockList [data-stock-id]','#buyList [data-buy-id]']
 .map(s=>'html.atk-zoom-guard '+s).join(',');
style.textContent='html.atk-zoom-guard{touch-action:manipulation}'+CONTROLS+'{touch-action:pan-x pan-y}'+
 '.atk-zoom-note{font-size:12px;color:#667085;line-height:1.5;margin:0 0 4px}';
(doc.head||doc.documentElement).appendChild(style);
apply();
root.AtokoreZoomGuard=Object.freeze({allowed,setAllowed,apply,guarded,ZOOMABLE});
root.setAtokoreZoom=on=>{setAllowed(on);if(doc.getElementById('sheet')&&root.openAtokoreDisplaySettings)root.openAtokoreDisplaySettings()};
})(typeof globalThis!=='undefined'?globalThis:this);
