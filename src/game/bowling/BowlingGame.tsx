// Self-contained Bowling sport module implementing SportModule:
// init(players), onGesture(playerId, event), update(dt), render(), getScores().

import type { ReactNode } from 'react';
import type { Orientation, SwingEvent } from '../../types/swingzone';
import {
  createBowlingMatch,
  rankBowlingScores,
  recordThrow,
} from '../bowlingScoring';
import type {
  BowlingMatchState,
  BowlingTurnPhase,
  GamePlayer,
  PlayerScoreSummary,
  SportModule,
} from '../types';
import {
  BowlingCanvas,
  type BowlingSimulationBridge,
  type ThrowLaunchCommand,
} from './BowlingScene';

export interface BowlingCallbacks {
  onStateSync?: (snapshot: BowlingUiSnapshot) => void;
  onHaptic?: (clientId: string | null, pattern: 'release' | 'strike') => void;
  onMatchFinished?: (scores: PlayerScoreSummary[]) => void;
}

export interface BowlingUiSnapshot {
  match: BowlingMatchState;
  turnPhase: BowlingTurnPhase;
  aimX: number; // -0.62..0.62
  lastThrowPower: number; // 0..1
}

const MAX_AIM_X = 0.62;
const CALLOUT_DURATION_S = 1.25;

export class BowlingGame implements SportModule {
  private match: BowlingMatchState;
  private turnPhase: BowlingTurnPhase = 'aiming';
  private aimX = 0;
  private keyboardAimVelocity = 0;
  private phoneTiltAimX = 0;
  private lastThrowPower = 0;
  private throwCounter = 0;
  private resetCounter = 0;
  private calloutTimer = 0;
  private pendingResetAll = false;
  private callbacks: BowlingCallbacks;

  // Shared mutable bridge read inside R3F useFrame without recreating the WebGL canvas
  public readonly simulationBridgeRef: { current: BowlingSimulationBridge };

  constructor(callbacks: BowlingCallbacks = {}) {
    this.callbacks = callbacks;
    this.match = createBowlingMatch([
      {
        playerId: 'player-1',
        slotIndex: 0,
        playerNumber: 1,
        clientId: null,
        name: 'Player 1',
        colorName: 'Cobalt',
        colorHex: '#1D4ED8',
      },
    ]);

    this.simulationBridgeRef = {
      current: this.buildBridgeState(null),
    };
  }

  private buildBridgeState(throwCommand: ThrowLaunchCommand | null): BowlingSimulationBridge {
    const activeSheet = this.match.sheets[this.match.activePlayerIndex];
    return {
      turnPhase: this.turnPhase,
      aimX: this.aimX,
      standingPins: this.match.standingPins,
      activePlayerColor: activeSheet?.player.colorHex ?? '#1D4ED8',
      throwCommand,
      resetCounter: this.resetCounter,
      onThrowSettled: (nextStandingPins) => this.handleThrowSettled(nextStandingPins),
      onResetAnimationComplete: () => this.handleResetAnimationComplete(),
    };
  }

  init(players: GamePlayer[]): void {
    this.match = createBowlingMatch(players);
    this.turnPhase = 'aiming';
    this.aimX = 0;
    this.phoneTiltAimX = 0;
    this.keyboardAimVelocity = 0;
    this.lastThrowPower = 0;
    this.calloutTimer = 0;
    this.pendingResetAll = false;
    this.resetCounter += 1;
    this.syncBridge(null);
    this.emitUiSync();
  }

  getActivePlayer(): GamePlayer | null {
    return this.match.sheets[this.match.activePlayerIndex]?.player ?? null;
  }

  getActivePlayerId(): string | null {
    return this.getActivePlayer()?.playerId ?? null;
  }

  getTurnPhase(): BowlingTurnPhase {
    return this.turnPhase;
  }

  getSnapshot(): BowlingUiSnapshot {
    return {
      match: this.match,
      turnPhase: this.turnPhase,
      aimX: this.aimX,
      lastThrowPower: this.lastThrowPower,
    };
  }

  /**
   * Updates pre-throw lateral aim from the active player's phone left/right tilt (gamma in degrees).
   */
  setPhoneOrientation(playerId: string, orientation: Orientation): void {
    if (this.turnPhase !== 'aiming') return;
    if (this.getActivePlayerId() !== playerId) return;

    // Roll tilt gamma (-35..+35 deg) maps smoothly across the lane width
    const clampedGamma = Math.max(-35, Math.min(35, orientation.gamma));
    this.phoneTiltAimX = (clampedGamma / 35) * MAX_AIM_X;
    if (Math.abs(this.keyboardAimVelocity) < 0.01) {
      this.aimX = Math.max(-MAX_AIM_X, Math.min(MAX_AIM_X, this.phoneTiltAimX));
      this.simulationBridgeRef.current.aimX = this.aimX;
    }
  }

