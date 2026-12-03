import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBowlingMatch,
  rankBowlingScores,
  recordThrowPinCount,
} from './bowlingScoring';
import type { GamePlayer } from './types';

function makePlayer(num: number): GamePlayer {
  return {
    playerId: `player-${num}`,
    slotIndex: num - 1,
    playerNumber: num,
    clientId: `client-${num}`,
    name: `Player ${num}`,
    colorName: num === 1 ? 'Cobalt' : 'Amber',
    colorHex: num === 1 ? '#1D4ED8' : '#B45309',
  };
}

test('perfect 300 game awards 12 consecutive strikes', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  for (let i = 0; i < 12; i++) {
    assert.equal(state.isGameOver, false);
    state = recordThrowPinCount(state, 10);
  }
  assert.equal(state.isGameOver, true);
  assert.equal(state.sheets[0].totalScore, 300);
  assert.equal(state.sheets[0].strikes, 12);
  assert.deepEqual(state.sheets[0].frames[9].symbols, ['X', 'X', 'X']);
});

test('all-gutter game scores 0 across 20 throws', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  for (let i = 0; i < 20; i++) {
    state = recordThrowPinCount(state, 0);
  }
  assert.equal(state.isGameOver, true);
  assert.equal(state.sheets[0].totalScore, 0);
  assert.equal(state.sheets[0].gutters, 20);
  assert.equal(state.lastOutcome?.outcome, 'gutter');
});

test('gutter then 10 pins counts as a spare, not a strike', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  state = recordThrowPinCount(state, 0);
  assert.equal(state.lastOutcome?.outcome, 'gutter');
  state = recordThrowPinCount(state, 10);
  assert.equal(state.lastOutcome?.outcome, 'spare');
  assert.deepEqual(state.sheets[0].frames[0].symbols, ['-', '/']);
});

test('all spares with 5+5 and final 5 bonus scores 150', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  for (let i = 0; i < 21; i++) {
    state = recordThrowPinCount(state, 5);
  }
  assert.equal(state.isGameOver, true);
  assert.equal(state.sheets[0].totalScore, 150);
  assert.equal(state.sheets[0].spares, 10);
});

test('10th frame open frame ends after 2 throws with no 3rd bonus ball', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  for (let i = 0; i < 18; i++) {
    state = recordThrowPinCount(state, 3);
  }
  state = recordThrowPinCount(state, 4);
  assert.equal(state.isGameOver, false);
  state = recordThrowPinCount(state, 2);
  assert.equal(state.isGameOver, true);
  assert.equal(state.sheets[0].frames[9].rolls.length, 2);
  assert.equal(state.sheets[0].totalScore, 18 * 3 + 6);
});

test('10th frame strike then partial then spare grants 3rd ball', () => {
  let state = createBowlingMatch([makePlayer(1)]);
  for (let i = 0; i < 18; i++) {
    state = recordThrowPinCount(state, 0);
  }
  state = recordThrowPinCount(state, 10);
  assert.equal(state.isGameOver, false);
  assert.equal(state.standingPins.every(Boolean), true);

  state = recordThrowPinCount(state, 4);
  assert.equal(state.isGameOver, false);
  assert.equal(state.standingPins.filter(Boolean).length, 6);

  state = recordThrowPinCount(state, 6);
  assert.equal(state.isGameOver, true);
  assert.equal(state.lastOutcome?.outcome, 'spare');
  assert.equal(state.sheets[0].totalScore, 20);
  assert.deepEqual(state.sheets[0].frames[9].symbols, ['X', '4', '/']);
});

test('two players alternate frames cleanly and rank correctly', () => {
  let state = createBowlingMatch([makePlayer(1), makePlayer(2)]);
  assert.equal(state.activePlayerIndex, 0);

  // Player 1 throws a strike -> turn immediately moves to Player 2 on frame 1
  state = recordThrowPinCount(state, 10);
  assert.equal(state.activePlayerIndex, 1);
  assert.equal(state.currentFrameIndex, 0);

  // Player 2 throws 4 then 3 -> turn returns to Player 1 on frame 2
  state = recordThrowPinCount(state, 4);
  assert.equal(state.activePlayerIndex, 1);
  state = recordThrowPinCount(state, 3);
  assert.equal(state.activePlayerIndex, 0);
  assert.equal(state.currentFrameIndex, 1);

  // Player 1 throws 7 then 2 -> Player 1 frame 1 strike resolves to 10 + 7 + 2 = 19, frame 2 = 9 (total 28)
  state = recordThrowPinCount(state, 7);
  state = recordThrowPinCount(state, 2);
  assert.equal(state.sheets[0].totalScore, 28);
  assert.equal(state.sheets[1].totalScore, 7);

  const ranked = rankBowlingScores(state.sheets);
  assert.equal(ranked[0].playerNumber, 1);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].playerNumber, 2);
  assert.equal(ranked[1].rank, 2);
});
