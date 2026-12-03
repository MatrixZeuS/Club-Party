// Self-contained Table Tennis sport module implementing SportModule:
// init(players), onGesture(playerId, event, isFlick), update(dt), render(), getScores().

import type { ReactNode } from 'react';
import type { Orientation, SwingEvent } from '../../types/swingzone';
import { createAiOpponentPlayer } from '../gameManager';
import type { GamePlayer, PlayerScoreSummary, SportModule } from '../types';
import {
  TABLE_TENNIS_DIFFICULTY,
  TABLE_TENNIS_PHYSICS,
  type TableTennisDifficulty,
} from './tableTennisConfig';
import {
  awardPoint,
  classifyStrokeSide,
  computeShotVelocity,
  createTableTennisMatch,
  evaluateSwingTiming,
  rankTableTennisScores,
  recordPlayerStrike,
  type CourtSide,
  type StrokeSide,
  type TableTennisMatchState,
  type TimingQuality,
} from './tableTennisRules';
import { IS_SOFTWARE_GL } from './tableMaterials';
import {
  TableTennisCanvas,
  type RallyOutcomeEvent,
  type ShotLaunchCommand,
  type TableTennisSimulationBridge,
} from './TableTennisScene';

export interface TableTennisTimingFeedback {
  id: number;
  playerName: string;
  quality: TimingQuality;
  label: string;
  stroke: StrokeSide;
  spinLabel: string | null;
  colorHex: string;
}

export interface TableTennisUiSnapshot {
  match: TableTennisMatchState;
  difficulty: TableTennisDifficulty;
  aimX: number; // -0.66..0.66
  lastPower: number; // 0..1
  lastSpinLabel: string | null;
  rallyHits: number;
  pointResetPending: boolean;
  timingFeedback: TableTennisTimingFeedback | null;
  letBanner: boolean;
}

export interface TableTennisCallbacks {
  onStateSync?: (snapshot: TableTennisUiSnapshot) => void;
  onHaptic?: (clientId: string | null, pattern: 'hit' | 'perfect') => void;
  onPhoneStatusSync?: (
    clientId: string,
    prompt: string,
    scoreText: string,
    isServer: boolean
  ) => void;
  getClockOffsetMs?: (playerId: string) => number;
  onMatchFinished?: (scores: PlayerScoreSummary[]) => void;
}

const MAX_AIM_X = 0.64;
const POINT_PAUSE_S = 1.25;
const KEYBOARD_SWING_COOLDOWN_MS = 320;

interface PendingQueuedReturn {
  hitterSide: CourtSide;
  playerIndex: 0 | 1;
  quality: TimingQuality;
  strokeSide: StrokeSide;
  targetX: number;
  targetZ: number;
  speed: number;
  topspin: number;
  sidespin: number;
  spinLabel: string | null;
  expiresAtMs: number;
}

export class TableTennisGame implements SportModule {
  private difficulty: TableTennisDifficulty = 'medium';
  private match: TableTennisMatchState;
  private callbacks: TableTennisCallbacks;

  private phase: 'waiting_serve' | 'in_rally' | 'point_over' = 'waiting_serve';
  private aimX = 0; // Player 1 near aim (-0.64..0.64)
  private farAimX = 0; // Player 2 phone tilt aim in 2P mode
  private keyboardAimVel = 0;
  private lastPower = 0;
  private lastSpinLabel: string | null = null;
  private rallyHits = 0;

  private shotCounter = 0;
  private resetCounter = 0;
  private feedbackCounter = 0;
  private timingFeedback: TableTennisTimingFeedback | null = null;
  private timingFeedbackClearTimer = 0;
  private pointOverTimer = 0;
  private aiServeTimer = 0;
  private aiReturnTimer: number | null = null;
  private aiPlannedShot: PendingQueuedReturn | null = null;
  private pendingEarlyReturn: PendingQueuedReturn | null = null;
  private letBannerTimer = 0;
  private lastKeyboardSwingAtMs = 0;

  public readonly simulationBridgeRef: { current: TableTennisSimulationBridge };

