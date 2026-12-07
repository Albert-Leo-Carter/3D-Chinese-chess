'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const { setTimeout: sleep } = require('node:timers/promises');
const { test } = require('node:test');
const { createServer } = require('../server.js');
const rules = require('../assets/rules.js');

async function serve(t, options = {}) {
  const server = createServer({ pollMs: 180, addresses: () => ['192.168.7.25'], ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const port = server.address().port;
  return { port, origin: `http://127.0.0.1:${port}` };
}

async function request(origin, path, { token, body, headers = {}, signal } = {}) {
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers, signal, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, value: await response.json() };
}

function rawRequest(port, route, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const message = http.request({ host: '127.0.0.1', port, path: route, method, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8'),
      }));
      response.on('error', reject);
    });
    message.on('error', reject);
    message.end(body);
  });
}

async function startRoom(origin) {
  const created = await request(origin, '/api/rooms', { body: {} });
  assert.equal(created.status, 201);
  const host = created.value;
  const route = `/api/rooms/${host.code}`;
  const joined = await request(origin, `${route}/join`, { body: {} });
  assert.equal(joined.status, 200);
  return { host, guest: joined.value, route };
}

test('room creation, two-seat joining, authenticated polling and authoritative moves', async t => {
  const { origin, port } = await serve(t);
  const created = await request(origin, '/api/rooms', { body: {} });
  assert.equal(created.status, 201);
  const { code, side: hostSide, token: hostToken, inviteUrl, state: initial } = created.value;
  assert.match(code, /^[A-Z2-9]{6}$/);
  assert.match(hostToken, /^[a-z\d_-]{43}$/i);
  assert.ok(hostSide === 'red' || hostSide === 'black');
  const guestSide = hostSide === 'red' ? 'black' : 'red';
  assert.equal(inviteUrl, `http://192.168.7.25:${port}/?room=${code}`);
  assert.deepEqual(initial, {
    code, revision: 0, round: 1, status: 'waiting',
    players: { red: hostSide === 'red', black: hostSide === 'black' },
    rematch: { red: false, black: false }, board: rules.initialBoard(), side: 'red',
    result: { check: false, winner: null, reason: null }, history: [], lastMove: null,
  });

  const room = `/api/rooms/${code.toLowerCase()}`;
  const anonymous = await request(origin, `${room}/state`);
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.value.state, undefined);
  assert.equal((await request(origin, `${room}/state`, { token: `${hostToken}x` })).status, 401);
  const hostPoll = request(origin, `${room}/state?after=0`, { token: hostToken });
  const joined = await request(origin, `${room}/join`, { body: {} });
  assert.equal(joined.status, 200);
  assert.equal(joined.value.side, guestSide);
  const { token: guestToken, state: active } = joined.value;
  assert.notEqual(guestToken, hostToken);
  const tokens = { [hostSide]: hostToken, [guestSide]: guestToken };
  assert.equal(active.status, 'active');
  assert.equal(active.revision, 1);
  assert.deepEqual((await hostPoll).value.state, active);
  const full = await request(origin, `${room}/join`, { body: {} });
  assert.equal(full.status, 409);
  assert.equal(full.value.token, undefined);

  const offTurn = tokens[active.side === 'red' ? 'black' : 'red'];
  const wrongFirst = await request(origin, `${room}/move`, { token: offTurn, body: { from: 27, to: 36, revision: 1 } });
  assert.equal(wrongFirst.status, 409);
  assert.deepEqual(wrongFirst.value.state, active);
  const movePoll = request(origin, `${room}/state?after=1`, { token: offTurn });
  const redMove = await request(origin, `${room}/move`, { token: tokens.red, body: { from: 54, to: 45, revision: 1 } });
  assert.equal(redMove.status, 200);
  const next = redMove.value.state;
  assert.equal(next.revision, 2);
  assert.equal(next.side, 'black');
  assert.deepEqual(next.lastMove, { from: 54, to: 45 });
  assert.deepEqual(next.history, [{ from: 54, to: 45, actor: initial.board[54], victim: null }]);
  assert.deepEqual((await movePoll).value.state, next);

  const stale = await request(origin, `${room}/move`, { token: tokens.black, body: { from: 27, to: 36, revision: 1 } });
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.value.state, next);
  const illegal = await request(origin, `${room}/move`, { token: tokens.black, body: { from: 27, to: 18, revision: 2 } });
  assert.equal(illegal.status, 422);
  assert.deepEqual(illegal.value.state, next);
  assert.deepEqual((await request(origin, `${room}/state`, { token: tokens.red })).value.state, next);
  assert.deepEqual((await request(origin, `${room}/state?after=99`, { token: tokens.red })).value.state, next);
  assert.equal((await request(origin, `${room}/state?after=-1`, { token: tokens.red })).status, 400);
});

