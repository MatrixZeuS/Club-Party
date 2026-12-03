import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySensorPacket,
  assignClientToSlot,
  clearSlot,
  computeAccelerationMagnitude,
  createInitialSlots,
  markClientDisconnected,
  updatePacketTimestamps,
} from './playerSlots';

test('createInitialSlots initializes 4 empty slots with unique colors', () => {
  const slots = createInitialSlots();
  assert.equal(slots.length, 4);
  assert.equal(slots.every((s) => s.status === 'empty'), true);
  const hexes = new Set(slots.map((s) => s.color.hex));
  assert.equal(hexes.size, 4);
});

test('assignClientToSlot assigns first open slot and reconnects to same slot', () => {
  let slots = createInitialSlots();

  const res1 = assignClientToSlot(slots, 'phone-a');
  slots = res1.slots;
  assert.equal(res1.assignedSlot?.playerNumber, 1);
  assert.equal(res1.assignedSlot?.status, 'connected');

  const res2 = assignClientToSlot(slots, 'phone-b');
  slots = res2.slots;
  assert.equal(res2.assignedSlot?.playerNumber, 2);

  // Disconnect phone-a and verify slot 1 stays reserved
  slots = markClientDisconnected(slots, 'phone-a');
  assert.equal(slots[0].status, 'disconnected');
  assert.equal(slots[0].clientId, 'phone-a');

  // Reconnect phone-a and verify it reclaims slot 1 with the same color
  const reconnect = assignClientToSlot(slots, 'phone-a');
  assert.equal(reconnect.assignedSlot?.playerNumber, 1);
  assert.equal(reconnect.assignedSlot?.color.hex, slots[0].color.hex);
  assert.equal(reconnect.assignedSlot?.status, 'connected');
});

test('assignClientToSlot rejects 5th unique client when full', () => {
  let slots = createInitialSlots();
  for (const id of ['p1', 'p2', 'p3', 'p4']) {
    slots = assignClientToSlot(slots, id).slots;
  }
  const res5 = assignClientToSlot(slots, 'p5');
  assert.equal(res5.assignedSlot, null);
  assert.equal(res5.reason, 'room_full');
});

test('clearSlot resets slot back to empty', () => {
  let slots = createInitialSlots();
  slots = assignClientToSlot(slots, 'phone-a').slots;
  slots = markClientDisconnected(slots, 'phone-a');
  slots = clearSlot(slots, 0);
  assert.equal(slots[0].status, 'empty');
  assert.equal(slots[0].clientId, null);
});

test('applySensorPacket computes magnitude and updates readings', () => {
  let slots = createInitialSlots();
  slots = assignClientToSlot(slots, 'phone-a').slots;
  slots = applySensorPacket(
    slots,
    'phone-a',
    {
      type: 'sensor',
      timestamp: 1000,
      acceleration: { x: 3, y: 4, z: 0 },
      rotationRate: { alpha: 10, beta: 20, gamma: 30 },
      orientation: { alpha: 90, beta: 0, gamma: 0 },
    },
    60,
    1050
  );
  assert.equal(slots[0].magnitude, 5);
  assert.equal(slots[0].packetsPerSecond, 60);
  assert.equal(computeAccelerationMagnitude({ x: 0, y: 0, z: 0 }), 0);
});

test('updatePacketTimestamps keeps only events in last 1000ms window', () => {
  let ts: number[] = [];
  ts = updatePacketTimestamps(ts, 100);
  ts = updatePacketTimestamps(ts, 500);
  ts = updatePacketTimestamps(ts, 1200);
  assert.deepEqual(ts, [500, 1200]);
});
