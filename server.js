'use strict';

const { spawn } = require('node:child_process');
const { randomBytes, randomInt, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const rules = require('./assets/rules.js');

const root = fs.realpathSync(__dirname);
const assetRoot = path.join(root, 'assets');
const codeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const scryptAsync = promisify(scrypt);
const bodyLimit = 4096;
const staticTypes = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.glb': 'model/gltf-binary',
};
const roomApiPattern = /^\/api\/rooms\/([a-z\d]{6})\/(join|state|move|draw|resign|rematch|leave)$/i;
const defaultRateLimits = Object.freeze({
  windowMs: 60000, health: 0, state: 600, mutation: 120, create: 240, join: 240, api: 120,
});
const securityHeaders = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  // Deliberately omit default-src/script-src here: inline and blob resources are part
  // of the existing game/sound pages. These directives only constrain framing and plugins.
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
});

function normalizeAddress(value) {
  if (typeof value !== 'string') return null;
  let address = value.trim();
  if (address.startsWith('[') && address.endsWith(']')) address = address.slice(1, -1);
  if (/^::ffff:\d{1,3}(?:\.\d{1,3}){3}$/i.test(address)) return address.slice(7);
  return net.isIP(address) ? address : null;
}

// With TRUST_PROXY=1 this trusts only the rightmost XFF entry, i.e. the peer
// appended by the single trusted reverse proxy. Earlier entries remain client-controlled.
function clientIp(request, trustProxy = process.env.TRUST_PROXY === '1') {
  const direct = request.socket?.remoteAddress || 'unknown';
  if (!trustProxy) return direct;
  const forwarded = request.headers?.['x-forwarded-for'];
  if (!forwarded) return direct;
  const chain = Array.isArray(forwarded) ? forwarded.join(',') : String(forwarded);
  const address = normalizeAddress(chain.split(',').at(-1));
  return address || direct;
}

function applySecurityHeaders(response) {
  for (const [name, value] of Object.entries(securityHeaders)) response.setHeader(name, value);
}

function apiRateGroup(pathname) {
  if (pathname === '/api/health') return 'health';
  if (pathname === '/api/rooms') return 'create';
  const match = roomApiPattern.exec(pathname);
  if (!match) return 'api';
  const action = match[2].toLowerCase();
  if (action === 'state') return 'state';
  if (action === 'join') return 'join';
  return 'mutation';
}

function createApiRateLimiter(options, trustProxy) {
  if (options === false || options?.enabled === false) return null;
  const settings = { ...defaultRateLimits, ...(options && typeof options === 'object' ? options : {}) };
  if (!Number.isFinite(settings.windowMs) || settings.windowMs <= 0) {
    throw new TypeError('rateLimit.windowMs 必须是正数。');
  }
  for (const group of ['health', 'state', 'mutation', 'create', 'join', 'api']) {
    if (!Number.isSafeInteger(settings[group]) || settings[group] < 0) {
      throw new TypeError(`rateLimit.${group} 必须是非负整数。`);
    }
  }

  const buckets = new Map();
  function check(request, pathname, now = Date.now()) {
    const group = apiRateGroup(pathname);
    const limit = settings[group];
    if (limit === 0) return null;
    const key = `${clientIp(request, trustProxy)}|${group}`;
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + settings.windowMs };
      buckets.set(key, bucket);
    }
    if (bucket.count >= limit) {
      return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    }
    bucket.count += 1;
    return null;
  }

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  }, Math.max(25, Math.min(60000, settings.windowMs)));
  sweeper.unref();
  return { check, close: () => clearInterval(sweeper) };
}

class HttpError extends Error {
  constructor(status, message, state) {
    super(message);
    this.status = status;
    this.state = state;
  }
}

function sendJson(response, status, value) {
  if (response.destroyed || response.writableEnded) return;
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function lanAddresses() {
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([name, devices]) =>
    (devices || []).filter(device => !device.internal && (device.family === 'IPv4' || device.family === 4))
      .map(device => ({ name, address: device.address })));
  const score = ({ name, address }) => {
    const local = /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(address);
    const virtual = /virtual|vethernet|hyper-v|loopback|wsl|docker|vpn|tunnel|host-only/i.test(name);
    return Number(local) * 2 - Number(virtual) * 3 - Number(address.startsWith('169.254.')) * 4;
  };
  return [...new Set(candidates.sort((left, right) => score(right) - score(left)).map(entry => entry.address))];
}

