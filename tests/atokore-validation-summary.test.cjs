// v51 第18回 → 第21回: the record text is read back exactly (parser), and the roster totals keep what 第20回 added
// (final-answer distribution over the whole roster, answering rate). Roster rules themselves: atokore-validation-roster.test.cjs.
const test = require('node:test'), assert = require('node:assert/strict'), { spawnSync } = require('node:child_process'), path = require('node:path');
const V = require('../atokore-validation-v51/validation-core-v51.js');
const { parse } = require('../scripts/atokore/validation-summary.cjs');
const { summarizeRoster } = require('../scripts/atokore/validation-roster-summary.cjs');

const start = '2026-12-01';
function household({ week2Junbi = 0, week2Hoju = 0, hojuFrom = 1, forgot1 = 0, keep, price, prices, stopAt, unanswered2 = 0, answeredOn = V.addDays(start, 14) }) {
  const days = {};
  for (let i = 1; i <= 14; i++) {
    const d = { forgot: 'なし', missed: 'なし', minutes: i <= 7 ? 10 : 6, useful: '少し' };
    if (i <= 7 && i <= forgot1) d.forgot = 'あり';
    if (i >= 8 && i - 7 <= week2Junbi) d.junbi = 1;
    if (i >= 8 && i - 7 >= hojuFrom && i - 7 < hojuFrom + week2Hoju) d.hoju = 2;
    days[V.addDays(start, i)] = i >= 15 - unanswered2 ? {} : d;
  }
  return V.recordText({ v: 2, start, pre: { how: '紙', forgot: '1〜2回', missed: '0回', minutes: 15 }, stop: stopAt ? { date: V.addDays(start, stopAt), reason: '忙しい' } : null, days,
    final: keep ? (prices ? { keep, prices, why: '-', date: answeredOn } : { keep, price, why: '-' }) : null }, '2026-12-20');   // 第32回: the saved date (day 14 by default)
}

test('parser: a record text is read back exactly, day lines included', () => {
  const r = parse(household({ week2Junbi: 5, week2Hoju: 2, forgot1: 2, keep: '両方', price: '月298円なら使う' }));
  assert.equal(r.started, true); assert.equal(r.start, start); assert.equal(r.today, '期間終了');
  assert.equal(r.days.length, 14);
  assert.deepEqual(r.days[8], { n: 9, date: '2026-12-10', junbi: 1, hoju: 2, added: 0, forgot: 'なし', missed: 'なし', minutes: 6, useful: '少し' });
  assert.deepEqual([r.weeks[1].forgotDays, r.weeks[2].junbiDays, r.weeks[2].hojuDays], [2, 5, 2]);
  assert.deepEqual(r.final, { keep: '両方', legacyPrice: '月298円なら使う', why: '-' }, 'the earlier single question is read as a legacy answer');
  const n = parse(household({ keep: '準備', prices: { m330: '使う', y3300: '分からない', m398: '使わない' } }));
  assert.deepEqual(n.final, { keep: '準備', prices: { m330: '使う', y3300: '分からない', m398: '使わない' }, answeredOn: '2026-12-15', why: '-' });
  assert.deepEqual(parse(household({})).final, { keep: '未回答', prices: { m330: '未回答', y3300: '未回答', m398: '未回答' }, answeredOn: null, why: '-' }, 'no answer yet: the new line');
  assert.deepEqual(parse(household({ stopAt: 4 })).stopped, { day: 4, reason: '忙しい' });
  assert.equal(parse('関係のない文章').started, false);
});

