// Host Screen (/screen): creates a 4-letter WebRTC room, displays the QR pairing code,
// and streams live sensor telemetry + magnitude graphs for up to 4 phones.

import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { HostPeerManager, type HostPeerState } from '../network/hostPeer';
import type { PlayerSlot } from '../types/swingzone';
import { createInitialSlots, MAX_PLAYERS } from '../utils/playerSlots';
import { RouterLink } from '../utils/router';
import { PlayerTelemetryCard } from '../components/PlayerTelemetryCard';

const MAX_GRAPH_HISTORY = 220;

export function ScreenPage() {
  const [peerState, setPeerState] = useState<HostPeerState>('initializing');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [slots, setSlots] = useState<PlayerSlot[]>(() => createInitialSlots());
  const [copied, setCopied] = useState(false);

  const hostRef = useRef<HostPeerManager | null>(null);
  // Stable ref objects for each player's 60 Hz acceleration magnitude trace
  const slotBufferRefs = useRef<[React.RefObject<number[]>, React.RefObject<number[]>, React.RefObject<number[]>, React.RefObject<number[]>]>([
    { current: [] },
    { current: [] },
    { current: [] },
    { current: [] },
  ]);
  // Throttle React state updates for telemetry cards to ~20 Hz to keep 4x60Hz rendering effortless
  const latestSlotsRef = useRef<PlayerSlot[]>(slots);
  const lastUiSyncRef = useRef<number>(0);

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
        latestSlotsRef.current = nextSlots;
        // Immediately reflect connection/disconnection transitions
        const hasStatusChange = nextSlots.some(
          (slot, i) =>
            slot.status !== slots[i]?.status ||
            slot.lastPingSentAt !== slots[i]?.lastPingSentAt
        );
        if (hasStatusChange || Date.now() - lastUiSyncRef.current >= 50) {
          setSlots(nextSlots);
          lastUiSyncRef.current = Date.now();
        }
      },
      onMagnitudeSample(slotIndex, magnitude) {
        const buffer = slotBufferRefs.current[slotIndex]?.current;
        if (!buffer) return;
        buffer.push(magnitude);
        if (buffer.length > MAX_GRAPH_HISTORY) {
          buffer.splice(0, buffer.length - MAX_GRAPH_HISTORY);
        }
      },
    });

    hostRef.current = manager;
    manager.start();

    return () => {
      window.clearInterval(syncTimer);
      manager.destroy();
      hostRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
                <span>Phase 1 · Pairing &amp; Sensor Telemetry</span>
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

        {/* Connected Players Telemetry Grid (up to 4 slots) */}
        <section aria-label="Connected players" className="mt-6">
          <div className="mb-3.5 flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Player Controllers
            </h2>
            <span className="text-xs font-medium text-slate-500">
              Live 60 Hz WebRTC Sensor Stream
            </span>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {slots.map((slot, index) => (
              <PlayerTelemetryCard
                key={slot.playerNumber}
                slot={slot}
                samplesRef={slotBufferRefs.current[index]}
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
