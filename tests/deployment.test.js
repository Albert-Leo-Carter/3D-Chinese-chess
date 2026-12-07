'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { test } = require('node:test');
const {
  createServer, clientIp, installShutdownHandlers,
} = require('../server.js');

const projectRoot = path.resolve(__dirname, '..');
const expectedCsp = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

async function serve(t, options = {}) {
  const server = createServer({ pollMs: 0, addresses: () => [], ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.closeAllConnections?.();
    if (server.listening) {
      server.close();
    }
  });
  return { server, port: server.address().port, origin: `http://127.0.0.1:${server.address().port}` };
}

function rawRequest(port, pathname, { method = 'GET', headers = {}, body } = {}) {
  const requestHeaders = { ...headers };
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(requestHeaders).some(name => name.toLowerCase() === 'content-type')) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    requestHeaders['Content-Length'] = Buffer.byteLength(payload);
  }
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1', port, path: pathname, method, headers: requestHeaders, agent: false,
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let value;
        try { value = JSON.parse(text); } catch { /* Non-JSON static response. */ }
        resolve({ status: response.statusCode, headers: response.headers, text, value });
      });
    });
    request.once('error', reject);
    request.end(payload);
  });
}

function api(port, pathname, options = {}) {
  return rawRequest(port, pathname, options);
}

async function createRoom(port, headers = {}) {
  return api(port, '/api/rooms', { method: 'POST', headers, body: {} });
}

function assertSecurityHeaders(response) {
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['referrer-policy'], 'same-origin');
  assert.equal(response.headers['x-frame-options'], 'DENY');
  assert.equal(response.headers['content-security-policy'], expectedCsp);
}

