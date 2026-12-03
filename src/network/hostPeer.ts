// Host-side WebRTC networking powered by PeerJS.
// Creates a Peer using a 4-letter uppercase room code, retries if taken,
// accepts up to 4 phone controllers, handles reconnects, and sends vibration pings.

import Peer, { type DataConnection } from 'peerjs';
import {
  GestureEngine,
  SENSITIVITY_PRESETS,
  type GraphSamplePoint,
} from '../gesture/gestureEngine';
import type {
  ClientToHostMessage,
  FlickEvent,
  HostToClientMessage,
  PlayerSlot,
  SensitivityLevel,
  SensorPacket,
  SwingEvent,
} from '../types/swingzone';
import {
  applyGestureEvent,
  applySensorPacket,
  assignClientToSlot,
  clearSlot,
  createInitialSlots,
  markClientDisconnected,
  updatePacketTimestamps,
} from '../utils/playerSlots';
import { generateRoomCode } from '../utils/roomCode';

export type HostPeerState = 'initializing' | 'ready' | 'error';

export interface HostCallbacks {
  onStateChange: (state: HostPeerState, roomCode: string | null, errorMessage?: string) => void;
  onSlotsChange: (slots: PlayerSlot[]) => void;
  onDebugSample?: (slotIndex: number, sample: GraphSamplePoint) => void;
  onSwingDetected?: (
    slotIndex: number,
    playerId: string,
    swing: SwingEvent,
    flick: FlickEvent | null
  ) => void;
}

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const MAX_ROOM_ATTEMPTS = 12;
const STALE_TIMEOUT_MS = 3500;

export class HostPeerManager {
  private peer: Peer | null = null;
  private roomCode: string | null = null;
  private slots: PlayerSlot[] = createInitialSlots();
  private connections = new Map<string, DataConnection>(); // clientId -> active connection
  private packetWindows = new Map<string, number[]>(); // clientId -> recent timestamps for PPS
  private clockOffsets = new Map<string, number>(); // playerId -> smoothed (hostNow - packet.timestamp)
  private gestureEngines: GestureEngine[];
  private callbacks: HostCallbacks;
  private attempts = 0;
  private destroyed = false;
  private watchdogTimer: number | null = null;

  constructor(callbacks: HostCallbacks) {
    this.callbacks = callbacks;
    // One GestureEngine instance per player slot (1..4)
    this.gestureEngines = [0, 1, 2, 3].map(
      (idx) => new GestureEngine(`player-${idx + 1}`, SENSITIVITY_PRESETS.medium)
    );
  }

  setSensitivity(level: SensitivityLevel): void {
    for (const engine of this.gestureEngines) {
      engine.setSensitivity(level);
    }
  }

  start(): void {
    this.destroyed = false;
    this.attempts = 0;
    this.slots = createInitialSlots();
    for (const engine of this.gestureEngines) {
      engine.reset();
    }
    this.callbacks.onSlotsChange(this.slots);
    this.startWatchdog();
    this.tryCreatePeer();
  }

  restartRoom(): void {
    this.cleanupPeerOnly();
    this.connections.clear();
    this.packetWindows.clear();
    this.slots = createInitialSlots();
    for (const engine of this.gestureEngines) {
      engine.reset();
    }
    this.attempts = 0;
    this.callbacks.onSlotsChange(this.slots);
    this.tryCreatePeer();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    this.cleanupPeerOnly();
    this.connections.clear();
    this.packetWindows.clear();
  }