  constructor(callbacks: TableTennisCallbacks = {}) {
    this.callbacks = callbacks;
    const defaultNear: GamePlayer = {
      playerId: 'player-1',
      slotIndex: 0,
      playerNumber: 1,
      clientId: null,
      name: 'Player 1',
      colorName: 'Cobalt',
      colorHex: '#1D4ED8',
    };
    const defaultFar = createAiOpponentPlayer('Medium');
    this.match = createTableTennisMatch(defaultNear, defaultFar, true);

    this.simulationBridgeRef = {
      current: this.buildBridge(null),
    };
  }

  setDifficulty(level: TableTennisDifficulty): void {
    this.difficulty = level;
  }

  getDifficulty(): TableTennisDifficulty {
    return this.difficulty;
  }

  private buildBridge(shotCommand: ShotLaunchCommand | null): TableTennisSimulationBridge {
    const serverSide: CourtSide = this.match.serverIndex === 0 ? 'near' : 'far';
    return {
      phase: this.phase,
      serverSide,
      farIsAi: this.match.players[1].isAi,
      nearColor: this.match.players[0].player.colorHex,
      farColor: this.match.players[1].player.colorHex,
      aimX: this.aimX,
      shotCommand,
      resetBallCounter: this.resetCounter,
      liveTimingTarget: this.simulationBridgeRef?.current?.liveTimingTarget ?? {
        active: false,
        side: 'near',
        idealHitEpochMs: 0,
        ballX: 0,
        ballY: 0.9,
        ballZ: 1.54,
        targetSideBounces: 0,
      },
      onRallyOutcome: (event) => this.handleRallyOutcome(event),
    };
  }

  init(players: GamePlayer[]): void {
    const near = players[0] ?? {
      playerId: 'player-1',
      slotIndex: 0,
      playerNumber: 1,
      clientId: null,
      name: 'Player 1',
      colorName: 'Cobalt',
      colorHex: '#1D4ED8',
    };

    const hasSecondHuman = players.length >= 2;
    const far = hasSecondHuman
      ? players[1]
      : createAiOpponentPlayer(TABLE_TENNIS_DIFFICULTY[this.difficulty].label);

    this.match = createTableTennisMatch(near, far, !hasSecondHuman);
    this.phase = 'waiting_serve';
    this.aimX = 0;
    this.farAimX = 0;
    this.keyboardAimVel = 0;
    this.lastPower = 0;
    this.lastSpinLabel = null;
    this.rallyHits = 0;
    this.timingFeedback = null;
    this.timingFeedbackClearTimer = 0;
    this.pointOverTimer = 0;
    this.aiServeTimer = 0.85;
    this.aiReturnTimer = null;
    this.aiPlannedShot = null;
    this.pendingEarlyReturn = null;
    this.letBannerTimer = 0;
    this.resetCounter += 1;

    this.syncBridge(null);
    this.pushPhoneStatuses();
    this.emitUiSync();
  }

  getSnapshot(): TableTennisUiSnapshot {
    return {
      match: this.match,
      difficulty: this.difficulty,
      aimX: this.aimX,
      lastPower: this.lastPower,
      lastSpinLabel: this.lastSpinLabel,
      rallyHits: this.rallyHits,
      pointResetPending: this.phase === 'point_over',
      timingFeedback: this.timingFeedback,
      letBanner: this.letBannerTimer > 0,
    };
  }

  /**
   * Updates lateral aim from phone roll tilt (orientation.gamma) for connected players.
   */
  setPhoneOrientation(playerId: string, orientation: Orientation): void {
    const clampedGamma = Math.max(-35, Math.min(35, orientation.gamma));
    const mappedX = (clampedGamma / 35) * MAX_AIM_X;

    if (this.match.players[0].player.playerId === playerId) {
      if (Math.abs(this.keyboardAimVel) < 0.01) {
        this.aimX = mappedX;
        this.simulationBridgeRef.current.aimX = this.aimX;
      }
    } else if (
      !this.match.players[1].isAi &&
      this.match.players[1].player.playerId === playerId
    ) {
      this.farAimX = -mappedX; // Mirror for opposite court side
    }
  }

