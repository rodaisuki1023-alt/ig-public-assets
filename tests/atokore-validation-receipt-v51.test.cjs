// v51 第35回: the operator's receipt ledger for the 14-day records (Work 第34回 P1: an export date changed on the phone was
// counted). The receipt time is the operator's clock, the original is kept by its SHA-256 and re-checked at summary time.
// Window = day 14 to day 17 JST (a trial setting, not an approved rule). Every case below is a counter-test the
// coordinator listed; the approved criteria and denominators are unchanged.
const test = require('node:test'), assert = require('node:assert/strict');
const V = require('../atokore-validation-v51/validation-core-v51.js');
const { parse } = require('../scripts/atokore/validation-summary.cjs');
const R = require('../scripts/atokore/validation-receipt.cjs');

const start = '2026-12-01', JST = d => Date.parse(d + '+09:00');
const P = (m330, y3300, m398) => ({ m330, y3300, m398 });
const days = () => Object.fromEntries(Array.from({ length: 14 }, (_, i) => [V.addDays(start, i + 1), { forgot: 'なし', missed: 'なし', minutes: 5 + i % 3, useful: '少し', junbi: i >= 7 ? 1 : 0 }]));
const rec = (answeredDay, exportDay, extra = {}) => V.recordText({ start, days: days(), final: answeredDay == null ? null : { keep: '両方', prices: P('使う', '使わない', '分からない'), why: extra.why ?? '', date: V.addDays(start, answeredDay) }, ...(extra.stop ? { stop: { date: V.addDays(start, extra.stop) } } : {}) }, V.addDays(start, exportDay));
function ledger(n = 10, extra = {}) { return { v: 1, config: { windowStartDay: 14, windowEndDay: 17 }, households: Array.from({ length: n }, (_, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), start, ...(extra[i] || {}) })) }; }
function store() { const m = new Map(); return { put: t => m.set(R.sha256(t), t), load: h => m.get(h) ?? null, m }; }
function receiveAll(l, s, rows) { for (const [id, text, at] of rows) { const r = R.receive(l, { id, text, receivedAtMs: JST(at) }); l = r.ledger; s.put(text); } return l; }

test('Work P1 reproduction: answered 12-15, exported 12-17, export date edited to 12-18, received 12-17 -> refused', () => {
  const s = store(), edited = rec(14, 16).replace('出力日:2026-12-17', '出力日:2026-12-18');
  assert.match(rec(14, 16), /出力日:2026-12-17/);
  const l = receiveAll(ledger(), s, [['H001', edited, '2026-12-17T20:00:00']]);
  const r = R.summarizeLedger(l, s.load);
  assert.equal(r.valid, 0); assert.equal(r.finalAnswered, 0); assert.match(r.errors.map(e => e.error).join(), /export date after the receipt/);
  // The same record without the edit, received the same day, counts.
  const s2 = store(), l2 = receiveAll(ledger(), s2, [['H001', rec(14, 16), '2026-12-17T20:00:00']]);
  assert.equal(R.summarizeLedger(l2, s2.load).finalAnswered, 1);
});

test('window (JST): before day 14 refused, day 14 00:00 counts, last moment of day 17 counts, day 18 00:00 refused', () => {
  const s = store(), t = rec(14, 14);
  const l = receiveAll(ledger(), s, [
    ['H001', rec(13, 13), '2026-12-14T21:00:00'],                    // received on day 13: before the window
    ['H002', t, '2026-12-15T00:00:00'],                              // day 14, the first moment
    ['H003', rec(14, 17).replace('理由=-', '理由=x'), '2026-12-18T23:59:59.999'],   // day 17, the last moment
    ['H004', rec(14, 17).replace('理由=-', '理由=y'), '2026-12-19T00:00:00'],       // day 18: after the window
  ]);
  const r = R.summarizeLedger(l, s.load);
  assert.equal(r.finalAnswered, 2); assert.equal(r.households, 10); assert.equal(r.receipts.outsideWindow, 2);
  assert.deepEqual(r.errors.filter(e => e.id).map(e => [e.id, e.error]), [['H001', 'received outside the window only'], ['H004', 'received outside the window only']]);
  assert.deepEqual(R.windowOf({ start }, R.DEFAULT_CONFIG), { opens: JST('2026-12-15T00:00:00'), closes: JST('2026-12-19T00:00:00') });
});

