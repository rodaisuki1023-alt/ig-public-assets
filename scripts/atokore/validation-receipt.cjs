#!/usr/bin/env node
/* v51 第35回 (local operator tool; no network, no paid service, no real DB): the RECEIPT side of the 14-day demand
 * validation. The participant's phone writes its own dates (開始日・回答日・出力日) into the record text; those can be
 * changed on the phone. So the operator keeps a separate ledger:
 *   - per anonymous ID: the start date confirmed by the operator, day 14, the receipt window, withdrawal;
 *   - per receipt: the time the operator received it (the operator's own clock, never the text), the SHA-256 of the
 *     received original, and its status. Every re-submission is kept (history); the last one inside the window counts.
 * The originals are stored apart (originals/<sha256>.txt). At summary time each original is read again and its hash is
 * compared with the ledger, so a text changed AFTER it was received is refused.
 * What this cannot prove: that the dates the phone wrote are true (a phone clock can be changed before exporting), and
 * that the text was not changed BEFORE it was received. The window and the export-date check only narrow this; the
 * day-14 check-in (validation-package) is the human part.
 *
 * The window (day 14 to day 17, JST) is a TRIAL setting proposed by the coordinator, not an approved rule; it is in the
 * ledger's config and can be changed.
 *
 * Usage:
 *   node scripts/atokore/validation-receipt.cjs receive <ledger.json> <originals-dir> <ID> <record.txt> [--at=ISO-with-offset]
 *   node scripts/atokore/validation-receipt.cjs summary <ledger.json> <originals-dir>
 * ledger.json: {"v":1,"config":{"windowStartDay":14,"windowEndDay":17},"households":[{"id":"H001","start":"2026-12-01"}]}
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const V = require('../../atokore-validation-v51/validation-core-v51.js');
const { summarizeRoster } = require('./validation-roster-summary.cjs');

const JST = 9 * 3600000, DAY = 86400000, ID = /^H[0-9]{3,5}$/;
const DEFAULT_CONFIG = Object.freeze({ windowStartDay: 14, windowEndDay: 17 });
const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const jstDate = ms => new Date(ms + JST).toISOString().slice(0, 10);
const jstMidnight = day => Date.parse(day + 'T00:00:00Z') - JST;          // 00:00 JST of a YYYY-MM-DD

function config(ledger) {
  const c = { ...DEFAULT_CONFIG, ...(ledger?.config || {}) };
  if (![c.windowStartDay, c.windowEndDay].every(Number.isInteger) || c.windowStartDay < 14 || c.windowEndDay < c.windowStartDay || c.windowEndDay > 60) throw Error('invalid receipt window');
  return c;
}
function validLedger(ledger) {
  if (!ledger || ledger.v !== 1 || !Array.isArray(ledger.households) || !ledger.households.length) throw Error('invalid ledger');
  const ids = new Set();
  for (const h of ledger.households) {
    if (!h || !ID.test(h.id) || ids.has(h.id) || !V.isDay(h.start) || (h.withdrawn !== undefined && typeof h.withdrawn !== 'boolean')) throw Error('invalid or duplicate household in ledger');
    ids.add(h.id);
    for (const rc of h.receipts || []) if (!rc || !Number.isFinite(Date.parse(rc.receivedAt)) || !/^[0-9a-f]{64}$/.test(rc.sha256)) throw Error('invalid receipt in ledger: ' + h.id);
  }
  config(ledger);
  return ledger;
}
/** The window of one household: [00:00 JST of day windowStartDay, 00:00 JST of the day after windowEndDay). */
function windowOf(h, c) { return { opens: jstMidnight(V.addDays(h.start, c.windowStartDay)), closes: jstMidnight(V.addDays(h.start, c.windowEndDay + 1)) }; }
function statusAt(h, c, ms) { const w = windowOf(h, c); return ms < w.opens ? 'before_window' : ms >= w.closes ? 'after_window' : 'in_window'; }

/** Record one receipt. receivedAtMs is the operator's clock. Returns a NEW ledger and the receipt (the original is
 *  stored by the caller under its hash). Unknown IDs are refused: a text never creates a household. */