  setKeyboardAimDirection(dir: -1 | 0 | 1): void {
    this.keyboardAimVel = dir * 1.45;
  }

  /**
   * Keyboard/mouse debug swing (Space = flat/drive swing, F / spin button = spin flick).
   */
  triggerDebugSwing(isFlick = false): boolean {
    const now = Date.now();
    if (now - this.lastKeyboardSwingAtMs < KEYBOARD_SWING_COOLDOWN_MS) return false;
    this.lastKeyboardSwingAtMs = now;

    const p0 = this.match.players[0].player;
    const power = Math.round((0.62 + Math.random() * 0.34) * 100) / 100;
    const dir = this.aimX >= 0 ? 22 : 158;
    this.onGesture(
      p0.playerId,
      {
        playerId: p0.playerId,
        power,
        direction: dir,
        duration: isFlick ? 145 : 220,
        timestamp: now,
      },
      isFlick
    );
    return true;
  }

  onGesture(playerId: string, event: SwingEvent, isFlick = false): void {
    if (this.match.isGameOver || this.phase === 'point_over') return;

    const playerIndex = this.match.players.findIndex(
      (p) => p.player.playerId === playerId
    ) as 0 | 1 | -1;
    if (playerIndex !== 0 && playerIndex !== 1) return;
    if (this.match.players[playerIndex].isAi) return;

    const playerState = this.match.players[playerIndex];
    const side = playerState.side;

    // 1. Serving: only the current server can initiate the serve
    if (this.phase === 'waiting_serve') {
      if (this.match.serverIndex !== playerIndex) return;
      this.launchServe(playerIndex, event, isFlick);
      return;
    }

    // 2. Rally return: judge swing timing using phone event.timestamp + clock skew - latency compensation
    const target = this.simulationBridgeRef.current.liveTimingTarget;
    if (!target.active || target.side !== side) return;

    const clockOffsetMs = this.callbacks.getClockOffsetMs?.(playerId) ?? 0;
    const timing = evaluateSwingTiming(event.timestamp, target.idealHitEpochMs, clockOffsetMs);
    const strokeSide = classifyStrokeSide(target.ballX, event.direction, side);

    if (!timing.isHit) {
      // Swung outside the 250ms hit window: display Too Early / Too Late label
      this.showTimingFeedback(
        playerState.player.name,
        'miss',
        timing.deltaMs < 0 ? 'Too Early!' : 'Too Late!',
        strokeSide,
        null,
        playerState.player.colorHex
      );
      return;
    }

    const { tableHalfLength, tableHalfWidth, minReturnSpeed, maxReturnSpeed } =
      TABLE_TENNIS_PHYSICS;

    const baseAimX = side === 'near' ? this.aimX : this.farAimX;
    const strokeBias = strokeSide === 'forehand' ? 0.05 : -0.05;
    const dirRad = (event.direction * Math.PI) / 180;
    const swingSteer = Math.cos(dirRad) * 0.14;
    const timingScatter =
      timing.quality === 'perfect'
        ? 0
        : (Math.random() - 0.5) * (1 - timing.accuracyScore) * 0.34;

    const targetX = Math.max(
      -(tableHalfWidth - 0.08),
      Math.min(tableHalfWidth - 0.08, baseAimX + strokeBias + swingSteer + timingScatter)
    );
    const depthSign = side === 'near' ? -1 : 1;
    const depthRatio = 0.58 + event.power * 0.28 * timing.accuracyScore;
    const targetZ = depthSign * Math.min(tableHalfLength - 0.16, Math.max(0.45, depthRatio * tableHalfLength));

    const rawSpeed = minReturnSpeed + event.power * (maxReturnSpeed - minReturnSpeed);
    const speed = Math.min(maxReturnSpeed * 1.12, rawSpeed * timing.speedBonus);

    let topspin = isFlick ? 0.82 : event.power * 0.28;
    let sidespin = 0;
    let spinLabel: string | null = null;
    if (isFlick) {
      if (Math.abs(Math.cos(dirRad)) > 0.55) {
        sidespin = Math.sign(Math.cos(dirRad)) * 0.72;
        topspin = 0.45;
        spinLabel = sidespin > 0 ? 'Sidespin →' : '← Sidespin';
      } else {
        spinLabel = 'Topspin!';
      }
    }

    const queued: PendingQueuedReturn = {
      hitterSide: side,
      playerIndex,
      quality: timing.quality,
      strokeSide,
      targetX,
      targetZ,
      speed,
      topspin,
      sidespin,
      spinLabel,
      expiresAtMs: Date.now() + 140,
    };

    if (target.targetSideBounces >= 1) {
      this.executePlayerReturn(queued);
    } else {
      // Player swung slightly early inside the window just before the ball bounced on their half
      this.pendingEarlyReturn = queued;
    }
  }

