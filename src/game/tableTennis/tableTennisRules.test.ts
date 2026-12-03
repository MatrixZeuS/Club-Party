import test from 'node:test';
import assert from 'node:assert/strict';
import type { GamePlayer } from '../types';
import { TABLE_TENNIS_PHYSICS, TABLE_TENNIS_TIMING } from './tableTennisConfig';
import {
  awardPoint,
  checkTableTennisWinner,
  classifyStrokeSide,
  computeServerIndex,
  computeShotVelocity,
  createTableTennisMatch,
  evaluateSwingTiming,
} from './tableTennisRules';

function makePlayer(idx: 0 | 1, name: string): GamePlayer {
  return {
    playerId: `player-${idx + 1}`,
    slotIndex: idx,
    playerNumber: idx + 1,
    clientId: `client-${idx + 1}`,
    name,
    colorName: idx === 0 ? 'Cobalt' : 'Amber',
    colorHex: idx === 0 ? '#1D4ED8' : '#B45309',
  };
}

test('standard scoring reaches 11 and requires 2-point lead at deuce', () => {
  assert.equal(checkTableTennisWinner(10, 9), null);
  assert.equal(checkTableTennisWinner(11, 9), 0);
  assert.equal(checkTableTennisWinner(11, 10), null);
  assert.equal(checkTableTennisWinner(12, 10), 0);
  assert.equal(checkTableTennisWinner(11, 13), 1);
});

test('serve alternates every 2 points normally and every 1 point at 10-10 deuce', () => {
  assert.equal(computeServerIndex(0, 0), 0);
  assert.equal(computeServerIndex(1, 0), 0);
  assert.equal(computeServerIndex(2, 0), 1);
  assert.equal(computeServerIndex(2, 1), 1);
  assert.equal(computeServerIndex(2, 2), 0);

  // At 10-10 (20 points played), serve alternates every 1 point
  let match = createTableTennisMatch(makePlayer(0, 'P1'), makePlayer(1, 'P2'), false);
  for (let i = 0; i < 10; i++) {
    match = awardPoint(match, 0, 'Winner');
    match = awardPoint(match, 1, 'Winner');
  }
  assert.equal(match.players[0].score, 10);
  assert.equal(match.players[1].score, 10);
  assert.equal(match.isDeuce, true);
  assert.equal(match.isGameOver, false);

  const serverAt10_10 = match.serverIndex;
  match = awardPoint(match, 0, 'Advantage P1');
  assert.equal(match.serverIndex, serverAt10_10 === 0 ? 1 : 0);
  assert.equal(match.isGameOver, false);

  match = awardPoint(match, 0, 'Match point converted');
  assert.equal(match.isGameOver, true);
  assert.equal(match.winnerIndex, 0);
  assert.equal(match.players[0].score, 12);
});

test('evaluateSwingTiming uses phone packet timestamp with latency compensation', () => {
  const ideal = 5000;
  const comp = TABLE_TENNIS_TIMING.latencyCompensationMs; // 35ms

  // Dead-on after subtracting latencyCompensationMs -> phone timestamp is ideal + comp
  const perfect = evaluateSwingTiming(ideal + comp, ideal, 0);
  assert.equal(perfect.quality, 'perfect');
  assert.equal(perfect.isHit, true);

  // Good hit at +70ms offset
  const good = evaluateSwingTiming(ideal + comp + 70, ideal, 0);
  assert.equal(good.quality, 'good');
  assert.equal(good.isHit, true);

  // Early hit inside 250ms window (-105ms)
  const early = evaluateSwingTiming(ideal + comp - 105, ideal, 0);
  assert.equal(early.quality, 'early');
  assert.equal(early.isHit, true);

  // Late hit inside 250ms window (+110ms)
  const late = evaluateSwingTiming(ideal + comp + 110, ideal, 0);
  assert.equal(late.quality, 'late');
  assert.equal(late.isHit, true);

  // Outside 250ms total window (+/-125ms) -> miss
  const miss = evaluateSwingTiming(ideal + comp + 150, ideal, 0);
  assert.equal(miss.quality, 'miss');
  assert.equal(miss.isHit, false);

  // Clock skew offset compensates difference between phone clock and host clock
  const skewedPerfect = evaluateSwingTiming(ideal + comp - 2500, ideal, 2500);
  assert.equal(skewedPerfect.quality, 'perfect');
});

test('classifyStrokeSide distinguishes forehand and backhand', () => {
  assert.equal(classifyStrokeSide(0.3, 10, 'near'), 'forehand');
  assert.equal(classifyStrokeSide(-0.3, 175, 'near'), 'backhand');
});

test('computeShotVelocity rally return clears the net and reaches opponent court', () => {
  const { tableHeight, netHeight, gravity, ballColliderRadius } = TABLE_TENNIS_PHYSICS;
  const startZ = 1.54;
  const startY = 0.9;
  const targetZ = -0.95;
  const speed = 5.2;

  const vel = computeShotVelocity({
    startX: 0.2,
    startY,
    startZ,
    targetX: -0.3,
    targetZ,
    horizontalSpeed: speed,
    topspin: 0.4,
    sidespin: 0,
  });

  const tNet = Math.abs(startZ) / Math.abs(vel.z);
  const ay = gravity - 0.4 * TABLE_TENNIS_PHYSICS.topspinStrength;
  const yAtNet = startY + vel.y * tNet + 0.5 * ay * tNet * tNet;

  assert.ok(yAtNet > tableHeight + netHeight + ballColliderRadius);
  assert.ok(vel.z < -4.5);
});