function receive(ledger, { id, text, receivedAtMs }) {
  validLedger(ledger);
  if (typeof text !== 'string' || !text.trim()) throw Error('empty record');
  if (!Number.isFinite(receivedAtMs)) throw Error('receipt time required');
  const c = config(ledger), h = ledger.households.find(x => x.id === id);
  if (!h) throw Error('unknown ID (not in the start ledger)');
  const receipt = { receivedAt: new Date(receivedAtMs).toISOString(), receivedOnJst: jstDate(receivedAtMs), sha256: sha256(text), bytes: Buffer.byteLength(text), status: statusAt(h, c, receivedAtMs) };
  const next = { ...ledger, households: ledger.households.map(x => x.id === id ? { ...x, receipts: [...(x.receipts || []), receipt] } : x) };
  return { ledger: next, receipt };
}

/** Build the submissions for summarizeRoster from the ledger: per household the LAST receipt inside the window, its
 *  original re-read through load(sha) and re-hashed. Everything refused is reported; the denominator is the ledger. */
function fromLedger(ledger, load) {
  validLedger(ledger);
  const c = config(ledger), submissions = [], issues = [];
  let resubmitted = 0, outsideWindow = 0;
  for (const h of ledger.households) {
    const receipts = h.receipts || [];
    if (receipts.length > 1) resubmitted++;
    const inWindow = receipts.filter(rc => statusAt(h, c, Date.parse(rc.receivedAt)) === 'in_window');
    outsideWindow += receipts.length - inWindow.length;
    if (!receipts.length) continue;                                                          // not submitted: stays in the denominator
    if (!inWindow.length) { issues.push({ id: h.id, error: 'received outside the window only' }); continue; }
    const rc = inWindow.reduce((a, b) => Date.parse(b.receivedAt) >= Date.parse(a.receivedAt) ? b : a);
    const text = load(rc.sha256);
    if (typeof text !== 'string') { issues.push({ id: h.id, error: 'original missing' }); continue; }
    if (sha256(text) !== rc.sha256) { issues.push({ id: h.id, error: 'original hash mismatch (changed after receipt)' }); continue; }
    submissions.push({ id: h.id, text, receivedOn: jstDate(Date.parse(rc.receivedAt)) });
  }
  return { submissions, issues, resubmitted, outsideWindow };
}

function summarizeLedger(ledger, load) {
  const f = fromLedger(ledger, load);
  const roster = ledger.households.map(h => ({ id: h.id, start: h.start, ...(h.withdrawn !== undefined ? { withdrawn: h.withdrawn } : {}) }));
  const s = summarizeRoster(roster, f.submissions);
  return { ...s, receipts: { resubmitted: f.resubmitted, outsideWindow: f.outsideWindow, refused: f.issues.length, window: config(ledger) }, errors: [...f.issues, ...s.errors] };
}

module.exports = { receive, fromLedger, summarizeLedger, windowOf, statusAt, jstDate, jstMidnight, sha256, DEFAULT_CONFIG };

if (require.main === module) {
  const [cmd, ledgerPath, dir, id, file] = process.argv.slice(2);
  const at = (process.argv.find(a => a.startsWith('--at=')) || '').slice(5);
  const readLedger = () => JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const load = sha => { try { return fs.readFileSync(path.join(dir, sha + '.txt'), 'utf8'); } catch (_) { return null; } };
  try {
    if (cmd === 'receive' && ledgerPath && dir && id && file) {
      const text = fs.readFileSync(file, 'utf8'), ms = at ? Date.parse(at) : Date.now();
      if (at && !/[+-]\d{2}:\d{2}$|Z$/.test(at)) throw Error('--at needs a time zone (e.g. +09:00)');
      const r = receive(readLedger(), { id, text, receivedAtMs: ms });
      const orig = path.join(dir, r.receipt.sha256 + '.txt');
      if (!fs.existsSync(orig)) fs.writeFileSync(orig, text, { flag: 'wx' });                  // an original is never overwritten
      const tmp = ledgerPath + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(r.ledger, null, 1) + '\n', { flag: 'wx' }); fs.renameSync(tmp, ledgerPath);
      console.log(JSON.stringify(r.receipt));
    } else if (cmd === 'summary' && ledgerPath && dir) {
      console.log(JSON.stringify(summarizeLedger(readLedger(), load), null, 2));
    } else { console.error('usage: validation-receipt.cjs receive <ledger.json> <originals-dir> <ID> <record.txt> [--at=ISO+09:00] | summary <ledger.json> <originals-dir>'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