function requestOrigin(request) {
  const host = request.headers.host || '';
  if (/^(?:\[[a-f\d:.]+\]|[a-z\d.-]+)(?::\d{1,5})?$/i.test(host)) {
    try { return new URL(`http://${host}`); } catch { /* Use the listening address. */ }
  }
  return new URL(`http://127.0.0.1:${request.socket.localPort}`);
}

function roomUrl(request, code, addresses) {
  const url = requestOrigin(request);
  if (/^(?:localhost\.?|127\..*|0\.0\.0\.0|\[::1\])$/i.test(url.hostname)) {
    const address = addresses()[0];
    if (address) url.hostname = address;
  }
  url.searchParams.set('room', code);
  return url.href;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let oversized = false;
    request.on('data', chunk => {
      if (oversized) return;
      size += chunk.length;
      if (size > bodyLimit) {
        oversized = true;
        chunks.length = 0;
        reject(new HttpError(413, '请求内容过大。'));
      } else chunks.push(chunk);
    });
    request.once('end', () => {
      if (oversized) return;
      if (!size) return resolve({});
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
        return reject(new HttpError(415, '请求需要 JSON 格式。'));
      }
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (value && typeof value === 'object' && !Array.isArray(value)) return resolve(value);
      } catch { /* The same error covers invalid JSON and non-object input. */ }
      reject(new HttpError(400, '请求内容不是有效的 JSON 对象。'));
    });
    request.once('error', reject);
    request.once('aborted', () => reject(new HttpError(400, '请求已中断。')));
  });
}

