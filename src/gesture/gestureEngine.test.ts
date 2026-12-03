import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlickEvent, SensorPacket, SwingEvent } from '../types/swingzone';
import { GestureEngine, SENSITIVITY_PRESETS } from './gestureEngine';

function makePacket(
  timestamp: number,
  ax: number,
  ay: number,
  az: number,
  gx = 0,
  gy = 0,
  gz = 0
): SensorPacket {
  return {
    type: 'sensor',
    timestamp,
    acceleration: { x: ax, y: ay, z: az },
    rotationRate: { alpha: gx, beta: gy, gamma: gz },
    orientation: { alpha: 0, beta: 0, gamma: 0 },
  };
}

function feedBurst(
  engine: GestureEngine,
  startTime: number,
  stepMs: number,
  samples: Array<[number, number, number, number]> // [ax, ay, az, gyroAlpha]
) {
  let t = startTime;
  for (const [ax, ay, az, g] of samples) {
    engine.processPacket(makePacket(t, ax, ay, az, g, 0, 0));
    t += stepMs;
  }
  return t;
}

test('holding phone still or tiny jitter never triggers a swing', () => {
  const swings: SwingEvent[] = [];
  const engine = new GestureEngine('player-1', SENSITIVITY_PRESETS.high, {
    onSwing: (e) => swings.push(e),
  });

  for (let i = 0; i < 120; i++) {
    engine.processPacket(
      makePacket(i * 16, (i % 2 === 0 ? 1 : -1) * 0.4, 0.2, -0.3, 4, 2, 1)
    );
  }
  assert.equal(swings.length, 0);
});

test('slow tilt never triggers a swing', () => {
  const swings: SwingEvent[] = [];
  const engine = new GestureEngine('player-1', SENSITIVITY_PRESETS.high, {
    onSwing: (e) => swings.push(e),
  });

  // Simulate 2 seconds of slow tilting: modest drift + 30 deg/s rotation
  for (let i = 0; i < 125; i++) {
    engine.processPacket(makePacket(i * 16, 1.4, 0.8, 0.4, 30, 12, 8));
  }
  assert.equal(swings.length, 0);
});

test('detects swing power, dominant direction, and duration, and scales gentle < medium < hard', () => {
  const runSwing = (peakAcc: number, peakGyro: number, axRatio = 1, ayRatio = 0) => {
    const swings: SwingEvent[] = [];
    const engine = new GestureEngine('p1', SENSITIVITY_PRESETS.medium, {
      onSwing: (e) => swings.push(e),
    });

    // Ramp up, hold peak, and return below end threshold
    const step = 16;
    const burst: Array<[number, number, number, number]> = [
      [0, 0, 0, 0],
      [peakAcc * 0.5 * axRatio, peakAcc * 0.5 * ayRatio, 0, peakGyro * 0.4],
      [peakAcc * 0.9 * axRatio, peakAcc * 0.9 * ayRatio, 0, peakGyro * 0.8],
      [peakAcc * axRatio, peakAcc * ayRatio, 0, peakGyro],
      [peakAcc * axRatio, peakAcc * ayRatio, 0, peakGyro],
      [peakAcc * 0.7 * axRatio, peakAcc * 0.7 * ayRatio, 0, peakGyro * 0.5],
      [peakAcc * 0.3 * axRatio, peakAcc * 0.3 * ayRatio, 0, peakGyro * 0.2],
      [0.5, 0.2, 0, 15],
      [0.2, 0.1, 0, 5],
      [0.1, 0, 0, 2],
      [0.1, 0, 0, 2],
    ];
    feedBurst(engine, 1000, step, burst);
    assert.equal(swings.length, 1);
    return swings[0];
  };

  const gentle = runSwing(10, 190, 1, 0);
  const medium = runSwing(20, 420, 0, 1);
  const hard = runSwing(45, 950, -1, 0);

  assert.ok(gentle.power > 0 && gentle.power < medium.power);
  assert.ok(medium.power < hard.power && hard.power <= 1);
  assert.equal(gentle.direction, 0);
  assert.equal(medium.direction, 90);
  assert.equal(hard.direction, 180);
  assert.ok(medium.duration >= 60 && medium.duration <= 250);
});

