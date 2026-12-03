// Shared types for SwingZone sport modules, GameManager state machine, and Bowling gameplay.

import type { ReactNode } from 'react';
import type { SwingEvent } from '../types/swingzone';

export type GamePhase = 'Lobby' | 'Playing' | 'Results';

export interface GamePlayer {
  playerId: string; // e.g. 'player-1' (matches GestureEngine playerId)
  slotIndex: number; // 0..3
  playerNumber: number; // 1..4
  clientId: string | null; // Null when playing in solo keyboard debug mode
  name: string; // e.g. 'Player 1'
  colorName: string;
  colorHex: string;
  isKeyboardDebug?: boolean;
}

export interface PlayerScoreSummary {
  playerId: string;
  playerNumber: number;
  name: string;
  colorName: string;
  colorHex: string;
  score: number;
  strikes: number;
  spares: number;
  gutters: number;
  rank: number;
}

/**
 * Self-contained sport module contract so additional SwingZone sports can plug in later.
 */
export interface SportModule {
  init(players: GamePlayer[]): void;
  onGesture(playerId: string, event: SwingEvent, isFlick?: boolean): void;
  update(dt: number): void;
  render(): ReactNode;
  getScores(): PlayerScoreSummary[];
}

export type BowlingThrowOutcome = 'strike' | 'spare' | 'gutter' | 'pins';

export type BowlingTurnPhase =
  | 'aiming'
  | 'rolling'
  | 'settling'
  | 'callout'
  | 'resetting'
  | 'finished';

export interface BowlingFrame {
  frameNumber: number; // 1..10
  rolls: number[]; // Up to 2 rolls in frames 1-9, up to 3 in frame 10
  symbols: string[]; // Display symbols: 'X', '/', '-', '0'..'9'
  cumulativeScore: number | null; // Null until bonus rolls resolve
  isComplete: boolean;
}

export interface BowlingPlayerSheet {
  player: GamePlayer;
  frames: BowlingFrame[];
  totalScore: number;
  strikes: number;
  spares: number;
  gutters: number;
  finished: boolean;
}

export interface BowlingMatchState {
  sheets: BowlingPlayerSheet[];
  activePlayerIndex: number;
  currentFrameIndex: number; // 0..9
  currentBallIndex: number; // 0..2 (within the current frame)
  standingPins: boolean[]; // Length 10, true = still standing
  isGameOver: boolean;
  lastOutcome: {
    playerId: string;
    playerName: string;
    colorHex: string;
    outcome: BowlingThrowOutcome;
    pinsKnocked: number;
    label: string;
  } | null;
}