function staticPath(pathname) {
  if (pathname === '/' || pathname === '/index.html') {
    return { file: path.join(root, 'index.html'), type: 'text/html; charset=utf-8', asset: false };
  }
  if (pathname === '/sound-lab.html') {
    return { file: path.join(root, 'sound-lab.html'), type: 'text/html; charset=utf-8', asset: false };
  }
  if (!/^\/assets\/[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/i.test(pathname)) return null;
  const type = staticTypes[path.extname(pathname).toLowerCase()];
  return type ? { file: path.join(root, pathname.slice(1)), type, asset: true } : null;
}

async function serveStatic(request, response, pathname) {
  const location = staticPath(pathname);
  if (!location) throw new HttpError(404, '页面或资源不存在。');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    throw new HttpError(405, '此页面不支持该请求方法。');
  }

  let file;
  let details;
  try {
    file = await fs.promises.realpath(location.file);
    details = await fs.promises.stat(file);
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
  }
  const relative = path.relative(location.asset ? assetRoot : root, file || location.file);
  const withinAssets = relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
  const publicFile = location.asset ? withinAssets : relative === 'index.html' || relative === 'sound-lab.html';
  if (!details?.isFile() || !publicFile) throw new HttpError(404, '页面或资源不存在。');
  response.writeHead(200, {
    'Content-Type': location.type,
    'Content-Length': details.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  if (request.method === 'HEAD') return response.end();

  const stream = fs.createReadStream(file);
  response.once('close', () => stream.destroy());
  stream.once('error', () => response.destroy());
  stream.pipe(response);
}

function newPosition() {
  const board = rules.initialBoard();
  return { board, side: 'red', result: rules.outcome(board, 'red'), history: [], lastMove: null };
}

function validRevision(revision) {
  return Number.isSafeInteger(revision) && revision >= 0;
}

function square(index) {
  return Number.isInteger(index) && index >= 0 && index < 90;
}

function createServer({ pollMs = 15000, idleMs = 2 * 60 * 60 * 1000, closedMs = 5 * 60 * 1000,
  maxRooms = 100, addresses = lanAddresses, trustProxy = process.env.TRUST_PROXY === '1',
  rateLimit } = {}) {
  const rooms = new Map();
  const authSessions = new Map();
  const authUsers = new Map();
  const waitDuration = Math.max(0, Math.min(15000, pollMs));
  const rateLimiter = createApiRateLimiter(rateLimit, trustProxy);

  function isExpired(room, now) {
    const lifetime = room.state.status === 'closed' ? closedMs : idleMs;
    return now - room.touched >= lifetime && !room.waiters.size;
  }

  function removeExpiredRooms() {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (isExpired(room, now)) rooms.delete(code);
    }
    for (const [token, session] of authSessions) {
      if (now >= session.expiresAt) authSessions.delete(token);
    }
  }

  function issueToken(room, side) {
    const token = randomBytes(32).toString('base64url');
    room.tokens.set(token, side);
    return token;
  }

  function findRoom(code) {
    const key = code.toUpperCase();
    const room = rooms.get(key);
    if (!room || isExpired(room, Date.now())) {
      rooms.delete(key);
      throw new HttpError(404, '房间不存在或已经过期。');
    }
    return room;
  }

  function bearerToken(request) {
    return /^Bearer ([a-z\d_-]+)$/i.exec(request.headers.authorization || '')?.[1] || null;
  }

  function validPhone(phone) {
    return typeof phone === 'string' && /^1[3-9]\d{9}$/.test(phone);
  }

  function validPassword(password) {
    return typeof password === 'string' && password.length >= 6 && password.length <= 64;
  }

  async function verifyPassword(password, stored) {
    const [saltHex, hashHex] = stored.split(':');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
    return timingSafeEqual(expected, actual);
  }

  function issueSession(phone) {
    const token = randomBytes(24).toString('base64url');
    authSessions.set(token, { phone, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 });
    return token;
  }

  async function authRegister(response, { phone, password }) {
    if (!validPhone(phone)) throw new HttpError(400, '请输入有效的 11 位手机号。');
    if (!validPassword(password)) throw new HttpError(400, '密码长度需为 6–64 位。');
    if (authUsers.has(phone)) throw new HttpError(409, '该手机号已注册，请直接登录。');
    const salt = randomBytes(16);
    const hash = await scryptAsync(password, salt, 64);
    authUsers.set(phone, { passHash: `${salt.toString('hex')}:${hash.toString('hex')}`, createdAt: Date.now() });
    sendJson(response, 200, { ok: true, token: issueSession(phone), phone });
  }

  async function authLogin(response, { phone, password }) {
    if (!validPhone(phone)) throw new HttpError(400, '请输入有效的 11 位手机号。');
    const user = authUsers.get(phone);
    if (!user || !validPassword(password) || !(await verifyPassword(password, user.passHash))) {
      throw new HttpError(401, '手机号或密码不正确。');
    }
    sendJson(response, 200, { ok: true, token: issueSession(phone), phone });
  }

  function authenticate(request, room) {
    const token = /^Bearer ([a-z\d_-]+)$/i.exec(request.headers.authorization || '')?.[1];
    const side = room.tokens.get(token);
    if (!side) throw new HttpError(401, '对局身份无效，请重新进入房间。');
    if (room.state.status !== 'closed') room.touched = Date.now();
    return side;
  }

  function publish(room) {
    room.touched = Date.now();
    room.state.revision += 1;
    for (const deliver of room.waiters) deliver();
  }

  function createRoom(request, response) {
    removeExpiredRooms();
    if (rooms.size >= maxRooms) throw new HttpError(503, '房间已满，请稍后再试。');
    let code;
    do {
      code = Array.from({ length: 6 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('');
    } while (rooms.has(code));

    const hostSide = randomInt(2) === 0 ? 'red' : 'black';
    const state = { code, revision: 0, round: 1, status: 'waiting',
      players: { red: hostSide === 'red', black: hostSide === 'black' }, rematch: { red: false, black: false }, ...newPosition() };
    const room = { state, tokens: new Map(), waiters: new Set(), touched: Date.now() };
    const token = issueToken(room, hostSide);
    rooms.set(code, room);
    sendJson(response, 201, { code, token, side: hostSide, inviteUrl: roomUrl(request, code, addresses), state });
  }

  function joinRoom(request, response, room) {
    const { state } = room;
    if (state.status === 'closed') throw new HttpError(410, '房间已经关闭。');
    const guestSide = state.players.red ? 'black' : 'red';
    if (state.status !== 'waiting' || state.players[guestSide]) throw new HttpError(409, '房间已有两名玩家。');
    const token = issueToken(room, guestSide);
    state.players[guestSide] = true;
    state.status = 'active';
    publish(room);
    sendJson(response, 200, { code: state.code, token, side: guestSide, inviteUrl: roomUrl(request, state.code, addresses), state });
  }

  function waitForState(response, room, after) {
    if (after !== room.state.revision || room.state.status === 'closed' || !waitDuration) {
      sendJson(response, 200, { state: room.state });
      return;
    }
    if (room.waiters.size >= 12) throw new HttpError(429, '正在等待更新的请求过多，请稍后重试。');
    const cleanup = () => {
      clearTimeout(timer);
      room.waiters.delete(deliver);
      response.off('close', cleanup);
    };
    const deliver = () => {
      cleanup();
      sendJson(response, 200, { state: room.state });
    };
    const timer = setTimeout(deliver, waitDuration);
    room.waiters.add(deliver);
    response.once('close', cleanup);
  }

  function guardRevision(state, revision) {
    if (!validRevision(revision)) throw new HttpError(400, '局面版本无效。', state);
    if (revision !== state.revision) throw new HttpError(409, '棋局已更新，请按最新局面操作。', state);
  }

  function move(room, player, { from, to, revision }) {
    const { state } = room;
    guardRevision(state, revision);
    if (state.status !== 'active') throw new HttpError(409, '当前房间无法走棋。', state);
    if (player !== state.side) throw new HttpError(409, '还没轮到你走棋。', state);
    if (!square(from) || !square(to)) throw new HttpError(400, '棋盘坐标无效。', state);
    const actor = state.board[from];
    if (actor?.side !== player || !rules.legalMoves(state.board, from).includes(to)) {
      throw new HttpError(422, '这一步棋不合法。', state);
    }
    const victim = state.board[to];
    state.history.push({ from, to, actor, victim });
    state.board = rules.applyMove(state.board, from, to);
    state.side = player === 'red' ? 'black' : 'red';
    state.result = rules.outcome(state.board, state.side);
    state.lastMove = { from, to };
    delete state.drawOffer;
    if (state.result.winner) state.status = 'finished';
    publish(room);
  }

  function resign(room, player) {
    const { state } = room;
    if (state.status !== 'active') throw new HttpError(409, '当前对局不能认输。', state);
    state.result = { check: false, winner: player === 'red' ? 'black' : 'red', reason: 'resign' };
    state.status = 'finished';
    state.rematch = { red: false, black: false };
    delete state.drawOffer;
    publish(room);
  }

  function draw(room, player, { action, revision }) {
    const { state } = room;
    guardRevision(state, revision);
    if (state.status !== 'active') throw new HttpError(409, '当前对局不能进行和棋操作。', state);
    if (!['offer', 'accept', 'decline', 'cancel'].includes(action)) {
      throw new HttpError(400, '无效的和棋操作。', state);
    }

    const offer = state.drawOffer;
    if (action === 'offer') {
      if (offer) throw new HttpError(409, '已有一方发起和棋，请先处理当前请求。', state);
      state.drawOffer = { from: player, revision: state.revision };
    } else if (!offer) {
      throw new HttpError(409, '当前没有待处理的和棋请求。', state);
    } else if (action === 'cancel') {
      if (offer.from !== player) throw new HttpError(403, '只能取消自己发起的和棋请求。', state);
      delete state.drawOffer;
    } else {
      if (offer.from === player) throw new HttpError(409, '不能代替对方回应自己的和棋请求。', state);
      if (action === 'decline') {
        delete state.drawOffer;
      } else {
        state.result = { check: rules.inCheck(state.board, state.side), winner: null, reason: 'draw' };
        state.status = 'finished';
        delete state.drawOffer;
      }
    }
    publish(room);
  }

  function rematch(room, player, { revision }) {
    const { state } = room;
    guardRevision(state, revision);
    if (state.status !== 'active' && state.status !== 'finished') throw new HttpError(409, '当前房间无法开启下一局。', state);
    if (state.rematch[player]) return;
    state.rematch[player] = true;
    if (state.rematch.red && state.rematch.black) {
      delete state.drawOffer;
      Object.assign(state, newPosition(), {
        round: state.round + 1, status: 'active', rematch: { red: false, black: false },
      });
    }
    publish(room);
  }

  function leave(room, player) {
    const { state } = room;
    if (state.status === 'closed') return;
    state.players[player] = false;
    state.status = 'closed';
    state.rematch = { red: false, black: false };
    delete state.drawOffer;
    publish(room);
  }

  async function route(request, response) {
    const rawUrl = request.url || '/';
    const separator = rawUrl.indexOf('?');
    const rawPath = separator < 0 ? rawUrl : rawUrl.slice(0, separator);
    let pathname;
    try { pathname = decodeURIComponent(rawPath); } catch { throw new HttpError(400, '地址格式无效。'); }
    if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\u0000') || pathname.split('/').some(part => part === '..' || part === '.')) {
      throw new HttpError(404, '页面或资源不存在。');
    }
    if (!pathname.startsWith('/api/')) return serveStatic(request, response, pathname);

    const retryAfter = rateLimiter?.check(request, pathname);
    if (retryAfter) {
      response.setHeader('Retry-After', String(retryAfter));
      throw new HttpError(429, '请求过于频繁，请稍后再试。');
    }

    const origin = request.headers.origin;
    if (origin && origin !== requestOrigin(request).origin) throw new HttpError(403, '请从同一个游戏网页进入对局。');
    const query = new URLSearchParams(separator < 0 ? '' : rawUrl.slice(separator + 1));
    if (pathname === '/api/health') {
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        throw new HttpError(405, '此接口不支持该请求方法。');
      }
      return sendJson(response, 200, { service: 'xiangqi-rooms' });
    }
    if (pathname === '/api/rooms') {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new HttpError(405, '新建房间需要 POST 请求。');
      }
      await readJson(request);
      return createRoom(request, response);
    }

    if (pathname === '/api/auth/register' || pathname === '/api/auth/login' || pathname === '/api/auth/logout') {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new HttpError(405, '此接口不支持该请求方法。');
      }
      const body = await readJson(request);
      if (pathname === '/api/auth/register') return authRegister(response, body);
      if (pathname === '/api/auth/login') return authLogin(response, body);
      const token = bearerToken(request);
      if (token) authSessions.delete(token);
      return sendJson(response, 200, { ok: true });
    }
    if (pathname === '/api/auth/session') {
      if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        throw new HttpError(405, '此接口不支持该请求方法。');
      }
      const token = bearerToken(request);
      const session = token ? authSessions.get(token) : null;
      if (!session || Date.now() >= session.expiresAt) throw new HttpError(401, '登录已失效，请重新登录。');
      return sendJson(response, 200, { ok: true, phone: session.phone });
    }

    const match = /^\/api\/rooms\/([a-z\d]{6})\/(join|state|move|draw|resign|rematch|leave)$/i.exec(pathname);
    if (!match) throw new HttpError(404, '接口不存在。');
    const [, code, pathAction] = match;
    const action = pathAction.toLowerCase();
    const method = action === 'state' ? 'GET' : 'POST';
    if (request.method !== method) {
      response.setHeader('Allow', method);
      throw new HttpError(405, '此接口不支持该请求方法。');
    }
    if (action === 'state') {
      const room = findRoom(code);
      authenticate(request, room);
      const after = query.get('after');
      if (after !== null && (!/^\d+$/.test(after) || !validRevision(Number(after)))) throw new HttpError(400, '局面版本无效。', room.state);
      return waitForState(response, room, after === null ? null : Number(after));
    }

    const body = await readJson(request);
    const room = findRoom(code);
    if (action === 'join') return joinRoom(request, response, room);
    const player = authenticate(request, room);
    if (action === 'move') move(room, player, body);
    if (action === 'draw') draw(room, player, body);
    if (action === 'resign') resign(room, player);
    if (action === 'rematch') rematch(room, player, body);
    if (action === 'leave') leave(room, player);
    return sendJson(response, 200, { state: room.state });
  }

  const server = http.createServer({ requestTimeout: 20000, headersTimeout: 10000, connectionsCheckingInterval: 2000 }, (request, response) => {
    applySecurityHeaders(response);
    route(request, response).catch(error => {
      if (response.headersSent) return response.destroy();
      if (error instanceof HttpError) return sendJson(response, error.status, { error: error.message, state: error.state });
      console.error(error);
      return sendJson(response, 500, { error: '象棋服务出现错误，请稍后重试。' });
    });
  });
  const sweeper = setInterval(removeExpiredRooms, Math.max(25, Math.min(60000, idleMs, closedMs)));
  sweeper.unref();
  server.on('close', () => {
    clearInterval(sweeper);
    rateLimiter?.close();
  });
  return server;
}