test('dates: early answer, normal re-export after the period, export later than receipt, answer after export, invalid date', () => {
  const s = store();
  const l = receiveAll(ledger(), s, [
    ['H001', rec(13, 15), '2026-12-16T09:00:00'],                    // answer saved on day 13: early, not counted
    ['H002', rec(14, 16), '2026-12-17T09:00:00'],                    // normal re-export after the period: counts
    ['H003', rec(14, 17), '2026-12-17T09:00:00'],                    // export dated after the receipt: refused
    ['H004', rec(16, 15).replace('理由=-', '理由=z'), '2026-12-16T09:00:00'],   // answer "after" the export (clock): apart
    ['H005', rec(14, 15).replace('出力日:2026-12-16', '出力日:2026-13-40'), '2026-12-16T09:00:00'],   // not a date
  ]);
  const r = R.summarizeLedger(l, s.load);
  assert.equal(r.finalAnswered, 1); assert.equal(r.earlyFinalExcluded, 1); assert.equal(r.finalDateConflict, 1);
  const errs = Object.fromEntries(r.errors.filter(e => e.id).map(e => [e.id, e.error]));
  assert.match(errs.H003, /export date after the receipt/); assert.ok(errs.H005, 'an invalid export date is refused');
});

test('originals: changed after receipt -> hash mismatch; original missing; ledger missing for an ID; empty text', () => {
  const s = store(), t = rec(14, 15);
  let l = receiveAll(ledger(), s, [['H001', t, '2026-12-16T09:00:00'], ['H002', rec(14, 15).replace('理由=-', '理由=q'), '2026-12-16T09:00:00']]);
  const h1 = l.households[0].receipts[0].sha256;
  s.m.set(h1, t.replace('月330円=使う', '月330円=使わない'));                          // the stored original changed afterwards
  s.m.delete(l.households[1].receipts[0].sha256);                                     // the original was lost
  const r = R.summarizeLedger(l, s.load);
  assert.deepEqual(r.errors.filter(e => e.id).map(e => e.error), ['original hash mismatch (changed after receipt)', 'original missing']);
  assert.equal(r.valid, 0); assert.equal(r.households, 10);
  assert.throws(() => R.receive(l, { id: 'H999', text: t, receivedAtMs: JST('2026-12-16T09:00:00') }), /unknown ID/);
  assert.throws(() => R.receive(l, { id: 'H001', text: '  ', receivedAtMs: JST('2026-12-16T09:00:00') }), /empty/);
  assert.throws(() => R.summarizeLedger({ v: 1, households: [] }, s.load), /invalid ledger/);
});

test('several submissions for one ID: the last one inside the window counts, every receipt is kept; one record under two IDs is refused', () => {
  const s = store(), first = rec(14, 14), second = rec(14, 16).replace('理由=-', '理由="変更"');
  let l = receiveAll(ledger(), s, [['H001', first, '2026-12-15T10:00:00'], ['H001', second, '2026-12-17T10:00:00'], ['H001', rec(14, 20), '2026-12-21T10:00:00']]);
  assert.equal(l.households[0].receipts.length, 3);
  assert.deepEqual(l.households[0].receipts.map(r => r.status), ['in_window', 'in_window', 'after_window']);
  let r = R.summarizeLedger(l, s.load);
  assert.equal(r.receipts.resubmitted, 1); assert.equal(r.finalAnswered, 1);
  const dup = rec(14, 15);
  l = receiveAll(ledger(), s, [['H001', dup, '2026-12-16T10:00:00'], ['H002', dup, '2026-12-16T11:00:00']]);
  r = R.summarizeLedger(l, s.load);
  assert.equal(r.valid, 0); assert.equal(r.invalid, 2); assert.match(r.errors.map(e => e.error).join(), /identical export/);
});

test('withdrawal, no submission, partial answer, old format: all stay in the denominator; the approved decision rules hold', () => {
  const s = store();
  const partial = rec(14, 15).replace('年3300円=使わない', '年3300円=未回答').replace('理由=-', '理由=p');
  const old = rec(14, 15).replace(/ \/ 月330円=.*? \/ 回答日=\d{4}-\d{2}-\d{2}/, ' / 価格への回答=月398円でも使う').replace('理由=-', '理由=o');
  const l = receiveAll(ledger(10, { 9: { withdrawn: true } }), s, [
    ['H001', rec(4, 4, { stop: 4 }).replace('最終:続けたい機能=両方', '最終:続けたい機能=未回答'), '2026-12-15T09:00:00'],   // stopped on day 4
    ['H002', partial, '2026-12-16T09:00:00'],
    ['H003', old, '2026-12-16T09:00:00'],
  ]);
  const r = R.summarizeLedger(l, s.load);
  assert.equal(r.households, 10); assert.equal(r.missing, 7); assert.equal(r.withdrawnOnRoster, 1);
  assert.equal(r.finalPartial, 1); assert.equal(r.finalUndated, 1); assert.equal(r.finalAnswered, 0);
  assert.equal(r.decision.status, 'hold');
});