test('clientIp ignores XFF unless explicitly enabled and then uses only the rightmost entry', () => {
  const request = {
    socket: { remoteAddress: '198.51.100.7' },
    headers: { 'x-forwarded-for': '203.0.113.8, 192.0.2.44' },
  };
  assert.equal(clientIp(request, false), '198.51.100.7');
  assert.equal(clientIp(request, true), '192.0.2.44');
  assert.equal(clientIp({ socket: request.socket, headers: {} }, true), '198.51.100.7');
  assert.equal(clientIp({
    socket: request.socket,
    headers: { 'x-forwarded-for': '203.0.113.8, not-an-ip' },
  }, true), '198.51.100.7');
  assert.equal(clientIp({
    socket: request.socket,
    headers: { 'x-forwarded-for': ['203.0.113.8', '[2001:db8::12]'] },
  }, true), '2001:db8::12');

  const previous = process.env.TRUST_PROXY;
  try {
    process.env.TRUST_PROXY = '1';
    assert.equal(clientIp(request), '192.0.2.44');
    process.env.TRUST_PROXY = 'true';
    assert.equal(clientIp(request), '198.51.100.7');
  } finally {
    if (previous === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = previous;
  }
});

test('rate-limit keys resist forged XFF by default and isolate trusted client addresses', async t => {
  const untrusted = await serve(t, { rateLimit: { api: 1 } });
  const first = await api(untrusted.port, '/api/not-a-route', {
    headers: { 'X-Forwarded-For': '203.0.113.31, 192.0.2.31' },
  });
  assert.equal(first.status, 404);
  const blocked = await api(untrusted.port, '/api/not-a-route', {
    headers: { 'X-Forwarded-For': '198.51.100.44' },
  });
  assert.equal(blocked.status, 429);
  assert.match(blocked.value.error, /频繁/);
  assert.match(blocked.headers['retry-after'], /^[1-9]\d*$/);
  assertSecurityHeaders(blocked);
  const staticPage = await rawRequest(untrusted.port, '/');
  assert.equal(staticPage.status, 200);
  assertSecurityHeaders(staticPage);

  const previousTrustProxy = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = '1';
  let trusted;
  try {
    trusted = await serve(t, { rateLimit: { api: 1 } });
  } finally {
    if (previousTrustProxy === undefined) delete process.env.TRUST_PROXY;
    else process.env.TRUST_PROXY = previousTrustProxy;
  }
  const addressA = { 'X-Forwarded-For': '203.0.113.10, 192.0.2.10' };
  const addressB = { 'X-Forwarded-For': '203.0.113.11, 192.0.2.11' };
  assert.equal((await api(trusted.port, '/api/not-a-route', { headers: addressA })).status, 404);
  assert.equal((await api(trusted.port, '/api/not-a-route', { headers: addressB })).status, 404);
  assert.equal((await api(trusted.port, '/api/not-a-route', { headers: addressA })).status, 429);
  assert.equal((await api(trusted.port, '/api/not-a-route', { headers: addressB })).status, 429);
});

test('state and mutation limits are independent, while health and static files remain available', async t => {
  const { port } = await serve(t, {
    rateLimit: { create: 5, join: 5, state: 3, mutation: 2 },
  });
  const created = await createRoom(port);
  assert.equal(created.status, 201);
  const code = created.value.code;
  const joined = await api(port, `/api/rooms/${code}/join`, { method: 'POST', body: {} });
  assert.equal(joined.status, 200);
  const redToken = created.value.side === 'red' ? created.value.token : joined.value.token;
  const headers = { Authorization: `Bearer ${redToken}` };
  const route = `/api/rooms/${code}`;

  for (let index = 0; index < 3; index += 1) {
    const state = await api(port, `${route}/state`, { headers });
    assert.equal(state.status, 200);
    assert.equal(state.value.state.revision, 1);
  }
  const stateBlocked = await api(port, `${route}/state`, { headers });
  assert.equal(stateBlocked.status, 429);
  assert.match(stateBlocked.headers['retry-after'], /^\d+$/);

  const move = revision => api(port, `${route}/move`, {
    method: 'POST', headers, body: { from: 54, to: 45, revision },
  });
  assert.equal((await move(1)).status, 200);
  assert.equal((await move(1)).status, 409);
  assert.equal((await move(1)).status, 429);

  assert.equal((await api(port, '/api/health')).status, 200);
  const document = await rawRequest(port, '/');
  assert.equal(document.status, 200);
  assert.match(document.text, /<script/);
});

test('create and join groups have separate configurable limits', async t => {
  const { port } = await serve(t, { rateLimit: { create: 2, join: 1 } });
  const first = await createRoom(port);
  const second = await createRoom(port);
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await createRoom(port)).status, 429);

  const joined = await api(port, `/api/rooms/${first.value.code}/join`, { method: 'POST', body: {} });
  assert.equal(joined.status, 200);
  assert.equal((await api(port, `/api/rooms/${first.value.code}/join`, { method: 'POST', body: {} })).status, 429);
  assert.equal((await api(port, `/api/rooms/${second.value.code}/join`, { method: 'POST', body: {} })).status, 429);
});

test('security headers cover HTML, JavaScript, CSS, health, errors and body-limit rejections', async t => {
  const { port } = await serve(t, { rateLimit: false });
  const samples = [
    ['/', 200, /text\/html/, /<script/],
    ['/sound-lab.html', 200, /text\/html/, /<script/],
    ['/assets/style.css', 200, /text\/css/, /./],
    ['/assets/rules.js', 200, /text\/javascript/, /initialBoard/],
  ];
  for (const [pathname, status, type, content] of samples) {
    const response = await rawRequest(port, pathname);
    assert.equal(response.status, status, pathname);
    assert.match(response.headers['content-type'], type);
    assert.match(response.text, content, pathname);
    assertSecurityHeaders(response);
  }
  const head = await rawRequest(port, '/assets/rules.js', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.ok(Number(head.headers['content-length']) > 0);
  assertSecurityHeaders(head);

  const health = await api(port, '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.value, { service: 'xiangqi-rooms' });
  assertSecurityHeaders(health);

  const errors = [
    ['/missing-page', 404],
    ['/api/not-a-route', 404],
    ['/assets/../server.js', 404],
    ['/assets/%2e%2e/server.js', 404],
  ];
  for (const [pathname, status] of errors) {
    const response = await rawRequest(port, pathname);
    assert.equal(response.status, status, pathname);
    assert.equal(typeof response.value.error, 'string');
    assertSecurityHeaders(response);
  }
  const wrongMethod = await api(port, '/api/health', { method: 'POST', body: {} });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.allow, 'GET');
  assertSecurityHeaders(wrongMethod);

  const tooLarge = await createRoom(port, { 'Content-Type': 'application/json' });
  // The helper above sends a small body; replace it with an oversized JSON request.
  assert.equal(tooLarge.status, 201);
  const oversized = await rawRequest(port, '/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value: 'x'.repeat(5000) }),
  });
  assert.equal(oversized.status, 413);
  assert.equal(typeof oversized.value.error, 'string');
  assertSecurityHeaders(oversized);
});

