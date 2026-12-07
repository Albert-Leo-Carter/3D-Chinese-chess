const assert = require('node:assert/strict');
const { test } = require('node:test');
const rules = require('../assets/rules.js');

const square = (x, y) => y * 9 + x;

function put(board, side, type, x, y) {
  const position = square(x, y);
  board[position] = { id: `${side}-${type}-${position}`, side, type };
  return position;
}

function position(redFile = 3, blackFile = 5) {
  const board = Array(90).fill(null);
  put(board, 'red', 'general', redFile, 9);
  put(board, 'black', 'general', blackFile, 0);
  return board;
}

function sideMoves(board, side) {
  return board.flatMap((piece, from) => piece?.side === side
    ? rules.legalMoves(board, from).map(to => ({ from, to }))
    : []);
}

test('standard opening has 32 unique pieces and 1,920 legal two-ply sequences', () => {
  const board = rules.initialBoard();
  const pieces = board.filter(Boolean);
  assert.equal(board.length, 90);
  assert.equal(pieces.length, 32);
  assert.equal(new Set(pieces.map(piece => piece.id)).size, 32);
  assert.equal(pieces.filter(piece => piece.side === 'red').length, 16);
  assert.equal(board[square(4, 0)].type, 'general');
  assert.equal(board[square(4, 9)].side, 'red');
  const opening = sideMoves(board, 'red');
  assert.equal(opening.length, 44);
  assert.equal(opening.reduce((count, { from, to }) => count + sideMoves(rules.applyMove(board, from, to), 'black').length, 0), 1920);
  assert.equal(Object.keys(rules.labels).flatMap(side => Object.values(rules.labels[side])).length, 14);
});

test('all seven piece types and both generals have legal demos, while the blocked horse cannot reach its target', () => {
  const captureTypes = new Set();
  for (const [name, fixture] of Object.entries(rules.demos)) {
    const board = rules.demoBoard(name);
    const { from, to, leg, screen, side, type, victim } = fixture;
    assert.equal(board[from].side, side, name);
    assert.equal(board[from].type, type, name);
    assert.notEqual(board[to].side, side, name);
    assert.equal(board[to].type, victim, name);
    assert.equal(board.filter(piece => piece?.type === 'general').length, 2, name);
    assert.equal(rules.inCheck(board, side), false, name);
    assert.equal(rules.legalMoves(board, from).includes(to), name !== 'blockedHorse');
    if (leg !== undefined) assert.equal(rules.horseLeg(from, to), leg);
    if (screen !== undefined) assert.equal(rules.cannonScreen(board, from, to), screen);
    if (name === 'blockedHorse') {
      assert.equal(board[leg].type, 'pawn');
      continue;
    }
    captureTypes.add(type);
    const after = rules.applyMove(board, from, to);
    assert.strictEqual(after[to], board[from], name);
    assert.equal(after[from], null, name);
  }
  assert.deepEqual(captureTypes, new Set(['cannon', 'horse', 'chariot', 'elephant', 'pawn', 'advisor', 'general']));
  assert.equal(rules.demos.general.side, 'red');
  assert.equal(rules.demos.blackGeneral.side, 'black');
});

test('cannon needs an empty path to move and exactly one screen to capture', () => {
  const board = rules.demoBoard('cannon');
  const { from, to, screen } = rules.demos.cannon;
  assert.ok(rules.legalMoves(board, from).includes(square(2, 6)));
  assert.ok(!rules.legalMoves(board, from).includes(square(2, 4)));
  assert.ok(!rules.legalMoves(board, from).includes(square(3, 6)));
  board[screen] = null;
  assert.ok(!rules.legalMoves(board, from).includes(to));
  put(board, 'black', 'pawn', 2, 5);
  assert.ok(rules.legalMoves(board, from).includes(to));
  assert.ok(!rules.legalMoves(board, from).includes(screen));
  put(board, 'black', 'pawn', 2, 3);
  assert.ok(!rules.legalMoves(board, from).includes(to));
  assert.equal(rules.cannonScreen(board, from, to), null);
});

