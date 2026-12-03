// Shared TypeScript types for SwingZone pairing, sensor streaming, and gesture detection.

export type ConnectionStatus = 'connected' | 'disconnected' | 'reconnecting';

export type SensitivityLevel = 'low' | 'medium' | 'high';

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

// Brief haptic feedback message sent from /screen back to /controller when a swing is detected.
export interface SwingDetectedMessage {
  type: 'swing_detected';
  power: number; // 0..1
  isFlick: boolean;
}

// Game haptic event sent from /screen to the active player's phone.
export interface HapticMessage {
  type: 'haptic';
  pattern: 'release' | 'strike' | 'hit' | 'perfect';
}

// Live Table Tennis status prompt and score displayed on connected phone controllers.
export interface TableTennisStatusMessage {
  type: 'tt_status';
  prompt: string; // e.g. 'Your serve', 'Get ready', '' to clear
  scoreText: string; // e.g. '7 - 5'
  isServer: boolean;
}

export type ClientToHostMessage = HelloMessage | SensorPacket;
export type HostToClientMessage =
  | WelcomeMessage
  | PingMessage
  | SwingDetectedMessage
  | HapticMessage
  | TableTennisStatusMessage;

export interface SwingEvent {
  playerId: string;
  power: number; // 0 to 1
  direction: number; // Angle in degrees (0 to 359)
  duration: number; // Milliseconds
  timestamp: number;
}

export interface FlickEvent {
  playerId: string;
  power: number; // 0 to 1
  direction: number; // Angle in degrees (0 to 359)
  duration: number; // Milliseconds
  timestamp: number;
}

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
  // Phase 2 gesture state per player
  lastSwing: SwingEvent | null;
  lastFlick: FlickEvent | null;
  lastGestureWasFlick: boolean;
  swingCount: number;
  flickCount: number;
}
