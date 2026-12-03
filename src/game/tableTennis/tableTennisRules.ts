// Pure rules, scoring, serve rotation, timing evaluation, and ballistic shot math
// for SwingZone Table Tennis. Decoupled from Three.js/React for deterministic unit testing.

import type { GamePlayer, PlayerScoreSummary } from '../types';
import {
  TABLE_TENNIS_PHYSICS,
  TABLE_TENNIS_RULES,
  TABLE_TENNIS_TIMING,
  type TimingConfig,
} from './tableTennisConfig';

export type CourtSide = 'near' | 'far';
export type TimingQuality = 'perfect' | 'good' | 'early' | 'late' | 'miss';
export type StrokeSide = 'forehand' | 'backhand';

export interface TableTennisPlayerState {
  player: GamePlayer;
  side: CourtSide;
  isAi: boolean;
  score: number;
  perfectHits: number;
  totalHits: number;
  maxStreak: number;
  currentStreak: number;
}

export interface TableTennisMatchState {
  players: [TableTennisPlayerState, TableTennisPlayerState];
  serverIndex: 0 | 1;
  pointNumber: number;
  isDeuce: boolean;
  isGameOver: boolean;
  winnerIndex: 0 | 1 | null;
  lastPointBanner: {
    title: string;
    subtitle: string;
    colorHex: string;
  } | null;
}

export interface TimingEvaluation {
  quality: TimingQuality;
  /** Signed difference in ms: negative = swung early, positive = swung late. */
  deltaMs: number;
  /** Normalized accuracy bonus (1.0 = dead-on perfect, lower for early/late). */
  accuracyScore: number;
  /** Speed multiplier from timing quality. */
  speedBonus: number;
  /** True when the swing was inside the legal hit window. */
  isHit: boolean;
}

/**
 * Creates a fresh Table Tennis match (first to 11, win by 2).
 */
export function createTableTennisMatch(
  nearPlayer: GamePlayer,
  farPlayer: GamePlayer,
  farIsAi: boolean
): TableTennisMatchState {
  return {
    players: [
      {
        player: nearPlayer,
        side: 'near',
        isAi: false,
        score: 0,
        perfectHits: 0,
        totalHits: 0,
        maxStreak: 0,
        currentStreak: 0,
      },
      {
        player: farPlayer,
        side: 'far',
        isAi: farIsAi,
        score: 0,
        perfectHits: 0,
        totalHits: 0,
        maxStreak: 0,
        currentStreak: 0,
      },
    ],
    serverIndex: 0,
    pointNumber: 0,
    isDeuce: false,
    isGameOver: false,
    winnerIndex: null,
    lastPointBanner: null,
  };
}

/**
 * Checks whether the match is currently in Deuce (10-10 or higher tied/1-pt gap).
 */
export function isMatchAtDeuce(scoreA: number, scoreB: number): boolean {
  return scoreA >= 10 && scoreB >= 10;
}

/**
 * Determines which player serves next given the initial server and total points played.
 * Standard rules: alternate every 2 points, or every 1 point once at 10-10 (deuce).
 */
export function computeServerIndex(scoreA: number, scoreB: number, initialServer: 0 | 1 = 0): 0 | 1 {
  const totalPoints = scoreA + scoreB;
  if (isMatchAtDeuce(scoreA, scoreB)) {
    // At 20 points (10-10), serve flips on every single point thereafter
    const pointsPastDeuce = totalPoints - 20;
    const baseAtDeuce = ((Math.floor(20 / TABLE_TENNIS_RULES.servesPerTurnNormal) + initialServer) % 2) as 0 | 1;
    return ((baseAtDeuce + pointsPastDeuce) % 2) as 0 | 1;
  }
  const block = Math.floor(totalPoints / TABLE_TENNIS_RULES.servesPerTurnNormal);
  return ((initialServer + block) % 2) as 0 | 1;
}

/**
 * Checks win condition: at least 11 points AND ahead by at least 2.
 */
export function checkTableTennisWinner(scoreA: number, scoreB: number): 0 | 1 | null {
  const { pointsToWin, minWinLead } = TABLE_TENNIS_RULES;
  if (scoreA >= pointsToWin && scoreA - scoreB >= minWinLead) return 0;
  if (scoreB >= pointsToWin && scoreB - scoreA >= minWinLead) return 1;
  return null;
}

