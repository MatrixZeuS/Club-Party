// Central configuration file for SwingZone Table Tennis.
// Adjust hit-timing windows, latency compensation, AI difficulty behavior, ball speeds, spin, and physics here.

export type TableTennisDifficulty = 'easy' | 'medium' | 'hard';

export interface TimingConfig {
  /** Total hit window around the ideal impact moment in milliseconds (e.g. 250 = ±125ms). */
  hitWindowMs: number;
  /** Inner half-window (ms from ideal center) graded as "Perfect!" with accuracy & speed bonus. */
  perfectHalfWindowMs: number;
  /** Middle half-window (ms from ideal center) graded as "Good". Beyond this is "Early" or "Late". */
  goodHalfWindowMs: number;
  /**
   * Latency compensation (ms) subtracted from phone swing timestamp to account for sensor buffer
   * and WebRTC packet transit delay so swings feel responsive on real phones.
   */
  latencyCompensationMs: number;
  /** Half-window (ms) on top of hitWindowMs where the timing ring turns active/gold visually. */
  ringLeadTimeMs: number;
}

export interface DifficultySettings {
  label: string;
  /** Chance (0..1) the AI successfully reaches and returns an incoming ball on each shot. */
  returnProbability: number;
  /** Lateral/depth scatter (meters) added to AI shots (smaller = more accurate). */
  aimErrorMeters: number;
  /** Base shot speed multiplier for AI returns. */
  speedMultiplier: number;
  /** Chance (0..1) the AI aims intentionally toward left/right table corners away from the player. */
  strategicAimChance: number;
  /** Chance (0..1) the AI adds topspin/sidespin to its return. */
  spinChance: number;
}

export interface PhysicsAndBallConfig {
  /** World gravity (m/s^2) along Y. */
  gravity: number;
  /** Standard ITTF table length along Z (2.74 m) -> half-length 1.37 m. */
  tableHalfLength: number;
  /** Standard ITTF table width along X (1.525 m) -> half-width 0.7625 m. */
  tableHalfWidth: number;
  /** Table top surface height (m) above floor. */
  tableHeight: number;
  /** Official net height (m) above the table surface. */
  netHeight: number;
  /** Ping-pong ball visual radius (m). Official 40mm ball = 0.020m; slightly scaled for 3D clarity. */
  ballRadius: number;
  /** Physics collider radius (m) to prevent high-speed tunneling while matching visual feel. */
  ballColliderRadius: number;
  /** Table surface bounce restitution (0..1). */
  tableRestitution: number;
  /** Ball aerodynamic linear damping in flight. */
  airDamping: number;
  /** Paddle Z-plane distance behind table ends (near = +Z, far = -Z). */
  paddlePlaneZ: number;
  /** Minimum return horizontal speed (m/s). */
  minReturnSpeed: number;
  /** Maximum return horizontal speed (m/s) at 100% power + Perfect timing. */
  maxReturnSpeed: number;
  /** Serve launch speed (m/s). */
  serveSpeed: number;
  /** Topspin downward Magnus force scale and bounce forward kick. */
  topspinStrength: number;
  /** Sidespin lateral Magnus curve acceleration scale. */
  sidespinStrength: number;
}

export const TABLE_TENNIS_TIMING: TimingConfig = {
  hitWindowMs: 250, // ±125ms generous hit window
  perfectHalfWindowMs: 42, // ±42ms = Perfect!
  goodHalfWindowMs: 90, // ±90ms = Good, 90..125ms = Early/Late
  latencyCompensationMs: 35,
  ringLeadTimeMs: 460,
};

export const TABLE_TENNIS_DIFFICULTY: Record<TableTennisDifficulty, DifficultySettings> = {
  easy: {
    label: 'Easy',
    returnProbability: 0.72,
    aimErrorMeters: 0.24,
    speedMultiplier: 0.82,
    strategicAimChance: 0.15,
    spinChance: 0.1,
  },
  medium: {
    label: 'Medium',
    returnProbability: 0.86,
    aimErrorMeters: 0.14,
    speedMultiplier: 0.96,
    strategicAimChance: 0.45,
    spinChance: 0.28,
  },
  hard: {
    label: 'Hard',
    returnProbability: 0.94,
    aimErrorMeters: 0.07,
    speedMultiplier: 1.08,
    strategicAimChance: 0.78,
    spinChance: 0.48,
  },
};

export const TABLE_TENNIS_PHYSICS: PhysicsAndBallConfig = {
  gravity: -9.81,
  tableHalfLength: 1.37,
  tableHalfWidth: 0.7625,
  tableHeight: 0.76,
  netHeight: 0.1525,
  ballRadius: 0.028,
  ballColliderRadius: 0.032,
  tableRestitution: 0.86,
  airDamping: 0.08,
  paddlePlaneZ: 1.54,
  minReturnSpeed: 3.6,
  maxReturnSpeed: 6.4,
  serveSpeed: 3.9,
  topspinStrength: 3.4,
  sidespinStrength: 2.6,
};

export const TABLE_TENNIS_RULES = {
  pointsToWin: 11,
  minWinLead: 2,
  servesPerTurnNormal: 2,
  servesPerTurnDeuce: 1,
} as const;