function closeServer(server, timeoutMs = 5000) {
  return new Promise(resolve => {
    let settled = false;
    let timer;
    const finish = forced => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(forced);
    };
    timer = setTimeout(() => {
      server.closeAllConnections?.();
      finish(true);
    }, timeoutMs);
    server.close(() => finish(false));
  });
}

function installShutdownHandlers(server, { emitter = process, timeoutMs = 5000,
  exit = code => process.exit(code), log = () => {} } = {}) {
  let shutdownPromise = null;
  const handlers = new Map();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const handler = () => {
      if (!shutdownPromise) {
        log(`收到 ${signal}，正在停止象棋服务……`);
        shutdownPromise = closeServer(server, timeoutMs).then(forced => {
          if (forced) {
            log('仍有连接未关闭，已强制断开。');
            exit(1);
          } else {
            log('象棋服务已停止。');
            exit(0);
          }
          return forced;
        });
      }
      return shutdownPromise;
    };
    handlers.set(signal, handler);
    emitter.on(signal, handler);
  }
  return {
    done: () => shutdownPromise,
    remove: () => {
      for (const [signal, handler] of handlers) emitter.removeListener(signal, handler);
    },
  };
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { windowsHide: true, detached: true, stdio: 'ignore' });
  child.on('error', () => console.warn('未能自动打开浏览器，请复制上方网页地址。'));
  child.unref();
}

