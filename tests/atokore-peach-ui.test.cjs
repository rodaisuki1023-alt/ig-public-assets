const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ui=require('../atokore-live-v125/atokore-redesign.js');
const dir=path.resolve(__dirname,'../atokore-live-v125');
test('all five primary diaper brands are recognized separately',()=>{
 const names=[['パンパース','Pampers'],['グーン','GOO.N'],['マミーポコ','MamyPoko'],['ムーニー','moony'],['メリーズ','Merries']];
 for(const [jp,en] of names){const result=ui.describe({name:jp+' さらさら おむつ パンツ M 60枚',cat:'ベビー'});assert.equal(result.brand.en,en);}
});
// 第82回 (Muse R81 P2): intended contract change. The count used to be left out of the card label, so two packs of one
// series (64枚 ×2パック 増量品 / 58枚 ×2パック) looked the same in 写真3列 and in the detail sheet. The count written in
// the name now stays in the label, where it was; type and size still move to the line under it; nothing is added.
test('SKU type and size move under the label; the count written in the name stays in it, unchanged',()=>{
 const x=ui.describe({name:'パンパース さらさらケア おむつ パンツ M 60枚',cat:'ベビー'});
 assert.equal(x.type,'パンツ');assert.equal(x.size,'M');assert.equal(x.line,'さらさらケア 60枚');
 const y=ui.describe({name:'マミーポコ 夜用パンツ ビッグ 48枚',cat:'ベビー'});
 assert.equal(y.brand.en,'MamyPoko');assert.equal(y.size,'ビッグ');assert.equal(y.line,'夜用 48枚');
 const a=ui.describe({name:'パンパース さらさらケア テープ Mサイズ 64枚 ×2パック 増量品',cat:'ベビー'});
 const b=ui.describe({name:'パンパース さらさらケア テープ Mサイズ 58枚 ×2パック',cat:'ベビー'});
 assert.equal(a.size,'M');assert.equal(a.line,'さらさらケア 64枚 ×2パック 増量品');assert.equal(b.line,'さらさらケア 58枚 ×2パック');
 // no series: the kind and the count; a volume keeps its L (never read as a size)
 assert.equal(ui.describe({name:'パンパース テープ M 64枚',cat:'ベビー'}).line,'おむつ 64枚');
 const milk=ui.describe({name:'明治 ほほえみ らくらくミルク 240mL',cat:'ベビー'});assert.equal(milk.line,'ほほえみ らくらくミルク 240mL');assert.equal(milk.size,'');
 // a name without a count gets none
 assert.equal(ui.describe({name:'パンパース さらさらケア おむつ テープ M',cat:'ベビー'}).line,'さらさらケア');
});
test('legacy generic item is preserved, no brand guessing and HTML is escaped',()=>{
 const x=ui.describe({name:'オムツ',cat:'ベビー'});assert.equal(x.brand,null);
 assert.equal(ui.esc('<img src=x onerror=alert(1)>'),'&lt;img src=x onerror=alert(1)&gt;');
 assert.equal(ui.low({qty:1}),true);assert.equal(ui.low({qty:3}),false);
});
test('integrations stay on the existing storage and action layer',()=>{
 const index=fs.readFileSync(path.join(dir,'index.html'),'utf8');
 const script=fs.readFileSync(path.join(dir,'atokore-redesign.js'),'utf8');
 const css=fs.readFileSync(path.join(dir,'atokore-theme.css'),'utf8');
 const worker=fs.readFileSync(path.join(dir,'service-worker.js'),'utf8');
 assert.match(index,/atokore-theme\.css\?v=51\.1/);assert.match(index,/atokore-redesign\.js\?v=82\.1/);
 assert.match(worker,/\.\/atokore-theme\.css/);assert.match(worker,/\.\/atokore-redesign\.js/);
 assert.match(script,/root\.registerItem\(\)/);
 assert.match(script,/root\.showPremium\('receipt'\)/);
 assert.doesNotMatch(script,/localStorage\.setItem|fetch\(|affiliateUrl|http:\/\/|https:\/\//);
 assert.match(css,/#FAF6F3/);assert.match(css,/#F2DDD6/);
});

test('v50 formal product hides low-quality receipt OCR while retaining explicit QA-only opt-in',()=>{
 const index=fs.readFileSync(path.join(dir,'index.html'),'utf8');
 const fallback=fs.readFileSync(path.join(dir,'atokore-redesign.js'),'utf8');
 const home=fs.readFileSync(path.join(dir,'home-v43.js'),'utf8');
 const receipt=fs.readFileSync(path.join(dir,'receipt.js'),'utf8');
 assert.match(index,/window\.ATOKORE_RECEIPT_EXPERIMENTAL=window\.ATOKORE_RECEIPT_EXPERIMENTAL===true/);
 assert.doesNotMatch(index,/<button onclick="showPremium\('receipt'\)">/);
 assert.match(index,/data-atk-experimental-receipt hidden/);
 assert.match(index,/if\(k==='receipt'&&window\.ATOKORE_RECEIPT_EXPERIMENTAL!==true\)return/);
 assert.match(index,/function applyReceipt\(\)\{if\(window\.ATOKORE_RECEIPT_EXPERIMENTAL!==true\)return/);
 assert.match(home,/root\.ATOKORE_RECEIPT_EXPERIMENTAL===true\?/);
 assert.match(home,/data-atk-buy/);
 assert.match(fallback,/root\.ATOKORE_RECEIPT_EXPERIMENTAL===true\?/);
 assert.match(receipt,/if\(window\.ATOKORE_RECEIPT_EXPERIMENTAL!==true\)return;return openReceipt\(\)/);
});