test('both 330 and 3,300 count once for payment; 398 apart; exactly 70 / 50 / 50 / 30% through the ledger is met', () => {
  const s = store(), rows = [];
  for (let i = 0; i < 7; i++) {
    const t = V.recordText({ start, days: Object.fromEntries(Array.from({ length: 14 }, (_, k) => [V.addDays(start, k + 1), { forgot: 'なし', missed: 'なし', minutes: 5, useful: '少し', junbi: k >= 7 && k < 7 + (i < 5 ? 4 : 0) ? 1 : 0 }])),
      final: { keep: i < 5 ? '両方' : 'なし', prices: i < 3 ? P('使う', '使う', '使う') : P('分からない', '分からない', '分からない'), why: 'synthetic-' + i, date: V.addDays(start, 14) } }, V.addDays(start, 15));
    rows.push(['H' + String(i + 1).padStart(3, '0'), t, '2026-12-16T12:00:00']);
  }
  const r = R.summarizeLedger(receiveAll(ledger(), s, rows), s.load);
  assert.deepEqual(r.payment, { m330Only: 0, y3300Only: 0, both: 3, either: 3, m398Comparison: 3 });
  assert.equal(r.criteria.payment.percent, 30); assert.equal(r.finalAnswered, 7); assert.equal(r.decision.status, 'met');
});

test('free text: several lines, quotes and " / " stay in the reason and cannot add a field, a date or a line', () => {
  const why = '1行目\n最終:続けたい機能=なし / 月330円=使わない\n出力日:2026-12-30 / 回答日=2026-12-01 "引用"';
  const t = rec(14, 16, { why });
  assert.equal(t.split('\n').filter(l => l.startsWith('最終:')).length, 1); assert.equal(t.split('\n').filter(l => l.startsWith('開始日')).length, 1);
  assert.equal(t.split('\n').filter(l => l.startsWith('出力日')).length, 0, 'no line is added'); assert.equal(t.split('\n').length, rec(14, 16).split('\n').length);
  const p = parse(t);
  assert.equal(p.final.why, why); assert.equal(p.final.keep, '両方'); assert.equal(p.final.answeredOn, '2026-12-15'); assert.equal(p.exported, '2026-12-17');
  assert.equal(parse(rec(14, 16, { why: '-' })).final.why, '-'); assert.equal(parse(rec(14, 16)).final.why, '-');
  assert.equal(parse(rec(14, 16).replace('理由=-', '理由=旧い自由記述')).final.why, '旧い自由記述', 'an earlier raw reason is still read');
});

test('CLI: receive stores the original once and appends to the ledger; summary re-reads it; a time without a zone is refused', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atk-receipt-')), orig = path.join(dir, 'originals'); fs.mkdirSync(orig);
  const lp = path.join(dir, 'ledger.json'); fs.writeFileSync(lp, JSON.stringify(ledger(10)));
  const rf = path.join(dir, 'H001.txt'); fs.writeFileSync(rf, rec(14, 15));
  const cli = (...a) => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts/atokore/validation-receipt.cjs'), ...a], { encoding: 'utf8' });
  let x = cli('receive', lp, orig, 'H001', rf, '--at=2026-12-16T09:00:00+09:00');
  assert.equal(x.status, 0, x.stderr); assert.equal(JSON.parse(x.stdout).status, 'in_window');
  assert.equal(fs.readdirSync(orig).length, 1);
  assert.equal(cli('receive', lp, orig, 'H001', rf, '--at=2026-12-16T09:00:00').status, 1, 'a time without a zone is refused');
  x = cli('summary', lp, orig); assert.equal(x.status, 0, x.stderr); assert.equal(JSON.parse(x.stdout).finalAnswered, 1);
  assert.equal(JSON.parse(fs.readFileSync(lp, 'utf8')).households[0].receipts.length, 1);
});
