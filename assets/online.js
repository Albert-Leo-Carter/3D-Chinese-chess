(() => {
  'use strict';

  const storageKey = 'xiangqi-online-session-v1';
  const ended = state => state?.status === 'closed';
  const isState = state => Boolean(state && Number.isSafeInteger(state.revision) && state.revision >= 0);
  const asCode = value => String(value ?? '').trim().toUpperCase();
  const validCode = code => /^[A-Z0-9]{6}$/.test(code);

  class RoomRequestError extends Error {
    constructor(message, status, state) {
      super(message);
      this.status = status;
      this.state = state;
    }
  }

  function credentials(data) {
    const code = asCode(data?.code);
    if (!validCode(code) || typeof data.token !== 'string' || !data.token || !['red', 'black'].includes(data.side)) return null;
    return Object.freeze({ code, token: data.token, side: data.side, inviteUrl: String(data.inviteUrl ?? '') });
  }

  function save(session) {
    try {
      if (session) window.sessionStorage.setItem(storageKey, JSON.stringify(session));
      else window.sessionStorage.removeItem(storageKey);
    } catch {
      // The room can stay connected when this tab has no storage access.
    }
  }

  function restore() {
    try {
      const value = window.sessionStorage.getItem(storageKey);
      if (value === null) return null;
      const session = credentials(JSON.parse(value));
      if (session) return session;
    } catch {
      // Invalid or inaccessible storage should not stop the local game.
    }
    save(null);
    return null;
  }

  function pause(milliseconds, signal) {
    if (signal.aborted) return Promise.resolve();
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, milliseconds);
      signal.addEventListener('abort', finish, { once: true });
    });
  }

  function pageHidden() {
    return window.document?.hidden === true || window.document?.visibilityState === 'hidden';
  }

  function wakeForVisibility(room) {
    if (!room) return;
    const resolve = room.resolveVisible;
    room.resolveVisible = null;
    room.visibilityWait = null;
    resolve?.();
  }

  function waitForVisible(room) {
    if (!pageHidden()) return Promise.resolve();
    if (!room.visibilityWait) {
      room.visibilityWait = new Promise(resolve => { room.resolveVisible = resolve; });
    }
    return room.visibilityWait;
  }

  async function request(path, { method = 'GET', data, token, signal, timeout = 11000 } = {}) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel, timeout);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });

    const headers = { Accept: 'application/json' };
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      const response = await window.fetch(path, {
        method,
        headers,
        signal: controller.signal,
        cache: 'no-store',
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload !== 'object') {
        const message = typeof payload?.error === 'string' ? payload.error : '联机服务暂不可用。';
        throw new RoomRequestError(message, response.status, payload?.state);
      }
      return payload;
    } catch (error) {
      if (error instanceof RoomRequestError || signal?.aborted) throw error;
      throw new Error(controller.signal.aborted ? '联机请求超时。' : '暂时无法连接房间服务器。');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  function create({ onState, onConnection, onClosed } = {}) {
    const supported = ['http:', 'https:'].includes(window.location.protocol);
    const suggestedCode = asCode(new URLSearchParams(window.location.search).get('room'));
    let current = null;
    let opening = null;
    let connection = null;

    function syncAfterResume() {
      const room = current;
      if (!room || pageHidden()) return;
      void reconnectNow();
      wakeForVisibility(room);
    }

    function handleVisibility() {
      syncAfterResume();
    }

    function handleOnline() {
      syncAfterResume();
    }

    window.document?.addEventListener?.('visibilitychange', handleVisibility);
    window.addEventListener?.('online', handleOnline);

    function setConnection(status) {
      if (status === connection) return;
      connection = status;
      onConnection?.(status);
    }

    function setRoomConnection(room, status) {
      if (current !== room) return;
      room.connection = status;
      if (!opening) setConnection(status);
    }

    function clearRoom(room, reason = '') {
      if (current !== room) return;
      current = null;
      room.controller.abort();
      wakeForVisibility(room);
      save(null);
      if (!opening) setConnection('offline');
      if (reason) onClosed?.(reason);
    }

    function receive(room, state) {
      if (!isState(state)) throw new Error('收到的房间状态格式有误。');
      if (current !== room || state.revision <= room.revision) return false;
      room.revision = state.revision;
      onState?.(state);
      if (ended(state)) clearRoom(room, '房间已关闭。');
      return true;
    }

    function roomPath(room, action) {
      return `/api/rooms/${room.session.code}/${action}`;
    }

    function handleRoomError(room, error, polling) {
      if (isState(error.state)) receive(room, error.state);
      if ([401, 404, 410].includes(error.status) || (polling && error.status === 403)) {
        clearRoom(room, error.message);
      } else if (polling || !error.status || error.status >= 500) {
        setRoomConnection(room, 'offline');
      }
    }

    async function fetchState(room, signal, timeout) {
      const after = room.revision < 0 ? '' : `?after=${room.revision}`;
      const { state } = await request(roomPath(room, `state${after}`), {
        token: room.session.token, signal, timeout,
      });
      if (!isState(state)) throw new Error('收到的房间状态格式有误。');
      return state;
    }

    function reconnectNow() {
      const room = current;
      if (!room) return Promise.resolve(null);
      if (room.refreshing) return room.refreshing;
      if (pageHidden()) return Promise.resolve(null);
      if (window.navigator?.onLine === false) return Promise.resolve(null);

      const operation = new AbortController();
      const cancel = () => operation.abort();
      const generation = ++room.syncGeneration;
      room.controller.signal.addEventListener('abort', cancel, { once: true });
      room.refreshing = (async () => {
        try {
          const state = await fetchState(room, operation.signal, 11000);
          if (current !== room) return null;
          receive(room, state);
          if (current === room) setRoomConnection(room, 'online');
          room.failures = 0;
          wakeForVisibility(room);
          return state;
        } catch (error) {
          if (current !== room || room.controller.signal.aborted) return null;
          if (error.name === 'AbortError') return null;
          handleRoomError(room, error, false);
          if (current === room) {
            room.failures += 1;
            setRoomConnection(room, 'offline');
          }
          return null;
        } finally {
          room.controller.signal.removeEventListener('abort', cancel);
          if (room.refreshing) room.refreshing = null;
        }
      })();
      return room.refreshing;
    }

    async function poll(room) {
      const signal = room.controller.signal;
      while (current === room) {
        await waitForVisible(room);
        if (current !== room) return;
        if (room.refreshing) {
          await room.refreshing;
          continue;
        }
        const generation = room.syncGeneration;
        try {
          const state = await fetchState(room, signal, 21000);
          if (current !== room) return;
          const fresh = receive(room, state);
          if (current !== room) return;
          if (generation !== room.syncGeneration) continue;
          setRoomConnection(room, 'online');
          room.failures = 0;
          if (!fresh) await pause(140, signal);
        } catch (error) {
          if (current !== room) return;
          const terminal = [401, 403, 404, 410].includes(error.status);
          if (generation !== room.syncGeneration && !terminal) continue;
          handleRoomError(room, error, true);
          if (current !== room) return;
          room.failures += 1;
          await pause(Math.min(5000, 480 * 2 ** Math.min(room.failures - 1, 4)), signal);
        }
      }
    }

    function adopt(session, initialState = null) {
      current?.controller.abort();
      wakeForVisibility(current);
      const room = {
        session, revision: -1, connection: 'connecting', controller: new AbortController(),
        refreshing: null, failures: 0, syncGeneration: 0,
        visibilityWait: null, resolveVisible: null,
      };
      current = room;
      save(session);
      setRoomConnection(room, initialState ? 'online' : 'connecting');
      if (initialState) receive(room, initialState);
      if (current === room) void poll(room);
      return session;
    }

    async function open(path) {
      if (!supported) throw new Error('请通过联机服务器地址打开游戏。');
      opening?.abort();
      const operation = new AbortController();
      opening = operation;
      setConnection('connecting');
      try {
        const result = await request(path, { method: 'POST', data: {}, signal: operation.signal });
        if (opening !== operation) return null;
        const session = credentials(result);
        if (!session || !isState(result.state)) throw new Error('收到的房间凭证格式有误。');
        opening = null;
        adopt(session, result.state);
        return { ...session, state: result.state };
      } catch (error) {
        if (opening !== operation) return null;
        opening = null;
        setConnection(current?.connection || 'offline');
        throw error;
      }
    }

    async function act(action, data) {
      const room = current;
      if (!room) throw new Error('当前没有联机房间。');
      try {
        const { state } = await request(roomPath(room, action), {
          method: 'POST', data, token: room.session.token, signal: room.controller.signal,
        });
        if (current !== room) return null;
        receive(room, state);
        setRoomConnection(room, 'online');
        return state;
      } catch (error) {
        if (current !== room) return null;
        handleRoomError(room, error, false);
        throw error;
      }
    }

    return {
      supported,
      suggestedCode,
      get session() { return current?.session || null; },
      async createRoom() { return open('/api/rooms'); },
      async joinRoom(value) {
        const code = asCode(value);
        if (!validCode(code)) throw new Error('请输入有效的 6 位房间号。');
        return open(`/api/rooms/${code}/join`);
      },
      async resume() {
        if (!supported || opening) return null;
        if (current) return current.session;
        const previous = restore();
        return previous ? adopt(previous) : null;
      },
      reconnectNow,
      refresh: reconnectNow,
      async move(from, to, revision) { return act('move', { from, to, revision }); },
      async draw(action, revision) { return act('draw', { action, revision }); },
      async resign() { return act('resign', {}); },
      async rematch(revision) { return act('rematch', { revision }); },
      async leave() {
        opening?.abort();
        opening = null;
        const room = current;
        if (!room) {
          save(null);
          setConnection('offline');
          return null;
        }
        clearRoom(room);
        try {
          const result = await request(roomPath(room, 'leave'), {
            method: 'POST', data: {}, token: room.session.token, timeout: 6500,
          });
          return result.state ?? null;
        } catch (error) {
          if ([401, 404, 410].includes(error.status)) return null;
          throw error;
        }
      },
    };
  }

  window.XiangqiOnline = { create };
})();