test('importing server.js does not install process signal listeners', () => {
  const script = `
    const before = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
    require('./server.js');
    const after = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
    console.log(JSON.stringify({ before, after }));
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: projectRoot, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  const output = result.stdout.trim().split(/\r?\n/).at(-1);
  const counts = JSON.parse(output);
  assert.deepEqual(counts.after, counts.before);
});

test('SIGTERM handler closes the server without forcing connections when idle', async t => {
  const { server, port } = await serve(t, { rateLimit: false });
  assert.equal((await api(port, '/api/health')).status, 200);
  const emitter = new EventEmitter();
  const exits = [];
  const shutdown = installShutdownHandlers(server, {
    emitter, timeoutMs: 1000, exit: code => exits.push(code), log: () => {},
  });
  emitter.emit('SIGTERM');
  const forced = await shutdown.done();
  assert.equal(forced, false);
  assert.deepEqual(exits, [0]);
  assert.equal(server.listening, false);
  shutdown.remove();
});

test('shutdown timeout destroys an active connection and reports forced exit', async t => {
  const { server, port } = await serve(t, { rateLimit: false });
  const socket = net.connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write('GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\n');
  const closed = once(socket, 'close');
  const emitter = new EventEmitter();
  const exits = [];
  const shutdown = installShutdownHandlers(server, {
    emitter, timeoutMs: 80, exit: code => exits.push(code), log: () => {},
  });
  emitter.emit('SIGINT');
  const forced = await shutdown.done();
  assert.equal(forced, true);
  assert.deepEqual(exits, [1]);
  assert.equal(server.listening, false);
  await closed;
  shutdown.remove();
  socket.destroy();
});

test('standalone entry starts on an ephemeral port and answers health', async t => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: projectRoot,
    env: { ...process.env, XIANGQI_PORT: '0', TRUST_PROXY: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });

  let port;
  try {
    port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error(`server startup timed out: ${output}`));
      }, 5000);
      const onExit = (code, signal) => {
        cleanup();
        reject(new Error(`server exited before startup: ${code}/${signal}: ${output}`));
      };
      const onData = () => {
        const match = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(output);
        if (match) {
          cleanup();
          resolve(Number(match[1]));
        }
      };
      function cleanup() {
        clearTimeout(timeout);
        child.removeListener('exit', onExit);
        child.stdout.removeListener('data', onData);
      }
      child.once('exit', onExit);
      child.stdout.on('data', onData);
      onData();
    });
    const health = await api(port, '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.value, { service: 'xiangqi-rooms' });
    assertSecurityHeaders(health);

    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const [code, signal] = await Promise.race([
      exited,
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`server did not exit: ${output}`)), 5000);
        timer.unref();
        exited.then(() => clearTimeout(timer));
      }),
    ]);
    if (process.platform !== 'win32') {
      assert.equal(code, 0, output);
      assert.equal(signal, null, output);
    } else {
      assert.ok(code !== null || signal, output);
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await once(child, 'exit');
    }
  }
});
