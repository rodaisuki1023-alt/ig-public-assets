const test=require('node:test'),assert=require('node:assert/strict');
const {recoverySnapshot,parseBackup}=require('../atokore-live-v125/data-safety-v19.js');
const KEY='atokoreTrialV4';
const storeOf=data=>({get length(){return Object.keys(data).length},key:i=>Object.keys(data)[i]??null,getItem:k=>Object.hasOwn(data,k)?data[k]:null,setItem:()=>{throw Error('must not write')},removeItem:()=>{throw Error('must not remove')}});
test('exact cache, seed, digest and logs are exported read-only; unrelated credentials excluded',()=>{
 const data={[KEY]:'{ "items": [] }',[KEY+':wal:one']:' {broken raw', [KEY+':wal:two']:'{"ops":[]}',[KEY+':journal-seed-v51']:'original\r\n',[KEY+':jsum']:'digest',[KEY+'OldTabWrite']:'old',unrelated:'private',auth_token:'not included'};
 const before=JSON.stringify(data),result=recoverySnapshot(storeOf(data));
 assert.deepEqual(result.entries,Object.keys(data).filter(k=>k.startsWith(KEY)).sort().map(key=>({key,raw:data[key]})));
 assert.equal(JSON.stringify(data),before);assert.equal(result.app,'atokore-journal-recovery');assert.equal(result.format,1);
 assert.throws(()=>parseBackup(JSON.stringify(result)),/バックアップ/);
});
test('unavailable or empty storage is refused',()=>{assert.throws(()=>recoverySnapshot(null));assert.throws(()=>recoverySnapshot(storeOf({auth:'x'})));});
test('concurrent change or unreadable key refuses instead of exporting mixed state',()=>{
 let n=0;const s=storeOf({[KEY]:'original'});s.getItem=()=>++n===1?'original':'updated';assert.throws(()=>recoverySnapshot(s),/変化|確認/);
 const t=storeOf({[KEY]:'original'});t.getItem=()=>null;assert.throws(()=>recoverySnapshot(t),/変化/);
});
test('read exception is propagated, not converted to an empty snapshot',()=>{const s=storeOf({[KEY]:'original'});s.getItem=()=>{throw Error('read failure')};assert.throws(()=>recoverySnapshot(s),/read failure/);});
