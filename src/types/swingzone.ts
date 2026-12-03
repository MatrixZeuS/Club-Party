// Shared TypeScript types for SwingZone pairing and sensor streaming.

export type ConnectionStatus = 'connected' | 'disconnected' | 'reconnecting';

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface RotationRate {
  alpha: number;
  beta: number;
  gamma: number;
}

export interface Orientation {
  alpha: number;
  beta: number;
  gamma: number;
}

// Small JSON packet sent from the phone controller to the host screen at ~60 Hz.
export interface SensorPacket {
  type: 'sensor';
  timestamp: number;
  acceleration: Vector3; // Linear acceleration without gravity (m/s^2)
  rotationRate: RotationRate; // Angular velocity (deg/s)
  orientation: Orientation; // Device orientation angles (deg)
}

export interface HelloMessage {
  type: 'hello';
  clientId: string;
}

export interface WelcomeMessage {
  type: 'welcome';
  slotIndex: number; // 0..3
  playerNumber: number; // 1..4
  colorName: string;
  colorHex: string;
}

export interface PingMessage {
  type: 'ping';
}

export type ClientToHostMessage = HelloMessage | SensorPacket;
export type HostToClientMessage = WelcomeMessage | PingMessage;

export interface PlayerColor {
  name: string;
  hex: string;
  bgTint: string;
  borderTint: string;
  textTint: string;
}

export interface PlayerSlot {
  slotIndex: number; // 0..3
  playerNumber: number; // 1..4
  clientId: string | null;
  status: 'empty' | 'connected' | 'disconnected';
  color: PlayerColor;
  acceleration: Vector3;
  rotationRate: RotationRate;
  orientation: Orientation;
  magnitude: number;
  packetsPerSecond: number;
  lastPacketTime: number | null;
  lastPingSentAt: number | null;
}