test('horse blocks the correct leg on either axis and chariot cannot skip a piece', () => {
  const board = position();
  const horse = put(board, 'red', 'horse', 4, 7);
  const chariot = put(board, 'red', 'chariot', 0, 9);
  put(board, 'red', 'pawn', 3, 7);
  put(board, 'black', 'pawn', 0, 6);
  assert.equal(rules.horseLeg(horse, square(2, 8)), square(3, 7));
  assert.equal(rules.horseLeg(horse, square(5, 5)), square(4, 6));
  assert.ok(!rules.legalMoves(board, horse).includes(square(2, 8)));
  assert.ok(rules.legalMoves(board, horse).includes(square(5, 5)));
  assert.ok(rules.legalMoves(board, chariot).includes(square(0, 6)));
  assert.ok(!rules.legalMoves(board, chariot).includes(square(0, 5)));
});

test('elephant cannot cross the river or hop through an occupied eye', () => {
  const board = position();
  const elephant = put(board, 'red', 'elephant', 2, 5);
  const legal = square(4, 7);
  assert.ok(rules.legalMoves(board, elephant).includes(legal));
  assert.ok(!rules.legalMoves(board, elephant).includes(square(4, 3)));
  put(board, 'black', 'pawn', 3, 6);
  assert.ok(!rules.legalMoves(board, elephant).includes(legal));
});

test('advisor moves diagonally, general moves orthogonally, both stay in the palace', () => {
  const board = position(4);
  const advisor = put(board, 'red', 'advisor', 3, 7);
  put(board, 'black', 'pawn', 5, 3);
  assert.deepEqual(rules.legalMoves(board, advisor), [square(4, 8)]);
  assert.deepEqual(rules.legalMoves(board, square(4, 9)), [square(4, 8), square(3, 9), square(5, 9)]);
});

test('red and black pawns gain lateral movement after crossing and cannot retreat', () => {
  const board = position();
  const red = put(board, 'red', 'pawn', 2, 5);
  assert.deepEqual(rules.legalMoves(board, red), [square(2, 4)]);
  const crossedRed = rules.applyMove(board, red, square(2, 4));
  assert.deepEqual(rules.legalMoves(crossedRed, square(2, 4)), [square(2, 3), square(1, 4), square(3, 4)]);
  assert.equal(board[red].type, 'pawn');
  assert.strictEqual(crossedRed[square(2, 4)], board[red]);

  const black = put(board, 'black', 'pawn', 6, 4);
  assert.deepEqual(rules.legalMoves(board, black), [square(6, 5)]);
  const crossedBlack = rules.applyMove(board, black, square(6, 5));
  assert.deepEqual(rules.legalMoves(crossedBlack, square(6, 5)), [square(5, 5), square(7, 5), square(6, 6)]);
});

test('exposing either a rook attack or facing generals makes a move illegal', () => {
  const facing = position(4, 4);
  const blocker = put(facing, 'red', 'chariot', 4, 5);
  assert.ok(rules.legalMoves(facing, blocker).includes(square(4, 4)));
  assert.ok(!rules.legalMoves(facing, blocker).includes(square(5, 5)));
  assert.equal(rules.inCheck(facing, 'black'), true);
  assert.equal(rules.inCheck(facing, 'red'), false);
  facing[blocker] = null;
  assert.equal(rules.inCheck(facing, 'red'), true);
  assert.equal(rules.inCheck(facing, 'black'), true);

  const pinned = position();
  const shield = put(pinned, 'red', 'chariot', 3, 6);
  put(pinned, 'black', 'chariot', 3, 4);
  assert.ok(!rules.legalMoves(pinned, shield).includes(square(4, 6)));
  assert.ok(rules.legalMoves(pinned, shield).includes(square(3, 4)));
});

test('checkmate and stalemate both award the win to the opposite side', () => {
  const board = position(3, 4);
  put(board, 'red', 'chariot', 3, 1);
  put(board, 'red', 'chariot', 5, 2);
  assert.deepEqual(rules.outcome(board, 'black'), { check: false, winner: 'red', reason: 'stalemate' });

  put(board, 'red', 'cannon', 4, 4);
  put(board, 'red', 'pawn', 4, 2);
  assert.deepEqual(rules.outcome(board, 'black'), { check: true, winner: 'red', reason: 'checkmate' });

  board[square(4, 0)] = null;
  assert.deepEqual(rules.outcome(board, 'black'), { check: true, winner: 'red', reason: 'general' });
});