  private launchServe(serverIndex: 0 | 1, event: SwingEvent, isFlick: boolean): void {
    const serverState = this.match.players[serverIndex];
    const side = serverState.side;
    const { paddlePlaneZ, tableHeight, tableHalfWidth, serveSpeed } = TABLE_TENNIS_PHYSICS;

    const startZ = side === 'near' ? paddlePlaneZ - 0.08 : -paddlePlaneZ + 0.08;
    const startX =
      side === 'near'
        ? Math.max(-0.48, Math.min(0.48, this.aimX * 0.55))
        : Math.max(-0.48, Math.min(0.48, this.farAimX * 0.55));
    const startY = tableHeight + 0.28;

    const baseAim = side === 'near' ? this.aimX : this.farAimX;
    const targetX = Math.max(-(tableHalfWidth - 0.14), Math.min(tableHalfWidth - 0.14, baseAim));
    const targetZ = side === 'near' ? -0.82 : 0.82;
    const topspin = isFlick ? 0.35 : 0.08;
    const sidespin = isFlick ? (baseAim >= 0 ? 0.45 : -0.45) : 0;

    const vel = computeShotVelocity({
      startX,
      startY,
      startZ,
      targetX,
      targetZ,
      horizontalSpeed: serveSpeed + event.power * 0.45,
      topspin,
      sidespin,
      isServe: true,
    });

    const stroke = classifyStrokeSide(startX, event.direction, side);
    this.phase = 'in_rally';
    this.rallyHits = 1;
    this.lastPower = event.power;
    this.lastSpinLabel = isFlick ? 'Spin Serve' : null;
    this.shotCounter += 1;
    this.aiReturnTimer = null;
    this.aiPlannedShot = null;
    this.pendingEarlyReturn = null;

    this.match = recordPlayerStrike(this.match, serverIndex, 'good');
    this.callbacks.onHaptic?.(serverState.player.clientId, 'hit');
    this.showTimingFeedback(
      serverState.player.name,
      'good',
      'Serve!',
      stroke,
      this.lastSpinLabel,
      serverState.player.colorHex
    );

    this.syncBridge({
      id: this.shotCounter,
      hitterSide: side,
      isServe: true,
      startX,
      startY,
      startZ,
      vx: vel.x,
      vy: vel.y,
      vz: vel.z,
      topspin,
      sidespin,
      strokeSide: stroke,
    });
    this.emitUiSync();
  }

