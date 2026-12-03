// Host Screen (/screen): creates a 4-letter WebRTC room, displays the QR pairing code,
// and streams live sensor telemetry + magnitude graphs for up to 4 phones.

import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Keyboard, Play, RefreshCw } from 'lucide-react';
import {
  SENSITIVITY_PRESETS,
  type GraphSamplePoint,
} from '../gesture/gestureEngine';
import { HostPeerManager, type HostPeerState } from '../network/hostPeer';
import type { PlayerSlot, SensitivityLevel } from '../types/swingzone';
import { createInitialSlots, MAX_PLAYERS } from '../utils/playerSlots';
import { RouterLink, useLocationState } from '../utils/router';
import { PlayerTelemetryCard } from '../components/PlayerTelemetryCard';
import {
  buildGamePlayersFromSlots,
  createKeyboardDebugPlayer,
  GameManager,
} from '../game/gameManager';
import {
  TableTennisGame,
  type TableTennisUiSnapshot,
} from '../game/tableTennis/TableTennisGame';
import type { TableTennisDifficulty } from '../game/tableTennis/tableTennisConfig';
import type { GamePhase, PlayerScoreSummary } from '../game/types';
import { TableTennisHUD } from '../components/tableTennis/TableTennisHUD';
import { TableTennisResultsScreen } from '../components/tableTennis/TableTennisResultsScreen';
import { IS_SOFTWARE_GL } from '../game/tableTennis/tableMaterials';

const MAX_GRAPH_HISTORY = 220;
const SENSITIVITY_LEVELS: SensitivityLevel[] = ['low', 'medium', 'high'];
const DIFFICULTIES: TableTennisDifficulty[] = ['easy', 'medium', 'hard'];

