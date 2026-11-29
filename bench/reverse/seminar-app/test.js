'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

// Isolate data file for tests
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seminar-app-test-'));
process.env.DATA_FILE = path.join(tmpDir, 'books.json');
process.env.PORT = '0';

const rules = require('./rules');
const store = require('./store');

function section(name) {
  console.log(`\n== ${name} ==`);
}

// --- rules.js ---
section('rules');

assert.strictEqual(rules.canBorrow({ borrower: null }), true, 'null borrower => can borrow');
assert.strictEqual(rules.canBorrow({ borrower: undefined }), true, 'undefined borrower => can borrow');
assert.strictEqual(rules.canBorrow({ borrower: 'Alice' }), false, 'named borrower => cannot borrow');
assert.strictEqual(rules.canBorrow(null), false, 'null book => cannot borrow');
console.log('ok canBorrow');

assert.strictEqual(rules.dueDateFrom(new Date('2024-01-01')), '2024-01-15', '14 days after 2024-01-01');
assert.strictEqual(rules.dueDateFrom(new Date('2024-02-20')), '2024-03-05', 'crosses month boundary');
assert.strictEqual(rules.dueDateFrom(new Date('2024-12-25')), '2025-01-08', 'crosses year boundary');
console.log('ok dueDateFrom');

// --- store.js ---
section('store');
assert.deepStrictEqual(store.load(), [], 'empty when no file');
store.save([{ id: 'x', title: 't', author: 'a', borrower: null, dueDate: null }]);
const loaded = store.load();
assert.strictEqual(loaded.length, 1);
assert.strictEqual(loaded[0].id, 'x');
console.log('ok store roundtrip');

// reset store
store.save([]);

// --- server (integration) ---
section('server');

const server = require('./server');

function request(port, method, pathname, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathname,
      method,
      headers: Object.assign(
        { 'Content-Type': 'application/json' },
        data ? { 'Content-Length': Buffer.byteLength(data) } : {}
      )
    }, (res) => {
      let buf = '';
      res.on('data', (c) => { buf += c; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = buf ? JSON.parse(buf) : null; } catch (_) { parsed = buf; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  try {
    let res;

    res = await request(port, 'GET', '/api/books');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, []);
    console.log('ok GET /api/books empty');

    res = await request(port, 'POST', '/api/books', { title: 'リファクタリング', author: 'Martin Fowler' });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.title, 'リファクタリング');
    assert.strictEqual(res.body.borrower, null);
    assert.strictEqual(res.body.dueDate, null);
    assert.ok(res.body.id);
    const bookId = res.body.id;
    console.log('ok POST /api/books');

    res = await request(port, 'POST', '/api/books', { title: '', author: 'x' });
    assert.strictEqual(res.status, 400);
    console.log('ok POST /api/books validation');

    res = await request(port, 'POST', '/api/loans', { bookId, borrower: '山田' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.borrower, '山田');
    assert.match(res.body.dueDate, /^\d{4}-\d{2}-\d{2}$/);
    console.log('ok POST /api/loans');

    res = await request(port, 'POST', '/api/loans', { bookId, borrower: '佐藤' });
    assert.strictEqual(res.status, 409);
    assert.ok(res.body.error);
    console.log('ok POST /api/loans conflict');

    res = await request(port, 'POST', '/api/returns', { bookId });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.borrower, null);
    assert.strictEqual(res.body.dueDate, null);
    console.log('ok POST /api/returns');

    res = await request(port, 'POST', '/api/loans', { bookId, borrower: '鈴木' });
    assert.strictEqual(res.status, 200);
    console.log('ok re-borrow after return');

    res = await request(port, 'GET', '/');
    assert.strictEqual(res.status, 200);
    console.log('ok GET / serves index');

    res = await request(port, 'GET', '/add.html');
    assert.strictEqual(res.status, 200);
    console.log('ok GET /add.html');

    console.log('\nAll tests passed.');
  } catch (e) {
    console.error('TEST FAILED:', e);
    process.exitCode = 1;
  } finally {
    server.close();
  }
})();
