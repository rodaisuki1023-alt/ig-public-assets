// 第59回 (independent UX findings on the backup / recovery sheet and the save warning). Synthetic data, JSDOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = path.resolve(__dirname, '../atokore-live-v125/data-safety-v19.js');
const empty = () => ({ items: [], buys: [], routines: [] });

function screen(t, setup = () => {}) {
  const dom = new JSDOM('<body><section id="pg-premium"><div class="section"></div></section><div id="modal" class="modal"><div id="sheet"></div></div></body>',
    { url: 'https://example.invalid/', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.eval('var items = [], buys = [], routines = [];');
  w.localStorage.setItem('atokoreTrialV4', JSON.stringify(empty()));
  w.openM = () => w.document.getElementById('modal').classList.add('on');
  w.closeM = () => w.document.getElementById('modal').classList.remove('on');
  w.AtokoreConfirm = { ask: async () => true };
  setup(w);
  w.eval(fs.readFileSync(source, 'utf8'));
  return w;
}
const recoveryJournal = w => { w.AtokoreJournal = { failed: () => true, committedRev: () => null, capture: () => false }; };

test('while the data is locked, restore is refused before the file picker opens, with the reason', t => {
  const w = screen(t, w => { w.__atokoreStorageLock = true; });
  w.atkOpenBackup();
  const pick = [...w.document.querySelectorAll('#sheet button')].find(b => b.textContent === 'バックアップから復元');
  assert.equal(pick.disabled, true);
  assert.match(w.document.querySelector('#sheet').textContent, /いまは復元できません|保存を止めています/);
});

test('an error warning stays until closed; information still fades', t => {
  const delays = [];
  const w = screen(t, w => { const real = w.setTimeout.bind(w); w.setTimeout = (fn, ms, ...a) => { delays.push(ms); return real(fn, ms, ...a); }; });
  w.AtokoreDataSafety.notify('テストの保存エラー', 'error');
  const node = w.document.getElementById('atkSafetyBanner');
  assert.ok(node.classList.contains('on'));
  assert.deepEqual(delays.filter(ms => ms >= 1000), [], 'no timer hides an error');
  w.AtokoreDataSafety.notify('テストのお知らせ', 'info');
  assert.deepEqual(delays.filter(ms => ms >= 1000), [4500], 'information fades after 4.5 s');
});

test('when the save order is unknown, the warning offers the recovery steps and opens the sheet', t => {
  const w = screen(t, recoveryJournal);
  w.AtokoreDataSafety.notify('この端末の保存領域を開けないため、変更を保存できません。', 'error');
  const action = w.document.querySelector('#atkSafetyBanner .atk-safety-action');
  assert.equal(action.hidden, false);
  assert.equal(action.textContent, '復旧の手順を開く');
  action.click();
  assert.ok(w.document.getElementById('modal').classList.contains('on'));
  assert.ok(w.document.querySelector('#sheet .atk-recovery-title'));
});

test('a plain save error without a recovery need keeps only 「閉じる」', t => {
  const w = screen(t);
  w.AtokoreDataSafety.notify('テストの保存エラー', 'error');
  assert.equal(w.document.querySelector('#atkSafetyBanner .atk-safety-action').hidden, true);
});

test('the recovery sheet reads in order: title, why, where and what, the button, its own result; the normal backup after, disabled', t => {
  const w = screen(t, recoveryJournal);
  w.atkOpenBackup();
  const sheet = w.document.getElementById('sheet');
  const order = [...sheet.children].map(n => n.className || n.tagName);
  const at = c => order.findIndex(x => String(x).includes(c));
  assert.ok(at('atk-recovery-title') < at('atk-recovery-save'), order.join(' '));
  assert.ok(at('atk-recovery-save') < at('atk-recovery-status'));
  assert.ok(at('atk-recovery-status') < at('atk-backup-normal-title'));
  assert.ok(at('atk-backup-normal-title') < at('atk-backup-primary') || order.filter(x => String(x) === 'atk-backup-primary').length === 1);
  const normal = [...sheet.querySelectorAll('button')].find(b => b.textContent === 'バックアップファイルを保存');
  assert.equal(normal.disabled, true);
  assert.match(sheet.textContent, /保存先：この端末の「ファイル」/);
  const modal = w.document.getElementById('modal');
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  // 第61回 (Muse B-1): while saving is stopped the dialog is named after the recovery (not the backup), with its reason.
  assert.equal(w.document.getElementById(modal.getAttribute('aria-labelledby')).textContent, '保存の確認が必要です');
  assert.match(w.document.getElementById(modal.getAttribute('aria-describedby')).textContent, /データは消えていません/);
  assert.equal(w.document.activeElement, w.document.getElementById(modal.getAttribute('aria-labelledby')));
});

test('closing the sheet removes the dialog marks and gives the focus back to the control that opened it', async t => {
  const w = screen(t);
  const opener = w.document.createElement('button'); opener.id = 'opener'; w.document.body.append(opener); opener.focus();
  w.atkOpenBackup();
  assert.notEqual(w.document.activeElement, opener);
  w.closeM();
  await new Promise(r => setTimeout(r, 0));
  const modal = w.document.getElementById('modal');
  assert.equal(modal.getAttribute('role'), null);
  assert.equal(w.document.activeElement, opener);
});