test('server adjudicates a legal online checkmate, resets on mutual rematch and notifies a room close', async t => {
  const { origin } = await serve(t);
  const { host, guest, route } = await startRoom(origin);
  const tokens = { [host.side]: host.token, [guest.side]: guest.token };
  const checkmate = [[64, 1], [31, 40], [70, 7], [8, 17], [89, 71], [25, 79], [71, 66], [17, 13], [66, 3]];
  let state = guest.state;
  for (const [from, to] of checkmate) {
    const actor = state.board[from];
    const victim = state.board[to];
    const played = await request(origin, `${route}/move`, { token: tokens[state.side], body: { from, to, revision: state.revision } });
    assert.equal(played.status, 200, `${from} to ${to}`);
    state = played.value.state;
    assert.deepEqual(state.history.at(-1), { from, to, actor, victim });
  }
  assert.equal(state.status, 'finished');
  assert.equal(state.side, 'black');
  assert.deepEqual(state.result, { check: true, winner: 'red', reason: 'checkmate' });
  const afterMate = await request(origin, `${route}/move`, { token: guest.token, body: { from: 13, to: 12, revision: state.revision } });
  assert.equal(afterMate.status, 409);
  assert.deepEqual(afterMate.value.state, state);

  const requestRematch = (token, revision) => request(origin, `${route}/rematch`, { token, body: { revision } });
  const vote = await requestRematch(host.token, state.revision);
  assert.equal(vote.status, 200);
  assert.equal(vote.value.state.status, 'finished');
  assert.deepEqual(vote.value.state.rematch, { red: host.side === 'red', black: host.side === 'black' });
  const duplicateVote = await requestRematch(host.token, vote.value.state.revision);
  assert.deepEqual(duplicateVote.value.state, vote.value.state);
  const agree = await requestRematch(guest.token, vote.value.state.revision);
  assert.equal(agree.status, 200);
  const nextRound = agree.value.state;
  assert.equal(nextRound.round, 2);
  assert.equal(nextRound.status, 'active');
  assert.equal(nextRound.side, 'red');
  assert.equal(nextRound.revision, state.revision + 2);
  assert.equal(nextRound.result.winner, null);
  assert.deepEqual(nextRound.rematch, { red: false, black: false });
  assert.deepEqual(nextRound.board, rules.initialBoard());
  assert.deepEqual(nextRound.history, []);
  assert.equal(nextRound.lastMove, null);

  const activeVote = await requestRematch(guest.token, nextRound.revision);
  assert.deepEqual(activeVote.value.state.rematch, { red: guest.side === 'red', black: guest.side === 'black' });
  const disconnectPoll = request(origin, `${route}/state?after=${activeVote.value.state.revision}`, { token: host.token });
  const exit = await request(origin, `${route}/leave`, { token: guest.token, body: {} });
  assert.equal(exit.status, 200);
  assert.equal(exit.value.state.status, 'closed');
  assert.deepEqual(exit.value.state.players, { red: host.side === 'red', black: host.side === 'black' });
  assert.deepEqual(exit.value.state.rematch, { red: false, black: false });
  assert.deepEqual((await disconnectPoll).value.state, exit.value.state);
  const stillClosed = await request(origin, `${route}/state?after=${exit.value.state.revision}`, { token: host.token });
  assert.deepEqual(stillClosed.value.state, exit.value.state);
  assert.equal((await request(origin, `${route}/join`, { body: {} })).status, 410);
});

test('draw offers require opposing consent and are cleared by moves, cancellation and rematch', async t => {
  const { origin } = await serve(t);
  const { host, guest, route } = await startRoom(origin);
  const tokens = { [host.side]: host.token, [guest.side]: guest.token };
  let state = guest.state;
  const draw = async (player, action, revision = state.revision) => {
    const response = await request(origin, `${route}/draw`, {
      token: tokens[player], body: { action, revision },
    });
    if (response.status === 200) state = response.value.state;
    return response;
  };

  assert.equal((await draw('red', 'offer', 0)).status, 409);
  assert.equal((await draw('black', 'offer')).status, 200);
  assert.equal((await draw('red', 'offer')).status, 409);
  assert.equal((await draw('black', 'cancel')).status, 200);
  assert.equal((await draw('red', 'explode')).status, 400);

  let response = await draw('red', 'offer');
  assert.equal(response.status, 200);
  assert.deepEqual(state.drawOffer, { from: 'red', revision: response.value.state.revision - 1 });
  const offeredRevision = state.revision;
  assert.equal((await draw('black', 'accept', offeredRevision - 1)).status, 409);
  assert.equal((await draw('red', 'accept')).status, 409);
  assert.equal((await draw('black', 'cancel')).status, 403);

  response = await draw('black', 'decline');
  assert.equal(response.status, 200);
  assert.equal(Object.hasOwn(state, 'drawOffer'), false);
  assert.equal(state.result.winner, null);
  assert.equal((await draw('black', 'accept')).status, 409);

  assert.equal((await draw('red', 'offer')).status, 200);
  const move = await request(origin, `${route}/move`, {
    token: tokens.red, body: { from: 54, to: 45, revision: state.revision },
  });
  assert.equal(move.status, 200);
  state = move.value.state;
  assert.equal(Object.hasOwn(state, 'drawOffer'), false);
  assert.equal(state.side, 'black');

  assert.equal((await draw('black', 'offer')).status, 200);
  response = await draw('black', 'cancel');
  assert.equal(response.status, 200);
  assert.equal(Object.hasOwn(state, 'drawOffer'), false);

  assert.equal((await draw('black', 'offer')).status, 200);
  assert.equal((await draw('red', 'offer')).status, 409);
  assert.equal(state.side, 'black');
  response = await draw('red', 'accept');
  assert.equal(response.status, 200);
  assert.equal(state.status, 'finished');
  assert.deepEqual(state.result, { check: false, winner: null, reason: 'draw' });
  assert.equal(Object.hasOwn(state, 'drawOffer'), false);
  assert.equal((await draw('red', 'offer')).status, 409);

  const firstVote = await request(origin, `${route}/rematch`, {
    token: tokens.red, body: { revision: state.revision },
  });
  assert.equal(firstVote.status, 200);
  const secondVote = await request(origin, `${route}/rematch`, {
    token: tokens.black, body: { revision: firstVote.value.state.revision },
  });
  assert.equal(secondVote.status, 200);
  state = secondVote.value.state;
  assert.equal(state.status, 'active');
  assert.equal(state.result.reason, null);
  assert.equal(Object.hasOwn(state, 'drawOffer'), false);
  assert.deepEqual(state.history, []);
});