function verifiedExistingServer(port) {
  return new Promise(resolve => {
    const finish = found => {
      clearTimeout(timeout);
      resolve(found);
    };
    const request = http.get({ host: '127.0.0.1', port, path: '/api/health', agent: false }, response => {
      if (response.statusCode !== 200) {
        response.destroy();
        return finish(false);
      }
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
        if (body.length > 256) {
          response.destroy();
          finish(false);
        }
      });
      response.once('end', () => {
        try { finish(JSON.parse(body).service === 'xiangqi-rooms'); }
        catch { finish(false); }
      });
      response.once('error', () => finish(false));
    });
    const timeout = setTimeout(() => {
      request.destroy();
      finish(false);
    }, 1100);
    request.once('error', () => finish(false));
  });
}

function reportListening(port) {
  const localUrl = `http://127.0.0.1:${port}/`;
  console.log(`本机打开 ${localUrl}`);
  for (const address of lanAddresses()) console.log(`局域网打开 http://${address}:${port}/`);
  return localUrl;
}

if (require.main === module) {
  const requested = process.env.XIANGQI_PORT || '8088';
  const port = Number(requested);
  if (!/^\d{1,5}$/.test(requested) || port > 65535) {
    console.error('XIANGQI_PORT 必须是有效的端口号。');
    process.exitCode = 1;
  } else {
    const server = createServer();
    const shutdown = installShutdownHandlers(server, { log: console.log });
    const shouldOpen = process.argv.includes('--open');
    server.on('error', async error => {
      if (error.code === 'EADDRINUSE' && shouldOpen && port > 0 && await verifiedExistingServer(port)) {
        shutdown.remove();
        console.log('象棋联机服务已在运行。');
        openBrowser(reportListening(port));
        return;
      }
      shutdown.remove();
      console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用。` : `象棋服务无法启动：${error.message}`);
      process.exitCode = 1;
    });
    server.listen(port, '0.0.0.0', () => {
      const localUrl = reportListening(server.address().port);
      if (shouldOpen) openBrowser(localUrl);
    });
  }
}

module.exports = { createServer, clientIp, closeServer, installShutdownHandlers };
