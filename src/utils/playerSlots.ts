// Pure functions for managing the 4 player slots, reconnect matching, and packet rate stats.

import type { FlickEvent, PlayerColor, PlayerSlot, SensorPacket, SwingEvent, Vector3 } from '../types/swingzone';

export const MAX_PLAYERS = 4;

// Four distinct, high-contrast player colors (no neon-on-dark clutter).
export const PLAYER_COLORS: PlayerColor[] = [
  {
    name: 'Cobalt',
    hex: '#1D4ED8',
    bgTint: 'bg-blue-50',
    borderTint: 'border-blue-200',
    textTint: 'text-blue-700',
  },
  {
    name: 'Amber',
    hex: '#B45309',
    bgTint: 'bg-amber-50',
    borderTint: 'border-amber-200',
    textTint: 'text-amber-800',
  },
  {
    name: 'Emerald',
    hex: '#047857',
    bgTint: 'bg-emerald-50',
    borderTint: 'border-emerald-200',
    textTint: 'text-emerald-700',
  },
  {
    name: 'Crimson',
    hex: '#BE123C',
    bgTint: 'bg-rose-50',
    borderTint: 'border-rose-200',
    textTint: 'text-rose-700',
  },
];

const ZERO_VECTOR: Vector3 = { x: 0, y: 0, z: 0 };
const ZERO_ROTATION = { alpha: 0, beta: 0, gamma: 0 };

/**
 * Creates the initial list of 4 empty player slots.
 */
export function createInitialSlots(): PlayerSlot[] {
  return PLAYER_COLORS.map((color, index) => ({
    slotIndex: index,
    playerNumber: index + 1,
    clientId: null,
    status: 'empty',
    color,
    acceleration: { ...ZERO_VECTOR },
    rotationRate: { ...ZERO_ROTATION },
    orientation: { ...ZERO_ROTATION },
    magnitude: 0,
    packetsPerSecond: 0,
    lastPacketTime: null,
    lastPingSentAt: null,
    lastSwing: null,
    lastFlick: null,
    lastGestureWasFlick: false,
    swingCount: 0,
    flickCount: 0,
  }));
}

/**
 * Computes total acceleration magnitude sqrt(x^2 + y^2 + z^2) in m/s^2.
 */
export function computeAccelerationMagnitude(acc: Vector3): number {
  return Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
}

export interface AssignResult {
  slots: PlayerSlot[];
  assignedSlot: PlayerSlot | null;
  reason?: 'room_full';
}

/**
 * Assigns a phone clientId to its existing slot (if reconnecting) or the first empty slot.
 */
export function assignClientToSlot(slots: PlayerSlot[], clientId: string): AssignResult {
  // 1. Check if this phone already owns a slot (reconnect to the same slot)
  const existingIndex = slots.findIndex((s) => s.clientId === clientId);
  if (existingIndex !== -1) {
    const next = slots.map((s, idx) =>
      idx === existingIndex
        ? {
            ...s,
            status: 'connected' as const,
          }
        : s
    );
    return { slots: next, assignedSlot: next[existingIndex] };
  }

  // 2. Otherwise pick the first empty slot
  const emptyIndex = slots.findIndex((s) => s.status === 'empty');
  if (emptyIndex !== -1) {
    const next = slots.map((s, idx) =>
      idx === emptyIndex
        ? {
            ...s,
            clientId,
            status: 'connected' as const,
            packetsPerSecond: 0,
          }
        : s
    );
    return { slots: next, assignedSlot: next[emptyIndex] };
  }

  return { slots, assignedSlot: null, reason: 'room_full' };
}

/**
 * Marks a client's slot as disconnected while preserving its clientId and color so it can reconnect.
 */
export function markClientDisconnected(slots: PlayerSlot[], clientId: string): PlayerSlot[] {
  return slots.map((s) =>
    s.clientId === clientId
      ? {
          ...s,
          status: 'disconnected',
          packetsPerSecond: 0,
        }
      : s
  );
}

/**
 * Clears a disconnected slot back to empty if the host chooses to remove it.
 */
export function clearSlot(slots: PlayerSlot[], slotIndex: number): PlayerSlot[] {
  return slots.map((s) =>
    s.slotIndex === slotIndex
      ? {
          ...s,
          clientId: null,
          status: 'empty',
          acceleration: { ...ZERO_VECTOR },
          rotationRate: { ...ZERO_ROTATION },
          orientation: { ...ZERO_ROTATION },
          magnitude: 0,
          packetsPerSecond: 0,
          lastPacketTime: null,
          lastPingSentAt: null,
          lastSwing: null,
          lastFlick: null,
          lastGestureWasFlick: false,
          swingCount: 0,
          flickCount: 0,
        }
      : s
  );
}

/**
 * Updates a player's live sensor readings from an incoming packet.
 */
export function applySensorPacket(
  slots: PlayerSlot[],
  clientId: string,
  packet: SensorPacket,
  packetsPerSecond: number,
  nowMs: number
): PlayerSlot[] {
  const magnitude = computeAccelerationMagnitude(packet.acceleration);
  return slots.map((s) =>
    s.clientId === clientId
      ? {
          ...s,
          status: 'connected',
          acceleration: packet.acceleration,
          rotationRate: packet.rotationRate,
          orientation: packet.orientation,
          magnitude,
          packetsPerSecond,
          lastPacketTime: nowMs,
        }
      : s
  );
}

/**
 * Records a detected swing (and optional flick) onto the matching player slot.
 */
export function applyGestureEvent(
  slots: PlayerSlot[],
  clientId: string,
  swing: SwingEvent,
  flick: FlickEvent | null
): PlayerSlot[] {
  return slots.map((s) =>
    s.clientId === clientId
      ? {
          ...s,
          lastSwing: swing,
          lastFlick: flick ?? s.lastFlick,
          lastGestureWasFlick: flick !== null,
          swingCount: s.swingCount + 1,
          flickCount: s.flickCount + (flick ? 1 : 0),
        }
      : s
  );
}

/**
 * Counts how many timestamps fall within the last 1000ms window to measure packets/sec.
 */
export function updatePacketTimestamps(timestamps: number[], nowMs: number, windowMs = 1000): number[] {
  const cutoff = nowMs - windowMs;
  let firstValid = 0;
  while (firstValid < timestamps.length && timestamps[firstValid] < cutoff) {
    firstValid++;
  }
  const pruned = firstValid > 0 ? timestamps.slice(firstValid) : timestamps.slice();
  pruned.push(nowMs);
  return pruned;
}
