'use strict';

const DAY_MS = 86400000;
const positiveQuantity = value => Number.isFinite(value) && value >= 0;

function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
    ? time / DAY_MS : NaN;
}

// Sandbox only. Each non-overlapping interval needs two observed amounts and a confirmed,
// complete ledger of changes between them. A purchase by itself carries no usage signal.
function suggestDailyUse(intervals, { today, productId, size, unit } = {}) {
  const unknown = reason => ({ status: 'unknown', reason });
  const end = dayNumber(today);
  if (!Array.isArray(intervals) || intervals.length < 3 || !Number.isFinite(end) ||
      typeof productId !== 'string' || !productId || typeof size !== 'string' || !size ||
      typeof unit !== 'string' || !unit) return unknown('insufficient');

  let previousEnd = -Infinity;
  const rates = [];
  for (const row of intervals) {
    if (!row || row.productId !== productId || row.size !== size || row.unit !== unit ||
        row.complete !== true || row.otherAdjustments !== false) return unknown('unverified');
    const start = dayNumber(row.from);
    const finish = dayNumber(row.to);
    const duration = finish - start;
    if (!Number.isFinite(duration) || duration < 3 || duration > 21 || start < previousEnd ||
        finish > end || !positiveQuantity(row.open) || !positiveQuantity(row.close) ||
        !positiveQuantity(row.purchased)) return unknown('unverified');
    const rate = (row.open + row.purchased - row.close) / duration;
    if (!Number.isFinite(rate) || rate < 0.01) return unknown('unverified');
    previousEnd = finish;
    rates.push(rate);
  }
  if (end - previousEnd > 14) return unknown('stale');
  rates.sort((first, second) => first - second);
  const center = Math.floor(rates.length / 2);
  const median = rates.length % 2 ? rates[center] : (rates[center - 1] + rates[center]) / 2;
  if ((rates.at(-1) - rates[0]) / median > 0.35) return unknown('unstable');
  return { status: 'suggestion', perDay: Math.round(median * 100) / 100, intervals: rates.length };
}

module.exports = { suggestDailyUse };