/**
 * Awards one point to `scorerIndex` and rotates serve / checks game-over rules cleanly.
 */
export function awardPoint(
  state: TableTennisMatchState,
  scorerIndex: 0 | 1,
  reason: string
): TableTennisMatchState {
  if (state.isGameOver) return state;

  const updatedPlayers: [TableTennisPlayerState, TableTennisPlayerState] = [
    { ...state.players[0] },
    { ...state.players[1] },
  ];

  updatedPlayers[scorerIndex].score += 1;
  const s0 = updatedPlayers[0].score;
  const s1 = updatedPlayers[1].score;
  const winnerIndex = checkTableTennisWinner(s0, s1);
  const deuce = isMatchAtDeuce(s0, s1);
  const nextServer = winnerIndex !== null ? state.serverIndex : computeServerIndex(s0, s1, 0);

  return {
    players: updatedPlayers,
    serverIndex: nextServer,
    pointNumber: state.pointNumber + 1,
    isDeuce: deuce,
    isGameOver: winnerIndex !== null,
    winnerIndex,
    lastPointBanner: {
      title: `${updatedPlayers[scorerIndex].player.name} Point!`,
      subtitle: reason,
      colorHex: updatedPlayers[scorerIndex].player.colorHex,
    },
  };
}

/**
 * Records hit stats on a successful rally/serve strike.
 */
export function recordPlayerStrike(
  state: TableTennisMatchState,
  playerIndex: 0 | 1,
  quality: TimingQuality
): TableTennisMatchState {
  const updatedPlayers: [TableTennisPlayerState, TableTennisPlayerState] = [
    { ...state.players[0] },
    { ...state.players[1] },
  ];
  const p = updatedPlayers[playerIndex];
  p.totalHits += 1;
  p.currentStreak += 1;
  if (p.currentStreak > p.maxStreak) {
    p.maxStreak = p.currentStreak;
  }
  if (quality === 'perfect') {
    p.perfectHits += 1;
  }
  return {
    ...state,
    players: updatedPlayers,
  };
}

/**
 * Ranks players at the end of a Table Tennis match.
 */
export function rankTableTennisScores(state: TableTennisMatchState): PlayerScoreSummary[] {
  const sorted = [...state.players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.perfectHits - a.perfectHits;
  });

  return sorted.map((entry, idx) => ({
    playerId: entry.player.playerId,
    playerNumber: entry.player.playerNumber,
    name: entry.player.name,
    colorName: entry.player.colorName,
    colorHex: entry.player.colorHex,
    score: entry.score,
    strikes: entry.perfectHits,
    spares: entry.totalHits,
    gutters: 0,
    rank: idx + 1,
  }));
}

/**
 * Judges swing timing using the phone packet's `swingTimestampMs` (plus clock offset &
 * configurable latency compensation) rather than WebRTC message arrival time.
 */
export function evaluateSwingTiming(
  swingTimestampMs: number,
  idealHitTimestampMs: number,
  clockOffsetMs = 0,
  timing: TimingConfig = TABLE_TENNIS_TIMING
): TimingEvaluation {
  const compensatedSwingTime = swingTimestampMs + clockOffsetMs - timing.latencyCompensationMs;
  const deltaMs = compensatedSwingTime - idealHitTimestampMs;
  const absDelta = Math.abs(deltaMs);
  const halfWindow = timing.hitWindowMs * 0.5;

  if (absDelta > halfWindow) {
    return {
      quality: 'miss',
      deltaMs,
      accuracyScore: 0,
      speedBonus: 0.7,
      isHit: false,
    };
  }

  if (absDelta <= timing.perfectHalfWindowMs) {
    const tightness = 1 - absDelta / Math.max(1, timing.perfectHalfWindowMs);
    return {
      quality: 'perfect',
      deltaMs,
      accuracyScore: 0.92 + tightness * 0.08,
      speedBonus: 1.14,
      isHit: true,
    };
  }

  if (absDelta <= timing.goodHalfWindowMs) {
    return {
      quality: 'good',
      deltaMs,
      accuracyScore: 0.8,
      speedBonus: 1.0,
      isHit: true,
    };
  }

  return {
    quality: deltaMs < 0 ? 'early' : 'late',
    deltaMs,
    accuracyScore: 0.52,
    speedBonus: 0.86,
    isHit: true,
  };
}

