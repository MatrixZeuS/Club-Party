// Client-side WebRTC networking powered by PeerJS for the phone controller.
// Connects to the 4-letter host room, persists a clientId so reconnects claim the same slot,
// streams sensor packets at ~60 Hz, and handles ping vibration messages.

import Peer, { type DataConnection } from 'peerjs';
import type {
  ClientToHostMessage,
  ConnectionStatus,
  HostToClientMessage,
  SensorPacket,
  WelcomeMessage,
} from '../types/swingzone';

const CLIENT_ID_STORAGE_KEY = 'swingzone_controller_client_id';

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

/**
 * Reads or creates a stable ID for this phone browser so disconnects reconnect to the same player slot.
 */
export function getOrCreateClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `phone-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `phone-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export interface ClientPeerCallbacks {
  onStatusChange: (status: ConnectionStatus) => void;
  onWelcome: (welcome: WelcomeMessage) => void;
  onPing: () => void;
  onSwingDetected?: (power: number, isFlick: boolean) => void;
  onHaptic?: (pattern: 'release' | 'strike' | 'hit' | 'perfect') => void;
  onTableTennisStatus?: (prompt: string, scoreText: string, isServer: boolean) => void;
  onError: (message: string) => void;
}

export class ClientPeerManager {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private roomCode: string;
  private clientId: string;
  private callbacks: ClientPeerCallbacks;
  private destroyed = false;
  private reconnectTimer: number | null = null;
  private hasConnectedOnce = false;

  constructor(roomCode: string, callbacks: ClientPeerCallbacks) {
    this.roomCode = roomCode.toUpperCase();
    this.clientId = getOrCreateClientId();
    this.callbacks = callbacks;
  }

  connect(): void {
    this.destroyed = false;
    this.clearReconnectTimer();
    this.openPeerAndDial();
  }

  sendSensorPacket(packet: SensorPacket): void {
    if (!this.conn || !this.conn.open) return;
    try {
      this.conn.send(packet as ClientToHostMessage);
    } catch {
      // Connection dropped; close/error handler will switch to reconnecting.
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.clearReconnectTimer();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // Ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    this.callbacks.onStatusChange(this.hasConnectedOnce ? 'reconnecting' : 'disconnected');
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed) {
        this.dialHost();
      }
    }, 1500);
  }

  private openPeerAndDial(): void {
    if (this.destroyed) return;
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
    }

    const peer = new Peer({ config: ICE_CONFIG });
    this.peer = peer;

    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.dialHost();
    });

    peer.on('disconnected', () => {
      if (this.destroyed || this.peer !== peer) return;
      this.callbacks.onStatusChange('reconnecting');
      try {
        peer.reconnect();
      } catch {
        this.scheduleReconnect();
      }
    });

    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      if (err.type === 'peer-unavailable') {
        this.callbacks.onStatusChange(this.hasConnectedOnce ? 'reconnecting' : 'disconnected');
        if (!this.hasConnectedOnce) {
          this.callbacks.onError(
            `Room "${this.roomCode}" was not found. Make sure the screen page is open and the 4-letter code matches.`
          );
        }
        this.scheduleReconnect();
        return;
      }
      this.scheduleReconnect();
    });
  }

  private dialHost(): void {
    if (this.destroyed || !this.peer || this.peer.destroyed) {
      this.openPeerAndDial();
      return;
    }

    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // Ignore
      }
      this.conn = null;
    }

    const conn = this.peer.connect(this.roomCode, {
      reliable: false,
      serialization: 'json',
    });
    this.conn = conn;

    conn.on('open', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.hasConnectedOnce = true;
      const hello: ClientToHostMessage = {
        type: 'hello',
        clientId: this.clientId,
      };
      conn.send(hello);
      this.callbacks.onStatusChange('connected');
    });

    conn.on('data', (raw) => {
      const msg = raw as HostToClientMessage;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'welcome') {
        this.callbacks.onWelcome(msg);
      } else if (msg.type === 'ping') {
        this.callbacks.onPing();
      } else if (msg.type === 'swing_detected') {
        this.callbacks.onSwingDetected?.(msg.power, msg.isFlick);
      } else if (msg.type === 'haptic') {
        this.callbacks.onHaptic?.(msg.pattern);
      } else if (msg.type === 'tt_status') {
        this.callbacks.onTableTennisStatus?.(msg.prompt, msg.scoreText, msg.isServer);
      }
    });

    const handleDrop = () => {
      if (this.destroyed || this.conn !== conn) return;
      this.conn = null;
      this.scheduleReconnect();
    };

    conn.on('close', handleDrop);
    conn.on('error', handleDrop);
  }
}