  sendPing(clientId: string): boolean {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.open) {
      return false;
    }
    const msg: HostToClientMessage = { type: 'ping' };
    conn.send(msg);
    this.slots = this.slots.map((s) =>
      s.clientId === clientId ? { ...s, lastPingSentAt: Date.now() } : s
    );
    this.callbacks.onSlotsChange(this.slots);
    return true;
  }

  sendHaptic(clientId: string, pattern: 'release' | 'strike' | 'hit' | 'perfect'): boolean {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.open) {
      return false;
    }
    const msg: HostToClientMessage = { type: 'haptic', pattern };
    conn.send(msg);
    return true;
  }

  sendTableTennisStatus(
    clientId: string,
    prompt: string,
    scoreText: string,
    isServer: boolean
  ): boolean {
    const conn = this.connections.get(clientId);
    if (!conn || !conn.open) {
      return false;
    }
    const msg: HostToClientMessage = {
      type: 'tt_status',
      prompt,
      scoreText,
      isServer,
    };
    conn.send(msg);
    return true;
  }

  getClockOffsetMs(playerId: string): number {
    return this.clockOffsets.get(playerId) ?? 0;
  }

  removeSlot(slotIndex: number): void {
    const target = this.slots[slotIndex];
    if (!target) return;
    if (target.clientId) {
      const conn = this.connections.get(target.clientId);
      if (conn) {
        try {
          conn.close();
        } catch {
          // Ignore close error
        }
        this.connections.delete(target.clientId);
      }
      this.packetWindows.delete(target.clientId);
    }
    this.slots = clearSlot(this.slots, slotIndex);
    this.gestureEngines[slotIndex]?.reset();
    this.callbacks.onSlotsChange(this.slots);
  }

  private cleanupPeerOnly(): void {
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore cleanup errors
      }
      this.peer = null;
    }
  }

  private tryCreatePeer(): void {
    if (this.destroyed) return;
    if (this.attempts >= MAX_ROOM_ATTEMPTS) {
      this.callbacks.onStateChange(
        'error',
        null,
        'Could not reserve a unique room code. Please try again.'
      );
      return;
    }

    this.attempts += 1;
    const candidateCode = generateRoomCode();
    this.roomCode = candidateCode;
    this.callbacks.onStateChange('initializing', candidateCode);

    const peer = new Peer(candidateCode, {
      config: ICE_CONFIG,
    });
    this.peer = peer;

    peer.on('open', (id) => {
      if (this.destroyed || this.peer !== peer) return;
      this.roomCode = id;
      this.callbacks.onStateChange('ready', id);
    });

    peer.on('connection', (conn) => {
      if (this.destroyed || this.peer !== peer) return;
      this.handleIncomingConnection(conn);
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      // Retry automatically with a new 4-letter code if this ID is already taken
      if (err.type === 'unavailable-id') {
        this.cleanupPeerOnly();
        this.tryCreatePeer();
        return;
      }

      if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        this.callbacks.onStateChange(
          'error',
          this.roomCode,
          'Unable to reach the PeerJS signaling server. Check your internet connection and retry.'
        );
      }
    });

    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      // Attempt to reconnect to signaling server so new players can still join
      try {
        peer.reconnect();
      } catch {
        // Ignore reconnect error
      }
    });
  }

  private handleIncomingConnection(conn: DataConnection): void {
    let boundClientId: string | null = null;

    conn.on('data', (raw) => {
      const msg = raw as ClientToHostMessage;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'hello' && typeof msg.clientId === 'string') {
        boundClientId = msg.clientId;
        const { slots, assignedSlot } = assignClientToSlot(this.slots, msg.clientId);
        this.slots = slots;

        if (!assignedSlot) {
          conn.close();
          return;
        }

        // Replace any stale connection reference for this clientId
        const previousConn = this.connections.get(msg.clientId);
        if (previousConn && previousConn !== conn) {
          try {
            previousConn.close();
          } catch {
            // Ignore
          }
        }

        this.connections.set(msg.clientId, conn);
        this.callbacks.onSlotsChange(this.slots);

        const welcome: HostToClientMessage = {
          type: 'welcome',
          slotIndex: assignedSlot.slotIndex,
          playerNumber: assignedSlot.playerNumber,
          colorName: assignedSlot.color.name,
          colorHex: assignedSlot.color.hex,
        };
        conn.send(welcome);
        return;
      }

      if (msg.type === 'sensor' && boundClientId) {
        this.handleSensorPacket(boundClientId, msg);
      }
    });

    const handleDisconnect = () => {
      if (!boundClientId) return;
      const active = this.connections.get(boundClientId);
      if (active === conn) {
        this.connections.delete(boundClientId);
        this.packetWindows.delete(boundClientId);
        this.slots = markClientDisconnected(this.slots, boundClientId);
        this.callbacks.onSlotsChange(this.slots);
      }
    };

    conn.on('close', handleDisconnect);
    conn.on('error', handleDisconnect);
  }

  private handleSensorPacket(clientId: string, packet: SensorPacket): void {
    const now = Date.now();
    const prevWindow = this.packetWindows.get(clientId) ?? [];
    const nextWindow = updatePacketTimestamps(prevWindow, now, 1000);
    this.packetWindows.set(clientId, nextWindow);

    this.slots = applySensorPacket(this.slots, clientId, packet, nextWindow.length, now);
    const updatedSlot = this.slots.find((s) => s.clientId === clientId);

    if (updatedSlot) {
      const playerId = `player-${updatedSlot.playerNumber}`;
      const rawOffset = now - packet.timestamp;
      const prevOffset = this.clockOffsets.get(playerId);
      if (prevOffset === undefined || Math.abs(rawOffset - prevOffset) > 1500) {
        this.clockOffsets.set(playerId, rawOffset);
      } else {
        // Gently track true clock difference while resisting network delay spikes
        const blended = prevOffset * 0.94 + Math.min(prevOffset + 25, rawOffset) * 0.06;
        this.clockOffsets.set(playerId, blended);
      }

      const engine = this.gestureEngines[updatedSlot.slotIndex];
      if (engine) {
        const result = engine.processPacket(packet);
        this.callbacks.onDebugSample?.(updatedSlot.slotIndex, {
          magnitude: result.rawMagnitude,
          smoothed: result.smoothedMagnitude,
          marker: result.marker ?? undefined,
          accepted: result.accepted,
          isFlick: result.flick !== null,
        });

        if (result.swing) {
          this.slots = applyGestureEvent(this.slots, clientId, result.swing, result.flick);
          this.callbacks.onSwingDetected?.(
            updatedSlot.slotIndex,
            result.swing.playerId,
            result.swing,
            result.flick
          );
          const conn = this.connections.get(clientId);
          if (conn && conn.open) {
            const feedback: HostToClientMessage = {
              type: 'swing_detected',
              power: result.swing.power,
              isFlick: result.flick !== null,
            };
            conn.send(feedback);
          }
        }
      }
    }

    this.callbacks.onSlotsChange(this.slots);
  }

  private startWatchdog(): void {
    if (this.watchdogTimer !== null) {
      window.clearInterval(this.watchdogTimer);
    }
    this.watchdogTimer = window.setInterval(() => {
      const now = Date.now();
      let changed = false;
      const nextSlots = this.slots.map((slot) => {
        if (
          slot.status === 'connected' &&
          slot.lastPacketTime !== null &&
          now - slot.lastPacketTime > STALE_TIMEOUT_MS
        ) {
          changed = true;
          return {
            ...slot,
            status: 'disconnected' as const,
            packetsPerSecond: 0,
          };
        }
        return slot;
      });
      if (changed) {
        this.slots = nextSlots;
        this.callbacks.onSlotsChange(this.slots);
      }
    }, 1000);
  }
}
