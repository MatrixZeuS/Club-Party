// GestureEngine: converts raw ~60 Hz sensor packets into clean swing and flick events.
// One instance runs per player on /screen so game code never has to read raw sensor numbers.

import type { FlickEvent, SensitivityLevel, SensorPacket, SwingEvent, Vector3 } from '../types/swingzone';

export interface GestureThresholds {
  smoothingWindow: number; // Number of recent samples averaged together
  startThreshold: number; // Smoothed acceleration (m/s^2) needed to start a swing
  endThreshold: number; // Smoothed acceleration (m/s^2) below which a swing finishes
  minPeakAcceleration: number; // Minimum peak smoothed acceleration (m/s^2) to accept
  minRotationRate: number; // Minimum peak gyro speed (deg/s) to reject slow tilts
  minDurationMs: number; // Shortest allowed swing duration (ms) to ignore 1-frame spikes
  maxDurationMs: number; // Longest allowed swing duration (ms) before force-ending
  cooldownMs: number; // Wait time after a swing ends so follow-through never fires twice
  maxPeakAcceleration: number; // Acceleration (m/s^2) that maps to full 1.0 acceleration score
  maxPeakRotationRate: number; // Rotation speed (deg/s) that maps to full 1.0 rotation score
  flickMaxDurationMs: number; // Max duration (ms) for a quick wrist flick
  flickMinRotationRate: number; // Min gyro speed (deg/s) for a quick wrist flick
}

export const SENSITIVITY_PRESETS: Record<SensitivityLevel, GestureThresholds> = {
  low: {
    smoothingWindow: 4,
    startThreshold: 10.5,
    endThreshold: 3.5,
    minPeakAcceleration: 12.0,
    minRotationRate: 95,
    minDurationMs: 50,
    maxDurationMs: 550,
    cooldownMs: 400,
    maxPeakAcceleration: 42,
    maxPeakRotationRate: 950,
    flickMaxDurationMs: 185,
    flickMinRotationRate: 230,
  },
  medium: {
    smoothingWindow: 4,
    startThreshold: 6.5,
    endThreshold: 2.5,
    minPeakAcceleration: 7.5,
    minRotationRate: 65,
    minDurationMs: 45,
    maxDurationMs: 600,
    cooldownMs: 400,
    maxPeakAcceleration: 36,
    maxPeakRotationRate: 800,
    flickMaxDurationMs: 200,
    flickMinRotationRate: 180,
  },
  high: {
    smoothingWindow: 4,
    startThreshold: 4.0,
    endThreshold: 1.8,
    minPeakAcceleration: 4.5,
    minRotationRate: 45,
    minDurationMs: 40,
    maxDurationMs: 650,
    cooldownMs: 400,
    maxPeakAcceleration: 32,
    maxPeakRotationRate: 700,
    flickMaxDurationMs: 210,
    flickMinRotationRate: 140,
  },
};

export interface GestureProcessResult {
  rawMagnitude: number;
  smoothedMagnitude: number;
  marker: 'start' | 'end' | null;
  accepted: boolean;
  swing: SwingEvent | null;
  flick: FlickEvent | null;
}

export interface GraphSamplePoint {
  magnitude: number;
  smoothed: number;
  marker?: 'start' | 'end';
  accepted?: boolean;
  isFlick?: boolean;
}

export interface GestureEngineCallbacks {
  onSwing?: (event: SwingEvent) => void;
  onFlick?: (event: FlickEvent) => void;
}

export class GestureEngine {
  private readonly playerId: string;
  private thresholds: GestureThresholds;
  private callbacks: GestureEngineCallbacks;

  private accWindow: Vector3[] = [];
  private active = false;
  private swingStartTime = 0;
  private peakAcceleration = 0;
  private peakRotationRate = 0;
  private peakVector: Vector3 = { x: 0, y: 0, z: 0 };
  private cooldownUntil = 0;

  constructor(
    playerId: string,
    thresholds: Partial<GestureThresholds> = SENSITIVITY_PRESETS.medium,
    callbacks: GestureEngineCallbacks = {}
  ) {
    this.playerId = playerId;
    this.thresholds = { ...SENSITIVITY_PRESETS.medium, ...thresholds };
    this.callbacks = callbacks;
  }

  getThresholds(): GestureThresholds {
    return { ...this.thresholds };
  }

  setThresholds(next: Partial<GestureThresholds>): void {
    this.thresholds = { ...this.thresholds, ...next };
    // Trim moving average buffer if window size was reduced
    if (this.accWindow.length > this.thresholds.smoothingWindow) {
      this.accWindow = this.accWindow.slice(-this.thresholds.smoothingWindow);
    }
  }

  setSensitivity(level: SensitivityLevel): void {
    this.setThresholds(SENSITIVITY_PRESETS[level]);
  }

  reset(): void {
    this.accWindow = [];
    this.active = false;
    this.swingStartTime = 0;
    this.peakAcceleration = 0;
    this.peakRotationRate = 0;
    this.peakVector = { x: 0, y: 0, z: 0 };
    this.cooldownUntil = 0;
  }