export function ScreenPage() {
  const { search } = useLocationState();
  const [peerState, setPeerState] = useState<HostPeerState>('initializing');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [slots, setSlots] = useState<PlayerSlot[]>(() => createInitialSlots());
  const [copied, setCopied] = useState(false);
  const [sensitivity, setSensitivity] = useState<SensitivityLevel>('medium');
  const [showDebugOverlay, setShowDebugOverlay] = useState<boolean>(true);

  const [gamePhase, setGamePhase] = useState<GamePhase>('Lobby');
  const [difficulty, setDifficulty] = useState<TableTennisDifficulty>('medium');
  const [finalResults, setFinalResults] = useState<PlayerScoreSummary[]>([]);

  const hostRef = useRef<HostPeerManager | null>(null);
  const gameManagerRef = useRef<GameManager>(new GameManager());
  const tableTennisRef = useRef<TableTennisGame | null>(null);
  if (!tableTennisRef.current) {
    tableTennisRef.current = new TableTennisGame({
      onStateSync(snapshot) {
        setTtSnapshot(snapshot);
      },
      onHaptic(clientId, pattern) {
        if (clientId) {
          hostRef.current?.sendHaptic(clientId, pattern);
        }
      },
      onPhoneStatusSync(clientId, prompt, scoreText, isServer) {
        hostRef.current?.sendTableTennisStatus(clientId, prompt, scoreText, isServer);
      },
      getClockOffsetMs(playerId) {
        return hostRef.current?.getClockOffsetMs(playerId) ?? 0;
      },
      onMatchFinished() {
        const scores = gameManagerRef.current.finishGame();
        setFinalResults(scores);
        setGamePhase('Results');
      },
    });
  }

  const [ttSnapshot, setTtSnapshot] = useState<TableTennisUiSnapshot>(() =>
    tableTennisRef.current!.getSnapshot()
  );

  // Stable ref objects for each player's 60 Hz acceleration & marker trace
  const slotBufferRefs = useRef<
    [
      React.RefObject<GraphSamplePoint[]>,
      React.RefObject<GraphSamplePoint[]>,
      React.RefObject<GraphSamplePoint[]>,
      React.RefObject<GraphSamplePoint[]>,
    ]
  >([{ current: [] }, { current: [] }, { current: [] }, { current: [] }]);
  // Throttle React state updates for telemetry cards to ~20 Hz to keep 4x60Hz rendering effortless
  const latestSlotsRef = useRef<PlayerSlot[]>(slots);
  const lastUiSyncRef = useRef<number>(0);
  const autostartDoneRef = useRef<boolean>(false);

  // Mirror GameManager phase onto body[data-state]
  useEffect(() => {
    document.body.dataset.state = gamePhase.toLowerCase();
    return () => {
      delete document.body.dataset.state;
    };
  }, [gamePhase]);

  useEffect(() => {
    const syncTimer = window.setInterval(() => {
      if (Date.now() - lastUiSyncRef.current >= 45) {
        setSlots(latestSlotsRef.current);
        lastUiSyncRef.current = Date.now();
      }
    }, 50);

    const manager = new HostPeerManager({
      onStateChange(state, code, message) {
        setPeerState(state);
        setRoomCode(code);
        setErrorMsg(message ?? null);
      },
      onSlotsChange(nextSlots) {
        const prevSlots = latestSlotsRef.current;
        latestSlotsRef.current = nextSlots;

        // Forward connected players' phone tilt (orientation.gamma) for shot aiming
        if (gameManagerRef.current.getPhase() === 'Playing' && tableTennisRef.current) {
          for (const slot of nextSlots) {
            if (slot.status === 'connected') {
              tableTennisRef.current.setPhoneOrientation(
                `player-${slot.playerNumber}`,
                slot.orientation
              );
            }
          }
        }

        // Immediately reflect connection, ping, or new swing transitions
        const hasImmediateChange = nextSlots.some(
          (slot, i) =>
            slot.status !== prevSlots[i]?.status ||
            slot.lastPingSentAt !== prevSlots[i]?.lastPingSentAt ||
            slot.swingCount !== prevSlots[i]?.swingCount
        );
        if (hasImmediateChange || Date.now() - lastUiSyncRef.current >= 50) {
          setSlots(nextSlots);
          lastUiSyncRef.current = Date.now();
        }
      },
      onDebugSample(slotIndex, sample) {
        const buffer = slotBufferRefs.current[slotIndex]?.current;
        if (!buffer) return;
        buffer.push(sample);
        if (buffer.length > MAX_GRAPH_HISTORY) {
          buffer.splice(0, buffer.length - MAX_GRAPH_HISTORY);
        }
      },
      onSwingDetected(_slotIndex, playerId, swing, flick) {
        gameManagerRef.current.routeGesture(playerId, swing, flick !== null);
      },
    });

    hostRef.current = manager;
    manager.start();

    return () => {
      window.clearInterval(syncTimer);
      manager.destroy();
      hostRef.current = null;
    };
  }, []);

  // Push sensitivity changes live to all 4 GestureEngine instances
  useEffect(() => {
    hostRef.current?.setSensitivity(sensitivity);
  }, [sensitivity]);

  // Push AI difficulty selection live into the Table Tennis sport module
  useEffect(() => {
    tableTennisRef.current?.setDifficulty(difficulty);
  }, [difficulty]);

  // Support ?autostart=1 to jump directly into Playing mode (for automated or quick keyboard testing)
  useEffect(() => {
    if (autostartDoneRef.current) return;
    const params = new URLSearchParams(search);
    if (params.get('autostart') === '1') {
      autostartDoneRef.current = true;
      const connectedPlayers = buildGamePlayersFromSlots(latestSlotsRef.current);
      const roster =
        connectedPlayers.length > 0 ? connectedPlayers : [createKeyboardDebugPlayer()];
      const sport = tableTennisRef.current!;
      sport.setDifficulty(difficulty);
      gameManagerRef.current.startSport(sport, roster);
      setGamePhase('Playing');
      setTtSnapshot(sport.getSnapshot());
    }
  }, [search, difficulty]);

  // Simulation update loop + keyboard debug controls (Arrows aim, Space swings, F spin flick) while Playing
  useEffect(() => {
    if (gamePhase !== 'Playing') return;

    const heldKeys = new Set<string>();
    let rafId = 0;
    let lastTime = performance.now();
    let lastAimHudSync = 0;

    const updateAimDirection = () => {
      const left = heldKeys.has('ArrowLeft') || heldKeys.has('KeyA');
      const right = heldKeys.has('ArrowRight') || heldKeys.has('KeyD');
      const dir: -1 | 0 | 1 = left && !right ? -1 : right && !left ? 1 : 0;
      tableTennisRef.current?.setKeyboardAimDirection(dir);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'KeyA' || e.code === 'KeyD') {
        e.preventDefault();
        heldKeys.add(e.code);
        updateAimDirection();
      } else if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        tableTennisRef.current?.triggerDebugSwing(false);
      } else if (e.code === 'KeyF' && !e.repeat) {
        e.preventDefault();
        tableTennisRef.current?.triggerDebugSwing(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (heldKeys.delete(e.code)) {
        updateAimDirection();
      }
    };

    const clearKeys = () => {
      heldKeys.clear();
      tableTennisRef.current?.setKeyboardAimDirection(0);
    };

    const step = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, IS_SOFTWARE_GL ? 0.25 : 0.05);
      lastTime = now;
      gameManagerRef.current.update(dt);

      // Sync aim slider on HUD smoothly (~15 Hz) while aiming
      if (now - lastAimHudSync > 65 && tableTennisRef.current) {
        lastAimHudSync = now;
        const snap = tableTennisRef.current.getSnapshot();
        setTtSnapshot((prev) =>
          Math.abs(prev.aimX - snap.aimX) > 0.005 || prev.rallyHits !== snap.rallyHits
            ? snap
            : prev
        );
      }

      rafId = window.requestAnimationFrame(step);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', clearKeys);
    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', clearKeys);
      clearKeys();
    };
  }, [gamePhase]);

  const controllerUrl = roomCode
    ? `${window.location.origin}/controller?room=${roomCode}`
    : `${window.location.origin}/controller`;

  const connectedCount = slots.filter((s) => s.status === 'connected').length;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(controllerUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleNewRoom = () => {
    for (const ref of slotBufferRefs.current) {
      if (ref.current) ref.current.length = 0;
    }
    setCopied(false);
    hostRef.current?.restartRoom();
  };

  const handleTestVibration = (clientId: string) => {
    hostRef.current?.sendPing(clientId);
  };

  const handleClearSlot = (slotIndex: number) => {
    const buf = slotBufferRefs.current[slotIndex]?.current;
    if (buf) buf.length = 0;
    hostRef.current?.removeSlot(slotIndex);
  };

  const handleStartTableTennis = (useKeyboardDebug = false) => {
    const sport = tableTennisRef.current;
    if (!sport) return;
    sport.setDifficulty(difficulty);
    const connectedPlayers = buildGamePlayersFromSlots(slots);
    const roster =
      !useKeyboardDebug && connectedPlayers.length > 0
        ? connectedPlayers.slice(0, 2)
        : connectedPlayers.length > 0
        ? connectedPlayers.slice(0, 2)
        : [createKeyboardDebugPlayer()];

    if (gameManagerRef.current.startSport(sport, roster)) {
      setFinalResults([]);
      setTtSnapshot(sport.getSnapshot());
      setGamePhase('Playing');
    }
  };

  const handlePlayAgain = () => {
    gameManagerRef.current.playAgain();
    if (tableTennisRef.current) {
      setTtSnapshot(tableTennisRef.current.getSnapshot());
    }
    setFinalResults([]);
    setGamePhase('Playing');
  };

  const handleBackToLobby = () => {
    for (const s of latestSlotsRef.current) {
      if (s.status === 'connected' && s.clientId) {
        hostRef.current?.sendTableTennisStatus(s.clientId, '', '', false);
      }
    }
    gameManagerRef.current.returnToLobby();
    setFinalResults([]);
    setGamePhase('Lobby');
  };

  // Playing & Results render the full-viewport 3D Table Tennis Game Shell
  if (gamePhase === 'Playing' || gamePhase === 'Results') {
    return (
      <div className="fixed inset-0 overflow-hidden bg-slate-950">
        {tableTennisRef.current?.render()}

        {gamePhase === 'Playing' && (
          <TableTennisHUD
            snapshot={ttSnapshot}
            onDebugSwing={(isFlick) => tableTennisRef.current?.triggerDebugSwing(isFlick)}
            onBackToLobby={handleBackToLobby}
          />
        )}

        {gamePhase === 'Results' && (
          <TableTennisResultsScreen
            results={finalResults}
            onPlayAgain={handlePlayAgain}
            onBackToLobby={handleBackToLobby}
          />
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          <RouterLink
            to="/screen"
            className="font-display text-2xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            SwingZone
          </RouterLink>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
            <RouterLink
              to="/screen"
              className="text-slate-900 underline decoration-blue-600 decoration-2 underline-offset-4 whitespace-nowrap shrink-0"
            >
              Host Screen
            </RouterLink>
            <RouterLink
              to={roomCode ? `/controller?room=${roomCode}` : '/controller'}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Phone Controller
            </RouterLink>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleNewRoom}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Room</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-6">
        {/* Room Pairing Banner */}
        <section
          aria-label="Room pairing information"
          className="rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-500">
                <span>Phase 3 · Table Tennis &amp; Gesture Telemetry</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {connectedCount} / {MAX_PLAYERS} Players Connected
                </span>
                <span aria-hidden="true">·</span>
                {peerState === 'ready' && (
                  <span className="font-semibold text-emerald-700">● Room Ready</span>
                )}
                {peerState === 'initializing' && (
                  <span className="font-semibold text-amber-700">◌ Creating Room…</span>
                )}
                {peerState === 'error' && (
                  <span className="font-semibold text-rose-700">✖ Connection Error</span>
                )}
              </div>

              <div className="mt-2.5 flex flex-wrap items-baseline gap-5">
                <div>
                  <div className="text-xs font-semibold text-slate-500">Room Code</div>
                  <div
                    data-testid="room-code"
                    className="mt-0.5 font-display text-5xl font-bold tracking-[0.16em] text-slate-900 tabular-nums sm:text-6xl"
                  >
                    {roomCode ?? '----'}
                  </div>
                </div>
              </div>

              <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
                Scan the QR code with your phone camera or open{' '}
                <RouterLink
                  to={roomCode ? `/controller?room=${roomCode}` : '/controller'}
                  className="font-mono font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800"
                >
                  /controller
                </RouterLink>{' '}
                and enter the 4-letter room code. Up to 4 phones can connect at once.
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                <code className="max-w-full truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
                  {controllerUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  disabled={!roomCode}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy link</span>
                    </>
                  )}
                </button>
              </div>

              {/* Table Tennis Launch Actions + AI Difficulty */}
              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  data-start="true"
                  disabled={connectedCount === 0}
                  onClick={() => handleStartTableTennis(false)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {connectedCount >= 2 ? 'Start 2P Table Tennis' : 'Start Table Tennis'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleStartTableTennis(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap"
                >
                  <Keyboard className="h-4 w-4" aria-hidden="true" />
                  <span>Solo vs AI (Keyboard)</span>
                </button>

                {connectedCount < 2 && (
                  <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
                    <span className="px-2 text-[11px] font-semibold text-slate-500">AI</span>
                    {DIFFICULTIES.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setDifficulty(lvl)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold capitalize transition-colors ${
                          difficulty === lvl
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                )}

                {connectedCount === 0 && (
                  <span className="text-xs text-slate-500">
                    Connect 1 phone for vs AI or 2 phones for 2P, or test with Solo vs AI (Keyboard).
                  </span>
                )}
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
                >
                  {errorMsg}
                </div>
              )}
            </div>

            {/* Scannable QR Code */}
            <div className="flex shrink-0 flex-col items-center rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="rounded-lg bg-white p-2.5 border border-slate-200">
                {roomCode ? (
                  <QRCodeSVG
                    value={controllerUrl}
                    size={136}
                    level="M"
                    bgColor="#FFFFFF"
                    fgColor="#0F172A"
                    title={`QR code to join SwingZone room ${roomCode}`}
                  />
                ) : (
                  <div className="flex h-[136px] w-[136px] items-center justify-center text-xs text-slate-400">
                    Generating…
                  </div>
                )}
              </div>
              <span className="mt-2 text-xs font-medium text-slate-600">
                Scan to open controller
              </span>
            </div>
          </div>
        </section>

        {/* Connected Players + Gesture Controls */}
        <section aria-label="Connected players" className="mt-6">
          <div className="mb-4 flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 lg:flex-row lg:items-center">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                  Player Controllers
                </h2>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-xs font-medium text-slate-500">
                  Try a weak swing vs. hard swing (slow tilts should stay ignored)
                </span>
              </div>
              <div className="mt-1 font-mono text-xs tabular-nums text-slate-500">
                Start {SENSITIVITY_PRESETS[sensitivity].startThreshold.toFixed(1)} m/s² · End{' '}
                {SENSITIVITY_PRESETS[sensitivity].endThreshold.toFixed(1)} m/s² · Min gyro{' '}
                {SENSITIVITY_PRESETS[sensitivity].minRotationRate}°/s · Cooldown{' '}
                {SENSITIVITY_PRESETS[sensitivity].cooldownMs} ms
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {/* Sensitivity Slider: Low / Medium / High */}
              <div className="flex items-center gap-3">
                <label
                  htmlFor="sensitivity-slider"
                  className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                >
                  Sensitivity
                </label>
                <input
                  id="sensitivity-slider"
                  type="range"
                  min={0}
                  max={2}
                  step={1}
                  value={SENSITIVITY_LEVELS.indexOf(sensitivity)}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    const next = SENSITIVITY_LEVELS[idx] ?? 'medium';
                    setSensitivity(next);
                  }}
                  aria-valuetext={sensitivity}
                  className="h-2 w-24 cursor-pointer accent-blue-700"
                />
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {SENSITIVITY_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setSensitivity(level)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                        sensitivity === level
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                aria-pressed={showDebugOverlay}
                onClick={() => setShowDebugOverlay((prev) => !prev)}
                className={`inline-flex min-h-[36px] items-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  showDebugOverlay
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Debug markers: {showDebugOverlay ? 'On' : 'Off'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {slots.map((slot, index) => (
              <PlayerTelemetryCard
                key={slot.playerNumber}
                slot={slot}
                samplesRef={slotBufferRefs.current[index]}
                startThreshold={SENSITIVITY_PRESETS[sensitivity].startThreshold}
                endThreshold={SENSITIVITY_PRESETS[sensitivity].endThreshold}
                showDebugOverlay={showDebugOverlay}
                onTestVibration={handleTestVibration}
                onClearSlot={handleClearSlot}
              />
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
