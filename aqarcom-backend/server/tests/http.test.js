// Pure helper tests: no Express server or MongoDB connection needed.
// Supports the project's Jest runner and standalone `node --test tests/http.test.js`.
const test = global.test || require('node:test');
const assert = require('node:assert/strict');
const { asyncHandler, ok, created, pagination, pageMeta } = require('../src/utils/http');

function response() {
  return {
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('ok returns HTTP 200 with data and omits absent metadata', () => {
  const res = response();
  assert.equal(ok(res, []), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { success: true, data: [] });
});

test('ok includes supplied pagination metadata', () => {
  const res = response();
  const meta = { page: 1, limit: 20, total: 0, totalPages: 0 };
  ok(res, [], meta);
  assert.deepEqual(res.body, { success: true, data: [], meta });
});

test('created returns HTTP 201 and the created data', () => {
  const res = response();
  created(res, { id: 'example' });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body, { success: true, data: { id: 'example' } });
});

test('pagination defaults missing and nonnumeric values', () => {
  const expected = { page: 1, limit: 20, skip: 0 };
  assert.deepEqual(pagination({}), expected);
  assert.deepEqual(pagination({ page: 'bad', limit: 'bad' }), expected);
});

test('pagination clamps negative values and oversized limits', () => {
  assert.deepEqual(pagination({ page: '-2', limit: '-5' }), { page: 1, limit: 1, skip: 0 });
  assert.deepEqual(pagination({ page: '3', limit: '500' }), { page: 3, limit: 100, skip: 200 });
});

test('pagination uses custom defaults and limits to compute offsets', () => {
  assert.deepEqual(pagination({ page: '2' }, 10, 50), { page: 2, limit: 10, skip: 10 });
  assert.deepEqual(pagination({ page: '2', limit: '60' }, 10, 50), { page: 2, limit: 50, skip: 50 });
});

test('pageMeta rounds up partial pages and reports zero pages for empty results', () => {
  const page = { page: 2, limit: 20 };
  assert.deepEqual(pageMeta(page, 21), { ...page, total: 21, totalPages: 2 });
  assert.deepEqual(pageMeta(page, 0), { ...page, total: 0, totalPages: 0 });
});

test('asyncHandler forwards a rejected promise to Express next', async () => {
  const error = new Error('example');
  const received = [];
  await asyncHandler(async () => { throw error; })({}, {}, (err) => received.push(err));
  assert.deepEqual(received, [error]);
});

test('asyncHandler does not call next when the handler succeeds', async () => {
  const req = {};
  const res = response();
  let nextCalls = 0;
  await asyncHandler(async (actualReq, actualRes) => {
    assert.equal(actualReq, req);
    assert.equal(actualRes, res);
    ok(actualRes, 'done');
  })(req, res, () => { nextCalls += 1; });
  assert.equal(nextCalls, 0);
  assert.deepEqual(res.body, { success: true, data: 'done' });
});