test('roster totals keep the 第20回 additions; 第30回: earlier single-question answers are listed apart and never counted as the new price', () => {
  const roster = ['H001', 'H002', 'H003', 'H004', 'H005'].map(id => ({ id, start }));
  const r = summarizeRoster(roster, [
    { id: 'H001', text: household({ week2Junbi: 5, keep: '両方', price: '月298円なら使う' }) },
    { id: 'H002', text: household({ week2Junbi: 2, week2Hoju: 3, hojuFrom: 4, keep: '補充', price: '年3980円なら使う' }) },   // 2 + 3 distinct days
    { id: 'H003', text: household({ week2Junbi: 1, keep: 'なし', price: '無料なら使う', unanswered2: 2 }) },
    // H004 and H005 sent nothing
  ]);
  assert.equal(r.households, 5); assert.equal(r.valid, 3); assert.equal(r.missing, 2);
  assert.deepEqual(r.criteria.continuation, { count: 2, of: 5, percent: 40, threshold: 50, met: false });
  assert.deepEqual(r.criteria.payment, { count: 0, of: 5, percent: 0, threshold: 30, met: false }, 'legacy answers are not the new price');
  assert.deepEqual(r.legacyPrice, { households: 3, answers: { 月298円なら使う: 1, 年3980円なら使う: 1, 無料なら使う: 1 } });
  assert.deepEqual(r.prices.m330, { 使う: 0, 使わない: 0, 分からない: 0, 旧形式で回答: 3, '未回答・未提出': 2 });
  assert.equal(r.decision.status, 'hold');
  assert.deepEqual(r.keep, { 準備: 0, 補充: 0, 両方: 0, なし: 0, '未回答・未提出': 5 }, '第32回: answers without a saved date are not counted');
  assert.equal(r.finalUndated, 3);
  assert.deepEqual(r.answering.week1, { answeredDays: 21, days: 21, percent: 100 });
  assert.deepEqual(r.answering.week2, { answeredDays: 19, days: 21, percent: 90.5 });
  assert.deepEqual([r.featureUse.prep4days, r.featureUse.refill4days, r.featureUse.either4DistinctDays], [1, 0, 2]);
});

test('the retired CSV ledger is refused with the way forward; the parser module has no totals CLI', () => {
  const root = path.join(__dirname, '..');
  const a = spawnSync(process.execPath, [path.join(root, 'scripts/atokore/validation-roster-summary.cjs'), 'ledger.csv', '.'], { encoding: 'utf8' });
  assert.equal(a.status, 2); assert.match(a.stderr, /JSON.*CSV ledger was retired/);
  const b = spawnSync(process.execPath, [path.join(root, 'scripts/atokore/validation-summary.cjs')], { encoding: 'utf8' });
  assert.equal(b.status, 2); assert.match(b.stderr, /validation-roster-summary\.cjs/);
});

// 第30回 (統括 7273120964): 月330円 and 年3,300円 are counted apart; "either" counts a household once; 398 is a comparison.
const P = (m330, y3300, m398) => ({ m330, y3300, m398 });
function roster(n) { return Array.from({ length: n }, (_, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), start })); }

test('第30回: monthly 330 and yearly 3,300 separately, "either" once per household, 398 only as a comparison; all over the started roster', () => {
  const texts = [
    household({ week2Junbi: 5, keep: '両方', prices: P('使う', '使う', '使う') }),      // both: counted once
    household({ week2Junbi: 5, keep: '準備', prices: P('使う', '使わない', '使わない') }),
    household({ week2Junbi: 4, keep: '補充', prices: P('使わない', '使う', '分からない') }),
    household({ week2Junbi: 1, keep: 'なし', prices: P('使わない', '使わない', '使わない') }), // no use
    household({ week2Junbi: 2, keep: '準備', prices: P('使わない', '使わない', '使わない') }), // free only
    household({ week2Junbi: 4, keep: '準備', prices: P('分からない', '分からない', '分からない') }),
    household({ week2Junbi: 0, stopAt: 3 }),                                             // stopped, no final answer
    household({ week2Junbi: 5, keep: '両方', price: '月398円でも使う' }),                 // earlier question: apart
  ];
  const r = summarizeRoster(roster(10), texts.map((text, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), text })));   // H009, H010 sent nothing
  assert.equal(r.households, 10); assert.equal(r.missing, 2); assert.equal(r.stopped, 1);
  assert.deepEqual(r.payment, { m330Only: 1, y3300Only: 1, both: 1, either: 3, m398Comparison: 1 });
  assert.deepEqual(r.criteria.payment, { count: 3, of: 10, percent: 30, threshold: 30, met: true });
  assert.deepEqual(r.criteria.seeOff, { count: 2, of: 10, percent: 20, threshold: 70, met: false });
  assert.deepEqual(r.prices.m330, { 使う: 2, 使わない: 3, 分からない: 1, 旧形式で回答: 1, '未回答・未提出': 3 });
  assert.deepEqual(r.prices.y3300, { 使う: 2, 使わない: 3, 分からない: 1, 旧形式で回答: 1, '未回答・未提出': 3 });
  assert.deepEqual(r.legacyPrice, { households: 1, answers: { 月398円でも使う: 1 } });
  assert.equal(r.finalAnswered, 6);
  assert.deepEqual(r.decision, { status: 'hold', reasons: ['final answers (new questions) 6/10 < 70%'] }, 'too few final answers: hold');
});

