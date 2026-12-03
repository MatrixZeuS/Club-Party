// Reads phone accelerometer, gyroscope rotation rate, and orientation sensors.
// Handles iOS permission requests, unavailable sensor detection, and ~60 Hz sampling.

import type { Orientation, RotationRate, Vector3 } from '../types/swingzone';

export interface RawSensorSample {
  acceleration: Vector3;
  rotationRate: RotationRate;
  orientation: Orientation;
  hasMotionData: boolean;
}

export type SensorPermissionResult =
  | { ok: true }
  | { ok: false; reason: 'denied' | 'unavailable' | 'insecure_context'; message: string };

interface DeviceMotionEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Requests motion and orientation sensor permissions on iOS 13+.
 * On Android and desktop browsers, resolves immediately if DeviceMotionEvent exists.
 * Must be called directly inside a user tap/click event handler.
 */
export async function requestMotionPermission(): Promise<SensorPermissionResult> {
  if (!window.isSecureContext && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return {
      ok: false,
      reason: 'insecure_context',
      message: 'Motion sensors require an HTTPS connection. Open this page over HTTPS to connect your phone.',
    };
  }

  if (typeof window.DeviceMotionEvent === 'undefined') {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Motion sensors are not supported on this browser or device.',
    };
  }

  const MotionCtor = window.DeviceMotionEvent as unknown as DeviceMotionEventWithPermission;
  const OrientationCtor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission | undefined;

  try {
    if (typeof MotionCtor.requestPermission === 'function') {
      const motionState = await MotionCtor.requestPermission();
      if (motionState !== 'granted') {
        return {
          ok: false,
          reason: 'denied',
          message: 'Motion sensor permission was denied. Please allow Motion & Orientation access in your browser settings and try again.',
        };
      }
    }

    if (OrientationCtor && typeof OrientationCtor.requestPermission === 'function') {
      try {
        await OrientationCtor.requestPermission();
      } catch {
        // Orientation is supplementary; motion permission already succeeded.
      }
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: 'denied',
      message: 'Could not get permission to read motion sensors. Make sure you tapped the button directly.',
    };
  }
}

export interface SensorStreamHandle {
  stop: () => void;
  getLatestSample: () => RawSensorSample;
}

/**
 * Starts listening to browser devicemotion and deviceorientation events.
 * Calls `onUnavailable` if no real sensor readings arrive within `probeTimeoutMs`.
 */
export function startMotionListeners(options: {
  onSample?: (sample: RawSensorSample) => void;
  onUnavailable?: (message: string) => void;
  probeTimeoutMs?: number;
}): SensorStreamHandle {
  const latest: RawSensorSample = {
    acceleration: { x: 0, y: 0, z: 0 },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    orientation: { alpha: 0, beta: 0, gamma: 0 },
    hasMotionData: false,
  };

  let receivedRealEvent = false;
  let stopped = false;

  const handleMotion = (event: DeviceMotionEvent) => {
    if (stopped) return;

    // Prefer linear acceleration without gravity; fall back to accelerationIncludingGravity if null.
    const acc = event.acceleration;
    const accGrav = event.accelerationIncludingGravity;
    const hasAcc =
      acc && (acc.x !== null || acc.y !== null || acc.z !== null);
    const hasAccGrav =
      accGrav && (accGrav.x !== null || accGrav.y !== null || accGrav.z !== null);
    const rot = event.rotationRate;
    const hasRot =
      rot && (rot.alpha !== null || rot.beta !== null || rot.gamma !== null);

    if (!hasAcc && !hasAccGrav && !hasRot) {
      return;
    }

    receivedRealEvent = true;
    latest.hasMotionData = true;

    if (hasAcc && acc) {
      latest.acceleration = {
        x: acc.x ?? 0,
        y: acc.y ?? 0,
        z: acc.z ?? 0,
      };
    } else if (hasAccGrav && accGrav) {
      latest.acceleration = {
        x: accGrav.x ?? 0,
        y: accGrav.y ?? 0,
        z: accGrav.z ?? 0,
      };
    }

    if (rot) {
      latest.rotationRate = {
        alpha: rot.alpha ?? 0,
        beta: rot.beta ?? 0,
        gamma: rot.gamma ?? 0,
      };
    }

    options.onSample?.({
      acceleration: { ...latest.acceleration },
      rotationRate: { ...latest.rotationRate },
      orientation: { ...latest.orientation },
      hasMotionData: true,
    });
  };

  const handleOrientation = (event: DeviceOrientationEvent) => {
    if (stopped) return;
    if (event.alpha === null && event.beta === null && event.gamma === null) {
      return;
    }
    latest.orientation = {
      alpha: round2(event.alpha ?? 0),
      beta: round2(event.beta ?? 0),
      gamma: round2(event.gamma ?? 0),
    };
  };

  window.addEventListener('devicemotion', handleMotion);
  window.addEventListener('deviceorientation', handleOrientation);

  // Detect devices/desktops that expose DeviceMotionEvent API but emit no hardware data.
  const timeoutMs = options.probeTimeoutMs ?? 1500;
  const probeTimer = window.setTimeout(() => {
    if (!stopped && !receivedRealEvent) {
      options.onUnavailable?.(
        'No motion sensor readings were detected on this device. Open this page on a phone with an accelerometer and gyroscope.'
      );
    }
  }, timeoutMs);

  return {
    stop() {
      stopped = true;
      window.clearTimeout(probeTimer);
      window.removeEventListener('devicemotion', handleMotion);
      window.removeEventListener('deviceorientation', handleOrientation);
    },
    getLatestSample() {
      return {
        acceleration: { ...latest.acceleration },
        rotationRate: { ...latest.rotationRate },
        orientation: { ...latest.orientation },
        hasMotionData: latest.hasMotionData,
      };
    },
  };
}

/**
 * Triggers a short 100ms vibration when supported by the mobile browser.
 */
export function triggerPingVibration(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    return navigator.vibrate(100);
  }
  return false;
}

/**
 * Triggers a brief haptic buzz when the screen confirms a swing.
 */
export function triggerSwingVibration(power: number): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const durationMs = power >= 0.7 ? 65 : 40;
    return navigator.vibrate(durationMs);
  }
  return false;
}

/**
 * Triggers gameplay haptic feedback on ball release and a stronger double-pulse on a strike.
 */
export function triggerBowlingHaptic(pattern: 'release' | 'strike'): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    return navigator.vibrate(pattern === 'strike' ? [140, 60, 220] : 85);
  }
  return false;
}

/**
 * Triggers Table Tennis haptics: crisp short pulse on return, stronger double pulse on perfect timing.
 */
export function triggerTableTennisHaptic(pattern: 'hit' | 'perfect'): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    return navigator.vibrate(pattern === 'perfect' ? [95, 45, 145] : 50);
  }
  return false;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
