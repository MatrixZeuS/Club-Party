import test from 'node:test';
import assert from 'node:assert/strict';
import { CalibrationAccumulator, subtractSensorBias } from './calibration';

test('CalibrationAccumulator computes average bias and subtracts it cleanly', () => {
  const acc = new CalibrationAccumulator();
  acc.addSample({ x: 0.2, y: -0.4, z: 0.1 }, { alpha: 1, beta: -2, gamma: 0.5 });
  acc.addSample({ x: 0.4, y: -0.2, z: 0.3 }, { alpha: 3, beta: -4, gamma: 1.5 });

  const bias = acc.computeBias();
  assert.equal(bias.sampleCount, 2);
  assert.ok(Math.abs(bias.acceleration.x - 0.3) < 1e-6);
  assert.ok(Math.abs(bias.acceleration.y - -0.3) < 1e-6);
  assert.ok(Math.abs(bias.acceleration.z - 0.2) < 1e-6);
  assert.ok(Math.abs(bias.rotationRate.alpha - 2) < 1e-6);

  const corrected = subtractSensorBias(
    { x: 1.3, y: -0.3, z: 0.2 },
    { alpha: 12, beta: -3, gamma: 1 },
    bias
  );
  assert.equal(corrected.acceleration.x, 1);
  assert.equal(corrected.acceleration.y, 0);
  assert.equal(corrected.acceleration.z, 0);
  assert.equal(corrected.rotationRate.alpha, 10);
  assert.equal(corrected.rotationRate.beta, 0);
  assert.equal(corrected.rotationRate.gamma, 0);
});