test('第30回: the decision — hold under 10 households; review when free-only / no-use reaches 70%; met when all three criteria pass', () => {
  const answered = (prices, keep = '両方', week2Junbi = 5) => household({ week2Junbi, keep, prices });
  const go = Array.from({ length: 10 }, (_, i) => answered(i < 3 ? P('使う', '分からない', '使わない') : P('分からない', '分からない', '分からない')));
  const met = summarizeRoster(roster(10), go.map((text, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), text: text.replace('2026-12-01', '2026-12-01') })));
  assert.equal(met.valid, 0, 'identical texts under different IDs are refused (the 第20回 rule), so build distinct ones');
  const distinct = Array.from({ length: 10 }, (_, i) => household({ week2Junbi: 4 + (i % 4), forgot1: i % 3, keep: '両方', prices: i < 3 ? P('使う', '分からない', '使わない') : P('分からない', '分からない', '分からない') }))
    .map((text, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), text: text.replace('理由=-', '理由=' + i) }));
  const ok = summarizeRoster(roster(10), distinct);
  assert.equal(ok.valid, 10); assert.deepEqual(ok.decision, { status: 'met', reasons: [] });
  const few = summarizeRoster(roster(9), distinct.slice(0, 9));
  assert.equal(few.decision.status, 'hold'); assert.match(few.decision.reasons[0], /started households 9 < 10/);
  const off = Array.from({ length: 10 }, (_, i) => household({ week2Junbi: i % 5, forgot1: i % 3, keep: i < 4 ? 'なし' : '準備', prices: i < 7 ? P('使わない', '使わない', '使わない') : P('使う', '使う', '使う') }))
    .map((text, i) => ({ id: 'H' + String(i + 1).padStart(3, '0'), text: text.replace('理由=-', '理由=' + i) }));
  const rv = summarizeRoster(roster(10), off);
  assert.equal(rv.criteria.seeOff.count, 7); assert.equal(rv.decision.status, 'review');
});

test('第30回: an unknown price answer makes the record invalid (kept in the denominator, reported)', () => {
  const bad = household({ keep: '両方', prices: P('使う', 'たぶん', '使わない') });
  const r = summarizeRoster(roster(2), [{ id: 'H001', text: bad }]);
  assert.equal(r.valid, 0); assert.equal(r.invalid, 1); assert.equal(r.households, 2); assert.match(r.errors[0].error, /invalid final answers/);
});


test('第31回: early final answers are not counted; day 14 is eligible; early withdrawal stays in the denominator', () => {
  const final=d=>({keep:'両方',prices:P('使う','使う','使う'),date:V.addDays(start,d)});
  const records=[
    V.recordText({start,days:{},final:final(9)}, V.addDays(start,9)),
    V.recordText({start,days:{},stop:{date:V.addDays(start,9)},final:final(15)}, V.addDays(start,15)),
    V.recordText({start,days:{},final:final(14)}, V.addDays(start,14))
  ].map((text,i)=>({id:'H00'+(i+1),text}));
  const r=summarizeRoster(roster(10),records);
  assert.equal(r.households,10); assert.equal(r.valid,3); assert.equal(r.earlyFinalExcluded,2);
  assert.equal(r.finalAnswered,1); assert.equal(r.payment.either,1); assert.equal(r.criteria.value.count,1);
  assert.equal(r.stopped,1); assert.equal(r.decision.status,'hold');
});