  private executePlayerReturn(shot: PendingQueuedReturn): void {
    const playerState = this.match.players[shot.playerIndex];
    const target = this.simulationBridgeRef.current.liveTimingTarget;
    const { paddlePlaneZ, tableHeight } = TABLE_TENNIS_PHYSICS;

    const startX = target.ballX;
    const startY = Math.max(tableHeight + 0.11, target.ballY);
    const startZ =
      shot.hitterSide === 'near'
        ? Math.max(0.45, Math.min(paddlePlaneZ + 0.12, target.ballZ))
        : Math.min(-0.45, Math.max(-paddlePlaneZ - 0.12, target.ballZ));

    const vel = computeShotVelocity({
      startX,
      startY,
      startZ,
      targetX: shot.targetX,
      targetZ: shot.targetZ,
      horizontalSpeed: shot.speed,
      topspin: shot.topspin,
      sidespin: shot.sidespin,
      isServe: false,
    });

    this.shotCounter += 1;
    this.rallyHits += 1;
    this.lastPower = Math.min(1, shot.speed / TABLE_TENNIS_PHYSICS.maxReturnSpeed);
    this.lastSpinLabel = shot.spinLabel;
    this.pendingEarlyReturn = null;
    this.aiReturnTimer = null;

    this.match = recordPlayerStrike(this.match, shot.playerIndex, shot.quality);

    // Phone haptic: short on hit, stronger double pulse on perfect timing
    this.callbacks.onHaptic?.(
      playerState.player.clientId,
      shot.quality === 'perfect' ? 'perfect' : 'hit'
    );

    const qualityTitle =
      shot.quality === 'perfect'
        ? 'Perfect!'
        : shot.quality === 'good'
        ? 'Good!'
        : shot.quality === 'early'
        ? 'Early'
        : 'Late';

    this.showTimingFeedback(
      playerState.player.name,
      shot.quality,
      qualityTitle,
      shot.strokeSide,
      shot.spinLabel,
      playerState.player.colorHex
    );

    this.syncBridge({
      id: this.shotCounter,
      hitterSide: shot.hitterSide,
      isServe: false,
      startX,
      startY,
      startZ,
      vx: vel.x,
      vy: vel.y,
      vz: vel.z,
      topspin: shot.topspin,
      sidespin: shot.sidespin,
      strokeSide: shot.strokeSide,
    });
    this.emitUiSync();
  }

  private scheduleAiServe(): void {
    const aiState = this.match.players[1];
    const settings = TABLE_TENNIS_DIFFICULTY[this.difficulty];
    const { paddlePlaneZ, tableHeight, tableHalfWidth, serveSpeed } = TABLE_TENNIS_PHYSICS;

    const startX = (Math.random() - 0.5) * 0.45;
    const startY = tableHeight + 0.28;
    const startZ = -paddlePlaneZ + 0.08;

    const targetX =
      (Math.random() - 0.5) * (tableHalfWidth * 1.4) +
      (Math.random() - 0.5) * settings.aimErrorMeters;
    const targetZ = 0.78 + (Math.random() - 0.5) * 0.22;

    const vel = computeShotVelocity({
      startX,
      startY,
      startZ,
      targetX: Math.max(-(tableHalfWidth - 0.14), Math.min(tableHalfWidth - 0.14, targetX)),
      targetZ,
      horizontalSpeed: serveSpeed * (0.94 + settings.speedMultiplier * 0.08),
      topspin: 0.12,
      sidespin: 0,
      isServe: true,
    });

    this.phase = 'in_rally';
    this.rallyHits = 1;
    this.shotCounter += 1;
    this.match = recordPlayerStrike(this.match, 1, 'good');

    this.syncBridge({
      id: this.shotCounter,
      hitterSide: 'far',
      isServe: true,
      startX,
      startY,
      startZ,
      vx: vel.x,
      vy: vel.y,
      vz: vel.z,
      topspin: 0.12,
      sidespin: 0,
      strokeSide: startX <= 0 ? 'forehand' : 'backhand',
    });
    this.emitUiSync();
  }

