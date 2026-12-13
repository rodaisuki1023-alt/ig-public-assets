#!/usr/bin/env node
/* v51 第18回 → 第21回 (local): reads the 14-day record text that participants copy from the record page (recordText of
 * atokore-validation-v51). No network, no personal data: the texts hold counts and answers only.
 *
 * 第21回: this file is the parser only. The totals are made by scripts/atokore/validation-roster-summary.cjs, whose
 * denominator is the anonymous start roster (JSON, IDs H001…, start date, optional withdrawn), so that a household that
 * sent nothing still counts. The 第20回 CSV-ledger totals (summarize/readLedger/check here) were retired in favour of
 * that single entry: two aggregators with different rules would give two answers. No participant data existed, so
 * nothing needs migrating; a CSV ledger is refused with this explanation.
 */
// 第30回 (統括 7273120964): three separate price questions, each answered 使う / 使わない / 分からない (or left 未回答).
// 月330円 and 年3,300円 are the new candidates (tax included, per household); 年3,300円 (= 275円/月) is never treated as
// the same answer as 月330円. 月398円 is a comparison only. Records made with the earlier single question keep their
// answer in LEGACY_PRICE and are counted apart, never in the new-price indicators.
const ANSWERS = ['使う', '使わない', '分からない'];
const PRICE_KEYS = ['m330', 'y3300', 'm398'];
const LEGACY_PRICE = ['月298円なら使う', '月398円でも使う', '年3980円なら使う', '月330円なら使う', '年3300円なら使う', '無料なら使う', '使わない'];
// Provisional (the owner fixes them before the start). payment = 月330円 or 年3,300円 (a household counts once);
// seeOff = explicitly free only or no use. Below MIN_HOUSEHOLDS started, or with too few final answers, the result is
// "hold": a small or thin sample checks a hypothesis and decides nothing.
const THRESHOLDS = { continuation: 0.5, value: 0.5, payment: 0.3, seeOff: 0.7 };
const DECISION = { minHouseholds: 10, minFinalAnswerRate: 0.7 };
const num = s => (s == null || s === '-' || s === '未回答' ? null : Number(s));

function parse(text) {
  const r = { started: false, stopped: null, weeks: {}, final: {}, pre: {}, days: [], today: null };
  for (const l of String(text).split(/\r?\n/)) {
    let m;
    if ((m = l.match(/^開始日（0日目）:(\d{4}-\d{2}-\d{2}) .*今日:(\S+)(?: \/ 出力日:(\d{4}-\d{2}-\d{2}))?$/))) { r.started = true; r.start = m[1]; r.today = m[2]; r.exported = m[3] || null; }
    else if ((m = l.match(/^事前:今の準備=(.*?) \/ 準備の分=(.*?) \/ 直近2週の忘れ物=(.*?) \/ 直近2週の買い忘れ=(.*)$/))) r.pre = { how: m[1], minutes: num(m[2]), forgot: m[3], missed: m[4] };
    else if ((m = l.match(/^(\d+)日目 (\S+) \/ 準備画面:(\d+)回 \/ 補充画面:(\d+)回 \/ 買い物候補へ:(\d+)件 \/ 忘れ物:(\S+) \/ 買い忘れ:(\S+) \/ 準備の分:(\S*) \/ 役立ち:(\S+)$/))) {
      r.days.push({ n: +m[1], date: m[2], junbi: +m[3], hoju: +m[4], added: +m[5], forgot: m[6], missed: m[7], minutes: m[8] === '' ? null : num(m[8]), useful: m[9] });
    }
    else if ((m = l.match(/^(1〜7日目|8〜14日目)[^:]*: 経過(\d+)日中 回答(\d+)日・未回答(\d+)日・登園なし(\d+)日 \/ 準備画面を使った日(\d+)日（(\d+)回） \/ 補充画面を使った日(\d+)日（(\d+)回） \/ 忘れ物あり(\d+)日 \/ 買い忘れあり(\d+)日 \/ 準備の分の中央値(\S+)（(\d+)日分）/))) {
      r.weeks[m[1] === '1〜7日目' ? 1 : 2] = { days: +m[2], answered: +m[3], unanswered: +m[4], noSchool: +m[5], junbiDays: +m[6], junbiOpens: +m[7], hojuDays: +m[8], hojuOpens: +m[9], forgotDays: +m[10], missedDays: +m[11], minutesMedian: num(m[12]), minutesDays: +m[13] };
    }
    else if ((m = l.match(/^途中でやめた:(\d+)日目(?:（(.*)）)?/))) r.stopped = { day: +m[1], reason: m[2] || null };
    // 第32回: 回答日 (the day the final answer was saved). A line without it (第30〜31回 format) has answeredOn null.
    else if ((m = l.match(/^最終:続けたい機能=(.*?) \/ 月330円=(.*?) \/ 年3300円=(.*?) \/ 月398円=(.*?)(?: \/ 回答日=(\d{4}-\d{2}-\d{2}|未回答))? \/ 理由=(.*)$/))) r.final = { keep: m[1], prices: { m330: m[2], y3300: m[3], m398: m[4] }, answeredOn: m[5] && m[5] !== '未回答' ? m[5] : null, why: m[6] };
    else if ((m = l.match(/^最終:続けたい機能=(.*?) \/ 価格への回答=(.*?) \/ 理由=(.*)$/))) r.final = { keep: m[1], legacyPrice: m[2], why: m[3] };
  }
  // 第35回: 理由 is a JSON string (new records) or raw text (earlier records); '-' means none.
  if (r.final && typeof r.final.why === 'string' && r.final.why.startsWith('"')) { try { const w = JSON.parse(r.final.why); r.final.why = typeof w === 'string' ? w.slice(0, 200) : '-'; } catch (_) { r.final.why = '(読めない理由)'; } }
  return r;
}

if (require.main === module) {
  console.error('Use scripts/atokore/validation-roster-summary.cjs <started.json> <records-dir>: the start roster fixes the denominator.\n' +
    '(The 第20回 CSV ledger was retired in 第21回; write the roster as JSON: [{"id":"H001","start":"YYYY-MM-DD"}, …].)');
  process.exit(2);
}
module.exports = { parse, THRESHOLDS, DECISION, ANSWERS, PRICE_KEYS, LEGACY_PRICE };
