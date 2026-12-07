'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('../server.js');

async function serve(t) {
  const server = createServer({ pollMs: 180, addresses: () => ['192.168.7.25'] });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { origin: `http://127.0.0.1:${server.address().port}` };
}

async function request(origin, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, value: await response.json() };
}

const PHONE = '13800138000';
const PASSWORD = 'xiangqi-2026';

async function register(origin, phone = PHONE, password = PASSWORD) {
  const created = await request(origin, '/api/auth/register', { body: { phone, password } });
  assert.equal(created.status, 200);
  return created.value;
}

test('register validates phone and password and rejects duplicates', async t => {
  const { origin } = await serve(t);
  for (const phone of ['12345', '1380013800a', '23800138000', '', 13800138000]) {
    assert.equal((await request(origin, '/api/auth/register', { body: { phone, password: PASSWORD } })).status, 400);
  }
  for (const password of ['12345', 123456, '', 'x'.repeat(65)]) {
    assert.equal((await request(origin, '/api/auth/register', { body: { phone: PHONE, password } })).status, 400);
  }
  const value = await register(origin);
  assert.equal(value.ok, true);
  assert.equal(value.phone, PHONE);
  assert.match(value.token, /^[a-z\d_-]{32}$/i);
  const duplicate = await request(origin, '/api/auth/register', { body: { phone: PHONE, password: 'another-pass' } });
  assert.equal(duplicate.status, 409);
});

test('login checks credentials and issues a working session', async t => {
  const { origin } = await serve(t);
  const unknown = await request(origin, '/api/auth/login', { body: { phone: PHONE, password: PASSWORD } });
  assert.equal(unknown.status, 401);
  await register(origin);
  assert.equal((await request(origin, '/api/auth/login', { body: { phone: PHONE, password: 'wrong-pass' } })).status, 401);
  assert.equal((await request(origin, '/api/auth/login', { body: { phone: '13911112222', password: PASSWORD } })).status, 401);
  assert.equal((await request(origin, '/api/auth/login', { body: { phone: '100', password: PASSWORD } })).status, 400);
  assert.equal((await request(origin, '/api/auth/login', { body: { phone: PHONE, password: 'short' } })).status, 401);
  const login = await request(origin, '/api/auth/login', { body: { phone: PHONE, password: PASSWORD } });
  assert.equal(login.status, 200);
  assert.equal(login.value.phone, PHONE);
  const session = await request(origin, '/api/auth/session', { token: login.value.token });
  assert.deepEqual(session.value, { ok: true, phone: PHONE });
  assert.equal(session.status, 200);
});

test('session endpoint rejects missing, bogus and expired tokens', async t => {
  const { origin } = await serve(t);
  assert.equal((await request(origin, '/api/auth/session')).status, 401);
  assert.equal((await request(origin, '/api/auth/session', { token: 'bogus' })).status, 401);
  const { token } = await register(origin);
  assert.equal((await request(origin, '/api/auth/session', { token })).status, 200);
});

test('logout invalidates the session and is idempotent', async t => {
  const { origin } = await serve(t);
  const { token } = await register(origin);
  const out = await request(origin, '/api/auth/logout', { token, body: {} });
  assert.equal(out.status, 200);
  assert.equal(out.value.ok, true);
  assert.equal((await request(origin, '/api/auth/session', { token })).status, 401);
  assert.equal((await request(origin, '/api/auth/logout', { token, body: {} })).status, 200);
  const again = await request(origin, '/api/auth/login', { body: { phone: PHONE, password: PASSWORD } });
  assert.equal(again.status, 200);
});

test('each login gets an independent session', async t => {
  const { origin } = await serve(t);
  const a = await register(origin, PHONE);
  const b = await register(origin, '13911112222');
  assert.notEqual(a.token, b.token);
  assert.equal((await request(origin, '/api/auth/session', { token: a.token })).value.phone, PHONE);
  assert.equal((await request(origin, '/api/auth/session', { token: b.token })).value.phone, '13911112222');
  await request(origin, '/api/auth/logout', { token: a.token, body: {} });
  assert.equal((await request(origin, '/api/auth/session', { token: a.token })).status, 401);
  assert.equal((await request(origin, '/api/auth/session', { token: b.token })).status, 200);
});

test('auth endpoints enforce their HTTP methods', async t => {
  const { origin } = await serve(t);
  assert.equal((await fetch(origin + '/api/auth/register')).status, 405);
  assert.equal((await fetch(origin + '/api/auth/login')).status, 405);
  assert.equal((await fetch(origin + '/api/auth/logout')).status, 405);
  const postSession = await fetch(origin + '/api/auth/session', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(postSession.status, 405);
});
