// Playing HUD overlay for SwingZone Table Tennis:
// Compact 11-point scoreboard with serve & deuce badges, timing quality callout,
// aim/power/spin dock, and keyboard/mouse debug controls. Zero backdrop-filter.

import type { TableTennisUiSnapshot } from '../../game/tableTennis/TableTennisGame';

export interface TableTennisHUDProps {
  snapshot: TableTennisUiSnapshot;
  onDebugSwing: (isFlick: boolean) => void;
  onBackToLobby: () => void;
}

export function TableTennisHUD({
  snapshot,
  onDebugSwing,
  onBackToLobby,
}: TableTennisHUDProps) {
  const { match, difficulty, aimX, lastPower, lastSpinLabel, rallyHits, timingFeedback, letBanner } =
    snapshot;
  const p0 = match.players[0];
  const p1 = match.players[1];

  const aimPercent = Math.round(((aimX + 0.64) / 1.28) * 100);
  const powerPercent = Math.round(lastPower * 100);
  const serverName = match.players[match.serverIndex].player.name;

  const isMatchPoint =
    !match.isGameOver &&
    ((p0.score >= 10 && p0.score - p1.score >= 1) || (p1.score >= 10 && p1.score - p0.score >= 1));

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-4 sm:p-5">
      {/* Top Bar: Scoreboard + Lobby Button */}
      <div className="flex items-start justify-between gap-4">
        <div
          data-testid="tt-scoreboard"
          className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-700/80 bg-slate-950/92 px-4 py-2.5 text-slate-100 shadow-lg"
        >
          {/* Near Player */}
          <div className="flex items-center gap-2.5">
            <span
              className="h-7 w-2 rounded-sm"
              style={{ backgroundColor: p0.player.colorHex }}
              aria-hidden="true"
            />
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                <span>{p0.player.name}</span>
                {match.serverIndex === 0 && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                    SERVE
                  </span>
                )}
              </div>
              <div className="font-display text-3xl font-bold leading-none tabular-nums text-white">
                {p0.score}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center px-2 text-center">
            <span className="font-mono text-[10px] font-bold tracking-widest text-slate-400 uppercase">
              {match.isDeuce ? 'Deuce' : isMatchPoint ? 'Match Pt' : `To 11 · ${difficulty}`}
            </span>
            <span className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
              {rallyHits > 0 ? `Rally ${rallyHits}` : `${serverName} serves`}
            </span>
          </div>

          {/* Far Player / AI */}
          <div className="flex items-center gap-2.5">
            <div className="text-right">
              <div className="flex items-center justify-end gap-2 text-xs font-semibold text-slate-300">
                {match.serverIndex === 1 && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                    SERVE
                  </span>
                )}
                <span>{p1.player.name}</span>
              </div>
              <div className="font-display text-3xl font-bold leading-none tabular-nums text-white">
                {p1.score}
              </div>
            </div>
            <span
              className="h-7 w-2 rounded-sm"
              style={{ backgroundColor: p1.player.colorHex }}
              aria-hidden="true"
            />
          </div>
        </div>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onBackToLobby();
          }}
          className="pointer-events-auto min-h-[40px] rounded-lg border border-slate-700 bg-slate-950/90 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 whitespace-nowrap"
        >
          Lobby
        </button>
      </div>

      {/* Center-Upper Timing / Point / Let Callout */}
      <div className="mx-auto my-auto flex flex-col items-center gap-2">
        {letBanner && (
          <div
            data-testid="tt-let-banner"
            className="rounded-xl border-2 border-amber-400 bg-slate-950/92 px-6 py-3 text-center shadow-2xl"
          >
            <div className="font-display text-4xl font-bold tracking-tight text-amber-300">
              LET — Replay Serve
            </div>
          </div>
        )}

        {snapshot.pointResetPending && match.lastPointBanner && (
          <div
            data-testid="tt-point-banner"
            style={{ borderColor: match.lastPointBanner.colorHex }}
            className="rounded-2xl border-2 bg-slate-950/92 px-8 py-4 text-center shadow-2xl"
          >
            <div className="font-display text-4xl font-bold tracking-tight text-white sm:text-5xl">
              {match.lastPointBanner.title}
            </div>
            <div className="mt-1 text-sm font-semibold text-slate-300">
              {match.lastPointBanner.subtitle}
            </div>
          </div>
        )}

        {!snapshot.pointResetPending && !letBanner && timingFeedback && (
          <div
            data-testid="tt-timing-label"
            className="rounded-xl border border-slate-700 bg-slate-950/90 px-5 py-2 text-center shadow-lg"
          >
            <div
              className={`font-display text-3xl font-bold tracking-tight ${
                timingFeedback.quality === 'perfect'
                  ? 'text-emerald-400'
                  : timingFeedback.quality === 'good'
                  ? 'text-sky-300'
                  : timingFeedback.quality === 'miss'
                  ? 'text-rose-400'
                  : 'text-amber-300'
              }`}
            >
              {timingFeedback.label}
            </div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-slate-300">
              {timingFeedback.stroke}
              {timingFeedback.spinLabel ? ` · ${timingFeedback.spinLabel}` : ''}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Aim / Power / Spin Dock */}
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-1.5">
        <div className="pointer-events-auto flex w-full flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-700/80 bg-slate-950/92 px-4 py-2.5 text-slate-100 shadow-lg">
          <div className="flex items-center gap-4">
            <div className="w-32">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                <span>Aim</span>
                <span className="font-mono tabular-nums">
                  {aimX > 0.03 ? 'R' : aimX < -0.03 ? 'L' : 'C'}{' '}
                  {Math.abs(Math.round((aimX / 0.64) * 100))}%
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
                    backgroundColor: p0.player.colorHex,
                  }}
                />
              </div>
            </div>

            <div className="w-36">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                <span>{lastSpinLabel ?? 'Power'}</span>
                <span className="font-mono tabular-nums">{powerPercent}%</span>
              </div>
              <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full transition-[width] duration-150"
                  style={{
                    width: `${powerPercent}%`,
                    backgroundColor: lastSpinLabel ? '#F59E0B' : p0.player.colorHex,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onDebugSwing(false);
              }}
              className="min-h-[36px] rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-700 whitespace-nowrap"
            >
              Swing [Space]
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onDebugSwing(true);
              }}
              className="min-h-[36px] rounded-lg border border-amber-500/40 bg-amber-950/60 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-900/70 whitespace-nowrap"
            >
              Spin Flick [F]
            </button>
          </div>
        </div>

        <p className="rounded-md bg-slate-950/90 px-3 py-1 text-center font-mono text-[11px] text-slate-200">
          Tilt phone or press ← / → to aim · Swing when ring aligns (Space) · Flick (F) for spin
        </p>
      </div>
    </div>
  );
}
