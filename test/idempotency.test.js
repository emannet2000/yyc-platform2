// Tests for once() from shared/backend/idempotency.js — requires a live DB.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yyc-idempotency-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH:  path.join(tmp, 'db', 'yyc.db'),
  UPLOAD_DIR: path.join(tmp, 'uploads'),
  GEO_OFFLINE: '1',
  SMTP_HOST: '',
  TWILIO_ACCOUNT_SID: '',
  TWILIO_AUTH_TOKEN: '',
  TWILIO_FROM: '',
  BACKUP_S3_BUCKET: '',
});

let db, once;
let n = 0;
// Unique key generator — append an ever-increasing counter so tests are independent.
const uid = (prefix = 'k') => `${prefix}-${++n}-${Math.random().toString(36).slice(2)}`.slice(0, 120).padEnd(16, '0');

before(async () => {
  execFileSync(process.execPath, ['shared/scripts/migrate.js'], {env: process.env, stdio: 'pipe'});
  ({db}   = await import('../shared/backend/db/index.js'));
  ({once} = await import('../shared/backend/idempotency.js'));
  // Insert a test user so the foreign-key constraint on action_receipts is satisfied.
  db.prepare('INSERT OR IGNORE INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)')
    .run('idem-user-1', 'store', 'Idem User', 'idem@test.test', 'unused');
  db.prepare('INSERT OR IGNORE INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)')
    .run('idem-user-2', 'store', 'Idem User 2', 'idem2@test.test', 'unused');
  db.prepare('INSERT OR IGNORE INTO stores(id) VALUES(?)').run('idem-user-1');
  db.prepare('INSERT OR IGNORE INTO stores(id) VALUES(?)').run('idem-user-2');
});

after(async () => {
  await new Promise(r => setTimeout(r, 100));
  db.close();
  fs.rmSync(tmp, {recursive: true, force: true});
});

const actor1 = {id: 'idem-user-1', role: 'store'};
const actor2 = {id: 'idem-user-2', role: 'store'};

// ---------------------------------------------------------------------------
// 1. No key → fn() called directly, no receipt saved
// ---------------------------------------------------------------------------
test('no key: fn() is called and no receipt is saved', () => {
  let calls = 0;
  const result = once(actor1, null, 'op', {}, () => { calls++; return {ok: true}; });
  assert.equal(calls, 1);
  assert.deepEqual(result, {ok: true});
  // No receipt should exist for a null key.
  const row = db.prepare('SELECT * FROM action_receipts WHERE user_id=?').get(actor1.id);
  assert.equal(row, undefined);
});

// ---------------------------------------------------------------------------
// 2. Valid key → fn() called once, receipt saved, second call returns same result
// ---------------------------------------------------------------------------
test('valid key: fn() called once; second call returns receipt without calling fn() again', () => {
  const key = uid('valid');
  let calls = 0;
  const fn = () => { calls++; return {shipment: 'YYC-9999'}; };

  const first = once(actor1, key, 'create', {ref: 1}, fn);
  assert.equal(calls, 1);
  assert.deepEqual(first, {shipment: 'YYC-9999'});

  const second = once(actor1, key, 'create', {ref: 1}, fn);
  assert.equal(calls, 1, 'fn must not be called again on replay');
  assert.deepEqual(second, {shipment: 'YYC-9999'});
});

// ---------------------------------------------------------------------------
// 3. Same key + same body → idempotent replay (fn not called again)
// ---------------------------------------------------------------------------
test('same key + same body → idempotent replay', () => {
  const key = uid('replay');
  let calls = 0;
  const fn = () => { calls++; return {id: 'abc'}; };

  once(actor1, key, 'book', {amount: 100}, fn);
  once(actor1, key, 'book', {amount: 100}, fn);
  once(actor1, key, 'book', {amount: 100}, fn);
  assert.equal(calls, 1, 'fn must be called exactly once regardless of replay count');
});

// ---------------------------------------------------------------------------
// 4. Same key + different body → throws 409 with "used with different data"
// ---------------------------------------------------------------------------
test('same key + different body → 409 Conflict', () => {
  const key = uid('conflict');
  once(actor1, key, 'op', {a: 1}, () => ({done: true}));

  let err;
  try { once(actor1, key, 'op', {a: 2}, () => ({done: true})); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 409);
  assert.match(err.message, /used with different data/);
});

