import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGamePlayersFromSlots,
  createKeyboardDebugPlayer,
  GameManager,
} from './gameManager';
import type { GamePlayer, PlayerScoreSummary, SportModule } from './types';
import { createInitialSlots } from '../utils/playerSlots';
import type { SwingEvent } from '../types/swingzone';

function makeStubSport(): {
  sport: SportModule;
  received: Array<{ playerId: string; event: SwingEvent }>;
  initCount: () => number;
} {
  const received: Array<{ playerId: string; event: SwingEvent }> = [];
  let inits = 0;
  let roster: GamePlayer[] = [];

  const sport: SportModule = {
    init(players) {
      inits++;
      roster = players;
    },
    onGesture(playerId, event) {
      received.push({ playerId, event });
    },
    update() {},
    render() {
      return null;
    },
    getScores(): PlayerScoreSummary[] {
      return roster.map((p, i) => ({
        playerId: p.playerId,
        playerNumber: p.playerNumber,
        name: p.name,
        colorName: p.colorName,
        colorHex: p.colorHex,
        score: 100 - i * 20,
        strikes: 1,
        spares: 2,
        gutters: 0,
        rank: i + 1,
      }));
    },
  };

  return { sport, received, initCount: () => inits };
}

test('GameManager gates start on >=1 connected phone and transitions Lobby -> Playing -> Results -> Playing', () => {
  const manager = new GameManager();
  assert.equal(manager.getPhase(), 'Lobby');

  const slots = createInitialSlots();
  assert.equal(manager.canStartWithSlots(slots), false);

  slots[0].status = 'connected';
  slots[0].clientId = 'phone-a';
  slots[1].status = 'connected';
  slots[1].clientId = 'phone-b';
  assert.equal(manager.canStartWithSlots(slots), true);

  const players = buildGamePlayersFromSlots(slots);
  assert.equal(players.length, 2);

  const { sport, initCount } = makeStubSport();
  let activeTurnId = 'player-1';
  assert.equal(manager.startSport(sport, players, () => activeTurnId), true);
  assert.equal(manager.getPhase(), 'Playing');
  assert.equal(initCount(), 1);

  const results = manager.finishGame();
  assert.equal(manager.getPhase(), 'Results');
  assert.equal(results.length, 2);

  manager.playAgain();
  assert.equal(manager.getPhase(), 'Playing');
  assert.equal(initCount(), 2);

  manager.returnToLobby();
  assert.equal(manager.getPhase(), 'Lobby');
});

test('GameManager ignores gestures from non-active players during another player turn', () => {
  const manager = new GameManager();
  const { sport, received } = makeStubSport();
  const players: GamePlayer[] = [
    { ...createKeyboardDebugPlayer(), playerId: 'player-1', playerNumber: 1 },
    { ...createKeyboardDebugPlayer(), playerId: 'player-2', playerNumber: 2 },
  ];

  let activeTurnId = 'player-1';
  manager.startSport(sport, players, () => activeTurnId);

  const swingP2: SwingEvent = {
    playerId: 'player-2',
    power: 0.8,
    direction: 0,
    duration: 210,
    timestamp: 1000,
  };
  assert.equal(manager.routeGesture('player-2', swingP2), false);
  assert.equal(received.length, 0);

  const swingP1: SwingEvent = {
    playerId: 'player-1',
    power: 0.75,
    direction: 5,
    duration: 200,
    timestamp: 1200,
  };
  assert.equal(manager.routeGesture('player-1', swingP1), true);
  assert.equal(received.length, 1);
  assert.equal(received[0].playerId, 'player-1');

  // Switch active turn to player-2
  activeTurnId = 'player-2';
  assert.equal(manager.routeGesture('player-1', swingP1), false);
  assert.equal(manager.routeGesture('player-2', swingP2), true);
  assert.equal(received.length, 2);
});