  processPacket(packet: SensorPacket): GestureProcessResult {
    const rawAcc = packet.acceleration;
    const rawMagnitude = Math.hypot(rawAcc.x, rawAcc.y, rawAcc.z);
    const gyroMagnitude = Math.hypot(
      packet.rotationRate.alpha,
      packet.rotationRate.beta,
      packet.rotationRate.gamma
    );

    // 1. Short moving average over acceleration vector components
    this.accWindow.push(rawAcc);
    if (this.accWindow.length > this.thresholds.smoothingWindow) {
      this.accWindow.shift();
    }

    const smoothedVec = averageVector(this.accWindow);
    const smoothedMagnitude = Math.hypot(smoothedVec.x, smoothedVec.y, smoothedVec.z);

    let marker: 'start' | 'end' | null = null;
    let accepted = false;
    let emittedSwing: SwingEvent | null = null;
    let emittedFlick: FlickEvent | null = null;

    // 2. If idle, start a swing when smoothed acceleration crosses startThreshold outside cooldown
    if (!this.active) {
      if (
        packet.timestamp >= this.cooldownUntil &&
        smoothedMagnitude >= this.thresholds.startThreshold
      ) {
        this.active = true;
        this.swingStartTime = packet.timestamp;
        this.peakAcceleration = smoothedMagnitude;
        this.peakRotationRate = gyroMagnitude;
        this.peakVector = smoothedVec;
        marker = 'start';
      }

      return {
        rawMagnitude,
        smoothedMagnitude,
        marker,
        accepted,
        swing: null,
        flick: null,
      };
    }

    // 3. While active, track peak acceleration, peak rotation rate, and dominant direction vector
    if (smoothedMagnitude > this.peakAcceleration) {
      this.peakAcceleration = smoothedMagnitude;
      this.peakVector = smoothedVec;
    }
    if (gyroMagnitude > this.peakRotationRate) {
      this.peakRotationRate = gyroMagnitude;
    }

    const elapsed = Math.max(0, packet.timestamp - this.swingStartTime);

    // 4. End swing when smoothed acceleration drops below endThreshold or exceeds maxDurationMs
    if (
      smoothedMagnitude < this.thresholds.endThreshold ||
      elapsed >= this.thresholds.maxDurationMs
    ) {
      this.active = false;
      marker = 'end';

      const meetsMinimums =
        elapsed >= this.thresholds.minDurationMs &&
        this.peakAcceleration >= this.thresholds.minPeakAcceleration &&
        this.peakRotationRate >= this.thresholds.minRotationRate;

      if (meetsMinimums) {
        accepted = true;
        this.cooldownUntil = packet.timestamp + this.thresholds.cooldownMs;

        const power = computeSwingPower(
          this.peakAcceleration,
          this.peakRotationRate,
          this.thresholds
        );
        const direction = computeDirectionDegrees(this.peakVector);
        const duration = Math.round(elapsed);

        emittedSwing = {
          playerId: this.playerId,
          power,
          direction,
          duration,
          timestamp: packet.timestamp,
        };
        this.callbacks.onSwing?.(emittedSwing);

        // Quick, high-rotation wrist motions also emit a flick event (table tennis / badminton)
        if (
          duration <= this.thresholds.flickMaxDurationMs &&
          this.peakRotationRate >= this.thresholds.flickMinRotationRate
        ) {
          emittedFlick = {
            playerId: this.playerId,
            power,
            direction,
            duration,
            timestamp: packet.timestamp,
          };
          this.callbacks.onFlick?.(emittedFlick);
        }
      }
    }

    return {
      rawMagnitude,
      smoothedMagnitude,
      marker,
      accepted,
      swing: emittedSwing,
      flick: emittedFlick,
    };
  }
}

function averageVector(samples: Vector3[]): Vector3 {
  if (samples.length === 0) return { x: 0, y: 0, z: 0 };
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < samples.length; i++) {
    sx += samples[i].x;
    sy += samples[i].y;
    sz += samples[i].z;
  }
  const n = samples.length;
  return { x: sx / n, y: sy / n, z: sz / n };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Combines peak acceleration and peak rotation rate into a normalized 0..1 power score.
 */
export function computeSwingPower(
  peakAcceleration: number,
  peakRotationRate: number,
  thresholds: GestureThresholds
): number {
  const accFloor = thresholds.startThreshold * 0.5;
  const accRange = Math.max(1, thresholds.maxPeakAcceleration - accFloor);
  const accNorm = clamp01((peakAcceleration - accFloor) / accRange);
  const gyroNorm = clamp01(peakRotationRate / Math.max(1, thresholds.maxPeakRotationRate));
  const combined = 0.62 * accNorm + 0.38 * gyroNorm;
  return Math.round(clamp01(combined) * 100) / 100;
}

/**
 * Converts the dominant (x, y) acceleration vector into an angle from 0 to 359 degrees.
 */
export function computeDirectionDegrees(vec: Vector3): number {
  const rad = Math.atan2(vec.y, vec.x);
  const deg = Math.round((rad * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}