  private planAiReturn(): void {
    const ai = this.match.players[1];
    if (!ai.isAi) return;

    const settings = TABLE_TENNIS_DIFFICULTY[this.difficulty];
    if (Math.random() > settings.returnProbability) {
      // Fair human-like miss: AI lets this shot slip past or fails to adjust
      this.aiReturnTimer = null;
      this.aiPlannedShot = null;
      return;
    }

    const { tableHalfWidth, tableHalfLength, minReturnSpeed, maxReturnSpeed } =
      TABLE_TENNIS_PHYSICS;

    // On Hard difficulty, AI strategically picks the opposite corner from the player's aim
    let baseTargetX: number;
    if (Math.random() < settings.strategicAimChance) {
      baseTargetX = this.aimX >= 0 ? -0.46 : 0.46;
    } else {
      baseTargetX = (Math.random() - 0.5) * (tableHalfWidth * 1.35);
    }

    const scatterX = (Math.random() - 0.5) * settings.aimErrorMeters * 2;
    const targetX = Math.max(
      -(tableHalfWidth - 0.08),
      Math.min(tableHalfWidth - 0.08, baseTargetX + scatterX)
    );
    const targetZ = 0.72 + Math.random() * (tableHalfLength - 0.96);

    const speed =
      (minReturnSpeed + Math.random() * (maxReturnSpeed - minReturnSpeed) * 0.65) *
      settings.speedMultiplier;

    const hasSpin = Math.random() < settings.spinChance;
    const topspin = hasSpin ? 0.55 : 0.2;
    const sidespin = hasSpin && Math.random() < 0.5 ? (Math.random() < 0.5 ? 0.55 : -0.55) : 0;

    this.aiPlannedShot = {
      hitterSide: 'far',
      playerIndex: 1,
      quality: 'good',
      strokeSide: 'forehand',
      targetX,
      targetZ,
      speed,
      topspin,
      sidespin,
      spinLabel: hasSpin ? 'CPU Spin' : null,
      expiresAtMs: Date.now() + 800,
    };

    const target = this.simulationBridgeRef.current.liveTimingTarget;
    const msUntilPaddle = Math.max(40, target.idealHitEpochMs - Date.now());
    this.aiReturnTimer = Math.min(0.42, msUntilPaddle / 1000);
  }

  private handleRallyOutcome(event: RallyOutcomeEvent): void {
    if (this.phase === 'point_over' || this.match.isGameOver) return;

    if (event.type === 'let') {
      // Serve clipped net and landed fairly -> replay serve without awarding a point
      this.phase = 'waiting_serve';
      this.letBannerTimer = 1.1;
      this.resetCounter += 1;
      this.aiReturnTimer = null;
      this.aiPlannedShot = null;
      this.pendingEarlyReturn = null;
      if (this.match.players[this.match.serverIndex].isAi) {
        this.aiServeTimer = 0.85;
      }
      this.syncBridge(null);
      this.emitUiSync();
      return;
    }

    if (event.type === 'receiver_bounce_ready') {
      if (
        this.pendingEarlyReturn &&
        this.pendingEarlyReturn.hitterSide === event.receiverSide &&
        Date.now() <= this.pendingEarlyReturn.expiresAtMs
      ) {
        this.executePlayerReturn(this.pendingEarlyReturn);
        return;
      }

      if (event.receiverSide === 'far' && this.match.players[1].isAi) {
        this.planAiReturn();
      }
      return;
    }

    if (event.type === 'point_scored') {
      const scorerIndex: 0 | 1 = event.scorerSide === 'near' ? 0 : 1;
      this.match = awardPoint(this.match, scorerIndex, event.reason);
      this.phase = 'point_over';
      this.pointOverTimer = POINT_PAUSE_S;
      this.aiReturnTimer = null;
      this.aiPlannedShot = null;
      this.pendingEarlyReturn = null;
      this.syncBridge(null);
      this.pushPhoneStatuses();
      this.emitUiSync();
    }
  }

