// Calibration helper: collects sensor samples while the phone is held still
// and averages them to measure sensor bias, then subtracts that bias from later readings.

import type { RotationRate, Vector3 } from '../types/swingzone';

export interface CalibrationBias {
  acceleration: Vector3;
  rotationRate: RotationRate;
  sampleCount: number;
}

export const CALIBRATION_DURATION_MS = 2000;

export const ZERO_BIAS: CalibrationBias = {
  acceleration: { x: 0, y: 0, z: 0 },
  rotationRate: { alpha: 0, beta: 0, gamma: 0 },
  sampleCount: 0,
};

/**
 * Collects raw readings during calibration and computes their average bias.
 */
export class CalibrationAccumulator {
  private accSum: Vector3 = { x: 0, y: 0, z: 0 };
  private rotSum: RotationRate = { alpha: 0, beta: 0, gamma: 0 };
  private count = 0;

  addSample(acc: Vector3, rot: RotationRate): void {
    this.accSum.x += acc.x;
    this.accSum.y += acc.y;
    this.accSum.z += acc.z;
    this.rotSum.alpha += rot.alpha;
    this.rotSum.beta += rot.beta;
    this.rotSum.gamma += rot.gamma;
    this.count += 1;
  }

  getSampleCount(): number {
    return this.count;
  }

  computeBias(): CalibrationBias {
    if (this.count === 0) {
      return { ...ZERO_BIAS };
    }
    return {
      acceleration: {
        x: this.accSum.x / this.count,
        y: this.accSum.y / this.count,
        z: this.accSum.z / this.count,
      },
      rotationRate: {
        alpha: this.rotSum.alpha / this.count,
        beta: this.rotSum.beta / this.count,
        gamma: this.rotSum.gamma / this.count,
      },
      sampleCount: this.count,
    };
  }
}

/**
 * Subtracts the measured resting bias from a live sensor reading.
 */
export function subtractSensorBias(
  rawAcc: Vector3,
  rawRot: RotationRate,
  bias: CalibrationBias
): { acceleration: Vector3; rotationRate: RotationRate } {
  return {
    acceleration: {
      x: round2(rawAcc.x - bias.acceleration.x),
      y: round2(rawAcc.y - bias.acceleration.y),
      z: round2(rawAcc.z - bias.acceleration.z),
    },
    rotationRate: {
      alpha: round2(rawRot.alpha - bias.rotationRate.alpha),
      beta: round2(rawRot.beta - bias.rotationRate.beta),
      gamma: round2(rawRot.gamma - bias.rotationRate.gamma),
    },
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