test('same key + different operation → 409 Conflict', () => {
  const key = uid('conflict-op');
  once(actor1, key, 'op-A', {x: 1}, () => ({v: 1}));

  let err;
  try { once(actor1, key, 'op-B', {x: 1}, () => ({v: 2})); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 409);
});

// ---------------------------------------------------------------------------
// 5. Invalid key format → throws 400
// ---------------------------------------------------------------------------
test('key shorter than 16 chars → 400 Bad Request', () => {
  let err;
  try { once(actor1, 'short', 'op', {}, () => {}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 400);
  assert.match(err.message, /Invalid request identifier/);
});

test('key with spaces → 400 Bad Request', () => {
  let err;
  try { once(actor1, 'key with spaces here', 'op', {}, () => {}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 400);
});

test('key with dots → 400 Bad Request', () => {
  let err;
  try { once(actor1, 'key.with.dots.here.bad', 'op', {}, () => {}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 400);
});

test('key with special chars (!@#) → 400 Bad Request', () => {
  let err;
  try { once(actor1, 'invalid!@#$key12345', 'op', {}, () => {}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 400);
});

// ---------------------------------------------------------------------------
// 6. Valid key format edge cases
// ---------------------------------------------------------------------------
test('key of exactly 16 alphanumeric chars → accepted', () => {
  const key = 'a'.repeat(16);
  let called = false;
  const result = once(actor1, key, 'edge', {}, () => { called = true; return {ok: 'min'}; });
  assert.ok(called);
  assert.deepEqual(result, {ok: 'min'});
});

test('key of exactly 120 chars → accepted', () => {
  const key = 'b'.repeat(120);
  let called = false;
  const result = once(actor1, key, 'edge', {}, () => { called = true; return {ok: 'max'}; });
  assert.ok(called);
  assert.deepEqual(result, {ok: 'max'});
});

test('key of 121 chars → 400 Bad Request', () => {
  const key = 'c'.repeat(121);
  let err;
  try { once(actor1, key, 'edge', {}, () => {}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 400);
});

test('key with hyphens and underscores → accepted', () => {
  const key = 'valid_key-with-hyphens01';
  let called = false;
  const result = once(actor1, key, 'edge', {}, () => { called = true; return {ok: true}; });
  assert.ok(called);
  assert.deepEqual(result, {ok: true});
});

// ---------------------------------------------------------------------------
// 7. Different actors, same key → each gets their own receipt (no cross-user replay)
// ---------------------------------------------------------------------------
test('same key used by two actors → independent receipts, fn() called once per actor', () => {
  const key = uid('shared-key');
  let calls1 = 0, calls2 = 0;

  const r1 = once(actor1, key, 'op', {v: 1}, () => { calls1++; return {user: 1}; });
  const r2 = once(actor2, key, 'op', {v: 1}, () => { calls2++; return {user: 2}; });

  assert.equal(calls1, 1);
  assert.equal(calls2, 1);
  assert.deepEqual(r1, {user: 1});
  assert.deepEqual(r2, {user: 2});

  // Replays return each actor's own receipt.
  const r1b = once(actor1, key, 'op', {v: 1}, () => { calls1++; return {user: 99}; });
  const r2b = once(actor2, key, 'op', {v: 1}, () => { calls2++; return {user: 99}; });
  assert.deepEqual(r1b, {user: 1});
  assert.deepEqual(r2b, {user: 2});
  assert.equal(calls1, 1, 'actor1 fn not called again');
  assert.equal(calls2, 1, 'actor2 fn not called again');
});

// ---------------------------------------------------------------------------
// 8. fn() throws → receipt NOT saved, next call with same key calls fn() again
// ---------------------------------------------------------------------------
test('fn() throws → no receipt saved; next call with same key retries fn()', () => {
  const key = uid('throws');
  let calls = 0;

  // First call: fn() throws.
  assert.throws(
    () => once(actor1, key, 'risky', {x: 1}, () => { calls++; throw new Error('DB down'); }),
    /DB down/
  );
  assert.equal(calls, 1);

  // No receipt should have been saved.
  const row = db.prepare('SELECT * FROM action_receipts WHERE user_id=? AND request_key=?')
                .get(actor1.id, key);
  assert.equal(row, undefined);

  // Second call with same key + same body: fn() runs again.
  const result = once(actor1, key, 'risky', {x: 1}, () => { calls++; return {recovered: true}; });
  assert.equal(calls, 2, 'fn() must be retried after a failed attempt');
  assert.deepEqual(result, {recovered: true});
});

// ---------------------------------------------------------------------------
// 9. actor with user_id field (store sub-user) works correctly
// ---------------------------------------------------------------------------
test('actor.user_id is used as the user identity instead of actor.id', () => {
  // Insert the sub-user so the FK constraint is satisfied.
  db.prepare('INSERT OR IGNORE INTO users(id,role,name,email,password_hash) VALUES(?,?,?,?,?)')
    .run('sub-user-99', 'store', 'Sub User', 'sub99@test.test', 'unused');
  db.prepare('INSERT OR IGNORE INTO stores(id) VALUES(?)').run('sub-user-99');

  const subActor = {id: 'some-session-id', user_id: 'sub-user-99', role: 'store'};
  const key = uid('subuser');
  let calls = 0;

  const first  = once(subActor, key, 'op', {}, () => { calls++; return {sub: true}; });
  const second = once(subActor, key, 'op', {}, () => { calls++; return {sub: false}; });

  assert.equal(calls, 1, 'fn should only be called once');
  assert.deepEqual(first,  {sub: true});
  assert.deepEqual(second, {sub: true}, 'second call returns saved receipt');

  // Verify the receipt is stored under user_id, not id.
  const row = db.prepare('SELECT * FROM action_receipts WHERE user_id=? AND request_key=?')
                .get('sub-user-99', key);
  assert.ok(row, 'receipt stored under user_id');
});

// ---------------------------------------------------------------------------
// 10. Property test: any key matching /^[\w-]{16,120}$/ is accepted
// ---------------------------------------------------------------------------
test('property: valid key patterns in /^[\\w-]{16,120}$/ are all accepted', () => {
  // Each sample must already satisfy the regex and be <= 110 chars so we can
  // safely append a short unique suffix without exceeding the 120-char limit.
  const validSamples = [
    'a'.repeat(16),
    'abc123-XYZ_def456',
    '1234567890123456',
    'ABCDEFGHIJKLMNOP',
    'mix_of-chars_1234567',
    '-'.repeat(16),
    '_'.repeat(16),
    'aA1-_'.repeat(5),       // 25 chars, valid mix
  ];
  for (const [i, base] of validSamples.entries()) {
    // Append a short fixed suffix to guarantee uniqueness across runs.
    const suffix = String(i + 1).padStart(2, '0');
    const key = (base + suffix).slice(0, 120);
    assert.match(key, /^[\w-]{16,120}$/, `built key out of range: ${key}`);
    let called = false;
    const result = once(actor1, key, 'prop-test', {i},
                        () => { called = true; return {accepted: true}; });
    assert.ok(called, `fn not called for key: ${key}`);
    assert.deepEqual(result, {accepted: true});
  }
});

test('property: keys outside /^[\\w-]{16,120}$/ are all rejected with 400', () => {
  // Note: empty string ('') is falsy — once() skips validation and calls fn() directly.
  // All other invalid formats that ARE truthy strings must be rejected with 400.
  const invalidSamples = [
    'tooshort',             // < 16 chars (truthy but invalid)
    'x'.repeat(121),        // > 120 chars
    'has space padding   ',  // spaces
    'has.dots.in.it.1234',   // dots
    'slash/in/key/12345678', // forward slash
    'colon:in:key:1234567',  // colon
    'at@sign@key@12345678',  // @
  ];
  for (const key of invalidSamples) {
    let err;
    try { once(actor1, key, 'prop-invalid', {}, () => {}); } catch(e) { err = e; }
    assert.ok(err,            `expected an error for key: "${key}"`);
    assert.equal(err.status, 400, `expected status 400 for key: "${key}"`);
  }
});
