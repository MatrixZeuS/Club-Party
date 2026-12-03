// Displays one player slot on the /screen host console:
// color identity, connection status, live sensor values, swing power meter,
// last swing metrics (power, direction, duration), live magnitude graph, and Test vibration button.

import { useEffect, useState } from 'react';
import { ArrowUp, Vibrate, X } from 'lucide-react';
import type { GraphSamplePoint } from '../gesture/gestureEngine';
import type { PlayerSlot } from '../types/swingzone';
import { AccelerationGraph } from './AccelerationGraph';

interface PlayerTelemetryCardProps {
  slot: PlayerSlot;
  samplesRef: React.RefObject<GraphSamplePoint[]>;
  startThreshold: number;
  endThreshold: number;
  showDebugOverlay: boolean;
  onTestVibration: (clientId: string) => void;
  onClearSlot: (slotIndex: number) => void;
}

function formatSigned(value: number): string {
  const fixed = value.toFixed(2);
  return value >= 0 ? `+${fixed}` : fixed;
}

export function PlayerTelemetryCard({
  slot,
  samplesRef,
  startThreshold,
  endThreshold,
  showDebugOverlay,
  onTestVibration,
  onClearSlot,
}: PlayerTelemetryCardProps) {
  const [recentlyPinged, setRecentlyPinged] = useState(false);
  const [meterActive, setMeterActive] = useState(false);

  useEffect(() => {
    if (slot.lastPingSentAt === null) return;
    setRecentlyPinged(true);
    const timer = window.setTimeout(() => setRecentlyPinged(false), 750);
    return () => window.clearTimeout(timer);
  }, [slot.lastPingSentAt]);

  // Fill the power meter sharply when a swing fires, then fade smoothly
  useEffect(() => {
    if (!slot.lastSwing) {
      setMeterActive(false);
      return;
    }
    setMeterActive(true);
    const timer = window.setTimeout(() => setMeterActive(false), 1200);
    return () => window.clearTimeout(timer);
  }, [slot.lastSwing?.timestamp]);

  const isEmpty = slot.status === 'empty';
  const isConnected = slot.status === 'connected';
  const isDisconnected = slot.status === 'disconnected';

  if (isEmpty) {
    return (
      <section
        data-testid={`player-slot-${slot.playerNumber}`}
        className="flex min-h-[320px] flex-col justify-between rounded-xl border border-dashed border-slate-300 bg-white/60 p-5"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className="h-3.5 w-3.5 rounded-sm"
              style={{ backgroundColor: slot.color.hex }}
              aria-hidden="true"
            />
            <h3 className="font-display text-xl font-bold tracking-tight text-slate-800">
              Player {slot.playerNumber}
            </h3>
            <span className="text-xs font-medium text-slate-500">· {slot.color.name}</span>
          </div>
          <span className="text-xs font-medium text-slate-500">◌ Empty</span>
        </div>

        <div className="my-auto py-6 text-center">
          <p className="text-sm font-medium text-slate-600">Waiting for controller</p>
          <p className="mt-1 text-xs text-slate-500">
            Scan the QR code or open <span className="font-mono">/controller</span> on a phone
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-400">
          <span>Slot {slot.playerNumber} of 4</span>
          <span className="font-mono tabular-nums">0 pkt/s</span>
        </div>
      </section>
    );
  }

  const lastSwing = slot.lastSwing;
  const powerPercent = lastSwing ? Math.round(lastSwing.power * 100) : 0;

  return (
    <section
      data-testid={`player-slot-${slot.playerNumber}`}
      className="flex min-h-[320px] flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-5"
    >
      {/* Header: Player Identity, Explicit Status, and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2.5">
          <span
            className="h-4 w-4 rounded-sm shrink-0"
            style={{ backgroundColor: slot.color.hex }}
            aria-hidden="true"
          />
          <h3 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Player {slot.playerNumber}
          </h3>
          <span className="text-xs font-medium text-slate-500">· {slot.color.name}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          {isConnected ? (
            <span className="text-xs font-semibold text-emerald-700">● Connected</span>
          ) : (
            <span className="text-xs font-semibold text-rose-700">○ Disconnected</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isConnected || !slot.clientId}
            onClick={() => slot.clientId && onTestVibration(slot.clientId)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Vibrate className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{recentlyPinged ? 'Ping sent' : 'Test vibration'}</span>
          </button>

          {isDisconnected && (
            <button
              type="button"
              onClick={() => onClearSlot(slot.slotIndex)}
              aria-label={`Clear disconnected Player ${slot.playerNumber} slot`}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Phase 2: Swing Power Meter + Last Gesture Readouts */}
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">Swing Power Meter</span>
            {lastSwing && (
              <span className="font-semibold text-slate-600">
                · {slot.lastGestureWasFlick ? 'Flick' : 'Swing'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500">
            <span>Swings: {slot.swingCount}</span>
            <span aria-hidden="true">·</span>
            <span>Flicks: {slot.flickCount}</span>
          </div>
        </div>

        {/* Horizontal Power Bar that fills and fades */}
        <div
          className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-label={`Player ${slot.playerNumber} last swing power`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={powerPercent}
        >
          <div
            data-testid={`player-${slot.playerNumber}-power-bar`}
            style={{
              backgroundColor: slot.color.hex,
              transform: `scaleX(${lastSwing ? lastSwing.power : 0})`,
              transformOrigin: 'left center',
              opacity: lastSwing ? (meterActive ? 1 : 0.25) : 0,
            }}
            className="h-full w-full transition-[transform,opacity] duration-700 ease-out"
          />
        </div>

        {/* Last Swing Metrics: Power, Direction, Duration */}
        <div
          data-testid={`player-${slot.playerNumber}-swing-stats`}
          className="mt-2.5 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-2.5 font-mono tabular-nums"
        >
          <div>
            <div className="font-sans text-[11px] text-slate-500">Power</div>
            <div className="text-sm font-semibold text-slate-900">
              {lastSwing ? lastSwing.power.toFixed(2) : '—'}
            </div>
          </div>
          <div>
            <div className="font-sans text-[11px] text-slate-500">Direction</div>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <span>{lastSwing ? `${lastSwing.direction}°` : '—'}</span>
              {lastSwing && (
                <ArrowUp
                  aria-hidden="true"
                  className="h-3.5 w-3.5 text-slate-600 transition-transform duration-150"
                  style={{ transform: `rotate(${lastSwing.direction}deg)` }}
                />
              )}
            </div>
          </div>
          <div>
            <div className="font-sans text-[11px] text-slate-500">Duration</div>
            <div className="text-sm font-semibold text-slate-900">
              {lastSwing ? `${lastSwing.duration} ms` : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Live Numeric Readouts: Acceleration (m/s^2) and Rotation Rate (deg/s) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-slate-600">Acceleration</span>
            <span className="font-mono text-[11px] text-slate-400">m/s²</span>
          </div>
          <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-slate-500">X</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.acceleration.x)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Y</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.acceleration.y)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Z</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.acceleration.z)}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-slate-600">Rotation Rate</span>
            <span className="font-mono text-[11px] text-slate-400">°/s</span>
          </div>
          <div className="mt-1.5 grid grid-cols-3 gap-2 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-slate-500">Alpha</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.rotationRate.alpha)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Beta</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.rotationRate.beta)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Gamma</div>
              <div className="text-xs font-semibold text-slate-900">
                {formatSigned(slot.rotationRate.gamma)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Magnitude Line Graph + Debug Markers + Throughput Row */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-600">Acceleration Magnitude</span>
          <div className="flex items-center gap-3 font-mono tabular-nums text-slate-700">
            <span>
              <strong className="font-semibold text-slate-900">
                {slot.magnitude.toFixed(2)}
              </strong>{' '}
              <span className="text-slate-500">m/s²</span>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              <strong className="font-semibold text-slate-900">{slot.packetsPerSecond}</strong>{' '}
              <span className="text-slate-500">pkt/s</span>
            </span>
          </div>
        </div>

        <AccelerationGraph
          samplesRef={samplesRef}
          colorHex={slot.color.hex}
          isConnected={isConnected}
          playerNumber={slot.playerNumber}
          startThreshold={startThreshold}
          endThreshold={endThreshold}
          showDebugOverlay={showDebugOverlay}
        />
      </div>
    </section>
  );
}
