'use strict';
// File-format compatibility and refusal when the photo module is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../atokore-live-v125/data-safety-v19.js'), 'utf8');
const photoSource = fs.readFileSync(path.join(__dirname, '../atokore-live-v125/product-photos-v30.js'), 'utf8');
function setup(){
  const calls = [];
  const journal = {
    active: () => true, initializing: () => false, failed: () => false,
    restoreWhole: async req => { calls.push(req); },
  };
  const root = { localStorage: {}, AtokoreJournal: journal, items: [], buys: [], routines: [], navigator: {},
    console: { error() {} }, setTimeout, clearTimeout };
  vm.createContext(root); vm.runInContext(source, root);
  return { api: root.AtokoreDataSafety, calls };
}
const rawBackup = {app: 'atokore', data: {items: [], buys: [], routines: []}, photos: []};
for (const [name, file, expected] of [
  ['old untagged zero', {...rawBackup, format: 2}, 'unknown'],
  ['verified zero', {...rawBackup, format: 3, photoCount: 0, photoCompleteness: 'complete'}, 'complete'],
  ['mismatched count', {...rawBackup, format: 3, photoCount: 1, photoCompleteness: 'complete'}, 'unknown'],
  ['photo list omitted', {...rawBackup, format: 3, photos: undefined, photoCount: 0, photoCompleteness: 'complete'}, 'unknown'],
  ['deliberately partial', {app: 'atokore-partial-backup', format: 3, photoCompleteness: 'partial', backup: rawBackup}, 'partial'],
]) test('R66-C file format identifies ' + name, () => {
  const {api} = setup();
  assert.equal(api.parseBackup(JSON.stringify(file)).photoCompleteness, expected);
});
test('R66-C future format and malformed partial envelope refused before restore', () => {
  const {api} = setup();
  assert.throws(() => api.parseBackup(JSON.stringify({...rawBackup, format: 4})), /対応していません/);
  assert.throws(() => api.parseBackup(JSON.stringify({app: 'atokore-partial-backup', format: 3, photoCompleteness: 'complete'})), /対応していません/);
});

test('H64-2 (統括 case) the photo module is not loaded before a restore: refused, nothing committed', async () => {
  const s = setup();
  const data = { items: [{ id: 1, name: 'test', qty: 1, unit: '個' }], buys: [], routines: [] };
  const photos = [{ id: '1', name: 'test', unit: '個', jpeg: Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64') }];
  const p = { atob }; vm.createContext(p); vm.runInContext(photoSource, p);
  assert.equal(p.AtokoreProductPhotos.parsePhotos(photos, data.items).length, 1);   // a photo the module accepts
  const parsed = s.api.parseBackup(JSON.stringify({ app: 'atokore', format: 2, data, photos, history: [] }));
  assert.equal(await s.api.applyRestore(parsed, 10), false);
  assert.deepEqual(s.calls, []);
});
