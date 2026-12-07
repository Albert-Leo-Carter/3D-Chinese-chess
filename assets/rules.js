(function () {
  'use strict';

  const columns = 9;
  const rows = 10;
  const squareCount = columns * rows;
  const backRank = ['chariot', 'horse', 'elephant', 'advisor', 'general', 'advisor', 'elephant', 'horse', 'chariot'];

  const labels = {
    red: { general: '帅', advisor: '仕', elephant: '相', horse: '马', chariot: '车', cannon: '炮', pawn: '兵' },
    black: { general: '将', advisor: '士', elephant: '象', horse: '马', chariot: '车', cannon: '砲', pawn: '卒' },
  };

  const square = (x, y) => y * columns + x;
  const column = position => position % columns;
  const row = position => Math.floor(position / columns);
  const inside = position => Number.isInteger(position) && position >= 0 && position < squareCount;
  const opposing = side => (side === 'red' ? 'black' : 'red');

  function piece(side, type, origin) {
    return { id: `${side}-${type}-${origin}`, side, type };
  }

  function initialBoard() {
    const board = Array(squareCount).fill(null);
    for (const side of ['black', 'red']) {
      const home = side === 'black' ? 0 : rows - 1;
      const inward = side === 'black' ? 1 : -1;
      backRank.forEach((type, x) => {
        const origin = square(x, home);
        board[origin] = piece(side, type, origin);
      });
      for (const x of [1, 7]) {
        const origin = square(x, home + inward * 2);
        board[origin] = piece(side, 'cannon', origin);
      }
      for (const x of [0, 2, 4, 6, 8]) {
        const origin = square(x, home + inward * 3);
        board[origin] = piece(side, 'pawn', origin);
      }
    }
    return board;
  }

  const demos = {
    cannon: { side: 'red', type: 'cannon', victim: 'chariot', from: square(2, 7), to: square(2, 2), screen: square(2, 5) },
    horse: { side: 'red', type: 'horse', victim: 'pawn', from: square(3, 7), to: square(4, 5), leg: square(3, 6) },
    chariot: { side: 'red', type: 'chariot', victim: 'cannon', from: square(1, 7), to: square(1, 2) },
    elephant: { side: 'black', type: 'elephant', victim: 'pawn', from: square(2, 0), to: square(4, 2) },
    pawn: { side: 'red', type: 'pawn', victim: 'pawn', from: square(4, 6), to: square(4, 5) },
    advisor: { side: 'red', type: 'advisor', victim: 'horse', from: square(3, 9), to: square(4, 8) },
    general: { side: 'red', type: 'general', victim: 'pawn', from: square(4, 8), to: square(4, 9) },
    blackGeneral: { side: 'black', type: 'general', victim: 'pawn', from: square(4, 1), to: square(4, 0) },
    blockedHorse: { side: 'red', type: 'horse', victim: 'pawn', from: square(3, 7), to: square(4, 5), leg: square(3, 6) },
  };

  function demoBoard(name) {
    if (!Object.hasOwn(demos, name)) return initialBoard();
    const { side, type, victim, from, to, screen, leg } = demos[name];

    const board = Array(squareCount).fill(null);
    const put = (team, role, position) => { board[position] = piece(team, role, position); };
    if (type !== 'general' || side !== 'red') put('red', 'general', square(name === 'blackGeneral' ? 5 : 4, 9));
    if (type !== 'general' || side !== 'black') put('black', 'general', square(3, 0));

    put(side, type, from);
    put(opposing(side), victim, to);
    if (screen !== undefined) put(side, 'pawn', screen);
    if (name === 'blockedHorse') put(side, 'pawn', leg);
    return board;
  }

  function palace(side, x, y) {
    return x >= 3 && x <= 5 && (side === 'red' ? y >= 7 : y <= 2);
  }

  function crossedRiver(side, y) {
    return side === 'red' ? y <= 4 : y >= 5;
  }

  function horseLeg(from, to) {
    if (!inside(from) || !inside(to)) return null;
    const dx = column(to) - column(from);
    const dy = row(to) - row(from);
    if (Math.abs(dx) === 2 && Math.abs(dy) === 1) return from + Math.sign(dx);
    if (Math.abs(dx) === 1 && Math.abs(dy) === 2) return from + Math.sign(dy) * columns;
    return null;
  }

  function lineStep(from, to) {
    if (from === to) return 0;
    if (row(from) === row(to)) return Math.sign(to - from);
    if (column(from) === column(to)) return Math.sign(to - from) * columns;
    return 0;
  }

  function obstacles(board, from, to, step) {
    const positions = [];
    for (let current = from + step; current !== to; current += step) {
      if (board[current]) positions.push(current);
    }
    return positions;
  }

  function cannonScreen(board, from, to) {
    if (!inside(from) || !inside(to)) return null;
    const step = lineStep(from, to);
    if (!step) return null;
    const positions = obstacles(board, from, to, step);
    return positions.length === 1 ? positions[0] : null;
  }

  function canReach(board, from, to) {
    const mover = board[from];
    const target = board[to];
    if (from === to || mover.side === target?.side) return false;

    const { side, type } = mover;
    const fromX = column(from), fromY = row(from);
    const x = column(to), y = row(to);
    const dx = Math.abs(x - fromX), dy = Math.abs(y - fromY);

    switch (type) {
      case 'general':
        if (target?.type === 'general' && dx === 0) {
          return obstacles(board, from, to, lineStep(from, to)).length === 0;
        }
        return dx + dy === 1 && palace(side, x, y);
      case 'advisor':
        return dx === 1 && dy === 1 && palace(side, x, y);
      case 'elephant':
        return dx === 2 && dy === 2 && !crossedRiver(side, y) && !board[square((fromX + x) / 2, (fromY + y) / 2)];
      case 'horse': {
        const leg = horseLeg(from, to);
        return leg !== null && !board[leg];
      }
      case 'chariot':
      case 'cannon': {
        const step = lineStep(from, to);
        if (!step) return false;
        const count = obstacles(board, from, to, step).length;
        return count === (type === 'cannon' && target ? 1 : 0);
      }
      case 'pawn': {
        const forward = side === 'red' ? -1 : 1;
        return (dx === 0 && y - fromY === forward) || (dy === 0 && dx === 1 && crossedRiver(side, fromY));
      }
      default:
        return false;
    }
  }

  function generalSquare(board, side) {
    return board.findIndex(entry => entry?.side === side && entry.type === 'general');
  }

  function inCheck(board, side) {
    const general = generalSquare(board, side);
    if (general === -1) return true;
    return board.some((entry, from) => entry && entry.side !== side && canReach(board, from, general));
  }

  function applyMove(board, from, to) {
    const next = board.slice();
    next[to] = next[from];
    next[from] = null;
    return next;
  }

  function staysSafe(board, from, to) {
    return canReach(board, from, to) && !inCheck(applyMove(board, from, to), board[from].side);
  }

  function legalMoves(board, from) {
    if (!inside(from) || !board[from]) return [];
    const destinations = [];
    for (let to = 0; to < squareCount; to += 1) {
      if (staysSafe(board, from, to)) destinations.push(to);
    }
    return destinations;
  }

  function outcome(board, sideToMove) {
    const other = opposing(sideToMove);
    const check = inCheck(board, sideToMove);
    if (generalSquare(board, sideToMove) === -1) return { check, winner: other, reason: 'general' };
    if (generalSquare(board, other) === -1) return { check, winner: sideToMove, reason: 'general' };

    for (let from = 0; from < squareCount; from += 1) {
      if (board[from]?.side !== sideToMove) continue;
      for (let to = 0; to < squareCount; to += 1) {
        if (staysSafe(board, from, to)) return { check, winner: null, reason: null };
      }
    }
    return { check, winner: other, reason: check ? 'checkmate' : 'stalemate' };
  }

  const rules = { initialBoard, demoBoard, demos, legalMoves, inCheck, outcome, applyMove, cannonScreen, horseLeg, labels };
  if (typeof window !== 'undefined') window.XiangqiRules = rules;
  if (typeof module !== 'undefined' && module.exports) module.exports = rules;
})();