test('a matching revision waits and returns intact on timeout, while expired room slots are reclaimed', async t => {
  const { origin } = await serve(t, { pollMs: 150, idleMs: 300, maxRooms: 1 });
  const first = await request(origin, '/api/rooms', { body: {} });
  const { code, token, state } = first.value;
  const second = await request(origin, '/api/rooms', { body: {} });
  assert.equal(second.status, 503);

  const start = performance.now();
  const unchanged = await request(origin, `/api/rooms/${code}/state?after=0`, { token });
  assert.ok(performance.now() - start >= 120);
  assert.deepEqual(unchanged.value.state, state);

  await sleep(400);
  assert.equal((await request(origin, `/api/rooms/${code}/state`, { token })).status, 404);
  assert.equal((await request(origin, '/api/rooms', { body: {} })).status, 201);
});

test('static files stay in the public asset tree and invitations preserve a non-loopback origin', async t => {
  const { origin, port } = await serve(t);
  const health = await request(origin, '/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.value, { service: 'xiangqi-rooms' });
  const document = await rawRequest(port, '/?room=ABC123');
  assert.equal(document.status, 200);
  assert.match(document.headers['content-type'], /text\/html/);
  assert.match(document.body, /<script/);
  const asset = await rawRequest(port, '/assets/rules.js', { method: 'HEAD' });
  assert.equal(asset.status, 200);
  assert.match(asset.headers['content-type'], /text\/javascript/);
  assert.equal(asset.body, '');
  for (const location of ['/server.js', '/tests/online.test.js', '/assets/../server.js', '/assets/%2e%2e/server.js', '/assets/%5c..%5cserver.js']) {
    assert.equal((await rawRequest(port, location)).status, 404, location);
  }
  const host = `10.30.25.90:${port}`;
  const created = await rawRequest(port, '/api/rooms', { method: 'POST', headers: { Host: host, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(created.status, 201);
  const room = JSON.parse(created.body);
  assert.equal(room.inviteUrl, `http://${host}/?room=${room.code}`);

  const crossOrigin = await request(origin, '/api/rooms', { body: {}, headers: { Origin: 'http://example.invalid' } });
  assert.equal(crossOrigin.status, 403);
  const tooLarge = await rawRequest(port, '/api/rooms', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(5000) }),
  });
  assert.equal(tooLarge.status, 413);
});

test('resignation finishes the room for the opponent and clears on rematch', async t => {
  const { origin } = await serve(t);
  const created = await request(origin, '/api/rooms', { body: {} });
  const host = created.value;
  const room = `/api/rooms/${host.code}`;
  assert.equal((await request(origin, `${room}/resign`, { token: host.token, body: {} })).status, 409);

  const joined = await request(origin, `${room}/join`, { body: {} });
  const { token: guestToken, side: guestSide } = joined.value;
  const resigned = await request(origin, `${room}/resign`, { token: host.token, body: {} });
  assert.equal(resigned.status, 200);
  const state = resigned.value.state;
  assert.equal(state.status, 'finished');
  assert.deepEqual(state.result, { check: false, winner: guestSide, reason: 'resign' });
  assert.deepEqual(state.rematch, { red: false, black: false });

  const moveAfter = await request(origin, `${room}/move`, { token: guestToken, body: { from: 54, to: 45, revision: state.revision } });
  assert.equal(moveAfter.status, 409);
  assert.equal((await request(origin, `${room}/resign`, { token: guestToken, body: {} })).status, 409);

  const voteA = await request(origin, `${room}/rematch`, { token: host.token, body: { revision: state.revision } });
  const voteB = await request(origin, `${room}/rematch`, { token: guestToken, body: { revision: voteA.value.state.revision } });
  assert.equal(voteB.status, 200);
  assert.equal(voteB.value.state.status, 'active');
  assert.equal(voteB.value.state.round, 2);
  assert.equal(voteB.value.state.result.winner, null);
  assert.equal(voteB.value.state.result.reason, null);
});
