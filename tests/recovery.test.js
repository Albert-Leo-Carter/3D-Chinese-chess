'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../assets/online.js'), 'utf8');
const storageKey = 'xiangqi-online-session-v1';
const session = { code: 'ABC123', token: 'secret-token', side: 'red', inviteUrl: '' };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function state(revision, extra = {}) {
  return {
    code: session.code,
    revision,
    status: 'active',
    board: [],
    history: [],
    ...extra,
  };
}

async function flush() {
  await new Promise(resolve => setImmediate(resolve));
}

async function waitFor(predicate, message = 'condition was not reached') {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  assert.fail(message);
}

function harness(t, { hidden = false, onLine = true, storedSession = true } = {}) {
  const calls = [];
  const storage = new Map();
  if (storedSession) storage.set(storageKey, JSON.stringify(session));
  const windowListeners = new Map();
  const documentListeners = new Map();
  const document = {
    hidden,
    visibilityState: hidden ? 'hidden' : 'visible',
    addEventListener(type, listener) {
      documentListeners.set(type, listener);
    },
  };
  const window = {
    location: { protocol: 'http:', search: '' },
    navigator: { onLine },
    document,
    sessionStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); },
    },
    addEventListener(type, listener) {
      windowListeners.set(type, listener);
    },
    fetch(input, init = {}) {
      const pending = deferred();
      const call = {
        path: input,
        method: init.method || 'GET',
        headers: init.headers,
        body: init.body,
        signal: init.signal,
        ...pending,
      };
      calls.push(call);
      init.signal?.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        pending.reject(error);
      }, { once: true });
      return pending.promise;
    },
  };

  const context = {
    window,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.runInNewContext(source, context, { filename: 'assets/online.js' });

  const states = [];
  const connections = [];
  const closed = [];
  const online = window.XiangqiOnline.create({
    onState(next) { states.push(next); },
    onConnection(next) { connections.push(next); },
    onClosed(reason) { closed.push(reason); },
  });

  t.after(async () => {
    const hadRoom = Boolean(online.session);
    const leaving = online.leave();
    if (hadRoom) {
      const call = calls.at(-1);
      assert.match(call.path, /\/leave$/);
      call.resolve(response(200, { state: state(100, { status: 'closed' }) }));
    }
    await leaving.catch(() => {});
    await flush();
  });

  return {
    online, calls, states, connections, closed, storage, window,
    async resume() {
      await online.resume();
      await waitFor(() => calls.length === 1, 'initial poll was not started');
      return calls[0];
    },
    setVisible(visible) {
      document.hidden = !visible;
      document.visibilityState = visible ? 'visible' : 'hidden';
      documentListeners.get('visibilitychange')?.();
    },
    emitOnline() {
      windowListeners.get('online')?.();
    },
  };
}

test('manual reconnect recovers after a failure and duplicate revisions do not emit state again', async t => {
  const h = harness(t);
  const initial = await h.resume();

  initial.reject(new Error('offline'));
  await waitFor(() => h.connections.includes('offline'));

  const failed = h.online.reconnectNow();
  const failedCall = h.calls.at(-1);
  failedCall.reject(new Error('still offline'));
  assert.equal(await failed, null);
  assert.equal(h.states.length, 0);

  const recovering = h.online.reconnectNow();
  const recoveryCall = h.calls.at(-1);
  assert.equal(recoveryCall.path, '/api/rooms/ABC123/state');
  assert.equal(recoveryCall.headers.Authorization, 'Bearer secret-token');
  recoveryCall.resolve(response(200, { state: state(4) }));
  assert.equal(await recovering.then(value => value.revision), 4);
  await waitFor(() => h.connections.at(-1) === 'online');
  assert.deepEqual(h.states.map(item => item.revision), [4]);

  const duplicate = h.online.reconnectNow();
  const duplicateCall = h.calls.at(-1);
  assert.equal(duplicateCall.path, '/api/rooms/ABC123/state?after=4');
  duplicateCall.resolve(response(200, { state: state(4) }));
  assert.equal((await duplicate).revision, 4);
  await flush();
  assert.deepEqual(h.states.map(item => item.revision), [4]);
  assert.equal(h.online.refresh, h.online.reconnectNow);
});