test('第31回: exactly 70% final response, 50% continuation and value, 30% payment passes the approved boundaries',()=>{
 const texts=Array.from({length:7},(_,i)=>household({week2Junbi:i<5?4:0,keep:i<5?'両方':'なし',prices:i<3?P('使う','分からない','使わない'):P('分からない','分からない','分からない')}));
 const rows=texts.map((text,i)=>({id:'H00'+(i+1),text:text.replace('理由=-','理由=synthetic-'+i)}));
 const r=summarizeRoster(roster(10),rows);
 assert.equal(r.finalAnswered,7); assert.equal(r.criteria.continuation.percent,50); assert.equal(r.criteria.value.percent,50); assert.equal(r.criteria.payment.percent,30);
 assert.equal(r.decision.status,'met'); assert.equal(summarizeRoster(roster(10),rows.slice(0,6)).decision.status,'hold');
});

// 第32回: the final answer counts only if it was SAVED on day 14 or later and not after the export date. An early answer
// does not become valid by exporting again later; an undated (第30〜31回) answer and contradictory dates are counted apart.
test('第32回: saved date — an answer saved on day 13 stays early even when exported on day 20; day 14 counts; undated and clock-changed answers are apart', () => {
  const at = (answeredDay, exportDay, extra = {}) => V.recordText({ start, days: {}, final: { keep: '両方', prices: P('使う', '使わない', '使わない'), date: answeredDay == null ? undefined : V.addDays(start, answeredDay) }, ...extra }, V.addDays(start, exportDay));
  const rows = [
    at(13, 20),                                                                  // saved early, re-exported later: still early
    at(14, 14),                                                                  // saved on day 14: counts
    at(16, 20),                                                                  // saved after the period: counts
    at(null, 20),                                                                // no saved date
    at(14, 20).replace(' / 回答日=' + V.addDays(start, 14), ''),                   // 第30〜31回 line without 回答日
    at(21, 20),                                                                  // saved "after" the export: clock changed
    at(14, 20, { stop: { date: V.addDays(start, 10) } }),                         // stopped on day 10: early, whatever the date
  ].map((text, i) => ({ id: 'H00' + (i + 1), text: text.replace('理由=-', '理由=' + i) }));
  const r = summarizeRoster(roster(10), rows);
  assert.equal(r.valid, 7); assert.equal(r.households, 10);
  assert.equal(r.finalAnswered, 2);
  assert.equal(r.payment.either, 2);
  assert.deepEqual([r.earlyFinalExcluded, r.finalUndated, r.finalDateConflict], [2, 2, 1]);
  assert.equal(r.decision.status, 'hold');
  assert.match(at(14, 20), /今日:期間終了 \/ 出力日:2026-12-21$/m);
  assert.match(at(14, 20), /回答日=2026-12-15 \/ 理由=-/);
});

test('第32回: an export date that does not match the day shown is refused (edited text or changed clock); the household stays in the denominator', () => {
  const good = V.recordText({ start, days: {}, final: null }, V.addDays(start, 9));
  const edited = good.replace('出力日:' + V.addDays(start, 9), '出力日:' + V.addDays(start, 12));
  const r = summarizeRoster(roster(2), [{ id: 'H001', text: edited }, { id: 'H002', text: good.replace('理由=-', '理由=x') }]);
  assert.equal(r.invalid, 1); assert.match(r.errors[0].error, /export date/); assert.equal(r.households, 2); assert.equal(r.valid, 1);
  const before = V.recordText({ start, days: {}, final: null }, V.addDays(start, 20)).replace('出力日:' + V.addDays(start, 20), '出力日:' + V.addDays(start, 13));
  assert.equal(summarizeRoster(roster(1), [{ id: 'H001', text: before }]).invalid, 1, '期間終了 shown with an export date inside the period');
});
