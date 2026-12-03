// GameManager state machine: Lobby -> Playing -> Results.
// Handles player slot eligibility, active sport lifecycle, and active-player gesture filtering.

import type { PlayerSlot, SwingEvent } from '../types/swingzone';
import type { GamePhase, GamePlayer, PlayerScoreSummary, SportModule } from './types';
import { PLAYER_COLORS } from '../utils/playerSlots';

export interface GameManagerState {
  phase: GamePhase;
  players: GamePlayer[];
  results: PlayerScoreSummary[];
}

/**
 * Extracts active connected phone players in slot order (1..4).
 */
export function buildGamePlayersFromSlots(slots: PlayerSlot[]): GamePlayer[] {
  return slots
    .filter((s) => s.status === 'connected')
    .map((s) => ({
      playerId: `player-${s.playerNumber}`,
      slotIndex: s.slotIndex,
      playerNumber: s.playerNumber,
      clientId: s.clientId,
      name: `Player ${s.playerNumber}`,
      colorName: s.color.name,
      colorHex: s.color.hex,
      isKeyboardDebug: false,
    }));
}

/**
 * Fallback solo debug player when testing Bowling with keyboard/mouse without a paired phone.
 */
export function createKeyboardDebugPlayer(): GamePlayer {
  const color = PLAYER_COLORS[0];
  return {
    playerId: 'player-1',
    slotIndex: 0,
    playerNumber: 1,
    clientId: null,
    name: 'Player 1 (Keyboard)',
    colorName: color.name,
    colorHex: color.hex,
    isKeyboardDebug: true,
  };
}

/**
 * AI opponent placeholder in slot 2 (Amber) for solo Table Tennis matches.
 */
export function createAiOpponentPlayer(difficultyLabel: string): GamePlayer {
  const color = PLAYER_COLORS[1];
  return {
    playerId: 'ai-opponent',
    slotIndex: 1,
    playerNumber: 2,
    clientId: null,
    name: `CPU (${difficultyLabel})`,
    colorName: color.name,
    colorHex: color.hex,
    isKeyboardDebug: false,
  };
}

export class GameManager {
  private phase: GamePhase = 'Lobby';
  private players: GamePlayer[] = [];
  private results: PlayerScoreSummary[] = [];
  private sport: SportModule | null = null;
  private getActiveTurnPlayerId: (() => string | null) | null = null;

  getState(): GameManagerState {
    return {
      phase: this.phase,
      players: this.players.slice(),
      results: this.results.slice(),
    };
  }

  getPhase(): GamePhase {
    return this.phase;
  }

  canStartWithSlots(slots: PlayerSlot[]): boolean {
    return slots.some((s) => s.status === 'connected');
  }

  startSport(
    sport: SportModule,
    players: GamePlayer[],
    getActiveTurnPlayerId?: () => string | null
  ): boolean {
    if (players.length === 0) return false;
    this.sport = sport;
    this.players = players.slice();
    this.results = [];
    this.getActiveTurnPlayerId = getActiveTurnPlayerId ?? null;
    this.sport.init(this.players);
    this.phase = 'Playing';
    return true;
  }

  /**
   * Routes a phone swing gesture to the active sport ONLY if it belongs to the active turn's player.
   * Returns true if the gesture was accepted for gameplay, false if ignored.
   */
  routeGesture(playerId: string, event: SwingEvent, isFlick = false): boolean {
    if (this.phase !== 'Playing' || !this.sport) return false;
    const isRosterPlayer = this.players.some((p) => p.playerId === playerId);
    if (!isRosterPlayer) return false;

    if (this.getActiveTurnPlayerId) {
      const activeId = this.getActiveTurnPlayerId();
      if (activeId !== null && activeId !== playerId) {
        return false; // Ignore other phones during this player's turn
      }
    }

    this.sport.onGesture(playerId, event, isFlick);
    return true;
  }

  update(dt: number): void {
    if (this.phase !== 'Playing' || !this.sport) return;
    this.sport.update(dt);
  }

  finishGame(): PlayerScoreSummary[] {
    this.results = this.sport ? this.sport.getScores() : [];
    this.phase = 'Results';
    return this.results;
  }

  playAgain(): void {
    if (!this.sport || this.players.length === 0) {
      this.phase = 'Lobby';
      return;
    }
    this.results = [];
    this.sport.init(this.players);
    this.phase = 'Playing';
  }

  returnToLobby(): void {
    this.phase = 'Lobby';
    this.results = [];
    this.sport = null;
    this.getActiveTurnPlayerId = null;
  }
}