test('concurrent reconnects share one request and a stale poll cannot overwrite a newer revision', async t => {
  const h = harness(t);
  const stalePoll = await h.resume();

  const first = h.online.reconnectNow();
  const second = h.online.reconnectNow();
  assert.equal(first, second);
  assert.equal(h.calls.length, 2, 'only one refresh request should be in flight');

  h.calls[1].resolve(response(200, { state: state(5) }));
  assert.equal((await first).revision, 5);
  assert.equal(await second, await first);

  const newer = h.online.reconnectNow();
  h.calls[2].resolve(response(200, { state: state(8) }));
  assert.equal((await newer).revision, 8);

  stalePoll.resolve(response(200, { state: state(3) }));
  await flush();
  assert.deepEqual(h.states.map(item => item.revision), [5, 8]);
  assert.equal(h.online.session.code, session.code);
});

test('a stale poll failure cannot flip the connection offline after refresh succeeds', async t => {
  const h = harness(t);
  const stalePoll = await h.resume();

  const refreshing = h.online.reconnectNow();
  h.calls[1].resolve(response(200, { state: state(2) }));
  await refreshing;
  assert.equal(h.connections.at(-1), 'online');

  stalePoll.reject(new Error('late network failure'));
  await flush();
  assert.equal(h.connections.at(-1), 'online');
  assert.equal(h.online.session.code, session.code);
});

for (const status of [401, 404, 410]) {
  test(`${status} clears storage, reports the reason and stops polling`, async t => {
    const h = harness(t);
    const poll = await h.resume();

    poll.resolve(response(status, { error: `room failure ${status}` }));
    await waitFor(() => h.online.session === null);
    assert.deepEqual(h.closed, [`room failure ${status}`]);
    assert.equal(h.storage.has(storageKey), false);
    assert.equal(h.connections.at(-1), 'offline');

    const requestCount = h.calls.length;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.calls.length, requestCount);
    assert.equal(await h.online.reconnectNow(), null);
    assert.equal(h.calls.length, requestCount);
  });
}

test('draw posts the action and revision to the draw endpoint and receives state', async t => {
  const h = harness(t);
  await h.resume();

  const drawing = h.online.draw('offer', 7);
  const call = h.calls.at(-1);
  assert.equal(call.path, '/api/rooms/ABC123/draw');
  assert.equal(call.method, 'POST');
  assert.equal(call.headers.Authorization, 'Bearer secret-token');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(call.body), { action: 'offer', revision: 7 });

  call.resolve(response(200, { state: state(8, { drawOffer: { from: 'red', revision: 7 } }) }));
  const returned = await drawing;
  assert.equal(returned.revision, 8);
  assert.equal(returned.drawOffer.from, 'red');
  assert.deepEqual(h.states.map(item => item.revision), [8]);
});

test('offline and hidden manual refreshes resolve null without a request; visible resume wakes polling', async t => {
  const offline = harness(t, { onLine: false });
  await offline.resume();
  const offlineCount = offline.calls.length;
  assert.equal(await offline.online.reconnectNow(), null);
  assert.equal(offline.calls.length, offlineCount);

  const hidden = harness(t, { hidden: true });
  await hidden.online.resume();
  assert.equal(hidden.calls.length, 0, 'hidden polling should not start a request');
  assert.equal(await hidden.online.reconnectNow(), null);
  assert.equal(hidden.calls.length, 0);

  hidden.setVisible(true);
  await waitFor(() => hidden.calls.length === 1, 'visible event did not wake polling');
  hidden.emitOnline();
  assert.equal(hidden.calls.length, 1, 'online event should not duplicate the waking poll');
});
