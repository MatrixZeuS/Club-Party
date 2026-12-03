// Phone Controller (/controller): reads room code from URL or user input,
// requests sensor permission on tap, calibrates resting bias for 2 seconds,
// keeps screen awake, streams ~60 Hz packets, and vibrates 100ms on ping.

import { useEffect, useRef, useState } from 'react';
import { ClientPeerManager } from '../network/clientPeer';
import {
  CALIBRATION_DURATION_MS,
  CalibrationAccumulator,
  subtractSensorBias,
  ZERO_BIAS,
  type CalibrationBias,
} from '../sensors/calibration';
import {
  requestMotionPermission,
  startMotionListeners,
  triggerBowlingHaptic,
  triggerPingVibration,
  triggerSwingVibration,
  triggerTableTennisHaptic,
  type SensorStreamHandle,
} from '../sensors/motionSensors';
import { createWakeLockManager, type WakeLockController } from '../sensors/wakeLock';
import type { ConnectionStatus, WelcomeMessage } from '../types/swingzone';
import { isValidRoomCode, sanitizeRoomCode } from '../utils/roomCode';
import { RouterLink, useLocationState } from '../utils/router';

type ControllerPhase = 'setup' | 'calibrating' | 'active';

const STREAM_INTERVAL_MS = 1000 / 60; // ~60 Hz

