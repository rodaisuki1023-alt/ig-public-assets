// 第78回 (Muse R77 B2): the part of a stock name that tells it apart from other names starting with the same words.
// Only the words of the name, in their order: nothing abbreviated, invented or reordered.
const test = require('node:test');
const assert = require('node:assert/strict');
const { distinctTail } = require('../atokore-live-v125/polish-v44.js');

const NAMES = ['パンパース さらさらケア テープ 新生児 90枚', 'パンパース さらさらケア テープ 新生児 増量 114枚', 'パンパース さらさらケア テープ S 82枚', '牛乳'];

test('names sharing their first words split where they first differ', () => {
  // the shortest start shared with another name decides, so the size (新生児 / S) stays in the part shown whole
  assert.deepEqual(distinctTail(NAMES[0], NAMES), ['パンパース さらさらケア テープ ', '新生児 90枚']);
  assert.deepEqual(distinctTail(NAMES[1], NAMES), ['パンパース さらさらケア テープ ', '新生児 増量 114枚']);
  assert.deepEqual(distinctTail(NAMES[2], NAMES), ['パンパース さらさらケア テープ ', 'S 82枚']);
  // only one other name with the same start: the words after the shared four
  assert.deepEqual(distinctTail(NAMES[0], NAMES.slice(0, 2)), ['パンパース さらさらケア テープ 新生児 ', '90枚']);
});

test('the head and the tail together are the whole name, word for word', () => {
  for (const name of NAMES) {
    const r = distinctTail(name, NAMES); if (!r) continue;
    assert.equal((r[0] + r[1]).split(/\s+/).join(' '), name.split(/\s+/).join(' '));
  }
});

test('a name no other product shares, an identical name, or a name that is a prefix of another is not split', () => {
  assert.equal(distinctTail('牛乳', NAMES), null);
  assert.equal(distinctTail('卵', ['卵', '卵']), null);                         // the same name (no word differs)
  assert.equal(distinctTail('パンパース さらさらケア', ['パンパース さらさらケア', 'パンパース さらさらケア テープ']), null);
  assert.equal(distinctTail('', NAMES), null);
  assert.equal(distinctTail(undefined, NAMES), null);
  assert.equal(distinctTail('牛乳 1L', []), null);
});
