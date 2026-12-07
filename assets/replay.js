(() => {
  'use strict';

  function createReplay({ initialBoard, history = [], startSide = 'red', applyMove }) {
    if (typeof applyMove !== 'function') throw new TypeError('createReplay 需要 applyMove。');
    const boards = [initialBoard.slice()];
    for (const move of history) {
      const board = boards[boards.length - 1];
      if (!Number.isInteger(move.from) || !Number.isInteger(move.to) || !board[move.from]) {
        throw new Error('走子记录无法用于复盘。');
      }
      boards.push(applyMove(board, move.from, move.to));
    }

    const count = history.length;
    let index = count;
    const opposing = side => side === 'red' ? 'black' : 'red';

    function at(nextIndex) {
      if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex > count) return false;
      index = nextIndex;
      return true;
    }

    return {
      get index() { return index; },
      get count() { return count; },
      get active() { return index !== count; },
      get canPrevious() { return index > 0; },
      get canNext() { return index < count; },
      board() { return boards[index].slice(); },
      side() {
        let side = startSide;
        for (let step = 0; step < index; step += 1) side = opposing(side);
        return side;
      },
      first() { return at(0); },
      previous() { return at(index - 1); },
      next() { return at(index + 1); },
      last() { return at(count); },
      goTo(value) { return at(value); },
    };
  }

  const api = { createReplay };
  if (typeof window !== 'undefined') window.XiangqiReplay = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
