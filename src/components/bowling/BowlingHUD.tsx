// Playing HUD overlay over the 3D Bowling canvas:
// Top scoreboard + active turn indicator, aim position bar, power meter, throw outcome callout,
// and keyboard/mouse debug controls. Zero backdrop-filter so software WebGL never stalls.

import type { BowlingUiSnapshot } from '../../game/bowling/BowlingGame';
import { ScoreboardOverlay } from './ScoreboardOverlay';

export interface BowlingHUDProps {
  snapshot: BowlingUiSnapshot;
  onDebugThrow: () => void;
  onBackToLobby: () => void;
}

export function BowlingHUD({ snapshot, onDebugThrow, onBackToLobby }: BowlingHUDProps) {
  const { match, turnPhase, aimX, lastThrowPower } = snapshot;
  const activeSheet = match.sheets[match.activePlayerIndex];
  const activePlayer = activeSheet?.player;

  // Map aimX (-0.62..0.62) to 0..100% slider position
  const aimPercent = Math.round(((aimX + 0.62) / 1.24) * 100);
  const powerPercent = Math.round(lastThrowPower * 100);
  const pinsRemaining = match.standingPins.filter(Boolean).length;

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-5">
      {/* Top Row: Scoreboard + Exit to Lobby button */}
      <div className="flex flex-col items-start justify-between gap-3 lg:flex-row">
        <ScoreboardOverlay match={match} />

        <div className="pointer-events-auto flex shrink-0 items-center gap-2 self-end lg:self-start">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onBackToLobby();
            }}
            className="min-h-[40px] rounded-lg border border-slate-700 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            Lobby
          </button>
        </div>
      </div>

      {/* Center-Upper Outcome Banner (Strike / Spare / Gutter / Pins) */}
      {turnPhase === 'callout' && match.lastOutcome && (
        <div className="mx-auto my-auto flex flex-col items-center">
          <div
            data-testid="throw-outcome-banner"
            style={{ borderColor: match.lastOutcome.colorHex }}
            className="rounded-2xl border-2 bg-slate-950/92 px-8 py-4 text-center shadow-2xl"
          >
            <div className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
              {match.lastOutcome.playerName}
            </div>
            <div className="mt-1 font-display text-5xl font-bold tracking-tight text-white sm:text-6xl">
              {match.lastOutcome.label}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Compact Turn, Aim & Power Dock */}
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-1.5">
        <div className="pointer-events-auto flex w-full flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-700/80 bg-slate-950/92 px-4 py-2.5 text-slate-100 shadow-lg">
          {/* Active Turn Info */}
          <div className="flex items-center gap-3">
            <span
              className="h-9 w-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: activePlayer?.colorHex ?? '#1D4ED8' }}
              aria-hidden="true"
            />
            <div>
              <div className="text-sm font-bold text-white">
                {activePlayer?.name ?? 'Player 1'}
              </div>
              <div className="font-mono text-xs tabular-nums text-slate-300">
                Frame {match.currentFrameIndex + 1} · Ball {match.currentBallIndex + 1} ·{' '}
                {pinsRemaining} Pins Up
              </div>
            </div>
          </div>

          {/* Aim Indicator + Power Meter */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-5 min-w-[260px]">
            <div className="w-36">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                <span>Aim</span>
                <span className="font-mono tabular-nums">
                  {aimX > 0.03 ? 'R' : aimX < -0.03 ? 'L' : 'C'} {Math.abs(Math.round((aimX / 0.62) * 100))}%
                </span>
              </div>
              <div className="relative mt-1 h-2.5 w-full rounded-full bg-slate-800">
                <div
                  className="absolute top-0 h-2.5 w-0.5 -translate-x-1/2 bg-slate-500"
                  style={{ left: '50%' }}
                />
                <div
                  className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                  style={{
                    left: `${aimPercent}%`,
                    backgroundColor: activePlayer?.colorHex ?? '#1D4ED8',
                  }}
                />
              </div>
            </div>

            <div className="w-36">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                <span>Power</span>
                <span className="font-mono tabular-nums">{powerPercent}%</span>
              </div>
              <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full transition-[width] duration-150"
                  style={{
                    width: `${powerPercent}%`,
                    backgroundColor: activePlayer?.colorHex ?? '#1D4ED8',
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              tabIndex={-1}
              disabled={turnPhase !== 'aiming'}
              onClick={(e) => {
                e.currentTarget.blur();
                onDebugThrow();
              }}
              className="min-h-[36px] rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap"
            >
              Throw [Space]
            </button>
          </div>
        </div>

        <p className="rounded-md bg-slate-950/90 px-3 py-1 text-center font-mono text-[11px] text-slate-200">
          Tilt phone or press ← / → to aim · Swing phone or press Space to throw
        </p>
      </div>
    </div>
  );
}