  update(dt: number): void {
    const clampedDt = Math.min(dt, IS_SOFTWARE_GL ? 0.25 : 0.05);

    if (Math.abs(this.keyboardAimVel) > 0.001) {
      this.aimX = Math.max(-MAX_AIM_X, Math.min(MAX_AIM_X, this.aimX + this.keyboardAimVel * clampedDt));
      this.simulationBridgeRef.current.aimX = this.aimX;
    }

    if (this.timingFeedbackClearTimer > 0) {
      this.timingFeedbackClearTimer -= clampedDt;
      if (this.timingFeedbackClearTimer <= 0) {
        this.timingFeedback = null;
        this.emitUiSync();
      }
    }

    if (this.letBannerTimer > 0) {
      this.letBannerTimer = Math.max(0, this.letBannerTimer - clampedDt);
      if (this.letBannerTimer === 0) {
        this.emitUiSync();
      }
    }

    // AI auto-serve when it's CPU's serve turn
    if (this.phase === 'waiting_serve' && this.match.players[this.match.serverIndex].isAi) {
      this.aiServeTimer -= clampedDt;
      if (this.aiServeTimer <= 0) {
        this.scheduleAiServe();
      }
    }

    // AI scheduled return when incoming shot reaches far paddle zone
    if (this.phase === 'in_rally' && this.aiReturnTimer !== null && this.aiPlannedShot) {
      this.aiReturnTimer -= clampedDt;
      if (this.aiReturnTimer <= 0) {
        const shot = this.aiPlannedShot;
        this.aiReturnTimer = null;
        this.aiPlannedShot = null;

        const target = this.simulationBridgeRef.current.liveTimingTarget;
        if (target.active && target.side === 'far') {
          const { tableHeight, paddlePlaneZ } = TABLE_TENNIS_PHYSICS;
          const startX = target.ballX;
          const startY = Math.max(tableHeight + 0.12, target.ballY);
          const startZ = Math.min(-0.45, Math.max(-paddlePlaneZ - 0.1, target.ballZ));
          const stroke = classifyStrokeSide(startX, startX <= 0 ? 15 : 165, 'far');

          const vel = computeShotVelocity({
            startX,
            startY,
            startZ,
            targetX: shot.targetX,
            targetZ: shot.targetZ,
            horizontalSpeed: shot.speed,
            topspin: shot.topspin,
            sidespin: shot.sidespin,
            isServe: false,
          });

          this.shotCounter += 1;
          this.rallyHits += 1;
          this.match = recordPlayerStrike(this.match, 1, 'good');

          this.syncBridge({
            id: this.shotCounter,
            hitterSide: 'far',
            isServe: false,
            startX,
            startY,
            startZ,
            vx: vel.x,
            vy: vel.y,
            vz: vel.z,
            topspin: shot.topspin,
            sidespin: shot.sidespin,
            strokeSide: stroke,
          });
          this.emitUiSync();
        }
      }
    }

    // Point-over cooldown -> either advance to Results or reset ball to next server
    if (this.phase === 'point_over') {
      this.pointOverTimer -= clampedDt;
      if (this.pointOverTimer <= 0) {
        if (this.match.isGameOver) {
          this.callbacks.onMatchFinished?.(this.getScores());
          return;
        }
        this.phase = 'waiting_serve';
        this.rallyHits = 0;
        this.resetCounter += 1;
        this.aiServeTimer = 0.85;
        this.syncBridge(null);
        this.pushPhoneStatuses();
        this.emitUiSync();
      }
    }
  }

  private showTimingFeedback(
    playerName: string,
    quality: TimingQuality,
    label: string,
    stroke: StrokeSide,
    spinLabel: string | null,
    colorHex: string
  ): void {
    this.feedbackCounter += 1;
    this.timingFeedback = {
      id: this.feedbackCounter,
      playerName,
      quality,
      label,
      stroke,
      spinLabel,
      colorHex,
    };
    this.timingFeedbackClearTimer = 0.9;
    this.emitUiSync();
  }

  private pushPhoneStatuses(): void {
    const scoreText = `${this.match.players[0].score} - ${this.match.players[1].score}`;
    for (let idx = 0; idx < 2; idx++) {
      const p = this.match.players[idx];
      if (!p.player.clientId) continue;
      if (this.match.isGameOver) {
        const won = this.match.winnerIndex === idx;
        this.callbacks.onPhoneStatusSync?.(
          p.player.clientId,
          won ? 'You Win!' : 'Match Over',
          scoreText,
          false
        );
      } else {
        const isServer = this.match.serverIndex === idx;
        this.callbacks.onPhoneStatusSync?.(
          p.player.clientId,
          isServer ? 'Your serve' : 'Get ready',
          scoreText,
          isServer
        );
      }
    }
  }

  private syncBridge(shotCommand: ShotLaunchCommand | null): void {
    const prevCmd = this.simulationBridgeRef.current.shotCommand;
    this.simulationBridgeRef.current = this.buildBridge(shotCommand ?? prevCmd);
  }

  private emitUiSync(): void {
    this.callbacks.onStateSync?.(this.getSnapshot());
  }

  render(): ReactNode {
    return <TableTennisCanvas bridgeRef={this.simulationBridgeRef} />;
  }

  getScores(): PlayerScoreSummary[] {
    return rankTableTennisScores(this.match);
  }
}