export function ControllerPage() {
  const { search } = useLocationState();
  const initialRoom = sanitizeRoomCode(new URLSearchParams(search).get('room') ?? '');

  const [roomInput, setRoomInput] = useState<string>(initialRoom);
  const [phase, setPhase] = useState<ControllerPhase>('setup');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [calibrationProgress, setCalibrationProgress] = useState<number>(0);

  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('disconnected');
  const [assignedPlayer, setAssignedPlayer] = useState<WelcomeMessage | null>(null);
  const [pingFlash, setPingFlash] = useState<boolean>(false);
  const [swingFlash, setSwingFlash] = useState<{ power: number; isFlick: boolean } | null>(null);
  const [hapticFlash, setHapticFlash] = useState<'release' | 'strike' | 'hit' | 'perfect' | null>(null);
  const [ttStatus, setTtStatus] = useState<{
    prompt: string;
    scoreText: string;
    isServer: boolean;
  } | null>(null);

  const peerRef = useRef<ClientPeerManager | null>(null);
  const sensorRef = useRef<SensorStreamHandle | null>(null);
  const wakeLockRef = useRef<WakeLockController | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const calibrationTimerRef = useRef<number | null>(null);
  const biasRef = useRef<CalibrationBias>(ZERO_BIAS);

  // Sync URL query param if user navigates to /controller?room=CODE
  useEffect(() => {
    const paramCode = sanitizeRoomCode(new URLSearchParams(search).get('room') ?? '');
    if (paramCode) {
      setRoomInput(paramCode);
    }
  }, [search]);

  // Clean up all timers, sensors, wake lock, and WebRTC connections on unmount
  useEffect(() => {
    return () => {
      stopEverything();
    };
  }, []);

  function stopEverything() {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    if (calibrationTimerRef.current !== null) {
      window.clearInterval(calibrationTimerRef.current);
      calibrationTimerRef.current = null;
    }
    sensorRef.current?.stop();
    sensorRef.current = null;
    peerRef.current?.destroy();
    peerRef.current = null;
    void wakeLockRef.current?.release();
    wakeLockRef.current = null;
  }

  const handleTapToStart = async () => {
    const code = sanitizeRoomCode(roomInput);
    if (!isValidRoomCode(code)) {
      setErrorMessage('Enter a 4-letter room code shown on the screen.');
      return;
    }

    setErrorMessage(null);

    // 1. Request iOS motion permissions immediately inside the tap gesture
    const perm = await requestMotionPermission();
    if (!perm.ok) {
      setErrorMessage(perm.message);
      return;
    }

    // 2. Keep the phone screen awake while playing
    const wakeLock = createWakeLockManager();
    wakeLockRef.current = wakeLock;
    await wakeLock.acquire();

    // 3. Start reading motion sensors and enter 2-second calibration
    const accumulator = new CalibrationAccumulator();
    setCalibrationProgress(0);
    setPhase('calibrating');

    let calibrationAborted = false;

    const sensors = startMotionListeners({
      onSample(sample) {
        if (!calibrationAborted) {
          accumulator.addSample(sample.acceleration, sample.rotationRate);
        }
      },
      onUnavailable(msg) {
        calibrationAborted = true;
        stopEverything();
        setPhase('setup');
        setErrorMessage(msg);
      },
      probeTimeoutMs: 1500,
    });
    sensorRef.current = sensors;

    const startedAt = Date.now();
    calibrationTimerRef.current = window.setInterval(() => {
      if (calibrationAborted) return;
      const elapsed = Date.now() - startedAt;
      const progress = Math.min(1, elapsed / CALIBRATION_DURATION_MS);
      setCalibrationProgress(progress);

      if (elapsed >= CALIBRATION_DURATION_MS) {
        if (calibrationTimerRef.current !== null) {
          window.clearInterval(calibrationTimerRef.current);
          calibrationTimerRef.current = null;
        }
        biasRef.current = accumulator.computeBias();
        startStreamingToHost(code);
      }
    }, 50);
  };

  function startStreamingToHost(code: string) {
    setConnectionStatus('reconnecting');
    setPhase('active');

    const peer = new ClientPeerManager(code, {
      onStatusChange(status) {
        setConnectionStatus(status);
      },
      onWelcome(welcome) {
        setAssignedPlayer(welcome);
        setConnectionStatus('connected');
      },
      onPing() {
        triggerPingVibration();
        setPingFlash(true);
        window.setTimeout(() => setPingFlash(false), 450);
      },
      onSwingDetected(power, isFlick) {
        triggerSwingVibration(power);
        setSwingFlash({ power, isFlick });
        window.setTimeout(() => setSwingFlash(null), 450);
      },
      onHaptic(pattern) {
        if (pattern === 'hit' || pattern === 'perfect') {
          triggerTableTennisHaptic(pattern);
        } else {
          triggerBowlingHaptic(pattern);
        }
        setHapticFlash(pattern);
        window.setTimeout(
          () => setHapticFlash(null),
          pattern === 'strike' || pattern === 'perfect' ? 850 : 450
        );
      },
      onTableTennisStatus(prompt, scoreText, isServer) {
        if (!prompt && !scoreText) {
          setTtStatus(null);
        } else {
          setTtStatus({ prompt, scoreText, isServer });
        }
      },
      onError(msg) {
        setErrorMessage(msg);
      },
    });

    peerRef.current = peer;
    peer.connect();

    // Stream calibrated JSON sensor packets to the host screen at ~60 Hz
    streamTimerRef.current = window.setInterval(() => {
      const sensors = sensorRef.current;
      if (!sensors) return;
      const raw = sensors.getLatestSample();
      const calibrated = subtractSensorBias(
        raw.acceleration,
        raw.rotationRate,
        biasRef.current
      );

      peer.sendSensorPacket({
        type: 'sensor',
        timestamp: Date.now(),
        acceleration: calibrated.acceleration,
        rotationRate: calibrated.rotationRate,
        orientation: raw.orientation,
      });
    }, STREAM_INTERVAL_MS);
  }

  const handleDisconnect = () => {
    stopEverything();
    setAssignedPlayer(null);
    setConnectionStatus('disconnected');
    setErrorMessage(null);
    setPhase('setup');
  };

  // Phase 3: Active Controller View (minimal & large for a swinging hand)
  if (phase === 'active') {
    const bgColor = assignedPlayer?.colorHex ?? '#1E293B';
    const isConnected = connectionStatus === 'connected';
    const statusLabel = isConnected ? 'Connected' : 'Reconnecting';

    return (
      <main
        data-testid="controller-active-view"
        style={{ backgroundColor: bgColor }}
        className="flex min-h-dvh flex-col justify-between px-6 py-8 text-white transition-colors duration-200 select-none"
      >
        <div className="flex items-center justify-between">
          <span className="font-display text-2xl font-bold tracking-tight">SwingZone</span>
          <span className="font-mono text-sm font-semibold tracking-widest opacity-90">
            {sanitizeRoomCode(roomInput)}
          </span>
        </div>

        <div className="my-auto flex flex-col items-center text-center">
          <div className="text-lg font-semibold tracking-wide opacity-90">
            {assignedPlayer
              ? `Player ${assignedPlayer.playerNumber} · ${assignedPlayer.colorName}`
              : 'Assigning player slot…'}
          </div>

          <h1
            data-testid="controller-status-text"
            className="mt-4 font-display text-6xl font-bold tracking-tight sm:text-7xl"
          >
            {statusLabel}
          </h1>

          {ttStatus && (
            <div className="mt-6 rounded-2xl border border-white/25 bg-black/25 px-7 py-4">
              <div className="font-display text-4xl font-bold tracking-tight">
                {ttStatus.prompt}
              </div>
              {ttStatus.scoreText && (
                <div className="mt-1 font-mono text-2xl font-bold tabular-nums opacity-95">
                  {ttStatus.scoreText}
                </div>
              )}
            </div>
          )}

          {pingFlash && (
            <p className="mt-6 rounded-xl bg-white/20 px-5 py-2.5 text-lg font-semibold">
              Vibration ping received
            </p>
          )}

          {swingFlash && (
            <p className="mt-6 rounded-xl bg-white/20 px-5 py-2.5 text-lg font-semibold">
              {swingFlash.isFlick ? 'Flick' : 'Swing'} · {Math.round(swingFlash.power * 100)}%
            </p>
          )}

          {hapticFlash && (
            <p className="mt-4 rounded-xl bg-white/25 px-5 py-2.5 text-lg font-bold tracking-wide">
              {hapticFlash === 'perfect'
                ? 'PERFECT HIT!'
                : hapticFlash === 'hit'
                ? 'Good Hit!'
                : hapticFlash === 'strike'
                ? 'STRIKE!'
                : 'Ball Released'}
            </p>
          )}
        </div>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleDisconnect}
            className="min-h-[48px] rounded-xl border border-white/35 bg-black/20 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-black/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Disconnect
          </button>
        </div>
      </main>
    );
  }

  // Phase 2: 2-Second Calibration View
  if (phase === 'calibrating') {
    const secondsLeft = Math.max(
      0,
      ((1 - calibrationProgress) * CALIBRATION_DURATION_MS) / 1000
    ).toFixed(1);

    return (
      <main
        data-testid="controller-calibrating-view"
        className="flex min-h-dvh flex-col justify-between bg-slate-900 px-6 py-8 text-white"
      >
        <div className="flex items-center justify-between">
          <span className="font-display text-2xl font-bold tracking-tight">SwingZone</span>
          <span className="font-mono text-sm font-semibold tracking-widest text-slate-300">
            {sanitizeRoomCode(roomInput)}
          </span>
        </div>

        <div className="mx-auto my-auto w-full max-w-sm text-center">
          <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
            Hold the phone still for 2 seconds
          </h1>
          <p className="mt-3 text-base text-slate-300">
            Measuring resting sensor bias before streaming.
          </p>

          <div className="mt-8 h-3 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full bg-blue-500 transition-[width] duration-75"
              style={{ width: `${Math.round(calibrationProgress * 100)}%` }}
            />
          </div>
          <div className="mt-3 font-mono text-lg font-semibold tabular-nums text-slate-200">
            {secondsLeft}s
          </div>
        </div>

        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleDisconnect}
            className="min-h-[48px] rounded-xl border border-slate-700 px-6 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            Cancel
          </button>
        </div>
      </main>
    );
  }

  // Phase 1: Room Entry & Tap-to-Start View
  const canStart = isValidRoomCode(sanitizeRoomCode(roomInput));

  return (
    <div className="flex min-h-dvh flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <span className="font-display text-2xl font-bold tracking-tight text-slate-900">
            SwingZone
          </span>
          <RouterLink
            to="/screen"
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline underline-offset-4"
          >
            Host Screen
          </RouterLink>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-between px-6 py-8">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-slate-900">
            Phone Controller
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Enter the 4-letter room code shown on the screen, then tap start to enable motion
            sensors.
          </p>

          <div className="mt-8">
            <label
              htmlFor="room-code-input"
              className="block text-sm font-semibold text-slate-800"
            >
              Room Code
            </label>
            <input
              id="room-code-input"
              type="text"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={4}
              placeholder="ABCD"
              value={roomInput}
              onChange={(e) => {
                setRoomInput(sanitizeRoomCode(e.target.value));
                if (errorMessage) setErrorMessage(null);
              }}
              className="mt-2 block w-full rounded-xl border border-slate-300 bg-white px-4 py-4 text-center font-display text-5xl font-bold tracking-[0.28em] text-slate-900 uppercase placeholder:text-slate-300 focus:border-blue-600 focus:outline-2 focus:outline-offset-0 focus:outline-blue-600"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              data-testid="controller-error"
              className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm font-medium text-rose-800"
            >
              {errorMessage}
            </div>
          )}
        </div>

        <div className="pt-8">
          <button
            type="button"
            onClick={handleTapToStart}
            disabled={!canStart}
            className="w-full min-h-[64px] rounded-2xl bg-blue-700 px-6 py-4 text-xl font-bold text-white transition-colors hover:bg-blue-800 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
          >
            Tap to start
          </button>
          <p className="mt-3 text-center text-xs text-slate-500">
            Keeps your screen awake and streams motion at 60 Hz over WebRTC.
          </p>
        </div>
      </main>
    </div>
  );
}
