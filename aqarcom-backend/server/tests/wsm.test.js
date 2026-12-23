// Test the Node fallback independently of MongoDB and the Python scoring service.
// Compatible with Jest and `node --test tests/wsm.test.js`.
const test = global.test || require('node:test');
const assert = require('node:assert/strict');
const { rankBids } = require('../src/services/evaluation/wsm');

const bid = (id, price, duration, submittedAt = '2026-01-01T00:00:00.000Z') =>
  ({ id, price, duration, submittedAt });
const weights = { price: 60, duration: 40 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9);

test('normalizes cost criteria and assigns descending scores and ranks', () => {
  const result = rankBids([bid('A', 100000, 120), bid('B', 80000, 150), bid('C', 120000, 90)], weights);
  assert.deepEqual(result.map(x => [x.id, x.rank]), [['B', 1], ['C', 2], ['A', 3]]);
  close(result[0].normalizedPrice, 1);
  close(result[0].normalizedDuration, 0.6);
  close(result[0].score, 0.84);
  close(result[1].score, 0.8);
  close(result[2].score, 0.78);
});

test('equal scores prefer the cheaper bid even when submitted later', () => {
  const result = rankBids([bid('expensive', 200, 100), bid('cheap', 100, 200, '2026-01-01T00:05:00Z')], { price: 50, duration: 50 });
  close(result[0].score, result[1].score);
  assert.deepEqual(result.map(x => x.id), ['cheap', 'expensive']);
});

test('equal scores and prices prefer the earlier submission', () => {
  const result = rankBids([bid('late', 100, 20, '2026-01-01T00:05:00Z'), bid('early', 100, 20)], weights);
  assert.deepEqual(result.map(x => x.id), ['early', 'late']);
});

test('limits the shortlist to five by default and supports a custom limit', () => {
  const bids = Array.from({ length: 8 }, (_, i) => bid(String(i), 100 + i, 10 + i)).reverse();
  assert.deepEqual(rankBids(bids, weights).map(x => x.id), ['0', '1', '2', '3', '4']);
  assert.deepEqual(rankBids(bids, weights, 2).map(x => x.rank), [1, 2]);
});

test('supports price-only and duration-only weighting', () => {
  const bids = [bid('cheap', 100, 20), bid('fast', 200, 10)];
  assert.equal(rankBids(bids, { price: 100, duration: 0 })[0].id, 'cheap');
  assert.equal(rankBids(bids, { price: 0, duration: 100 })[0].id, 'fast');
});

test('returns an empty shortlist for an empty bid list', () => {
  assert.deepEqual(rankBids([], weights), []);
});

test('rejects invalid weight totals and nonpositive bid values', () => {
  assert.throws(() => rankBids([bid('A', 10, 5)], { price: 60, duration: 50 }), /weights must sum to 100/);
  for (const invalid of [bid('bad', 0, 5), bid('bad', 10, -1)]) {
    assert.throws(() => rankBids([invalid], weights), /invalid bid values for bad/);
  }
});

test('preserves input order and converts returned IDs and dates to strings', () => {
  const bids = [bid(2, 200, 20, new Date('2026-01-01T00:00:00Z')), bid(1, 100, 10)];
  const result = rankBids(bids, weights);
  assert.deepEqual(bids.map(x => x.id), [2, 1]);
  assert.equal(result[0].id, '1');
  assert.equal(result[1].submittedAt, '2026-01-01T00:00:00.000Z');
  assert.ok(bids[0].submittedAt instanceof Date);
});