test('emits flick for quick high-rotation wrist motion and not for slower swings', () => {
  const swings: SwingEvent[] = [];
  const flicks: FlickEvent[] = [];
  const engine = new GestureEngine('p1', SENSITIVITY_PRESETS.medium, {
    onSwing: (e) => swings.push(e),
    onFlick: (e) => flicks.push(e),
  });

  // Quick ~110ms wrist flick with high gyro
  let t = feedBurst(engine, 1000, 16, [
    [12, 0, 0, 300],
    [18, 0, 0, 420],
    [16, 0, 0, 380],
    [6, 0, 0, 150],
    [1, 0, 0, 20],
    [0.5, 0, 0, 10],
    [0.2, 0, 0, 5],
    [0.1, 0, 0, 2],
  ]);
  assert.equal(swings.length, 1);
  assert.equal(flicks.length, 1);

  // Advance past cooldown and send a longer (~300ms) arm swing with moderate rotation
  t += 600;
  const longSamples: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 16; i++) {
    longSamples.push([14, 0, 0, 120]);
  }
  longSamples.push([0.5, 0, 0, 10], [0.2, 0, 0, 5], [0.1, 0, 0, 2], [0.1, 0, 0, 2]);
  feedBurst(engine, t, 16, longSamples);

  assert.equal(swings.length, 2);
  assert.equal(flicks.length, 1); // Slow long swing does NOT trigger a flick
});

test('cooldown blocks double-firing on follow-through bounce while allowing two quick swings after 400ms', () => {
  const swings: SwingEvent[] = [];
  const engine = new GestureEngine('p1', SENSITIVITY_PRESETS.medium, {
    onSwing: (e) => swings.push(e),
  });

  // First swing
  let t = feedBurst(engine, 1000, 20, [
    [14, 0, 0, 280],
    [20, 0, 0, 360],
    [14, 0, 0, 240],
    [1, 0, 0, 20],
    [0.2, 0, 0, 5],
    [0.1, 0, 0, 2],
    [0.1, 0, 0, 2],
  ]);
  assert.equal(swings.length, 1);
  const firstEnd = swings[0].timestamp;

  // Rebound bounce 100ms later (inside 400ms cooldown) -> must be ignored
  t = feedBurst(engine, firstEnd + 100, 20, [
    [-12, 0, 0, 240],
    [-15, 0, 0, 260],
    [-2, 0, 0, 40],
    [0, 0, 0, 5],
    [0, 0, 0, 2],
    [0, 0, 0, 2],
  ]);
  assert.equal(swings.length, 1);

  // Second real swing 450ms after first swing ended -> must fire
  feedBurst(engine, Math.max(t, firstEnd + 450), 20, [
    [15, 0, 0, 300],
    [22, 0, 0, 400],
    [15, 0, 0, 260],
    [1, 0, 0, 20],
    [0.2, 0, 0, 5],
    [0.1, 0, 0, 2],
    [0.1, 0, 0, 2],
  ]);
  assert.equal(swings.length, 2);
});

test('sensitivity presets adjust detection live', () => {
  const swings: SwingEvent[] = [];
  const engine = new GestureEngine('p1', SENSITIVITY_PRESETS.low, {
    onSwing: (e) => swings.push(e),
  });

  // Gentle 6.5 m/s^2 swing is ignored on Low sensitivity
  let t = feedBurst(engine, 1000, 16, [
    [6.5, 0, 0, 160],
    [6.5, 0, 0, 180],
    [6.5, 0, 0, 180],
    [6.5, 0, 0, 160],
    [0.5, 0, 0, 10],
    [0.2, 0, 0, 5],
    [0.1, 0, 0, 2],
    [0.1, 0, 0, 2],
  ]);
  assert.equal(swings.length, 0);

  // Switch live to High sensitivity -> same gentle swing now fires
  engine.setSensitivity('high');
  feedBurst(engine, t + 500, 16, [
    [6.5, 0, 0, 160],
    [6.5, 0, 0, 180],
    [6.5, 0, 0, 180],
    [6.5, 0, 0, 160],
    [0.5, 0, 0, 10],
    [0.2, 0, 0, 5],
    [0.1, 0, 0, 2],
    [0.1, 0, 0, 2],
  ]);
  assert.equal(swings.length, 1);
});
