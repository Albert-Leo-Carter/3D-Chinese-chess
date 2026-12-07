(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const canvas = $('#viewport');
  const sceneMessage = $('#scene-message');
  const status = $('#game-status');
  const rules = window.XiangqiRules;
  const effects = window.XiangqiEffects;
  const replayApi = window.XiangqiReplay;
  const soundApi = window.XiangqiSound;
  const introVeil = $('#intro-veil');
  const checkFlash = $('#check-flash');
  const finale = $('#finale');

  const descriptions = {
    cannon: { name: '炮轰', instruction: '镜头会降到侧前方。看炮弹越过红兵，命中黑车并照亮棋盘。' },
    horse: { name: '马踏', instruction: '红马沿「日」字跃起，落地打出双蹄印、尘浪和飞散的碎屑。' },
    chariot: { name: '車冲', instruction: '红车沿直线加速，两侧拖出实体光轨，撞击后碎片向前飞散。' },
    elephant: { name: '象踩', instruction: '黑象斜走两格，重落时激起发光裂纹和两层立体震波。' },
    pawn: { name: '兵冲砍杀', instruction: '红兵短距离突进，两层立体月牙斩光从黑卒身前扫过。' },
    advisor: { name: '士／仕护阵', instruction: '红仕在九宫内斜跨一步，立起菱形护盾，接触时盾面迸出碎片。' },
    general: { name: '将帅落印', instruction: '红帅走出一步，立体朱金印从高处压下，在落点留印。' },
    blackGeneral: { name: '将帅落印', instruction: '黑将走出一步，立体青金印从高处压下，在落点留印。' },
    blockedHorse: { name: '蹩马腿', instruction: '红兵挡在红马迈出的第一步上。落点受阻时会标出红兵的位置。' },
  };
  const sides = { red: '红方', black: '黑方' };
  const endReasons = { checkmate: '将死', stalemate: '困毙', general: '主将被吃', draw: '双方同意和棋', resign: '认输' };
  const guideKey = 'xiangqi-guide-dismissed-v1';
  const baseYaw = -0.15;
  // The models face +Z. Red starts on the +Z side of the board.
  const facingOpponent = piece => piece.side === 'red' ? Math.PI : 0;

  function makeMatch(board, side = 'red') {
    return { board, side, result: rules.outcome(board, side), history: [], lastMove: null };
  }

  function pieceName(piece) {
    return `${piece.side === 'red' ? '红' : '黑'}${rules.labels[piece.side][piece.type]}`;
  }

  function squareName(index) {
    const file = 'ABCDEFGHI'[index % 9];
    const rank = 10 - Math.floor(index / 9);
    return `${file}${rank}`;
  }

  async function init() {
    if (!rules || !effects || !window.XiangqiOnline || !replayApi || !soundApi || typeof window.createXiangqiScene !== 'function') {
      throw new Error('游戏资源未能加载，请在同一目录保留 index.html 和 assets 后重新打开。');
    }
    const scene = await window.createXiangqiScene(canvas);
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const modeButtons = $$('[data-mode]');
    const demoButtons = $$('[data-demo]');
    const generalSideControls = $('#general-side-controls');
    const generalSideButtons = $$('[data-general-side]');
    const playDemoButton = $('#play-demo');
    const gamePanel = $('#game-panel');
    const demoPanel = $('#demo-panel');
    const undoButton = $('#undo');
    const restartButton = $('#restart');
    const historyList = $('#moves');
    const sound = $('#sound-on');
    const onlinePanel = $('#online-panel');
    const codeInput = $('#room-code-input');
    const inviteInput = $('#room-invite');

    let mode = 'game';
    let demoName = 'cannon';
    let generalSide = 'red';
    let game = makeMatch(rules.initialBoard());
    let demo = makeMatch(rules.demoBoard(demoName), rules.demos[demoName].side);
    let selection = null;
    let destinations = [];
    let cursor = null;
    let warning = null;
    let action = null;
    let frameId = 0;
    let viewYaw = baseYaw;
    const lobby = makeMatch(rules.initialBoard());
    let networkGame = null;
    let queuedSnapshot = null;
    let connection = 'connecting';
    let roomBusy = false;
    let replay = null;
    let replayView = null;
    let localDrawOffer = null;
    let guideReturnFocus = null;
    let lastCheckSide = null;
    let lastFinaleKey = null;
    let finaleTimer = 0;
    const soundEngine = soundApi.create();
    sound.checked = !soundEngine.isMuted();

    const online = window.XiangqiOnline.create({
      onState: receiveSnapshot,
      onConnection(next) {
        const wasOnline = connection === 'online';
        connection = next;
        if (mode !== 'online') return;
        refreshRoom();
        if (networkGame && !action && (wasOnline || next === 'online')) {
          if (next !== 'online') changeSelection(null);
          announce(networkStatus());
          drawSoon();
        }
      },
      onClosed: clearRoom,
    });

    const match = () => {
      if (mode !== 'demo' && replayView) return replayView;
      if (mode === 'online') return networkGame ?? lobby;
      return mode === 'demo' ? demo : game;
    };
    const demoKey = () => (demoName === 'general' && generalSide === 'black' ? 'blackGeneral' : demoName);

    function announce(text) {
      status.textContent = text;
    }

    function statusFor(current) {
      if (current.result.reason === 'draw' && !current.result.winner) return '双方同意和棋，本局结束。';
      if (current.result.winner) {
        const loser = current.result.winner === 'red' ? '黑方' : '红方';
        return `${loser}${endReasons[current.result.reason]}，${sides[current.result.winner]}获胜。`;
      }
      if (current.result.check) return `${sides[current.side]}被将军，请解将。`;
      return `选择${sides[current.side]}棋子，查看合法落点。`;
    }

    function networkStatus() {
      if (!online.supported) return '启动双人对战服务后，可创建或加入房间。';
      if (!online.session) return '创建房间，或输入好友发来的房间码。';
      if (connection !== 'online') return connection === 'offline' ? '连接中断，正在自动重连。' : '正在连接房间。';
      if (!networkGame) return '正在同步棋局。';
      if (networkGame.status === 'waiting') return `等待好友加入并执${online.session.side === 'red' ? '黑' : '红'}。`;
      if (networkGame.status === 'finished') return statusFor(networkGame);
      if (networkGame.drawOffer) {
        return networkGame.drawOffer.from === online.session.side
          ? '和棋请求已发出，等待对方回应。'
          : '对方请求和棋，可接受、拒绝或继续走棋。';
      }
      if (networkGame.status === 'closed') return '房间已关闭。';
      if (networkGame.side !== online.session.side) return `${sides[networkGame.side]}走棋，等待对手。`;
      return networkGame.result.check ? '你被将军了，请解将。' : '轮到你走棋，点击己方棋子。';
    }

    function noteRoom(text = '', error = false) {
      const notice = $('#room-notice');
      notice.textContent = text;
      notice.dataset.error = String(error);
      notice.hidden = !text;
    }

    function refreshRoom() {
      const session = online.session;
      const inRoom = Boolean(session);
      const busy = roomBusy || Boolean(action);
      const waitingForVote = inRoom && networkGame?.rematch?.[session.side];
      const other = session?.side === 'red' ? 'black' : 'red';
      $('#room-lobby').hidden = inRoom;
      $('#room-active').hidden = !inRoom;
      $('#room-join-form').hidden = !online.supported;
      $('#room-create').hidden = !online.supported;
      $('#room-create').disabled = busy;
      $('#room-join').disabled = busy;
      if (!online.supported) {
        $('#room-help').textContent = '请双击游戏文件夹内的「启动双人对战.cmd」，从启动后打开的网页进入房间。';
      }
      if (!session) return;
      $('#room-code').textContent = session.code;
      inviteInput.value = session.inviteUrl;
      const badge = $('#room-connection');
      badge.dataset.status = connection;
      badge.textContent = { connecting: '连接中', online: '连接正常', offline: '重连中' }[connection];
      for (const side of ['red', 'black']) {
        $('#room-' + side).textContent = `${sides[side]}${side === session.side ? ' · 你' : networkGame?.players?.[side] ? ' · 已加入' : ' · 等待加入'}`;
      }
      const rematch = $('#room-rematch');
      rematch.disabled = busy || connection !== 'online' || !networkGame?.players?.[other] || waitingForVote;
      rematch.textContent = waitingForVote ? '等待对方同意' : networkGame?.rematch?.[other] ? '同意重开' : '申请重开';
      $('#room-leave').disabled = busy;
      $('#room-reconnect').hidden = connection === 'online';
      $('#room-reconnect').disabled = busy;
      $('#room-share').hidden = typeof navigator.share !== 'function';
      $('#room-share').disabled = !inviteInput.value;
      $('#room-copy').disabled = !inviteInput.value;
    }

    function realMatch() {
      return mode === 'online' ? networkGame : game;
    }

    function rebuildReplay(index = null) {
      const current = realMatch();
      if (!current || mode === 'demo' || !current.history.length) {
        replay = null;
        replayView = null;
        return;
      }
      const previousIndex = index ?? replay?.index ?? current.history.length;
      replay = replayApi.createReplay({
        initialBoard: rules.initialBoard(),
        history: current.history,
        startSide: 'red',
        applyMove: rules.applyMove,
      });
      replay.goTo(Math.min(previousIndex, replay.count));
      replayView = {
        board: replay.board(),
        side: replay.side(),
        result: { check: false, winner: null, reason: null },
        history: current.history,
        lastMove: replay.index > 0 ? current.history[replay.index - 1] : null,
      };
    }

    function exitReplay(announceExit = true) {
      if (!replay) return;
      replay = null;
      replayView = null;
      changeSelection(null);
      if (announceExit) announce(`已退出复盘。${mode === 'online' ? networkStatus() : statusFor(game)}`);
    }

    function replayStep(step) {
      if (!replay || action) return;
      const moved = step();
      if (!moved) return;
      rebuildReplay(replay.index);
      changeSelection(null);
      announce(`复盘第 ${replay.index} / ${replay.count} 手${replay.index === replay.count ? '（最新局面）' : ''}。`);
      refreshHeader();
      refreshHistory();
      drawSoon();
    }

    function flashCheck() {
      if (motionPreference.matches) return;
      checkFlash.hidden = false;
      checkFlash.classList.remove('active');
      void checkFlash.offsetWidth;
      checkFlash.classList.add('active');
    }

    function hideFinale() {
      clearTimeout(finaleTimer);
      finale.hidden = true;
      finale.classList.remove('active');
    }

    function showFinale(winner, reason) {
      $('#finale-glyph').textContent = winner ? '勝' : '和';
      $('#finale-title').textContent = winner ? `${sides[winner]}获胜` : '双方和棋';
      $('#finale-sub').textContent = winner ? endReasons[reason] || '对局结束' : '双方同意和棋';
      finale.dataset.side = winner ?? 'draw';
      finale.hidden = false;
      finale.classList.remove('active');
      void finale.offsetWidth;
      finale.classList.add('active');
      clearTimeout(finaleTimer);
      finaleTimer = setTimeout(hideFinale, 3200);
    }
    finale.addEventListener('click', hideFinale);

    function refreshOutcome() {
      const current = realMatch();
      const finished = Boolean(current && (current.result.winner || current.result.reason === 'draw'));
      const finaleKey = finished && mode !== 'demo'
        ? `${mode}|${current.round ?? 0}|${current.history.length}|${current.result.winner}|${current.result.reason}`
        : null;
      if (finaleKey && finaleKey !== lastFinaleKey) showFinale(current.result.winner, current.result.reason);
      lastFinaleKey = finaleKey;
      $('#outcome-panel').hidden = !finished;
      if (finished) {
        const winner = current.result.winner;
        $('#outcome-title').textContent = winner ? `${sides[winner]}获胜` : '双方和棋';
        $('#outcome-detail').textContent = current.result.reason === 'draw'
          ? '双方均同意和棋，本局结束。'
          : `${endReasons[current.result.reason] || '对局结束'} · ${sides[winner]}获胜。可复盘或申请再来一局。`;
        const waiting = mode === 'online' && online.session && current.rematch?.[online.session.side];
        const other = online.session?.side === 'red' ? 'black' : 'red';
        $('#outcome-rematch').disabled = Boolean(action || roomBusy) || (mode === 'online' && (connection !== 'online' || !current.players?.[other] || waiting));
        $('#outcome-rematch').textContent = mode === 'game' ? '重新开局' : waiting ? '等待对方同意' : current.rematch?.[other] ? '同意重开' : '申请重开';
      }

      const active = current && !finished && current.status !== 'waiting' && current.status !== 'closed'
        && (mode !== 'online' || (online.session && networkGame && current.status === 'active'));
      const canDraw = mode !== 'demo' && active && !action && !replay;
      const resignButton = $('#resign-button');
      if (canDraw) {
        resignButton.hidden = false;
        resignButton.disabled = Boolean(roomBusy) || (mode === 'online' && connection !== 'online');
      } else {
        disarmResign();
        resignButton.hidden = true;
      }
      const offer = mode === 'online' ? current?.drawOffer : localDrawOffer;
      const ownOffer = Boolean(offer && mode === 'online' && offer.from === online.session?.side);
      $('#draw-offer').hidden = Boolean(offer) || !canDraw;
      $('#draw-offer').disabled = Boolean(roomBusy) || (mode === 'online' && connection !== 'online');
      $('#draw-response').hidden = !offer || ownOffer;
      $('#draw-cancel').hidden = !offer || (mode === 'online' && !ownOffer);
      $('#draw-cancel').disabled = Boolean(roomBusy);
      $('#draw-accept').disabled = Boolean(roomBusy) || (mode === 'online' && connection !== 'online');
      $('#draw-decline').disabled = Boolean(roomBusy) || (mode === 'online' && connection !== 'online');
      const drawStatus = $('#draw-status');
      drawStatus.hidden = !offer;
      if (offer) {
        drawStatus.textContent = ownOffer ? '请求已发出，等待对方回应。' : '对方请求和棋，请选择接受或拒绝。';
      }
    }

    function refreshHeader() {
      const current = match();
      const currentDemo = demoKey();
      const turn = mode === 'demo' ? rules.demos[currentDemo].side : current.result.winner || current.side;
      const glyph = $('#turn-glyph');
      glyph.textContent = rules.labels[turn].general;
      glyph.dataset.side = turn;
      glyph.classList.toggle('red', turn === 'red');
      glyph.classList.toggle('black', turn === 'black');
      if (replay) {
        $('#turn-label').textContent = `复盘 · 第 ${replay.index} 手`;
        $('#turn-detail').textContent = `${sides[current.side]}行棋前的局面 · 共 ${replay.count} 手`;
      } else if (mode === 'demo') {
        let detail = demo.history.length ? '演示完成' : '预设局面';
        if (warning !== null) detail = '马腿受阻';
        if (action) detail = '正在播放';
        $('#turn-label').textContent = descriptions[currentDemo].name;
        $('#turn-detail').textContent = detail;
      } else if (mode === 'online' && (!networkGame || networkGame.status === 'waiting')) {
        $('#turn-label').textContent = networkGame ? '等待对手' : '双人联机';
        $('#turn-detail').textContent = online.session ? `你执${sides[online.session.side]}` : '局域网对战';
      } else {
        const drawn = current.result.reason === 'draw' && !current.result.winner;
        $('#turn-label').textContent = drawn ? '双方和棋' : current.result.winner ? `${sides[turn]}获胜` : `${sides[turn]}走棋`;
        const detail = drawn || current.result.winner ? endReasons[current.result.reason] : `第 ${Math.floor(current.history.length / 2) + 1} 回合`;
        $('#turn-detail').textContent = mode === 'online' && online.session ? `第 ${current.round} 局 · ${detail}` : detail;
      }
      const modeLabel = $('#mode-label');
      modeLabel.textContent = $('#turn-label').textContent;
      modeLabel.dataset.side = mode === 'demo' ? '' : turn;

      gamePanel.hidden = mode !== 'game' && (mode !== 'online' || !networkGame);
      $('#local-actions').hidden = mode !== 'game';
      onlinePanel.hidden = mode !== 'online';
      demoPanel.hidden = mode !== 'demo';
      generalSideControls.hidden = mode !== 'demo' || demoName !== 'general';
      $('#demo-desc').textContent = descriptions[currentDemo].instruction;
      for (const button of modeButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
        button.disabled = Boolean(action) || roomBusy;
      }
      for (const button of demoButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.demo === demoName));
        button.disabled = Boolean(action);
      }
      for (const button of generalSideButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.generalSide === generalSide));
        button.disabled = Boolean(action);
      }
      playDemoButton.disabled = Boolean(action);
      playDemoButton.textContent = demoName === 'blockedHorse' ? '查看阻挡位置' : demo.history.length ? '重播演示' : '播放演示';
      undoButton.disabled = Boolean(action || replay) || game.history.length === 0;
      restartButton.disabled = Boolean(action);
      const history = realMatch()?.history ?? [];
      $('#replay-enter').hidden = mode === 'demo' || !history.length || Boolean(replay);
      $('#replay-enter').disabled = Boolean(action);
      $('#replay-bar').hidden = !replay;
      if (replay) {
        $('#replay-position').textContent = replay.index === replay.count ? '最新局面' : `第 ${replay.index} / ${replay.count} 手`;
        $('#replay-count').textContent = replay.index === 0 ? '开局' : `${replay.index} 手后`;
        $('#replay-first').disabled = !replay.canPrevious;
        $('#replay-prev').disabled = !replay.canPrevious;
        $('#replay-next').disabled = !replay.canNext;
        $('#replay-last').disabled = !replay.canNext;
      }
      refreshOutcome();
      refreshRoom();
    }

    function refreshHistory() {
      const history = realMatch()?.history ?? [];
      const rows = history.map(({ from, to, actor, victim }, index) => {
        const entry = document.createElement('li');
        entry.className = 'move-entry';
        entry.dataset.side = actor.side;

        const number = document.createElement('span');
        number.className = 'move-number';
        number.textContent = `${index + 1}.`;

        const text = document.createElement('span');
        text.className = 'move-text';
        text.textContent = `${pieceName(actor)} ${squareName(from)} → ${squareName(to)}${victim ? ` 吃${pieceName(victim)}` : ''}`;
        entry.append(number, text);
        return entry;
      });

      if (!rows.length) {
        const empty = document.createElement('li');
        empty.className = 'move-empty';
        empty.textContent = '暂无走棋';
        rows.push(empty);
      }
      historyList.replaceChildren(...rows);
      historyList.scrollTop = historyList.scrollHeight;
      $('#move-count').textContent = `${history.length} 手`;
    }

    function changeSelection(index) {
      selection = index;
      destinations = index === null ? [] : rules.legalMoves(match().board, index);
      if (mode === 'demo') {
        const { from, to } = rules.demos[demoKey()];
        destinations = index === from ? destinations.filter(target => target === to) : [];
      }
    }

    function render(sample) {
      const current = match();
      const pieces = [];
      for (let index = 0; index < current.board.length; index += 1) {
        const piece = current.board[index];
        if (!piece) continue;
        const coordinates = scene.squarePoint(index);
        const body = { ...piece, ...coordinates, index, y: 0, yaw: facingOpponent(piece), pitch: 0, opacity: 1, scale: 1 };
        if (action && sample && index === action.from) Object.assign(body, sample.actor);
        if (action && sample && index === action.to && sample.victim) Object.assign(body, sample.victim);
        pieces.push(body);
      }
      const checked = current.result.check
        ? current.board.findIndex(piece => piece?.side === current.side && piece.type === 'general')
        : -1;
      const checkSide = current.result.check && !replay ? current.side : null;
      if (checkSide && checkSide !== lastCheckSide) flashCheck();
      lastCheckSide = checkSide;
      const fixture = mode === 'demo' ? rules.demos[demoKey()] : null;
      scene.render({
        pieces,
        selected: selection,
        targets: destinations.map(index => ({ index, capture: Boolean(current.board[index]) })),
        cursor,
        lastMove: current.lastMove,
        check: checked < 0 ? null : checked,
        warning,
        cues: sample?.cues ?? [],
        ghosts: sample?.ghosts ?? [],
        volumes: sample?.volumes ?? [],
        light: sample?.light ?? null,
        cinema: sample?.cinema ?? null,
        focus: fixture ? { from: scene.squarePoint(fixture.from), to: scene.squarePoint(fixture.to) } : null,
      });
    }

    function updateRoomUrl(code) {
      if (!online.supported) return;
      const url = new URL(window.location.href);
      if (code) url.searchParams.set('room', code);
      else url.searchParams.delete('room');
      window.history.replaceState(null, '', url);
    }

    function seatView(side) {
      viewYaw = baseYaw;
      scene.resetView();
      if (side === 'black') {
        viewYaw += Math.PI;
        scene.flip();
      }
    }

    function presentSnapshot(next, capture = '') {
      const first = networkGame?.code !== next.code;
      const newRound = !first && next.round !== networkGame.round;
      networkGame = next;
      if (first) updateRoomUrl(next.code);
      if (mode !== 'online') return;
      if (first) seatView(online.session?.side);
      if (newRound) noteRoom('双方已同意，新一局开始。');
      if (newRound || first) exitReplay(false);
      if ((first || newRound) && !motionPreference.matches) scene.intro({ duration: 1500, spin: 0.6, lift: 0.3, pull: 1.6 });
      if (replay) {
        const viewingIndex = Math.min(replay.index, next.history.length);
        rebuildReplay(viewingIndex);
      }
      warning = null;
      cursor = null;
      changeSelection(null);
      announce(replay ? `正在复盘第 ${replay.index} / ${replay.count} 手，最新局面已同步。` : `${capture}${networkStatus()}`);
      refreshHeader();
      refreshHistory();
      if (!replay) drawSoon();
    }

    function receiveSnapshot(next) {
      if (mode !== 'online') {
        presentSnapshot(next);
        return;
      }
      if (action?.snapshot) {
        queuedSnapshot = next;
        return;
      }
      if (replay) {
        presentSnapshot(next);
        return;
      }
      const last = next.history.at(-1);
      const singleMove = last && next.code === networkGame?.code && next.round === networkGame.round
        && next.status !== 'closed' && next.history.length === networkGame.history.length + 1
        && networkGame.board[last.from]?.id === last.actor.id;
      if (singleMove) startMove(last.from, last.to, next);
      else presentSnapshot(next);
    }

    function clearRoom(reason = '已离开房间。') {
      networkGame = null;
      queuedSnapshot = null;
      exitReplay(false);
      localDrawOffer = null;
      if (action?.snapshot) action = null;
      updateRoomUrl('');
      codeInput.value = '';
      noteRoom(reason);
      if (mode !== 'online') return;
      warning = null;
      cursor = null;
      changeSelection(null);
      seatView();
      announce(networkStatus());
      refreshHeader();
      refreshHistory();
      drawSoon();
    }

    async function roomCommand(run) {
      if (roomBusy || action) return;
      roomBusy = true;
      noteRoom();
      refreshHeader();
      try {
        await run();
      } catch (error) {
        noteRoom(error.message, true);
        if (mode === 'online' && !action) announce(networkStatus());
      } finally {
        roomBusy = false;
        refreshHeader();
      }
    }

    function commit() {
      const current = match();
      const { from, to, actor, victim, snapshot } = action;
      const capture = victim ? `${pieceName(actor)}吃掉${pieceName(victim)}。` : '';
      action = null;
      if (snapshot) {
        const queued = queuedSnapshot;
        queuedSnapshot = null;
        presentSnapshot(snapshot, capture);
        if (queued) receiveSnapshot(queued);
        return;
      }
      current.history.push({
        from, to, actor, victim, board: current.board,
        side: current.side, lastMove: current.lastMove,
      });
      current.board = rules.applyMove(current.board, from, to);
      current.lastMove = { from, to };
      current.side = current.side === 'red' ? 'black' : 'red';
      current.result = rules.outcome(current.board, current.side);
      localDrawOffer = null;
      announce(mode === 'game' ? `${capture}${statusFor(current)}` : `${capture}演示完成。`);
      refreshHeader();
      refreshHistory();
      drawSoon();
    }

    function drawFrame(now) {
      frameId = 0;
      if (!action) {
        render();
        return;
      }

      if (action.snapshot) {
        // A slow frame in one client should not skip the other's move animation.
        if (action.lastFrame === null) action.animation.startTime = now;
        else action.animation.startTime += Math.max(0, now - action.lastFrame - 90);
        action.lastFrame = now;
      }
      const sample = effects.sample(action.animation, now);
      if (sound.checked && sample.sound && !action.sounds.has(sample.sound)) {
        action.sounds.add(sample.sound);
        effects.playSound(sample.sound);
      }
      if (sample.done) {
        commit();
        return;
      }
      render(sample);
      drawSoon();
    }

    function drawSoon() {
      if (!frameId) frameId = requestAnimationFrame(drawFrame);
    }

    function startMove(from, to, snapshot = null) {
      const current = match();
      const actor = current.board[from];
      const victim = current.board[to];
      const screen = actor.type === 'cannon' && victim ? rules.cannonScreen(current.board, from, to) : null;
      const animation = effects.createAnimation({
        piece: actor,
        from: scene.squarePoint(from),
        to: scene.squarePoint(to),
        screen: screen === null ? null : scene.squarePoint(screen),
        victim,
        reducedMotion: motionPreference.matches,
        demonstration: mode === 'demo',
        currentYaw: facingOpponent(actor),
        muzzle: scene.muzzle(actor),
      }, performance.now());
      action = { from, to, actor, victim, animation, sounds: new Set(), snapshot, lastFrame: null };
      if (mode !== 'demo') {
        try {
          soundEngine.unlock();
          if (sound.checked) soundEngine.playMove(actor.type, Boolean(victim));
        } catch {
          // Audio is optional; a failure must never interrupt the board state.
        }
      }
      warning = null;
      changeSelection(null);
      announce(victim ? `${pieceName(actor)}正在吃${pieceName(victim)}。` : `${pieceName(actor)}正在走棋。`);
      refreshHeader();
      drawSoon();
    }

    function submitMove(from, to) {
      if (mode === 'online') {
        void roomCommand(() => online.move(from, to, networkGame.revision));
      } else {
        startMove(from, to);
      }
    }

    function warnBlockedHorse(from, to) {
      const board = match().board;
      const leg = board[from]?.type === 'horse' ? rules.horseLeg(from, to) : null;
      if (leg === null || !board[leg]) return false;
      warning = leg;
      announce(`${pieceName(board[leg])}挡住马腿，请选择其他落点。`);
      if (mode === 'demo') refreshHeader();
      drawSoon();
      return true;
    }

    function selectSquare(index) {
      const current = match();
      if (action || roomBusy || replay || current.result.winner || current.result.reason === 'draw' || index === null || index < 0) return;
      if (mode === 'online' && (connection !== 'online' || networkGame?.status !== 'active' || networkGame.side !== online.session?.side)) {
        announce(networkStatus());
        return;
      }
      warning = null;
      const piece = current.board[index];

      if (mode === 'demo') {
        const { from, to } = rules.demos[demoKey()];
        if (demo.history.length) {
          announce('选择「重播演示」再看一次。');
          return;
        }
        if (index === to) {
          if (warnBlockedHorse(from, to)) return;
          if (rules.legalMoves(current.board, from).includes(to)) startMove(from, to);
          return;
        }
        if (index === from) {
          changeSelection(from);
          announce('已选中演示棋子，请点选目标或播放演示。');
        } else {
          announce('请点击演示棋子或目标，或选择「播放演示」。');
        }
        refreshHeader();
        drawSoon();
        return;
      }

      if (piece?.side === current.side) {
        if (selection === index) {
          changeSelection(null);
          announce(mode === 'online' ? networkStatus() : statusFor(current));
        } else {
          changeSelection(index);
          announce(destinations.length
            ? `已选${pieceName(piece)}，请选择落点。`
            : `${pieceName(piece)}当前没有合法落点。`);
        }
      } else if (selection !== null) {
        if (destinations.includes(index)) {
          submitMove(selection, index);
          return;
        }
        if (warnBlockedHorse(selection, index)) return;
        announce(current.result.check ? '这一步不能解除将军，请选择其他落点。' : '此处不可落子，请选择标记的交叉点。');
      } else if (piece) {
        announce(`请先选择${sides[current.side]}的棋子。`);
      }
      drawSoon();
    }

    function setDemo(name) {
      demoName = name;
      const key = demoKey();
      const { from, side } = rules.demos[key];
      demo = makeMatch(rules.demoBoard(key), side);
      warning = null;
      cursor = null;
      changeSelection(from);
      announce(descriptions[key].instruction);
      refreshHeader();
      drawSoon();
    }

    function switchMode(nextMode) {
      if (action || roomBusy || mode === nextMode) return;
      const previous = mode;
      exitReplay(false);
      localDrawOffer = null;
      mode = nextMode;
      if (previous === 'online' || mode === 'online') seatView(mode === 'online' ? online.session?.side : null);
      if (mode === 'demo') {
        setDemo(demoName);
        return;
      }
      hideFinale();
      warning = null;
      cursor = null;
      changeSelection(null);
      if (!motionPreference.matches) scene.intro({ duration: 1300, spin: 0.5, lift: 0.26, pull: 1.5 });
      announce(mode === 'online' ? networkStatus() : statusFor(game));
      refreshHeader();
      refreshHistory();
      drawSoon();
    }

    $('#room-create').addEventListener('click', () => {
      void roomCommand(() => online.createRoom());
    });

    codeInput.addEventListener('input', () => {
      codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    });

    $('#room-join-form').addEventListener('submit', event => {
      event.preventDefault();
      if (codeInput.value.length === 6) void roomCommand(() => online.joinRoom(codeInput.value));
    });

    $('#room-copy').addEventListener('click', async () => {
      const invitation = inviteInput.value;
      if (!invitation || !online.session) return;
      try {
        if (!navigator.clipboard) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(invitation);
        noteRoom('邀请链接已复制。');
      } catch {
        inviteInput.focus();
        inviteInput.select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch { /* Selection remains available. */ }
        noteRoom(copied ? '邀请链接已复制。' : '浏览器未允许自动复制；邀请链接已选中，请长按或按 Ctrl+C 手动复制。', !copied);
      }
    });

    $('#room-share').addEventListener('click', async () => {
      if (!online.session || !inviteInput.value || typeof navigator.share !== 'function') return;
      try {
        await navigator.share({ title: '来下一盘 3D 象棋', text: `房间 ${online.session.code}`, url: inviteInput.value });
        noteRoom('邀请已分享。');
      } catch (error) {
        if (error?.name === 'AbortError') return;
        noteRoom('系统分享未完成，可以改用“复制邀请”。', true);
      }
    });

    $('#room-reconnect').addEventListener('click', () => {
      if (!online.session || roomBusy) return;
      noteRoom('正在立即同步棋局…');
      Promise.resolve(online.reconnectNow?.()).then(() => {
        if (online.session) noteRoom(connection === 'online' ? '棋局已同步。' : '暂时仍未连接，将继续自动重试。', connection !== 'online');
      }).catch(error => noteRoom(error.message || '暂时无法重连，将继续自动重试。', true));
    });

    function requestDraw(drawAction) {
      if (mode === 'online') {
        if (!networkGame) return;
        void roomCommand(() => online.draw(drawAction, networkGame.revision));
        return;
      }
      if (mode !== 'game' || action || replay) return;
      if (drawAction === 'offer') {
        localDrawOffer = { from: game.side };
        announce(`${sides[game.side]}请求和棋，请另一方选择接受或拒绝。`);
      } else if (drawAction === 'cancel' || drawAction === 'decline') {
        localDrawOffer = null;
        announce(drawAction === 'decline' ? '已拒绝和棋，继续对局。' : '已撤回和棋请求。');
      } else if (drawAction === 'accept') {
        localDrawOffer = null;
        game.result = { check: rules.inCheck(game.board, game.side), winner: null, reason: 'draw' };
        announce(statusFor(game));
      }
      refreshHeader();
      drawSoon();
    }

    let resignTimer = null;
    function disarmResign() {
      if (resignTimer === null) return;
      clearTimeout(resignTimer);
      resignTimer = null;
      const button = $('#resign-button');
      button.textContent = '认输';
      button.classList.remove('confirming');
    }

    $('#resign-button').addEventListener('click', () => {
      const button = $('#resign-button');
      if (resignTimer === null) {
        button.textContent = '再点一次确认认输';
        button.classList.add('confirming');
        resignTimer = setTimeout(disarmResign, 3000);
        return;
      }
      disarmResign();
      if (mode === 'online') {
        if (networkGame) void roomCommand(() => online.resign());
        return;
      }
      if (mode !== 'game' || action || replay) return;
      localDrawOffer = null;
      game.result = { check: false, winner: game.side === 'red' ? 'black' : 'red', reason: 'resign' };
      announce(statusFor(game));
      refreshHeader();
      drawSoon();
    });

    $('#draw-offer').addEventListener('click', () => requestDraw('offer'));
    $('#draw-accept').addEventListener('click', () => requestDraw('accept'));
    $('#draw-decline').addEventListener('click', () => requestDraw('decline'));
    $('#draw-cancel').addEventListener('click', () => requestDraw('cancel'));

    function requestRematch() {
      if (mode === 'online') {
        if (networkGame) void roomCommand(() => online.rematch(networkGame.revision));
      } else {
        restartButton.click();
      }
    }

    $('#room-rematch').addEventListener('click', requestRematch);
    $('#outcome-rematch').addEventListener('click', requestRematch);
    $('#outcome-replay').addEventListener('click', () => {
      if (!realMatch()?.history.length) return;
      rebuildReplay(realMatch().history.length);
      changeSelection(null);
      announce('已进入复盘，可逐步查看；退出后回到最新局面。');
      refreshHeader();
      drawSoon();
    });
    $('#replay-enter').addEventListener('click', () => {
      if (!realMatch()?.history.length) return;
      rebuildReplay(realMatch().history.length);
      replayStep(replay.first);
    });
    $('#replay-first').addEventListener('click', () => replayStep(replay?.first));
    $('#replay-prev').addEventListener('click', () => replayStep(replay?.previous));
    $('#replay-next').addEventListener('click', () => replayStep(replay?.next));
    $('#replay-last').addEventListener('click', () => replayStep(replay?.last));
    $('#replay-exit').addEventListener('click', () => {
      exitReplay();
      refreshHeader();
      refreshHistory();
      drawSoon();
    });

    $('#room-leave').addEventListener('click', () => {
      void roomCommand(async () => {
        try { await online.leave(); }
        finally { if (!online.session) clearRoom(); }
      });
    });

    playDemoButton.addEventListener('click', () => {
      if (action || mode !== 'demo') return;
      setDemo(demoName);
      const { from, to } = rules.demos[demoKey()];
      if (warnBlockedHorse(from, to)) return;
      if (rules.legalMoves(demo.board, from).includes(to)) startMove(from, to);
    });

    undoButton.addEventListener('click', () => {
      if (action || replay || mode !== 'game' || !game.history.length) return;
      localDrawOffer = null;
      const { board, side, lastMove } = game.history.pop();
      Object.assign(game, { board, side, lastMove, result: rules.outcome(board, side) });
      warning = null;
      cursor = null;
      changeSelection(null);
      announce(`已悔棋。${statusFor(game)}`);
      refreshHeader();
      refreshHistory();
      drawSoon();
    });

    restartButton.addEventListener('click', () => {
      if (action || mode !== 'game') return;
      exitReplay(false);
      localDrawOffer = null;
      game = makeMatch(rules.initialBoard());
      hideFinale();
      warning = null;
      cursor = null;
      changeSelection(null);
      if (!motionPreference.matches) scene.intro({ duration: 1500, spin: 0.6, lift: 0.3, pull: 1.6 });
      announce('已重新开局，轮到红方走棋。');
      refreshHeader();
      refreshHistory();
      drawSoon();
    });

    sound.addEventListener('change', () => {
      soundEngine.setMuted(!sound.checked);
      if (sound.checked) {
        try { soundEngine.unlock(); } catch { /* Audio remains optional. */ }
      }
    });
    window.addEventListener('storage', event => {
      if (event.key === 'xiangqi-sound-preferences-v1') {
        soundEngine.reloadPreferences?.();
        sound.checked = !soundEngine.isMuted();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        soundEngine.reloadPreferences?.();
        sound.checked = !soundEngine.isMuted();
      }
    });

    const guide = $('#guide-popover');
    const guideDialog = $('.guide-dialog');
    function readGuidePreference() {
      try { return window.localStorage.getItem(guideKey) === '1'; }
      catch { return false; }
    }
    function dismissGuide(remember = true) {
      if (guide.hidden) return;
      guide.hidden = true;
      document.body.classList.remove('guide-open');
      if (remember) {
        try { window.localStorage.setItem(guideKey, '1'); } catch { /* Private mode remains usable. */ }
      }
      if (guideReturnFocus?.isConnected) guideReturnFocus.focus({ preventScroll: true });
    }
    function openGuide() {
      guideReturnFocus = document.activeElement;
      guide.hidden = false;
      document.body.classList.add('guide-open');
      guideDialog.focus({ preventScroll: true });
    }
    $('#guide-open').addEventListener('click', openGuide);
    $('#guide-close').addEventListener('click', () => dismissGuide());
    $('#guide-done').addEventListener('click', () => dismissGuide());
    guide.addEventListener('click', event => {
      if (event.target === guide) dismissGuide();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !guide.hidden) {
        event.preventDefault();
        dismissGuide();
      }
    });

    for (const button of modeButtons) button.addEventListener('click', () => switchMode(button.dataset.mode));
    for (const button of demoButtons) button.addEventListener('click', () => {
      if (!action && mode === 'demo') setDemo(button.dataset.demo);
    });
    for (const button of generalSideButtons) button.addEventListener('click', () => {
      if (action || mode !== 'demo' || demoName !== 'general') return;
      generalSide = button.dataset.generalSide;
      setDemo('general');
    });
    $('#zoom-in').addEventListener('click', () => scene.zoom(0.88));
    $('#zoom-out').addEventListener('click', () => scene.zoom(1.14));
    $('#flip-view').addEventListener('click', () => {
      viewYaw += Math.PI;
      scene.flip();
    });
    $('#top-view').addEventListener('click', () => scene.top());
    $('#reset-view').addEventListener('click', () => {
      viewYaw = baseYaw;
      scene.resetView();
    });

    canvas.addEventListener('keydown', event => {
      const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const direction = directions[event.key];
      if (direction) {
        const current = match();
        const general = current.board.findIndex(piece => piece?.type === 'general' && piece.side === current.side);
        const origin = cursor ?? selection ?? (general >= 0 ? general : 40);
        const quarter = Math.round(viewYaw / (Math.PI / 2)) * Math.PI / 2;
        const sine = Math.round(Math.sin(quarter)), cosine = Math.round(Math.cos(quarter));
        const [right, down] = direction;
        const x = Math.min(8, Math.max(0, origin % 9 + cosine * right + sine * down));
        const y = Math.min(9, Math.max(0, Math.floor(origin / 9) - sine * right + cosine * down));
        cursor = y * 9 + x;
        drawSoon();
      } else if (event.key === 'Enter' || event.key === ' ') {
        selectSquare(cursor ?? selection ?? match().board.findIndex(piece => piece?.type === 'general' && piece.side === match().side));
      } else if (event.key === '+' || event.key === '=') scene.zoom(0.88);
      else if (event.key === '-') scene.zoom(1.14);
      else return;
      event.preventDefault();
    });

    const pointers = new Map();
    let dragged = false;
    const pinch = () => {
      const [first, second] = pointers.values();
      return Math.max(12, Math.hypot(first.x - second.x, first.y - second.y));
    };

    canvas.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (!pointers.size) dragged = false;
      const x = event.clientX, y = event.clientY;
      pointers.set(event.pointerId, { x, y, originX: x, originY: y });
      if (pointers.size > 1) dragged = true;
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
    });
    canvas.addEventListener('pointermove', event => {
      const point = pointers.get(event.pointerId);
      if (!point) return;
      const x = event.clientX, y = event.clientY;
      const dx = x - point.x, dy = y - point.y;
      const distanceBefore = pointers.size === 2 ? pinch() : null;
      Object.assign(point, { x, y });
      if (distanceBefore !== null) scene.zoom(distanceBefore / pinch());
      if (pointers.size > 1) return;
      if (!dragged && Math.hypot(x - point.originX, y - point.originY) < 6) return;
      dragged = true;
      const yaw = -dx * 0.008;
      viewYaw += yaw;
      scene.orbit(yaw, dy * 0.006);
    });
    canvas.addEventListener('pointerup', event => {
      if (!pointers.has(event.pointerId)) return;
      const canSelect = !dragged && pointers.size === 1;
      pointers.delete(event.pointerId);
      if (!canSelect) return;
      cursor = null;
      selectSquare(scene.pointerSquare(event.clientX, event.clientY));
      drawSoon();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, event => pointers.delete(event.pointerId));
    }
    canvas.addEventListener('wheel', event => {
      scene.zoom(Math.exp(Math.max(-140, Math.min(140, event.deltaY)) * 0.0017));
      event.preventDefault();
    }, { passive: false });

    if (online.supported) {
      mode = 'online';
      if (/^[A-Z0-9]{6}$/.test(online.suggestedCode)) codeInput.value = online.suggestedCode;
      await online.resume();
    }
    refreshHeader();
    refreshHistory();
    announce(mode === 'online' ? networkStatus() : statusFor(game));
    if (window.XiangqiAuth) await window.XiangqiAuth.unlocked;
    if (!readGuidePreference()) openGuide();
    sceneMessage.hidden = true;
    if (motionPreference.matches) {
      introVeil.hidden = true;
    } else {
      scene.intro();
      introVeil.classList.add('leave');
      setTimeout(() => { introVeil.hidden = true; }, 900);
    }
    drawSoon();
  }

  init().catch(error => {
    console.error(error);
    introVeil.hidden = true;
    sceneMessage.hidden = false;
    sceneMessage.textContent = error.message === 'WebGL is unavailable'
      ? '当前浏览器无法开启 WebGL，请在 Edge 或 Chrome 中打开游戏。'
      : '游戏资源未能加载，请保留 assets 文件夹并重新打开 index.html。';
    status.textContent = '加载失败。';
  });
})();