  /**
   * Keyboard/mouse debug aim input (-1 left, 0 still, +1 right).
   */
  setKeyboardAimDirection(dir: -1 | 0 | 1): void {
    this.keyboardAimVelocity = dir * 1.15;
  }

  /**
   * Keyboard/mouse debug throw (Spacebar throws with randomized realistic power).
   */
  triggerDebugThrow(): boolean {
    const active = this.getActivePlayer();
    if (!active || this.turnPhase !== 'aiming') return false;
    const randomPower = Math.round((0.58 + Math.random() * 0.4) * 100) / 100;
    const slightAngle = Math.round((Math.random() - 0.5) * 14);
    this.onGesture(active.playerId, {
      playerId: active.playerId,
      power: randomPower,
      direction: ((slightAngle % 360) + 360) % 360,
      duration: 210,
      timestamp: Date.now(),
    });
    return true;
  }

  onGesture(playerId: string, event: SwingEvent): void {
    if (this.turnPhase !== 'aiming' || this.match.isGameOver) return;
    const activePlayer = this.getActivePlayer();
    if (!activePlayer || activePlayer.playerId !== playerId) {
      return; // Ignore swings from non-active players
    }

    const power = Math.max(0.25, Math.min(1, event.power));
    this.lastThrowPower = power;
    this.turnPhase = 'rolling';
    this.throwCounter += 1;

    // Gentle realistic hook proportional to aim offset and wrist angle
    const dirRad = (event.direction * Math.PI) / 180;
    const curveFactor = Math.max(-0.6, Math.min(0.6, Math.sin(dirRad) * 0.2 - this.aimX * 0.25));

    const command: ThrowLaunchCommand = {
      id: this.throwCounter,
      aimX: this.aimX,
      power,
      directionAngleDeg: event.direction,
      curveFactor,
    };

    this.syncBridge(command);
    this.emitUiSync();

    // Send brief release haptic event to the thrower's phone
    this.callbacks.onHaptic?.(activePlayer.clientId, 'release');
  }

  update(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);

    if (this.turnPhase === 'aiming' && Math.abs(this.keyboardAimVelocity) > 0.001) {
      this.aimX = Math.max(
        -MAX_AIM_X,
        Math.min(MAX_AIM_X, this.aimX + this.keyboardAimVelocity * clampedDt)
      );
      this.simulationBridgeRef.current.aimX = this.aimX;
    }

    if (this.turnPhase === 'callout') {
      this.calloutTimer += clampedDt;
      if (this.calloutTimer >= CALLOUT_DURATION_S) {
        this.calloutTimer = 0;
        if (this.match.isGameOver) {
          this.turnPhase = 'finished';
          this.syncBridge(null);
          this.emitUiSync();
          this.callbacks.onMatchFinished?.(this.getScores());
        } else {
          this.turnPhase = 'resetting';
          if (this.pendingResetAll) {
            this.aimX = 0;
            this.phoneTiltAimX = 0;
          }
          this.resetCounter += 1;
          this.syncBridge(null);
          this.emitUiSync();
        }
      }
    }
  }

  private handleThrowSettled(nextStandingPins: boolean[]): void {
    if (this.turnPhase !== 'rolling' && this.turnPhase !== 'settling') return;

    const thrower = this.getActivePlayer();
    const { nextState, resetAllPinsForNextBall } = recordThrow(this.match, nextStandingPins);
    this.match = nextState;
    this.pendingResetAll = resetAllPinsForNextBall;
    this.turnPhase = 'callout';
    this.calloutTimer = 0;

    if (nextState.lastOutcome?.outcome === 'strike' && thrower) {
      // Stronger haptic pulse on a Strike!
      this.callbacks.onHaptic?.(thrower.clientId, 'strike');
    }

    this.syncBridge(null);
    this.emitUiSync();
  }

  private handleResetAnimationComplete(): void {
    if (this.turnPhase !== 'resetting') return;
    this.turnPhase = 'aiming';
    this.syncBridge(null);
    this.emitUiSync();
  }

  private syncBridge(throwCommand: ThrowLaunchCommand | null): void {
    const prevCmd = this.simulationBridgeRef.current.throwCommand;
    this.simulationBridgeRef.current = this.buildBridgeState(throwCommand ?? prevCmd);
  }

  private emitUiSync(): void {
    this.callbacks.onStateSync?.(this.getSnapshot());
  }

  render(): ReactNode {
    return <BowlingCanvas bridgeRef={this.simulationBridgeRef} />;
  }

  getScores(): PlayerScoreSummary[] {
    return rankBowlingScores(this.match.sheets);
  }
}
