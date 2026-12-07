(function () {
  'use strict';

  const KEY = 'xiangqi-auth-v1';
  const PHONE = /^1[3-9]\d{9}$/;
  const supported = location.protocol === 'http:' || location.protocol === 'https:';
  const listeners = new Set();
  let session = null;
  let resolveUnlocked;
  const unlocked = new Promise(resolve => { resolveUnlocked = resolve; });
  let gate, phoneInput, passInput, submitButton, registerButton, errorLine;

  const GATE_CSS = `
body.auth-locked { overflow: hidden; }
.auth-gate {
  position: fixed; inset: 0; z-index: 60;
  display: grid; place-items: center; padding: 20px;
  background:
    radial-gradient(1100px 640px at 14% -10%, rgba(201, 163, 94, 0.16), transparent 60%),
    radial-gradient(900px 560px at 108% 8%, rgba(178, 60, 46, 0.14), transparent 55%),
    rgba(6, 9, 7, 0.9);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  transition: opacity .45s ease;
  font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif;
}
.auth-gate[hidden] { display: none; }
.auth-gate.leave { opacity: 0; pointer-events: none; }
.auth-card {
  width: min(400px, 100%);
  padding: 32px 30px 24px;
  border-radius: 16px;
  border: 1px solid rgba(201, 163, 94, 0.34);
  background: linear-gradient(170deg, rgba(26, 32, 26, 0.96), rgba(13, 17, 14, 0.97));
  box-shadow: 0 30px 90px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 240, 200, 0.05);
  display: grid; justify-items: center; gap: 8px;
  color: #ece2cd;
  animation: auth-card-in .55s cubic-bezier(.16, 1, .3, 1) both;
}
@keyframes auth-card-in { from { opacity: 0; transform: translateY(26px) scale(.96); } }
.auth-stamp {
  display: grid; place-items: center; width: 52px; height: 52px; border-radius: 11px;
  color: #1a1206; background: linear-gradient(160deg, #efd69b, #c9a35e 62%, #a67c3d);
  font: 700 30px "Songti SC", "Noto Serif SC", "SimSun", serif;
  box-shadow: 0 8px 24px rgba(201, 163, 94, 0.35), inset 0 0 0 1px rgba(255, 240, 200, 0.5);
}
.auth-title { margin: 8px 0 0; font: 700 24px "Songti SC", "Noto Serif SC", "SimSun", serif; letter-spacing: .14em; color: #f4e2b8; }
.auth-sub { margin: 0 0 12px; color: #a89c83; font-size: 12.5px; letter-spacing: .06em; }
#auth-form { width: 100%; display: grid; gap: 14px; }
.auth-field { display: grid; gap: 6px; font-size: 13px; color: #cdbf9f; }
.auth-field input {
  width: 100%; min-height: 44px; padding: 0 13px;
  border-radius: 9px; border: 1px solid rgba(201, 163, 94, 0.3);
  background: rgba(8, 11, 9, 0.72); color: #f2e8d2;
  font-size: 15px; letter-spacing: .08em;
}
.auth-field input::placeholder { color: #6f6858; letter-spacing: .04em; }
.auth-field input:focus { outline: 2px solid rgba(201, 163, 94, 0.65); outline-offset: 1px; }
.auth-error { margin: 0; font-size: 13px; color: #ff9d8a; }
.auth-actions { display: grid; gap: 10px; }
.auth-submit {
  min-height: 46px; border: 0; border-radius: 10px;
  background: linear-gradient(160deg, #efd69b, #c9a35e 62%, #a67c3d);
  color: #1a1206; font-weight: 700; font-size: 15px; letter-spacing: .2em;
  box-shadow: 0 10px 26px rgba(201, 163, 94, 0.3);
}
.auth-submit:hover:not(:disabled) { filter: brightness(1.06); }
.auth-secondary {
  min-height: 42px; border-radius: 10px;
  border: 1px solid rgba(201, 163, 94, 0.42); background: rgba(201, 163, 94, 0.08);
  color: #ecd39a; font-size: 14px; letter-spacing: .12em;
}
.auth-secondary:hover:not(:disabled) { background: rgba(201, 163, 94, 0.18); }
.auth-note { margin: 4px 0 0; font-size: 11.5px; color: #7e7663; text-align: center; line-height: 1.7; }
@media (prefers-reduced-motion: reduce) {
  .auth-card { animation: none; }
  .auth-gate { transition: none; }
}
`;

  const GATE_HTML = `
<div class="auth-card">
  <span class="auth-stamp" aria-hidden="true">象</span>
  <h2 class="auth-title">手机号登录</h2>
  <p class="auth-sub">登录后进入棋局 · 登录状态多页面共享</p>
  <form id="auth-form" novalidate>
    <label class="auth-field"><span>手机号</span>
      <input id="auth-phone" type="tel" inputmode="numeric" maxlength="11" autocomplete="tel" placeholder="请输入 11 位手机号">
    </label>
    <label class="auth-field"><span>密码</span>
      <input id="auth-password" type="password" maxlength="64" autocomplete="current-password" placeholder="6–64 位密码">
    </label>
    <p id="auth-error" class="auth-error" role="alert" hidden></p>
    <div class="auth-actions">
      <button type="submit" id="auth-submit" class="auth-submit">登 录</button>
      <button type="button" id="auth-register" class="auth-secondary">注册新账号</button>
    </div>
  </form>
  <p class="auth-note">密码仅以加盐散列形式保存在棋局服务中，不会明文存储。<br>注销后所有已打开的页面会同时退出登录。</p>
</div>
`;

  function readStored() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY));
      if (value && typeof value.token === 'string' && PHONE.test(value.phone || '')) return value;
    } catch { /* 损坏的存储按未登录处理。 */ }
    return null;
  }

  function mask(phone) { return phone.slice(0, 3) + '****' + phone.slice(7); }

  function refreshHeader() {
    const user = document.getElementById('auth-user');
    const logout = document.getElementById('auth-logout');
    if (user) { user.textContent = session ? mask(session.phone) : ''; user.hidden = !session; }
    if (logout) logout.hidden = !session;
  }

  function emit() {
    for (const fn of listeners) { try { fn(session); } catch { /* 监听器异常不影响登录流程。 */ } }
  }

  function showError(message) { errorLine.textContent = message; errorLine.hidden = false; }
  function clearError() { errorLine.hidden = true; errorLine.textContent = ''; }

  function showGate() {
    document.body.classList.add('auth-locked');
    gate.hidden = false;
    gate.classList.remove('leave');
    refreshHeader();
  }

  function hideGate() {
    document.body.classList.remove('auth-locked');
    gate.classList.add('leave');
    setTimeout(() => { if (session) gate.hidden = true; }, 480);
    refreshHeader();
  }

  function lock() {
    session = null;
    try { localStorage.removeItem(KEY); } catch { /* 隐私模式下忽略。 */ }
    passInput.value = '';
    clearError();
    showGate();
    emit();
  }

  function unlock(next) {
    session = next;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 隐私模式下仅保持本页会话。 */ }
    hideGate();
    emit();
    resolveUnlocked();
  }

  async function post(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(value.error || '请求失败，请稍后重试。');
    return value;
  }

  async function verify(stored) {
    const response = await fetch('/api/auth/session', { headers: { Authorization: `Bearer ${stored.token}` } });
    if (!response.ok) throw new Error('登录已失效。');
    const value = await response.json();
    return { token: stored.token, phone: value.phone };
  }

  async function logout() {
    const current = session;
    lock();
    if (current) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${current.token}` },
        body: '{}',
      }).catch(() => {});
    }
  }

  function validate() {
    const phone = phoneInput.value.trim();
    const password = passInput.value;
    if (!PHONE.test(phone)) { showError('请输入有效的 11 位手机号。'); return null; }
    if (password.length < 6 || password.length > 64) { showError('密码长度需为 6–64 位。'); return null; }
    clearError();
    return { phone, password };
  }

  async function runAuth(path) {
    const values = validate();
    if (!values) return;
    submitButton.disabled = true;
    registerButton.disabled = true;
    submitButton.textContent = path === '/api/auth/register' ? '注册中…' : '登录中…';
    try {
      const value = await post(path, values);
      unlock({ token: value.token, phone: value.phone });
    } catch (error) {
      showError(error.message);
    } finally {
      submitButton.disabled = false;
      registerButton.disabled = false;
      submitButton.textContent = '登 录';
    }
  }

  function bindForm() {
    document.getElementById('auth-form').addEventListener('submit', event => {
      event.preventDefault();
      runAuth('/api/auth/login');
    });
    registerButton.addEventListener('click', () => runAuth('/api/auth/register'));
    document.addEventListener('click', event => {
      if (event.target.closest && event.target.closest('#auth-logout')) logout();
    });
  }

  function injectGate() {
    const style = document.createElement('style');
    style.textContent = GATE_CSS;
    document.head.appendChild(style);
    gate = document.createElement('div');
    gate.id = 'auth-gate';
    gate.className = 'auth-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.setAttribute('aria-label', '手机号登录');
    gate.innerHTML = GATE_HTML;
    document.body.appendChild(gate);
    phoneInput = gate.querySelector('#auth-phone');
    passInput = gate.querySelector('#auth-password');
    submitButton = gate.querySelector('#auth-submit');
    registerButton = gate.querySelector('#auth-register');
    errorLine = gate.querySelector('#auth-error');
  }

  function start() {
    if (!supported) { resolveUnlocked(); return; }
    injectGate();
    bindForm();
    window.addEventListener('storage', event => {
      if (event.key !== KEY && event.key !== null) return;
      const stored = readStored();
      if (!stored) { if (session) lock(); return; }
      if (session && session.token === stored.token) return;
      verify(stored).then(unlock).catch(() => { if (session) lock(); });
    });
    const stored = readStored();
    if (stored) {
      // 乐观放行：先隐藏登录门，再向服务器校验会话；失效则重新上锁。
      session = stored;
      gate.hidden = true;
      document.body.classList.remove('auth-locked');
      refreshHeader();
      verify(stored).then(unlock).catch(() => lock());
    } else {
      showGate();
      phoneInput.focus();
    }
  }

  window.XiangqiAuth = {
    supported,
    get session() { return session; },
    logout,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    unlocked,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