/**
 * Determines whether a stroke is forehand or backhand from ball X position + swing direction.
 */
export function classifyStrokeSide(
  ballX: number,
  swingDirectionDeg: number,
  courtSide: CourtSide
): StrokeSide {
  // For right-handed default stance: balls to player's right (near +X, far -X) lean forehand
  const sideBias = courtSide === 'near' ? ballX : -ballX;
  const rad = (swingDirectionDeg * Math.PI) / 180;
  const lateralMotion = Math.cos(rad);
  if (Math.abs(lateralMotion) > 0.38) {
    return lateralMotion >= 0 ? 'forehand' : 'backhand';
  }
  return sideBias >= -0.05 ? 'forehand' : 'backhand';
}

export interface ShotTrajectoryParams {
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  horizontalSpeed: number;
  topspin: number; // -0.5..1.0
  sidespin: number; // -1.0..1.0
  isServe?: boolean;
}

/**
 * Computes initial 3D launch velocity so a rally return or 2-bounce serve clears the net
 * and lands near the chosen target zone on the opponent's half under Rapier gravity + spin.
 */
export function computeShotVelocity(params: ShotTrajectoryParams): { x: number; y: number; z: number } {
  const {
    tableHeight,
    ballColliderRadius,
    netHeight,
    gravity,
    topspinStrength,
    sidespinStrength,
    tableRestitution,
  } = TABLE_TENNIS_PHYSICS;

  const landingY = tableHeight + ballColliderRadius;
  const dx = params.targetX - params.startX;
  const dz = params.targetZ - params.startZ;
  const distXZ = Math.max(0.25, Math.hypot(dx, dz));
  const flightTime = distXZ / Math.max(1.5, params.horizontalSpeed);

  // Compensate initial X velocity slightly so sidespin curves into the intended target
  const sidespinAccel = params.sidespin * sidespinStrength;
  const vx = dx / flightTime - 0.5 * sidespinAccel * flightTime;
  const vz = dz / flightTime;

  if (params.isServe) {
    // Serve bounces on the server's side (~0.68m ahead of paddle) then clears net into receiver mid-court (-0.7m..-0.95m)
    const dirSign = Math.sign(dz) || -1;
    const ownBounceZ = params.startZ + dirSign * 0.68;
    const timeToOwnBounce = Math.abs(ownBounceZ - params.startZ) / Math.max(1.5, Math.abs(vz));
    const verticalAccel = gravity;
    // Rapier averages ball (0.9) and table (0.86) restitution -> ~0.88
    const effectiveRestitution = (tableRestitution + 0.9) * 0.5;
    const neededReboundVy = 1.92;
    const minImpactVy = -neededReboundVy / effectiveRestitution;
    const kinematicVy =
      (landingY - params.startY - 0.5 * verticalAccel * timeToOwnBounce * timeToOwnBounce) /
      Math.max(0.08, timeToOwnBounce);
    const vyFromImpactCap = minImpactVy - verticalAccel * timeToOwnBounce;
    const vy = Math.min(kinematicVy, vyFromImpactCap);
    return { x: vx, y: vy, z: vz };
  }

  // Standard rally return: hit targetZ under gravity + topspin Magnus acceleration
  const verticalAccel = gravity - Math.max(0, params.topspin) * topspinStrength;
  let vy =
    (landingY - params.startY - 0.5 * verticalAccel * flightTime * flightTime) /
    Math.max(0.1, flightTime);

  // Guarantee minimum net clearance above z = 0 when aiming inside the table
  if (Math.sign(params.startZ) !== Math.sign(params.targetZ)) {
    const tNet = Math.abs(params.startZ) / Math.max(0.5, Math.abs(vz));
    const netClearHeight = tableHeight + netHeight + ballColliderRadius + 0.055;
    const yAtNet = params.startY + vy * tNet + 0.5 * verticalAccel * tNet * tNet;
    if (yAtNet < netClearHeight && tNet > 0.05) {
      const boostVy = (netClearHeight - yAtNet) / tNet;
      vy += boostVy;
    }
  }

  return { x: vx, y: vy, z: vz };
}
