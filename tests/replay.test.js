'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const rules = require('../assets/rules.js');
const { createReplay } = require('../assets/replay.js');

const moves = [
  { from: 54, to: 45 },
  { from: 27, to: 36 },
  { from: 45, to: 36 },
  { from: 19, to: 20 },
];

test('replay reconstructs every history position and enforces navigation bounds', () => {
  const initial = rules.initialBoard();
  const replay = createReplay({ initialBoard: initial, history: moves, applyMove: rules.applyMove });
  assert.equal(replay.count, 4);
  assert.equal(replay.index, 4);
  assert.deepEqual(replay.board(), rules.applyMove(rules.applyMove(rules.applyMove(rules.applyMove(initial, 54, 45), 27, 36), 45, 36), 19, 20));

  assert.equal(replay.first(), true);
  assert.equal(replay.index, 0);
  assert.deepEqual(replay.board(), initial);
  assert.equal(replay.canPrevious, false);
  assert.equal(replay.previous(), false);
  assert.equal(replay.index, 0);
  assert.equal(replay.side(), 'red');

  assert.equal(replay.next(), true);
  assert.equal(replay.index, 1);
  assert.deepEqual(replay.board(), rules.applyMove(initial, 54, 45));
  assert.equal(replay.side(), 'black');
  assert.equal(replay.next(), true);
  assert.equal(replay.index, 2);
  assert.equal(replay.side(), 'red');

  assert.equal(replay.goTo(99), false);
  assert.equal(replay.goTo(-1), false);
  assert.equal(replay.index, 2);
  assert.equal(replay.last(), true);
  assert.equal(replay.index, 4);
  assert.equal(replay.canNext, false);
  assert.equal(replay.next(), false);
  assert.equal(replay.active, false);
});

test('replay does not mutate source history or the current board', () => {
  const history = moves.map(move => ({ ...move, actor: { type: 'pawn' } }));
  const before = structuredClone(history);
  const initial = rules.initialBoard();
  const initialBefore = initial.slice();
  const replay = createReplay({ initialBoard: initial, history, applyMove: rules.applyMove });
  replay.first();
  replay.next();
  assert.deepEqual(history, before);
  assert.deepEqual(initial, initialBefore);
  assert.notEqual(replay.board(), replay.board());
});

test('invalid history is rejected instead of producing a partial replay', () => {
  assert.throws(() => createReplay({
    initialBoard: rules.initialBoard(),
    history: [{ from: 44, to: 45 }],
    applyMove: rules.applyMove,
  }), /无法用于复盘/);
});
